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

export type JobRequest = (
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

  throw new AnalysisError('bad_request', '요청 형식이 올바르지 않아요.');
}
