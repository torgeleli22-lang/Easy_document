import type Anthropic from '@anthropic-ai/sdk';
import type { AnalysisResult, Passage } from '../../../shared/schemas/result';
import { converse, type ClaudeReply } from './bedrock';
import { AnalysisError } from './errors';
import { splitIntoPassages } from './passages';
import {
  IMAGE_MODE_INSTRUCTIONS,
  IMAGE_MODE_TOOL,
  PDF_MODE_INSTRUCTIONS,
  SUBMIT_TOOL_NAME,
  SYSTEM_PROMPT,
  TEXT_MODE_INSTRUCTIONS,
  TEXT_MODE_TOOL,
} from './prompt';
import { attachPassageNotes, fullTextOf, normalizeResult, normalizeTranscribedPassages } from './validate';
import { verifyEvidence } from './verify';

/**
 * 분석 로직. Lambda 핸들러와 떼어두어서, 나중에 스트리밍이나 다른 실행 환경으로
 * 옮겨도 이 파일은 그대로 쓸 수 있게 했습니다.
 */

export interface ImagePart {
  mediaType: 'image/jpeg' | 'image/png' | 'image/webp';
  /** base64 */
  data: string;
}

export type AnalyzeRequest = (
  | { kind: 'text'; text: string }
  | { kind: 'images'; images: ImagePart[] }
  /** PDF: 글(원문) + 표가 있는 쪽 그림(참고용). pages는 그림마다 몇 쪽인지 */
  | { kind: 'pdf'; text: string; images: ImagePart[]; pages: number[] }
) & {
  /** 사용자가 "이 문서는 ○○예요"라고 골라준 종류. 있으면 그 종류로 보고 점검합니다 */
  docTypeHint?: string;
};

export interface ModelConfig {
  /** 기본 모델 ID 또는 추론 프로필 ID. 예: us.anthropic.claude-sonnet-5-5 */
  model: string;
  /** 기본 모델이 정책상 답을 거절했을 때 한 번 더 시도할 모델 */
  fallbackModel: string | null;
  /** Bedrock을 부를 리전. 예: us-east-1 */
  region: string;
}

/**
 * 사진으로 읽은 결과는 글자를 잘못 읽었을 수 있어서 신뢰도를 이 값 아래로 묶습니다.
 * 숫자 교차 검증이 붙으면 다시 조정합니다.
 */
const IMAGE_CONFIDENCE_CAP = 0.85;

/**
 * 한 번에 받는 출력 길이 상한. 응답을 한꺼번에 받으므로(스트리밍 아님) 읽기 제한 시간(180초) 안에
 * 끝날 만큼으로 잡습니다. 사진 10장을 옮겨 적어도 이 안에 들어갑니다.
 */
const MAX_OUTPUT_TOKENS = 16000;

/** 기한 계산의 기준이 되는 오늘 날짜 (한국 시간) */
function todayInSeoul(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());
}

function buildUserContent(
  request: AnalyzeRequest,
  passages: Passage[],
): Anthropic.ContentBlockParam[] {
  const hintLine = request.docTypeHint ? `\n사용자가 알려준 문서 종류: "${request.docTypeHint}"` : '';
  const dateLine = `오늘 날짜: ${todayInSeoul()} (한국 시간)${hintLine}`;

  if (request.kind === 'text') {
    const body = passages.map((passage) => `[${passage.id}] ${passage.text}`).join('\n\n');
    return [
      {
        type: 'text',
        text: `${TEXT_MODE_INSTRUCTIONS}\n${dateLine}\n\n<document>\n${body}\n</document>`,
      },
    ];
  }

  const image = (part: ImagePart): Anthropic.ImageBlockParam => ({
    type: 'image',
    source: { type: 'base64', media_type: part.mediaType, data: part.data },
  });

  if (request.kind === 'pdf') {
    const body = passages.map((passage) => `[${passage.id}] ${passage.text}`).join('\n\n');
    return [
      // 그림마다 몇 쪽인지 앞에 적어 둡니다.
      ...request.images.flatMap((part, index): Anthropic.ContentBlockParam[] => [
        { type: 'text', text: `[표가 있는 ${request.pages[index]}쪽 그림]` },
        image(part),
      ]),
      { type: 'text', text: `${PDF_MODE_INSTRUCTIONS}\n${dateLine}\n\n<document>\n${body}\n</document>` },
    ];
  }

  return [...request.images.map(image), { type: 'text', text: `${IMAGE_MODE_INSTRUCTIONS}\n${dateLine}` }];
}

async function callModel(
  config: ModelConfig,
  model: string,
  tool: Anthropic.Tool,
  content: Anthropic.ContentBlockParam[],
): Promise<ClaudeReply> {
  const reply = await converse(config.region, model, {
    maxTokens: MAX_OUTPUT_TOKENS,
    system: SYSTEM_PROMPT,
    tool,
    content,
  });
  console.info('bedrock usage', { model, stopReason: reply.stopReason, usage: reply.usage });
  return reply;
}

