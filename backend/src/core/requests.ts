import { AnalysisError } from './errors';
import { MAX_IMAGES } from './uploads';

/**
 * 분석 요청 검사.
 *
 * 접수(POST /analyses) 단계에서 형식을 모두 확인하고, 통과한 요청만 대기열에 넣습니다.
 * 작업자는 이 모양을 믿고 처리합니다. 사진은 이 단계에서 읽지 않고 업로드 id만 확인합니다.
 */

/** 붙여넣기 글 최대 길이. 계약서 여러 장 분량이면 충분합니다 */
export const MAX_TEXT_LENGTH = 30000;
/** 사용자가 고른 문서 종류 이름의 최대 길이. 프롬프트에 그대로 들어가므로 짧게 묶습니다 */
const MAX_HINT_LENGTH = 40;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type QueuedRequest = (
  | { kind: 'text'; text: string }
  | { kind: 'images'; uploadId: string; count: number }
) & { docTypeHint?: string };

/** "이 문서는 ○○예요" — 줄바꿈을 없애고 길이를 묶습니다. 없거나 비면 undefined */
function docTypeHint(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const hint = value.replace(/\s+/g, ' ').trim().slice(0, MAX_HINT_LENGTH);
  return hint || undefined;
}

export function parseAnalyzeRequest(body: Record<string, unknown>): QueuedRequest {
  const hint = docTypeHint(body.doc_type_hint);
  const extra = hint ? { docTypeHint: hint } : {};

  if (body.kind === 'text') {
    const text = typeof body.text === 'string' ? body.text : '';
    if (!text.trim()) throw new AnalysisError('bad_request', '점검할 내용이 비어 있어요.');
    if (text.length > MAX_TEXT_LENGTH) {
      throw new AnalysisError('too_large', `글은 ${MAX_TEXT_LENGTH.toLocaleString('ko-KR')}자까지 점검할 수 있어요.`);
    }
    return { kind: 'text', text, ...extra };
  }

  if (body.kind === 'images') {
    const uploadId = String(body.uploadId ?? '');
    const count = Number(body.count);
    if (!UUID.test(uploadId)) throw new AnalysisError('bad_request', '업로드 정보가 올바르지 않아요.');
    if (!Number.isInteger(count) || count < 1 || count > MAX_IMAGES) {
      throw new AnalysisError('bad_request', `사진은 한 번에 ${MAX_IMAGES}장까지 올릴 수 있어요.`);
    }
    return { kind: 'images', uploadId, count, ...extra };
  }

  throw new AnalysisError('bad_request', '요청 형식이 올바르지 않아요.');
}
