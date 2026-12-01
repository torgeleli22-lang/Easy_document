/**
 * 분석 결과 스키마 (기획서 4.4).
 *
 * 프런트엔드와 백엔드가 함께 쓰는 단일 출처입니다.
 * 화면 카드 구조가 이 타입과 1:1로 대응하므로, 여기를 바꾸면
 * 결과 화면과 Lambda 응답을 같이 손봐야 합니다.
 */

/**
 * 처리 카테고리 (기획서 4.3). 화면에는 보이지 않고 시스템 내부에서만 쓰며,
 * 위험 등급 · AI 역할 범위 · 분석 깊이 · 화면 구성을 결정합니다.
 */
export type Category =
  | 'contract' // 계약서형 — 점검형, 위험 조항까지
  | 'notice' // 공문·안내문형 — 안내형, 법적 판단 금지
  | 'informational' // 정보성 문서 — 경량 설명
  | 'statute' // 법령·조문 — 설명형
  | 'unknown'; // 판단 불가 — 쉬운 말 풀이 + 후보 라벨

/** 기한이 어떤 형태로 적혀 있었는지. 상대 기한과 불분명은 화면에서 다르게 다룹니다. */
export type DeadlineKind = 'explicit' | 'relative' | 'unclear';

/** 주의할 점의 출처. 문서에 적힌 내용과 일반 안내를 반드시 구분해 표시합니다. */
export type SourceKind = 'document' | 'general_guide';

export type WarningLevel = 'high' | 'medium' | 'low';

/**
 * 사진 입력일 때 원문 구간이 사진의 어디쯤에 있는지.
 *
 * AI가 사진을 보고 짐작한 위치라 약간 어긋날 수 있습니다. 그래서 칸이 아니라
 * 위아래 범위만 받고, 화면은 그 범위를 여유 있는 가로 띠로 표시합니다.
 */
export interface PassageRegion {
  /** 몇 번째 사진인지 (0부터, 사용자가 고른 순서) */
  image_index: number;
  /** 사진 높이를 1로 볼 때 이 구간이 시작하는 위치 (0~1) */
  top: number;
  /** 사진 높이를 1로 볼 때 이 구간이 끝나는 위치 (0~1) */
  bottom: number;
}

/**
 * 원문 한 구간 (대체로 문단 하나).
 *
 * 결과 화면은 왼쪽에 원본을, 오른쪽에 구간별 풀이를 놓고 둘을 이 구간으로
 * 이어줍니다. 워드로 내보낼 때도 원문을 그대로 싣고 그 아래에 설명을 붙입니다.
 */
export interface Passage {
  /** 이 구간의 식별자. 항목의 passage_id가 이 값을 가리킵니다 */
  id: string;
  /**
   * 문서에서 읽어낸 원문 그대로. 글 입력이면 화면이 이 문자열을 원문에서
   * 찾아 표시하므로, 고쳐 쓰지 말고 원문을 그대로 옮겨야 합니다.
   */
  text: string;
  /** 문서 안에서의 순서. 원본 순서대로 싣기 위해 씁니다 */
  order: number;
  /** 이 구간을 쉬운 말로 푼 설명 (한두 문장). 없으면 항목만 보여줍니다 */
  easy?: string;
  /** 사진 입력일 때 이 구간의 위치. 글 입력이거나 모르면 생략합니다 */
  region?: PassageRegion | null;
}

export interface Task {
  /** 해야 할 일 */
  action: string;
  /** ISO 날짜(YYYY-MM-DD). 불분명하면 null */
  deadline: string | null;
  deadline_kind: DeadlineKind;
  /** 원문 인용 — 인용 존재 확인(4.5)의 대상 */
  evidence: string;
  /** 이 인용이 속한 원문 구간. 없으면 문서에 없는 일반 안내입니다 */
  passage_id: string | null;
  /** 하지 않으면 생기는 일 */
  if_missed: string;
}

export interface Term {
  /** 문서에 적힌 어려운 용어 */
  original: string;
  /** 쉬운 말 설명 */
  easy: string;
  evidence: string;
  passage_id: string | null;
}

export interface Warning {
  level: WarningLevel;
  text: string;
  evidence: string;
  passage_id: string | null;
  source_kind: SourceKind;
}

/**
 * 핵심 정리 한 줄. "무엇이, 누구에게, 얼마나, 언제부터"처럼 문서의 알맹이를 구체적인 숫자와 함께 적습니다.
 */