/** 모델이 정책상 답을 거절한 경우 (Converse는 content_filtered, 모델에 따라 refusal) */
export function isRefusal(reply: ClaudeReply): boolean {
  return reply.stopReason === 'refusal' || reply.stopReason === 'content_filtered';
}

/** Bedrock(AWS SDK) 오류 이름 → 화면에 보여줄 말 */
const BUSY_ERRORS = new Set(['ThrottlingException', 'ServiceQuotaExceededException', 'ServiceUnavailableException']);

async function callWithFallback(
  config: ModelConfig,
  tool: Anthropic.Tool,
  content: Anthropic.ContentBlockParam[],
): Promise<ClaudeReply> {
  try {
    const message = await callModel(config, config.model, tool, content);
    if (!isRefusal(message) || !config.fallbackModel) return message;
    console.warn('model refused, retrying with fallback', { model: config.model, stopReason: message.stopReason });
    return await callModel(config, config.fallbackModel, tool, content);
  } catch (error) {
    throw toAnalysisError(error);
  }
}

/** Bedrock 호출 오류를 화면에 보여줄 오류로 바꿉니다 (분석·질문·회신 공통) */
export function toAnalysisError(error: unknown): unknown {
  if (error instanceof AnalysisError || !(error instanceof Error)) return error;
  // 권한(AccessDeniedException)·모델 ID(ValidationException) 문제도 여기 로그로 남습니다.
  console.error('bedrock error', { name: error.name, message: error.message });
  if (BUSY_ERRORS.has(error.name)) {
    return new AnalysisError('upstream', '지금 사용하는 분이 많아요. 잠시 뒤에 다시 시도해 주세요.');
  }
  return new AnalysisError('upstream', 'AI 연결에 문제가 생겼어요. 잠시 뒤에 다시 시도해 주세요.');
}

function toolInput(reply: ClaudeReply): unknown {
  if (isRefusal(reply)) {
    throw new AnalysisError('refused', '이 문서는 점검해 드릴 수 없어요.');
  }
  const call = reply.toolUses.find((item) => item.name === SUBMIT_TOOL_NAME);
  if (!call) {
    console.error('no tool call', { stopReason: reply.stopReason });
    throw new AnalysisError('invalid_output', '점검 결과를 만들지 못했어요. 다시 시도해 주세요.');
  }
  return call.input;
}

export async function analyzeDocument(
  request: AnalyzeRequest,
  config: ModelConfig,
): Promise<AnalysisResult> {
  // 글과 PDF는 서버가 원문을 먼저 확정합니다. 사진은 AI가 옮겨 적은 글이 원문이 됩니다.
  const hasText = request.kind === 'text' || request.kind === 'pdf';
  let passages = hasText ? splitIntoPassages(request.text) : [];
  if (hasText && passages.length === 0) {
    throw new AnalysisError('bad_request', '점검할 내용이 비어 있어요.');
  }

  const tool = hasText ? TEXT_MODE_TOOL : IMAGE_MODE_TOOL;
  // 방식별 비용·시간을 로그로 비교할 수 있게 입력 크기를 남깁니다 (bedrock usage 줄과 함께 봄).
  console.info('analysis input', {
    kind: request.kind,
    passages: passages.length,
    images: request.kind === 'text' ? 0 : request.images.length,
    textLength: hasText ? request.text.length : 0,
  });
  const message = await callWithFallback(config, tool, buildUserContent(request, passages));
  const raw = toolInput(message);

  if (request.kind === 'images') {
    const readable = (raw as { readable?: unknown }).readable;
    passages = normalizeTranscribedPassages(raw, request.images.length);
    if (readable === false || passages.length === 0) {
      const reason = (raw as { unreadable_reason?: unknown }).unreadable_reason;
      throw new AnalysisError(
        'unreadable',
        typeof reason === 'string' && reason.trim()
          ? `사진을 읽기 어려워요. ${reason.trim()} 다시 찍어 주세요.`
          : '사진을 읽기 어려워요. 밝은 곳에서 문서 전체가 보이게 다시 찍어 주세요.',
      );
    }
  }

  if (hasText) passages = attachPassageNotes(raw, passages);

  const { result, report } = verifyEvidence(normalizeResult(raw), passages);
  if (report.dropped > 0 || report.relinked > 0) {
    console.info('evidence check', report);
  }

  return {
    ...result,
    confidence:
      request.kind === 'images' ? Math.min(result.confidence, IMAGE_CONFIDENCE_CAP) : result.confidence,
    // 사용자가 이미 종류를 골랐으면 다시 묻지 않습니다.
    candidates: request.docTypeHint ? [] : result.candidates,
    passages,
    full_text: fullTextOf(passages),
  };
}
