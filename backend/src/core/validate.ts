import type {
  AnalysisResult,
  Category,
  DeadlineKind,
  DocTypeCandidate,
  KeyPoint,
  Passage,
  PassageRegion,
  SourceKind,
  SummaryTable,
  Task,
  Term,
  Warning,
  WarningLevel,
} from '../../../shared/schemas/result';
import { AnalysisError } from './errors';

/**
 * AI가 도구로 제출한 값을 결과 스키마에 맞게 검사하고 다듬습니다.
 *
 * 모델 출력은 형식이 어긋날 수 있으므로 믿지 않고 하나씩 확인합니다.
 * 고칠 수 있는 것(빠진 선택값, 범위를 벗어난 숫자)은 고치고,
 * 핵심 값이 없으면 오류로 처리합니다.
 */

type Raw = Record<string, unknown>;

const CATEGORIES: Category[] = ['contract', 'notice', 'informational', 'statute', 'unknown'];
const DEADLINE_KINDS: DeadlineKind[] = ['explicit', 'relative', 'unclear'];
const LEVELS: WarningLevel[] = ['high', 'medium', 'low'];
const SOURCE_KINDS: SourceKind[] = ['document', 'general_guide'];

const isObject = (value: unknown): value is Raw =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const str = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

const nullableStr = (value: unknown): string | null => {
  const text = str(value);
  return text ? text : null;
};

const oneOf = <T extends string>(value: unknown, allowed: T[], fallback: T): T =>
  allowed.includes(value as T) ? (value as T) : fallback;

const list = (value: unknown): Raw[] => (Array.isArray(value) ? value.filter(isObject) : []);

