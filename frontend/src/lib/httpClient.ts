import type { AnalysisResult } from '@shared/schemas/result';
import type { AnalysisClient, AnalysisEvent, AnalysisInput, AnalyzeOptions } from './analysisClient';
import { resizeImage } from './resizeImage';

/**
 * 실제 서버(API Gateway)에 연결하는 분석 클라이언트.
 *
 * 글은 바로 보내고, 사진은 서버에서 업로드 주소를 받아 S3에 직접 올린 뒤
 * 분석을 접수합니다. 분석은 1~2분 걸릴 수 있어서 접수 번호를 받고 결과를 찾아가는
 * 방식입니다(API Gateway는 응답을 30초 정도까지만 기다림). delta 이벤트는 보내지 않습니다.
 *
 * 서버의 DB(Aurora)는 한동안 쓰지 않으면 잠들었다가 첫 요청에 깨어납니다(약 15초).
 * 서버가 "깨우는 중"(503 waking)이라고 답하면 잠시 기다렸다 다시 보냅니다.
 */

const MAX_IMAGES = 10;

interface UploadSlot {
  url: string;
  fields: Record<string, string>;
}

const POLL_INTERVAL_MS = 2000;
const POLL_TIMEOUT_MS = 5 * 60 * 1000;
/** DB가 깨어나기를 기다리며 접수를 다시 보내는 횟수와 간격 */
const WAKE_RETRIES = 4;
const WAKE_RETRY_DELAY_MS = 3000;

interface JobView {
  status: 'queued' | 'running' | 'done' | 'failed';
  result?: AnalysisResult;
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
class ServerError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

const isWaking = (error: unknown) => error instanceof ServerError && error.code === 'waking';

export function createHttpAnalysisClient(baseUrl: string): AnalysisClient {
  const root = baseUrl.replace(/\/+$/, '');
  let controller: AbortController | null = null;

  async function request<T>(path: string, signal: AbortSignal, body?: unknown): Promise<T> {
    const response = await fetch(`${root}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
    const data: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const error = (data as { error?: { message?: unknown; code?: unknown } } | null)?.error;
      throw new ServerError(
        typeof error?.message === 'string'
          ? error.message
          : '서버에 문제가 생겼어요. 잠시 뒤에 다시 시도해 주세요.',
        typeof error?.code === 'string' ? error.code : undefined,
      );
    }
    return data as T;
  }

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

  /** 결과 조회. 2초마다 묻고, 5분이 넘으면 포기합니다 */
  async function waitForResult(
    id: string,
    signal: AbortSignal,
    onStatus: (status: 'queued' | 'running') => void,
  ): Promise<AnalysisResult> {
    const deadline = Date.now() + POLL_TIMEOUT_MS;
    let last: string | null = null;

    while (Date.now() < deadline) {
      let job: JobView;
      try {
        job = await request<JobView>(`/analyses/${encodeURIComponent(id)}`, signal);
      } catch (error) {
        // DB가 깨어나는 중이면 다음 차례에 다시 묻습니다
        if (!isWaking(error)) throw error;
        await sleep(POLL_INTERVAL_MS, signal);
        continue;
      }
      if (job.status === 'done' && job.result) return job.result;
      if (job.status === 'failed') {
        throw new ServerError(job.error?.message ?? '점검 중 문제가 생겼어요. 다시 시도해 주세요.');
      }
      if (job.status !== last && (job.status === 'queued' || job.status === 'running')) {
        last = job.status;
        onStatus(job.status);
      }
      await sleep(POLL_INTERVAL_MS, signal);
    }
    throw new ServerError('점검이 너무 오래 걸리고 있어요. 잠시 뒤에 다시 시도해 주세요.');
  }

  /** 분석 접수. DB가 깨어나는 중이면 알리고 잠시 뒤 다시 보냅니다 */
  async function submit(body: unknown, signal: AbortSignal, onWaking: () => void) {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await request<{ id: string }>('/analyses', signal, body);
      } catch (error) {
        if (!isWaking(error) || attempt >= WAKE_RETRIES) throw error;
        onWaking();
        await sleep(WAKE_RETRY_DELAY_MS, signal);
      }
    }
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
        let body: Record<string, unknown>;

        if (input.kind === 'text') {
          emit({ type: 'progress', stage: 'uploading', message: '문서를 받고 있어요' });
          body = { kind: 'text', text: input.text };
        } else {
          const files = input.files;
          if (files.some((file) => !file.type.startsWith('image/'))) {
            throw new ServerError('PDF 점검은 준비 중이에요. 지금은 사진이나 붙여넣기로 맡겨 주세요.');
          }
          if (files.length > MAX_IMAGES) {
            throw new ServerError(`사진은 한 번에 ${MAX_IMAGES}장까지 올릴 수 있어요.`);
          }
          emit({
            type: 'progress',
            stage: 'uploading',
            message: files.length > 1 ? `사진 ${files.length}장을 올리고 있어요` : '사진을 올리고 있어요',
          });
          body = { kind: 'images', ...(await uploadImages(files, signal)) };
        }

        // 사용자가 "이 문서는 ○○예요"라고 고른 경우, 그 종류로 보고 다시 점검하게 합니다.
        if (options?.docTypeHint) body.doc_type_hint = options.docTypeHint.doc_type;

        // 접수하고 번호(id)를 받은 뒤, 끝날 때까지 결과를 찾아갑니다.
        const { id } = await submit(body, signal, () =>
          emit({
            type: 'progress',
            stage: 'classifying',
            message: '서버를 깨우고 있어요. 처음 한 번은 조금 걸려요',
          }),
        );
        const result = await waitForResult(id, signal, (status) =>
          emit(
            status === 'queued'
              ? { type: 'progress', stage: 'classifying', message: '접수했어요. 차례를 기다리고 있어요' }
              : { type: 'progress', stage: 'analyzing', message: '내용을 읽고 쉬운 말로 풀고 있어요' },
          ),
        );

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
            error instanceof ServerError
              ? error.message
              : '서버에 연결하지 못했어요. 인터넷 연결을 확인하고 다시 시도해 주세요.',
        });
      }
    },
  };
}
