import type { ReplyAudience, ReplyFormat, SummaryTable } from '../../../shared/schemas/result';
import { AnalysisError } from './errors';
import { MAX_IMAGES } from './uploads';

/**
 * 분석 요청 검사.
 *
 * 접수(POST /analyses) 단계에서 형식을 모두 확인하고, 통과한 요청만 작업자에게 넘깁니다.
 * 작업자는 이 모양을 믿고 처리합니다. 사진은 이 단계에서 읽지 않고 업로드 id만 확인합니다.
 */

/** 붙여넣기 글 최대 길이. 계약서 여러 장 분량이면 충분합니다 */
export const MAX_TEXT_LENGTH = 30000;
/** 사용자가 고른 문서 종류 이름의 최대 길이. 프롬프트에 그대로 들어가므로 짧게 묶습니다 */
const MAX_HINT_LENGTH = 40;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * 질문할 때 함께 보내는 원문. 서버는 문서를 저장하지 않아서 화면이 원문 구간을 다시 보냅니다.
 * 여러 문서에 묻는 경우 구간 id 앞에 문서 id가 붙습니다 (예: d2-p5).
 */
export interface QuestionRequest {
  kind: 'question';
  question: string;
  docType: string;
  /** 여러 문서에 묻는 경우 문서 id와 제목 */
  documents: { id: string; title: string }[];
  passages: { id: string; text: string }[];
  /** 분석 때 AI가 정리한 표. 꺼낸 글에서 흩어진 표 값을 바로잡는 참고용 */
  tables: SummaryTable[];
  /** 앞서 주고받은 질문과 답 (최근 몇 개만) */
  history: { question: string; answer: string }[];
}

/** 회신·전달 글 초안. 원문 대신 분석 결과(요약·핵심·할 일)만 보내 입력을 작게 합니다 */
export interface ReplyRequest {
  kind: 'reply';
  docType: string;
  summary: string;
  keyPoints: string[];
  tasks: { action: string; deadline: string | null }[];
  audience: ReplyAudience;
  format: ReplyFormat;
  /** 사용자가 덧붙인 요청 (예: "다음 주 회의 때 논의하자고 덧붙여 줘") */
  note: string;
}

/** 질문과 회신 초안은 분석과 따로 하루 상한을 셉니다 */
export const isFollowUp = (request: JobRequest) => request.kind === 'question' || request.kind === 'reply';

export const MAX_QUESTION_LENGTH = 300;
const MAX_PASSAGES = 600;
const MAX_DOCUMENTS = 30;
const PASSAGE_ID = /^(d\d{1,3}-)?p\d{1,4}$/;
/** 같은 문서에 대해 주고받은 대화는 모두 보냅니다. 이 수는 지나치게 긴 요청을 막는 안전선입니다 */
const MAX_HISTORY = 50;

export type JobRequest = (
  | QuestionRequest
  | ReplyRequest
  | { kind: 'text'; text: string }
  | { kind: 'images'; uploadId: string; count: number }
  /** PDF: 브라우저가 꺼낸 글(원문) + 표가 있는 쪽의 그림(참고용). pages는 그림마다 몇 쪽인지 */
  | { kind: 'pdf'; text: string; uploadId: string; count: number; pages: number[] }
) & { docTypeHint?: string };

/** "이 문서는 ○○예요" — 줄바꿈을 없애고 길이를 묶습니다. 없거나 비면 undefined */
function docTypeHint(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const hint = value.replace(/\s+/g, ' ').trim().slice(0, MAX_HINT_LENGTH);
  return hint || undefined;
}

export function parseAnalyzeRequest(body: Record<string, unknown>): JobRequest {
  const hint = docTypeHint(body.doc_type_hint);
  const extra = hint ? { docTypeHint: hint } : {};

  const text = () => {
    const value = typeof body.text === 'string' ? body.text : '';
    if (!value.trim()) throw new AnalysisError('bad_request', '점검할 내용이 비어 있어요.');
    if (value.length > MAX_TEXT_LENGTH) {
      throw new AnalysisError('too_large', `글은 ${MAX_TEXT_LENGTH.toLocaleString('ko-KR')}자까지 점검할 수 있어요.`);
    }
    return value;
  };
  const upload = () => {
    const uploadId = String(body.uploadId ?? '');
    const count = Number(body.count);
    if (!UUID.test(uploadId)) throw new AnalysisError('bad_request', '업로드 정보가 올바르지 않아요.');
    if (!Number.isInteger(count) || count < 1 || count > MAX_IMAGES) {
      throw new AnalysisError('bad_request', `사진은 한 번에 ${MAX_IMAGES}장까지 올릴 수 있어요.`);
    }
    return { uploadId, count };
  };

  if (body.kind === 'text') return { kind: 'text', text: text(), ...extra };

  if (body.kind === 'images') return { kind: 'images', ...upload(), ...extra };

  if (body.kind === 'pdf') {
    const files = upload();
    const pages = Array.isArray(body.pages) ? body.pages : [];
    if (pages.length !== files.count || !pages.every((page) => Number.isInteger(page) && page >= 1 && page <= 10000)) {
      throw new AnalysisError('bad_request', 'PDF 쪽 정보가 올바르지 않아요.');
    }
    return { kind: 'pdf', text: text(), ...files, pages: pages as number[], ...extra };
  }

  if (body.kind === 'question') return parseQuestion(body);
  if (body.kind === 'reply') return parseReply(body);

  throw new AnalysisError('bad_request', '요청 형식이 올바르지 않아요.');
}