/** YYYY-MM-DD 형식이 아니면 버립니다. 화면과 .ics가 이 형식을 전제로 합니다 */
const isoDate = (value: unknown): string | null => {
  const text = str(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  return Number.isNaN(Date.parse(`${text}T00:00:00Z`)) ? null : text;
};

/** 모델이 내는 결과. passages와 full_text는 입력 종류에 따라 코드가 따로 채웁니다 */
export type ModelResult = Omit<AnalysisResult, 'passages' | 'full_text'>;

const MAX_KEYWORDS = 8;
const MAX_KEY_POINTS = 8;
const MAX_TABLES = 4;
const MAX_TABLE_COLUMNS = 8;
const MAX_TABLE_ROWS = 30;

/** 핵심 정리: 빈 줄과 겹치는 줄을 뺍니다 */
export function normalizeKeyPoints(value: unknown): KeyPoint[] {
  const seen = new Set<string>();
  return list(value)
    .map((point) => ({ text: str(point.text), passage_id: nullableStr(point.passage_id) }))
    .filter((point) => point.text && !seen.has(point.text) && seen.add(point.text))
    .slice(0, MAX_KEY_POINTS);
}

/** 표로 정리: 칸 수를 열 수에 맞추고(모자라면 "-"), 너무 큰 표는 자릅니다 */
export function normalizeTables(value: unknown): SummaryTable[] {
  const cell = (item: unknown) => (typeof item === 'number' ? String(item) : str(item)) || '-';
  return list(value)
    .map((table) => {
      const columns = (Array.isArray(table.columns) ? table.columns : []).map(cell).slice(0, MAX_TABLE_COLUMNS);
      const rows = (Array.isArray(table.rows) ? table.rows : [])
        .filter(Array.isArray)
        .map((row: unknown[]) => columns.map((_, index) => cell(row[index])))
        .filter((row) => row.some((item) => item !== '-'))
        .slice(0, MAX_TABLE_ROWS);
      return {
        title: str(table.title) || '표',
        columns,
        rows,
        note: str(table.note),
        passage_id: nullableStr(table.passage_id),
      };
    })
    .filter((table) => table.columns.length >= 2 && table.rows.length > 0)
    .slice(0, MAX_TABLES);
}
const MAX_CANDIDATES = 4;
/**
 * shared/schemas/result.ts 의 CONFIDENCE_THRESHOLD와 같은 값으로 맞춥니다.
 * shared/ 에서는 타입만 가져옵니다. 배포 빌드(SAM)가 backend/ 폴더만 복사해서 묶기 때문입니다.
 */
const CONFIDENCE_THRESHOLD = 0.7;

/** 공통 결과 항목을 검사합니다 */
export function normalizeResult(raw: unknown): ModelResult {
  if (!isObject(raw)) throw new AnalysisError('invalid_output', '결과 형식이 올바르지 않아요.');

  const summary = str(raw.summary);
  if (!summary) throw new AnalysisError('invalid_output', '결과에 요약이 없어요.');

  const confidence = typeof raw.confidence === 'number' ? raw.confidence : 0.5;

  const tasks: Task[] = list(raw.tasks)
    .map((task) => {
      const deadline = isoDate(task.deadline);
      return {
        action: str(task.action),
        deadline,
        // 날짜를 못 읽었는데 "명시"라고 하면 화면이 빈 날짜를 확정처럼 보여주므로 낮춥니다.
        deadline_kind:
          deadline === null && task.deadline_kind === 'explicit'
            ? 'unclear'
            : oneOf(task.deadline_kind, DEADLINE_KINDS, 'unclear'),
        evidence: str(task.evidence),
        passage_id: nullableStr(task.passage_id),
        if_missed: str(task.if_missed),
      };
    })
    .filter((task) => task.action);

  const terms: Term[] = list(raw.terms)
    .map((term) => ({
      original: str(term.original),
      easy: str(term.easy),
      evidence: str(term.evidence),
      passage_id: nullableStr(term.passage_id),
    }))
    .filter((term) => term.original && term.easy);

  const warnings: Warning[] = list(raw.warnings)
    .map((warning) => ({
      level: oneOf(warning.level, LEVELS, 'medium'),
      text: str(warning.text),
      evidence: str(warning.evidence),
      passage_id: nullableStr(warning.passage_id),
      source_kind: oneOf(warning.source_kind, SOURCE_KINDS, 'document'),
    }))
    .filter((warning) => warning.text);

  // 핵심어는 보관함 검색에 쓰이므로 겹치는 것을 뺍니다. 개인 정보는 보관함 저장 직전에 걸러냅니다.
  const keywords = [...new Set((Array.isArray(raw.keywords) ? raw.keywords : []).map(str).filter(Boolean))].slice(
    0,
    MAX_KEYWORDS,
  );

  const clampedConfidence = Math.min(1, Math.max(0, confidence));

  // 확신이 충분하면 물어볼 필요가 없으므로 후보를 비웁니다.
  const candidates: DocTypeCandidate[] =
    clampedConfidence >= CONFIDENCE_THRESHOLD
      ? []
      : list(raw.candidates)
          .map((candidate) => ({
            doc_type: str(candidate.doc_type),
            category: oneOf(candidate.category, CATEGORIES, 'unknown'),
          }))
          .filter(
            (candidate, index, all) =>
              candidate.doc_type && all.findIndex((other) => other.doc_type === candidate.doc_type) === index,
          )
          .slice(0, MAX_CANDIDATES);

  return {
    doc_type: str(raw.doc_type) || '문서',
    category: oneOf(raw.category, CATEGORIES, 'unknown'),
    confidence: clampedConfidence,
    candidates,
    summary,
    key_points: normalizeKeyPoints(raw.key_points),
    tables: normalizeTables(raw.tables),
    suggested_questions: [
      ...new Set((Array.isArray(raw.suggested_questions) ? raw.suggested_questions : []).map(str).filter(Boolean)),
    ]
      .filter((question) => question.length <= 80)
      .slice(0, 3),
    keywords,
    tasks,
    terms,
    warnings,
    needs_expert: raw.needs_expert === true,
    specialization_hint: raw.specialization_hint === true,
  };
}

/**
 * 보관함 검색용 전체 글. 확정된 원문 구간을 순서대로 이어 붙입니다.
 * 모델에게 전체를 한 번 더 옮겨 쓰게 하면 출력이 두 배로 늘어서, 이미 있는 원문을 씁니다.
 * 서버는 이 글을 저장하지 않고, 개인 정보는 브라우저가 보관함에 저장하기 직전에 가립니다.
 */
export function fullTextOf(passages: Passage[]): string {
  return [...passages]
    .sort((a, b) => a.order - b.order)
    .map((passage) => passage.text)
    .join('\n\n');
}

/** 사진 속 위치. 값이 이상하면 위치 없이 둡니다(화면은 띠 표시만 생략) */
function region(item: Raw, imageCount: number): PassageRegion | null {
  const { image_index: index, top, bottom } = item;
  if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= imageCount) {
    return null;
  }
  if (typeof top !== 'number' || typeof bottom !== 'number') return null;
  const clampedTop = Math.min(1, Math.max(0, top));
  const clampedBottom = Math.min(1, Math.max(0, bottom));
  if (clampedBottom <= clampedTop) return null;
  return { image_index: index, top: clampedTop, bottom: clampedBottom };
}

/** 글 입력: 서버가 나눈 구간에 AI가 쓴 구간별 풀이를 붙입니다 */
export function attachPassageNotes(raw: unknown, passages: Passage[]): Passage[] {
  const notes = new Map<string, string>();
  if (isObject(raw)) {
    for (const note of list(raw.passage_notes)) {
      const easy = str(note.easy);
      if (easy) notes.set(str(note.id), easy);
    }
  }
  return passages.map((passage) => {
    const easy = notes.get(passage.id);
    return easy ? { ...passage, easy } : passage;
  });
}

/** 사진 입력에서 AI가 옮겨 적은 원문 구간을 검사합니다 */
export function normalizeTranscribedPassages(raw: unknown, imageCount: number): Passage[] {
  if (!isObject(raw)) return [];
  const seen = new Set<string>();
  const passages: Passage[] = [];

  for (const item of list(raw.passages)) {
    const text = str(item.text);
    if (!text) continue;
    let id = str(item.id);
    // id가 비었거나 겹치면 순서대로 새로 붙입니다. 항목의 참조는 인용 확인에서 다시 맞춥니다.
    if (!id || seen.has(id)) id = `p${passages.length + 1}`;
    seen.add(id);
    const easy = str(item.easy);
    passages.push({
      id,
      text,
      order: passages.length + 1,
      ...(easy ? { easy } : {}),
      region: region(item, imageCount),
    });
  }
  return passages;
}
