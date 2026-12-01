import type { AnalysisResult, QuestionAnswer, ReplyDraft } from '@shared/schemas/result';
import type {
  AnalysisClient,
  AnalysisEvent,
  AnalysisInput,
  AnalyzeOptions,
  AskInput,
  DraftInput,
  FollowUpClient,
} from './analysisClient';
import { MAX_PDF_IMAGE_PAGES, PdfError, isPdfFile, preparePdf } from './pdf';
import { locatePassages, type LocatedParagraph } from './pdfLayout';
import { resizeImage } from './resizeImage';
import { selectPassages } from './retrieve';

/**
 * 실제 서버(API Gateway)에 연결하는 분석 클라이언트.
 *
 * 글은 바로 보내고, 사진은 서버에서 업로드 주소를 받아 S3에 직접 올린 뒤
 * 분석을 접수합니다. 분석은 1~2분 걸릴 수 있어서 접수 번호를 받고 결과를 찾아가는
 * 방식입니다(API Gateway는 응답을 30초 정도까지만 기다림). delta 이벤트는 보내지 않습니다.
 */

/** 서버의 사진 장수 한도. PDF를 사진으로 바꿀 때의 쪽 수 한도와 같습니다 */
const MAX_IMAGES = MAX_PDF_IMAGE_PAGES;

interface UploadSlot {
  url: string;
  fields: Record<string, string>;
}

const POLL_INTERVAL_MS = 2000;
const POLL_TIMEOUT_MS = 5 * 60 * 1000;

interface JobView {
  status: 'queued' | 'running' | 'done' | 'failed';
  result?: AnalysisResult;
  answer?: QuestionAnswer;
  draft?: ReplyDraft;
  error?: { code: string; message: string };
}

/** 기다리는 중에 취소되면 바로 멈춥니다 */
function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(new DOMException('aborted', 'AbortError'));
      },
      { once: true },
    );
  });
}

/** 서버가 보낸 오류 메시지는 쉬운 말로 되어 있어 화면에 그대로 씁니다 */
class ServerError extends Error {}

