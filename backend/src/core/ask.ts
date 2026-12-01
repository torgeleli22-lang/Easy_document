import type { QuestionAnswer, ReplyDraft } from '../../../shared/schemas/result';
import { isRefusal, toAnalysisError, type ModelConfig } from './analyze';
import {
  ANSWER_SYSTEM_PROMPT,
  ANSWER_TOOL,
  ANSWER_TOOL_NAME,
  DRAFT_SYSTEM_PROMPT,
  DRAFT_TOOL,
  DRAFT_TOOL_NAME,
  draftInstructions,
} from './askPrompt';
import { converse, type ClaudeReply, type ClaudeRequest } from './bedrock';
import { AnalysisError } from './errors';
import type { QuestionRequest, ReplyRequest } from './requests';
import { normalize } from './verify';

/**
 * 문서에 질문하기 · 회신 초안.
 *
 * 서버는 문서를 저장하지 않으므로, 화면이 분석 결과의 원문 구간을 함께 보냅니다.
 * 둘 다 출력이 짧아(질문 답 2~5문장, 초안 한 통) 분석보다 훨씬 싸고 빠릅니다.
 */

/** 답·초안 출력 상한. 짧게 답하도록 프롬프트에서 묶고, 상한은 여유 있게 둡니다 */
const ANSWER_MAX_TOKENS = 2000;
const DRAFT_MAX_TOKENS = 2500;
const MAX_FOLLOW_UPS = 3;

async function call(config: ModelConfig, request: ClaudeRequest): Promise<ClaudeReply> {
  try {
    const reply = await converse(config.region, config.model, request);
    console.info('bedrock usage', { model: config.model, tool: request.tool?.name, stopReason: reply.stopReason, usage: reply.usage });
    if (isRefusal(reply)) throw new AnalysisError('refused', '이 요청에는 답해 드릴 수 없어요.');
    return reply;
  } catch (error) {
    throw toAnalysisError(error);
  }
}

function toolInput(reply: ClaudeReply, name: string): Record<string, unknown> {
  const input = reply.toolUses.find((item) => item.name === name)?.input;
  if (typeof input !== 'object' || input === null) {
    console.error('no tool call', { tool: name, stopReason: reply.stopReason });
    throw new AnalysisError('invalid_output', '답을 만들지 못했어요. 다시 시도해 주세요.');
  }
  return input as Record<string, unknown>;
}

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

/** 근거를 확인하지 못했을 때 AI 글 대신 보여줄 말 */
export const NOT_FOUND_ANSWER = '고른 문서에서 근거를 확인하지 못했어요.';
/** AI 글에 원문에 없는 숫자가 섞였을 때 대신 보여줄 말 (원문 구간은 그대로 보여줌) */
export const ORIGINAL_ONLY_ANSWER = '관련된 원문을 찾았어요. 아래 원문을 그대로 확인해 주세요.';

/** 글 속의 숫자 (쉼표는 뺌). "2026년 12월 10일"과 "2026. 12. 10."은 같은 숫자 묶음이 됩니다 */
function numbersIn(text: string): string[] {
  return (text.match(/\d+(?:[.,]\d+)*/g) ?? []).map((token) => token.replace(/,/g, '').replace(/\.$/, ''));
}

/**
 * AI가 쓴 답에 문서에 없는 숫자(금액·날짜·기간)가 섞였는지. 질문에 사용자가 적은 숫자는 괜찮습니다.
 * 문서 원본을 바꾸어 전하는 것을 막는 마지막 안전장치입니다.
 */
export function hasUngroundedNumbers(answer: string, sources: string[], question: string): boolean {
  const allowed = new Set([...sources.flatMap(numbersIn), ...numbersIn(question)]);
  return numbersIn(answer).some((number) => !allowed.has(number));
}

/**
 * 모델이 낸 답을 검사합니다.
 * - 근거 구절이 정말 원문에 있는지 확인하고, 가리킨 구간이 틀렸으면 실제 구간으로 고치고, 없으면 뺍니다.
 * - 찾았다면서 확인된 근거가 하나도 없으면 "찾지 못함"으로 바꿉니다 (문서에 있는 내용만 보여준다는 원칙).
 * - 답 글에 문서에 없는 숫자가 섞이면 AI 글을 버리고 원문만 보여줍니다.
 */
