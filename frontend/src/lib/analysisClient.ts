import type {
  AnalysisResult,
  Category,
  DocTypeCandidate,
  QuestionAnswer,
  ReplyAudience,
  ReplyDraft,
  ReplyFormat,
  SummaryTable,
} from '@shared/schemas/result';

/**
 * 분석 클라이언트 인터페이스.
 *
 * 목업 구현(mockClient.ts)과 실제 서버 구현(httpClient.ts)이 있고,
 * client.ts가 설정에 따라 하나를 고릅니다.
 * 화면 쪽 코드는 어느 구현인지 알 필요가 없습니다.
 */

/** 진행 단계 — 기획서 FR-18의 "문서 유형 확인 중 → 분석 중 → 검증 중" */
export type Stage = 'uploading' | 'classifying' | 'analyzing' | 'verifying' | 'done';

export type AnalysisEvent =
  /** 진행 상태가 바뀜 */
  | { type: 'progress'; stage: Stage; message: string }
  /** 라우터(경량 모델)가 표시 라벨과 처리 카테고리를 판단함 */
  | { type: 'label'; docType: string; category: Category; confidence: number }
  /** 본 분석 스트리밍 조각 — 받는 즉시 화면에 이어붙임 */
  | { type: 'delta'; text: string }
  /** 검증까지 끝난 최종 구조화 결과 */
  | { type: 'result'; result: AnalysisResult }
  | { type: 'error'; message: string };

export type AnalysisInput =
  /** 사진 여러 장(한 문서를 순서대로 찍은 것) 또는 PDF 한 개 */
  { kind: 'files'; files: File[] } | { kind: 'text'; text: string };

export interface AnalyzeOptions {
  /** 사용자가 "이 문서는 ○○예요"라고 골라준 종류. 있으면 그 종류로 보고 점검합니다 */
  docTypeHint?: DocTypeCandidate;
}

export interface AnalysisClient {
  /**
   * 분석을 시작하고, 이벤트가 생길 때마다 onEvent를 호출합니다.
   * 완료되거나 취소되면 Promise가 끝납니다.
   */
  analyze(
    input: AnalysisInput,
    onEvent: (event: AnalysisEvent) => void,
    options?: AnalyzeOptions,
  ): Promise<void>;
  /** 사용자가 화면을 떠나거나 종료를 누르면 호출 */
  cancel(): void;
}

// ── 문서에 질문하기 · 회신 초안 ─────────────────────────

/** 질문할 때 함께 보내는 문서 정보. 결과 화면은 분석 결과에서, 보관함은 보관한 문서에서 만듭니다 */
export interface AskContext {
  docType: string;
  /**
   * 여러 문서에 묻는 경우 문서 id(d1, d2 …)와 제목. 이때 구간 id는 "d2-p5"처럼 문서 id로 시작합니다.
   * 문서 하나에 묻는 경우는 비웁니다.
   */
  documents: { id: string; title: string }[];
  /** 원문 구간 (답의 근거가 가리키는 id). 답 아래에 이 글을 그대로 보여줍니다 */
  passages: { id: string; text: string; order: number }[];
  tables: SummaryTable[];
  /** 처음에 보여줄 추천 질문 */
  suggestions: string[];
}

/** 주고받은 질문 하나 */
export interface QaTurn {
  question: string;
  answer: QuestionAnswer;
  /** 물어본 시각 (ISO) */
  askedAt: string;
}

export interface AskInput {
  context: AskContext;
  question: string;
  /** 같은 문서에 대해 앞서 주고받은 질문과 답 전부 */
  history: { question: string; answer: string }[];
}

/** 회신 초안에 쓰는 문서 정보. 결과 화면은 분석 결과에서, 보관함은 보관한 문서에서 만듭니다 */
export interface ReplySource {
  docType: string;
  summary: string;
  keyPoints: string[];
  tasks: { action: string; deadline: string | null }[];
}

export interface DraftInput {
  source: ReplySource;
  audience: ReplyAudience;
  format: ReplyFormat;
  /** 덧붙일 요청 (선택) */
  note: string;
}

/**
 * 분석이 끝난 뒤의 짧은 요청들. 서버는 문서를 저장하지 않으므로 화면이 결과를 함께 보냅니다.
 * 실패하면 화면에 그대로 보여줄 쉬운 말 메시지를 담은 Error를 던집니다.
 */
export interface FollowUpClient {
  ask(input: AskInput, signal: AbortSignal): Promise<QuestionAnswer>;
  draftReply(input: DraftInput, signal: AbortSignal): Promise<ReplyDraft>;
}