/** 서버 요청과 결과 찾아가기. 분석과 질문·회신이 함께 씁니다 */
function createApi(baseUrl: string) {
  const root = baseUrl.replace(/\/+$/, '');

  async function request<T>(path: string, signal: AbortSignal, body?: unknown): Promise<T> {
    const response = await fetch(`${root}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
    const data: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const message = (data as { error?: { message?: unknown } } | null)?.error?.message;
      throw new ServerError(
        typeof message === 'string' ? message : '서버에 문제가 생겼어요. 잠시 뒤에 다시 시도해 주세요.',
      );
    }
    return data as T;
  }

  /** 결과 조회. 2초마다 묻고, 5분이 넘으면 포기합니다. 끝난 작업 기록을 그대로 돌려줍니다 */
  async function waitForJob(
    id: string,
    signal: AbortSignal,
    onStatus?: (status: 'queued' | 'running') => void,
  ): Promise<JobView> {
    const deadline = Date.now() + POLL_TIMEOUT_MS;
    let last: string | null = null;

    while (Date.now() < deadline) {
      const job = await request<JobView>(`/analyses/${encodeURIComponent(id)}`, signal);
      if (job.status === 'done') return job;
      if (job.status === 'failed') {
        throw new ServerError(job.error?.message ?? '점검 중 문제가 생겼어요. 다시 시도해 주세요.');
      }
      if (job.status !== last && (job.status === 'queued' || job.status === 'running')) {
        last = job.status;
        onStatus?.(job.status);
      }
      await sleep(POLL_INTERVAL_MS, signal);
    }
    throw new ServerError('점검이 너무 오래 걸리고 있어요. 잠시 뒤에 다시 시도해 주세요.');
  }

  /** 접수하고 끝날 때까지 기다립니다 */
  async function submit(body: unknown, signal: AbortSignal, onStatus?: (status: 'queued' | 'running') => void) {
    const { id } = await request<{ id: string }>('/analyses', signal, body);
    return waitForJob(id, signal, onStatus);
  }

  return { request, submit };
}

export function createHttpAnalysisClient(baseUrl: string): AnalysisClient {
  const { request, submit } = createApi(baseUrl);
  let controller: AbortController | null = null;

  async function uploadImages(files: File[], signal: AbortSignal) {
    const images = await Promise.all(files.map(resizeImage));
    const { uploadId, slots } = await request<{ uploadId: string; slots: UploadSlot[] }>('/uploads', signal, {
      contentTypes: images.map(() => 'image/jpeg'),
    });

    await Promise.all(
      slots.map(async (slot, index) => {
        const form = new FormData();
        for (const [key, value] of Object.entries(slot.fields)) form.append(key, value);
        // S3는 file 필드가 맨 마지막에 와야 받아들입니다.
        form.append('file', images[index]);
        const response = await fetch(slot.url, { method: 'POST', body: form, signal });
        if (!response.ok) throw new ServerError('사진을 올리지 못했어요. 다시 시도해 주세요.');
      }),
    );

    return { uploadId, count: images.length };
  }

  return {
    cancel() {
      controller?.abort();
    },

    async analyze(input: AnalysisInput, onEvent: (event: AnalysisEvent) => void, options?: AnalyzeOptions) {
      controller?.abort();
      const current = new AbortController();
      controller = current;
      const { signal } = current;

      const emit = (event: AnalysisEvent) => {
        if (!signal.aborted) onEvent(event);
      };

      try {
        let body: Record<string, unknown> | undefined;
        /** PDF 글로 보낸 경우 문단별 위치. 결과가 오면 원문 구간에 붙입니다 */
        let pdfParagraphs: LocatedParagraph[] | null = null;

        if (input.kind === 'text') {
          emit({ type: 'progress', stage: 'uploading', message: '문서를 받고 있어요' });
          body = { kind: 'text', text: input.text };
        } else {
          let files = input.files;
          const pdfs = files.filter(isPdfFile);
          if (pdfs.length > 0) {
            if (files.length > 1) {
              throw new ServerError('PDF는 한 번에 한 개만 맡길 수 있어요. 사진과 섞지 말고 따로 맡겨 주세요.');
            }
            emit({ type: 'progress', stage: 'uploading', message: 'PDF를 읽고 있어요' });
            const prepared = await preparePdf(pdfs[0]);
            if (signal.aborted) return;
            if (prepared.kind === 'text') {
              if (prepared.skippedPages > 0) {
                console.info(`PDF ${prepared.pages}쪽 중 글자가 없는 ${prepared.skippedPages}쪽은 건너뜁니다`);
              }
              pdfParagraphs = prepared.paragraphs;
              if (prepared.figures.length > 0) {
                emit({
                  type: 'progress',
                  stage: 'uploading',
                  message: `표가 있는 ${prepared.figures.length}쪽을 함께 올리고 있어요`,
                });
                const uploaded = await uploadImages(prepared.figures, signal);
                body = { kind: 'pdf', text: prepared.text, ...uploaded, pages: prepared.figurePages };
              } else {
                body = { kind: 'text', text: prepared.text };
              }
            } else {
              files = prepared.files;
            }
          }
          if (!body) {
            if (files.some((file) => !file.type.startsWith('image/'))) {
              throw new ServerError('사진(JPG·PNG)이나 PDF만 맡길 수 있어요.');
            }
            if (files.length > MAX_IMAGES) {
              throw new ServerError(`사진은 한 번에 ${MAX_IMAGES}장까지 올릴 수 있어요.`);
            }
            emit({
              type: 'progress',
              stage: 'uploading',
              message:
                pdfs.length > 0
                  ? `PDF ${files.length}쪽을 그림으로 올리고 있어요`
                  : files.length > 1
                    ? `사진 ${files.length}장을 올리고 있어요`
                    : '사진을 올리고 있어요',
            });
            body = { kind: 'images', ...(await uploadImages(files, signal)) };
          }
        }

        if (!body) return;
        // 사용자가 "이 문서는 ○○예요"라고 고른 경우, 그 종류로 보고 다시 점검하게 합니다.
        if (options?.docTypeHint) body.doc_type_hint = options.docTypeHint.doc_type;

        // 접수하고 번호(id)를 받은 뒤, 끝날 때까지 결과를 찾아갑니다.
        const job = await submit(body, signal, (status) =>
          emit(
            status === 'queued'
              ? { type: 'progress', stage: 'classifying', message: '접수했어요. 차례를 기다리고 있어요' }
              : { type: 'progress', stage: 'analyzing', message: '내용을 읽고 쉬운 말로 풀고 있어요' },
          ),
        );

        if (!job.result) throw new ServerError('점검 결과를 받지 못했어요. 다시 시도해 주세요.');
        const received = job.result;
        // PDF 글로 보냈으면 원문 구간에 PDF 속 위치를 붙여 원본 칸에 표시되게 합니다.
        const result = pdfParagraphs
          ? { ...received, passages: locatePassages(received.passages, pdfParagraphs) }
          : received;

        emit({
          type: 'label',
          docType: result.doc_type,
          category: result.category,
          confidence: result.confidence,
        });
        emit({ type: 'progress', stage: 'verifying', message: '근거를 확인하고 있어요' });
        emit({ type: 'result', result });
        emit({ type: 'progress', stage: 'done', message: '다 됐어요' });
      } catch (error) {
        if (signal.aborted) return;
        emit({
          type: 'error',
          message:
            error instanceof ServerError || error instanceof PdfError
              ? error.message
              : '서버에 연결하지 못했어요. 인터넷 연결을 확인하고 다시 시도해 주세요.',
        });
      }
    },
  };
}

export function createHttpFollowUpClient(baseUrl: string): FollowUpClient {
  const { submit } = createApi(baseUrl);

  /** 실패 메시지를 화면에 그대로 보여줄 수 있게 바꿉니다 */
  const guard = async <T>(task: () => Promise<T>): Promise<T> => {
    try {
      return await task();
    } catch (error) {
      if (error instanceof ServerError || (error instanceof DOMException && error.name === 'AbortError')) throw error;
      throw new ServerError('서버에 연결하지 못했어요. 인터넷 연결을 확인하고 다시 시도해 주세요.');
    }
  };

  return {
    ask: ({ context, question, history }: AskInput, signal) =>
      guard(async () => {
        const job = await submit(
          {
            kind: 'question',
            question,
            doc_type: context.docType,
            documents: context.documents,
            // 문서가 길거나 여러 개면 질문(과 앞의 질문들)에 관련 있는 구간을 골라 보냅니다.
            // 위치 정보 등은 빼고 원문 구간의 id와 글만 보냅니다.
            passages: selectPassages(context.passages, [...history.map((turn) => turn.question), question].join(' ')).map(
              (passage) => ({ id: passage.id, text: passage.text }),
            ),
            tables: context.tables,
            // 같은 문서에 대한 대화는 모두 보내 앞의 질문을 이어받게 합니다.
            history,
          },
          signal,
        );
        if (!job.answer) throw new ServerError('답을 받지 못했어요. 다시 시도해 주세요.');
        return job.answer;
      }),
    draftReply: ({ result, audience, format, note }: DraftInput, signal) =>
      guard(async () => {
        const job = await submit(
          {
            kind: 'reply',
            doc_type: result.doc_type,
            summary: result.summary,
            key_points: (result.key_points ?? []).map((point) => point.text),
            tasks: result.tasks.map((task) => ({ action: task.action, deadline: task.deadline })),
            audience,
            format,
            note,
          },
          signal,
        );
        if (!job.draft) throw new ServerError('초안을 받지 못했어요. 다시 시도해 주세요.');
        return job.draft;
      }),
  };
}