export function normalizeAnswer(
  raw: Record<string, unknown>,
  passages: { id: string; text: string }[],
  question = '',
): QuestionAnswer {
  const answer = text(raw.answer);
  if (!answer) throw new AnalysisError('invalid_output', '답을 만들지 못했어요. 다시 시도해 주세요.');
  const index = passages.map((passage) => ({ id: passage.id, text: normalize(passage.text) }));
  const seen = new Set<string>();
  const citations = (Array.isArray(raw.citations) ? raw.citations : [])
    .map((item) => {
      const quote = text((item as Record<string, unknown>)?.quote);
      const claimed = text((item as Record<string, unknown>)?.passage_id);
      const needle = normalize(quote);
      if (!needle) return null;
      const found =
        index.find((passage) => passage.id === claimed && passage.text.includes(needle)) ??
        index.find((passage) => passage.text.includes(needle));
      return found ? { passage_id: found.id, quote } : null;
    })
    .filter((item): item is { passage_id: string; quote: string } => {
      if (!item || seen.has(item.passage_id)) return false;
      seen.add(item.passage_id);
      return true;
    });
  const followUps = (Array.isArray(raw.follow_ups) ? raw.follow_ups : []).map(text).filter(Boolean).slice(0, MAX_FOLLOW_UPS);

  if (raw.found === false || citations.length === 0) {
    if (raw.found !== false) console.warn('answer without verified citation');
    return { found: false, answer: raw.found === false ? answer : NOT_FOUND_ANSWER, citations: [], follow_ups: followUps };
  }
  if (hasUngroundedNumbers(answer, passages.map((passage) => passage.text), question)) {
    console.warn('answer had numbers not in the documents; showing originals only');
    return { found: true, answer: ORIGINAL_ONLY_ANSWER, citations, follow_ups: followUps };
  }
  return { found: true, answer, citations, follow_ups: followUps };
}

export async function answerQuestion(request: QuestionRequest, config: ModelConfig): Promise<QuestionAnswer> {
  // 여러 문서면 문서마다 묶고 제목을 붙입니다. 구간 id(d2-p5)의 앞부분이 문서 id입니다.
  const titles = new Map(request.documents.map((doc) => [doc.id, doc.title]));
  const groups = new Map<string, string[]>();
  for (const passage of request.passages) {
    const docId = passage.id.includes('-') ? passage.id.split('-')[0] : '';
    groups.set(docId, [...(groups.get(docId) ?? []), `[${passage.id}] ${passage.text}`]);
  }
  const document = [...groups.entries()]
    .map(([docId, lines]) =>
      docId ? `<document id="${docId}" title="${titles.get(docId) ?? docId}">\n${lines.join('\n\n')}\n</document>` : lines.join('\n\n'),
    )
    .join('\n\n');
  const tables = request.tables.length
    ? `\n\n<organized_tables>\n분석할 때 문서의 표를 그림으로 확인해 다시 정리한 것입니다. 꺼낸 글에서 표 값이 흩어져 보이면 이 표를 기준으로 판단하세요. 근거 구절은 위 원문 구간에서 옮기세요.\n${request.tables
        .map((table) => `## ${table.title}\n${[table.columns, ...table.rows].map((row) => row.join(' | ')).join('\n')}${table.note ? `\n(${table.note})` : ''}`)
        .join('\n\n')}\n</organized_tables>`
    : '';
  const history = request.history.length
    ? `\n\n<previous_turns>\n${request.history.map((turn) => `질문: ${turn.question}\n답: ${turn.answer}`).join('\n\n')}\n</previous_turns>`
    : '';

  const reply = await call(config, {
    maxTokens: ANSWER_MAX_TOKENS,
    system: ANSWER_SYSTEM_PROMPT,
    tool: ANSWER_TOOL,
    content: `${request.documents.length > 1 ? `고른 문서 ${request.documents.length}개` : `문서 종류: ${request.docType || '알 수 없음'}`}\n\n<documents>\n${document}\n</documents>${tables}${history}\n\n<question>\n${request.question}\n</question>`,
  });
  return normalizeAnswer(toolInput(reply, ANSWER_TOOL_NAME), request.passages, request.question);
}

export async function draftReply(request: ReplyRequest, config: ModelConfig): Promise<ReplyDraft> {
  const tasks = request.tasks.length
    ? request.tasks.map((task) => `- ${task.action}${task.deadline ? ` (기한: ${task.deadline})` : ''}`).join('\n')
    : '- 없음';
  const reply = await call(config, {
    maxTokens: DRAFT_MAX_TOKENS,
    system: DRAFT_SYSTEM_PROMPT,
    tool: DRAFT_TOOL,
    content: `${draftInstructions(request.audience, request.format)}

<document_info>
문서 종류: ${request.docType || '알 수 없음'}
요약: ${request.summary}
핵심:
${request.keyPoints.map((point) => `- ${point}`).join('\n') || '- 없음'}
해야 할 일과 기한:
${tasks}
</document_info>${request.note ? `\n\n<user_request>\n${request.note}\n</user_request>` : ''}`,
  });
  const input = toolInput(reply, DRAFT_TOOL_NAME);
  const body = text(input.body);
  if (!body) throw new AnalysisError('invalid_output', '초안을 만들지 못했어요. 다시 시도해 주세요.');
  return { subject: request.format === 'message' ? '' : text(input.subject), body };
}