export interface KeyPoint {
  text: string;
  /** 이 내용이 나온 원문 구간. 여러 곳에 걸치거나 모르면 null */
  passage_id: string | null;
}

/**
 * 문서의 표를 읽기 쉽게 다시 짠 것.
 * 합쳐진 칸은 풀어서 행마다 값을 채우고, 개편 전후처럼 짝을 이루는 표는 비교표 하나로 합칩니다.
 */
export interface SummaryTable {
  title: string;
  columns: string[];
  /** 각 행의 칸 수는 columns와 같습니다 */
  rows: string[][];
  /** 단위, 읽는 법 같은 짧은 설명. 없으면 빈 문자열 */
  note: string;
  passage_id: string | null;
}

/** 확신도가 낮을 때 사용자에게 "이 문서가 무엇인가요?"라고 물을 후보 */
export interface DocTypeCandidate {
  doc_type: string;
  category: Category;
}

/** 이 아래로 확신도가 떨어지면 후보를 보여주고 사용자에게 묻습니다 (평가 후 조정) */
export const CONFIDENCE_THRESHOLD = 0.7;

export interface AnalysisResult {
  /** 표시 라벨 — 문서에 적힌 실제 명칭을 그대로 (예: "임용계약서") */
  doc_type: string;
  /** 내부 처리 카테고리 */
  category: Category;
  /** 0~1. 낮으면 후보 라벨을 물어봅니다 (CONFIDENCE_THRESHOLD) */
  confidence: number;
  /** 확신도가 낮을 때 물어볼 후보. 첫 번째가 가장 그럴듯한 것 */
  candidates: DocTypeCandidate[];
  /** 문서가 무엇이고 나에게 무엇을 요구하는지 한 줄 요약 */
  summary: string;
  /** 핵심 정리 (3~7줄). 예전에 저장된 결과에는 없을 수 있습니다 */
  key_points?: KeyPoint[];
  /** 표로 정리. 문서에 표가 없으면 빈 배열. 예전 결과에는 없을 수 있습니다 */
  tables?: SummaryTable[];
  /** 이 문서에 대해 사용자가 물어볼 만한 질문 2~3개. "문서에 질문하기"의 예시로 보여줍니다 */
  suggested_questions?: string[];
  /**
   * 나중에 보관함에서 찾을 때 쓸 핵심어 3~8개 (기관명, 제도명, 대상 등).
   * 일정 화면에서도 기한 옆에 붙여 무슨 일인지 바로 알아보게 합니다.
   */
  keywords: string[];
  /**
   * 문서 전체를 옮겨 적은 글 (원문 구간을 순서대로 이은 것). 보관함 검색에 씁니다.
   * 주민등록번호·전화번호 같은 개인 식별 정보는 보관함에 저장하기 직전에
   * 브라우저에서 가립니다 (shared/pii.ts).
   */
  full_text: string;
  /**
   * 원문 구간 목록. 결과 화면의 원본·풀이 연결과,
   * 워드 내보내기에서 구간 아래에 설명을 붙일 때 씁니다.
   */
  passages: Passage[];
  tasks: Task[];
  terms: Term[];
  warnings: Warning[];
  /** 공식 기관·전문가 확인 안내를 띄울지 */
  needs_expert: boolean;
  /** "이 서비스는 계약서·공문 분석에 특화되어 있어요" 안내를 띄울지 */
  specialization_hint: boolean;
}

// ── 문서에 질문하기 · 회신 초안 ─────────────────────────

/** 답의 근거. 원문 구간 id와 그 구간에서 그대로 옮긴 구절 */
export interface Citation {
  passage_id: string;
  quote: string;
}

/** 문서에 한 질문의 답 */
export interface QuestionAnswer {
  /** 문서에서 답을 찾았는지. false면 "문서에 적혀 있지 않아요"와 함께 이유를 답합니다 */
  found: boolean;
  answer: string;
  /** 원문과 대조해 확인된 근거만 남깁니다 */
  citations: Citation[];
  /** 이어서 물어볼 만한 질문 (0~3개) */
  follow_ups: string[];
}

/** 회신·전달 글을 받을 사람 */
export type ReplyAudience = 'professor' | 'colleague' | 'student' | 'external';
/** 회신·전달 글의 형식 */
export type ReplyFormat = 'email' | 'message' | 'official';

export interface ReplyDraft {
  /** 제목. 문자 형식이면 빈 문자열 */
  subject: string;
  body: string;
}