// ── 질문·회신 ────────────────────────────────────────────

const bad = () => new AnalysisError('bad_request', '요청 형식이 올바르지 않아요.');
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
/** 글자열로 바꾸고 길이를 묶습니다. 프롬프트에 그대로 들어가므로 지나치게 긴 값은 자릅니다 */
const clip = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

function parseQuestion(body: Record<string, unknown>): QuestionRequest {
  const question = clip(body.question, MAX_QUESTION_LENGTH + 1);
  if (!question) throw new AnalysisError('bad_request', '질문을 적어 주세요.');
  if (question.length > MAX_QUESTION_LENGTH) {
    throw new AnalysisError('too_large', `질문은 ${MAX_QUESTION_LENGTH}자까지 적을 수 있어요.`);
  }

  const raw = Array.isArray(body.passages) ? body.passages : [];
  if (raw.length === 0 || raw.length > MAX_PASSAGES) throw bad();
  const passages = raw.map((item) => {
    if (!isRecord(item) || typeof item.id !== 'string' || !PASSAGE_ID.test(item.id) || typeof item.text !== 'string') {
      throw bad();
    }
    return { id: item.id, text: item.text };
  });
  const total = passages.reduce((sum, passage) => sum + passage.text.length, 0);
  if (total > MAX_TEXT_LENGTH * 1.5) {
    throw new AnalysisError('too_large', '문서가 너무 길어서 질문할 수 없어요.');
  }

  const documents = (Array.isArray(body.documents) ? body.documents : [])
    .filter(isRecord)
    .slice(0, MAX_DOCUMENTS)
    .map((doc) => ({ id: clip(doc.id, 5), title: clip(doc.title, 100) }))
    .filter((doc) => /^d\d{1,3}$/.test(doc.id));

  const tables: SummaryTable[] = (Array.isArray(body.tables) ? body.tables : [])
    .filter(isRecord)
    .slice(0, 8)
    .map((table) => ({
      title: clip(table.title, 100),
      columns: (Array.isArray(table.columns) ? table.columns : []).slice(0, 8).map((cell) => clip(cell, 100)),
      rows: (Array.isArray(table.rows) ? table.rows : [])
        .filter(Array.isArray)
        .slice(0, 30)
        .map((row: unknown[]) => row.slice(0, 8).map((cell) => clip(cell, 200))),
      note: clip(table.note, 200),
      passage_id: null,
    }));

  const history = (Array.isArray(body.history) ? body.history : [])
    .filter(isRecord)
    .slice(-MAX_HISTORY)
    .map((turn) => ({ question: clip(turn.question, MAX_QUESTION_LENGTH), answer: clip(turn.answer, 1000) }))
    .filter((turn) => turn.question && turn.answer);

  return { kind: 'question', question, docType: clip(body.doc_type, 80), documents, passages, tables, history };
}

const AUDIENCES: ReplyAudience[] = ['professor', 'colleague', 'student', 'external'];
const FORMATS: ReplyFormat[] = ['email', 'message', 'official'];

function parseReply(body: Record<string, unknown>): ReplyRequest {
  const summary = clip(body.summary, 1000);
  if (!summary) throw bad();
  if (!AUDIENCES.includes(body.audience as ReplyAudience) || !FORMATS.includes(body.format as ReplyFormat)) throw bad();
  return {
    kind: 'reply',
    docType: clip(body.doc_type, 80),
    summary,
    keyPoints: (Array.isArray(body.key_points) ? body.key_points : []).slice(0, 8).map((point) => clip(point, 300)).filter(Boolean),
    tasks: (Array.isArray(body.tasks) ? body.tasks : [])
      .filter(isRecord)
      .slice(0, 10)
      .map((task) => ({
        action: clip(task.action, 200),
        deadline: typeof task.deadline === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(task.deadline) ? task.deadline : null,
      }))
      .filter((task) => task.action),
    audience: body.audience as ReplyAudience,
    format: body.format as ReplyFormat,
    note: clip(body.note, 300),
  };
}
