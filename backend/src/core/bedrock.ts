import {
  BedrockRuntimeClient,
  ConverseCommand,
  type ContentBlock,
  type ToolInputSchema,
} from '@aws-sdk/client-bedrock-runtime';
import type Anthropic from '@anthropic-ai/sdk';

/**
 * Bedrock 호출 (bedrock-runtime Converse API).
 *
 * Python으로 쓰면 아래와 같은 모양입니다. 같은 설정을 Node용 AWS SDK로 옮겼습니다.
 *
 *   bedrock = boto3.client("bedrock-runtime", region_name=BEDROCK_REGION,
 *                          config=Config(read_timeout=180, retries={"max_attempts": 2}))
 *   response = bedrock.converse(modelId=MODEL_ID, messages=[...], inferenceConfig={"maxTokens": ...})
 *
 * - Converse는 모델 회사와 상관없이 요청·응답 모양이 같습니다. 그래서 프롬프트·도구 정의는
 *   Claude(Messages API) 모양으로 두고, 여기서만 Converse 모양으로 바꿉니다.
 * - 자격 증명: Lambda 실행 역할의 임시 자격 증명을 SDK가 알아서 읽습니다. 키를 코드에 두지 않습니다.
 * - 필요한 권한: bedrock:InvokeModel (Converse도 이 권한으로 검사합니다)
 * - 클라이언트는 처음 한 번만 만들고 재사용합니다(Lambda가 따뜻할 때 연결을 다시 맺지 않게).
 */

/**
 * Bedrock 리전과 모델은 코드에 고정합니다. 환경 변수로 바꾸지 않습니다.
 * (예전 값이 함수 설정에 남아 다른 모델을 부르는 실수를 막기 위해)
 * `us.`는 미국 리전들에 나눠 처리하는 추론 프로필이라 리전도 미국(us-east-1)이어야 합니다.
 */
export const BEDROCK_REGION = 'us-east-1';
export const MODEL_ID = 'us.anthropic.claude-sonnet-5-5';

const READ_TIMEOUT_MS = 180_000;
/** boto3 기본(legacy) 재시도 방식의 max_attempts=2는 "재시도 2번"이라 처음 시도를 더해 총 3번입니다 */
const MAX_ATTEMPTS = 3;

const clients = new Map<string, BedrockRuntimeClient>();

export function bedrock(region: string): BedrockRuntimeClient {
  let client = clients.get(region);
  if (!client) {
    client = new BedrockRuntimeClient({
      region,
      maxAttempts: MAX_ATTEMPTS,
      requestHandler: { requestTimeout: READ_TIMEOUT_MS },
    });
    clients.set(region, client);
  }
  return client;
}

export interface ClaudeRequest {
  maxTokens: number;
  system?: string;
  /** 결과를 받을 도구. 있으면 모델이 이 도구를 불러 결과를 넘깁니다 */
  tool?: Anthropic.Tool;
  /** 사용자 메시지 한 개의 내용 (글·사진) */
  content: Anthropic.ContentBlockParam[] | string;
}

export interface ClaudeReply {
  /** end_turn, tool_use, max_tokens, content_filtered 등 */
  stopReason: string;
  text: string;
  toolUses: { name: string; input: unknown }[];
  usage: { inputTokens?: number; outputTokens?: number } | undefined;
}

/** Claude 모양의 내용 블록 → Converse 모양 */
function toConverseContent(content: ClaudeRequest['content']): ContentBlock[] {
  if (typeof content === 'string') return [{ text: content }];
  return content.map((block): ContentBlock => {
    if (block.type === 'text') return { text: block.text };
    if (block.type === 'image' && block.source.type === 'base64') {
      const format = block.source.media_type.replace('image/', '') as 'jpeg' | 'png' | 'webp' | 'gif';
      return { image: { format, source: { bytes: Buffer.from(block.source.data, 'base64') } } };
    }
    throw new Error(`Converse로 보낼 수 없는 내용입니다: ${block.type}`);
  });
}

export async function converse(region: string, modelId: string, request: ClaudeRequest): Promise<ClaudeReply> {
  const response = await bedrock(region).send(
    new ConverseCommand({
      modelId,
      system: request.system ? [{ text: request.system }] : undefined,
      messages: [{ role: 'user', content: toConverseContent(request.content) }],
      inferenceConfig: { maxTokens: request.maxTokens },
      toolConfig: request.tool
        ? {
            tools: [
              {
                toolSpec: {
                  name: request.tool.name,
                  description: request.tool.description,
                  inputSchema: { json: request.tool.input_schema } as ToolInputSchema,
                },
              },
            ],
            // 생각(thinking)이 켜진 모델은 도구 강제 호출을 받지 않아서 auto로 두고 프롬프트로 지시합니다.
            toolChoice: { auto: {} },
          }
        : undefined,
    }),
  );

  // 답 꺼내기: 글 조각은 이어 붙이고, 도구 호출은 따로 모읍니다.
  const content = response.output?.message?.content ?? [];
  return {
    stopReason: response.stopReason ?? 'unknown',
    text: content.map((block) => block.text ?? '').join(''),
    toolUses: content.flatMap((block) =>
      block.toolUse ? [{ name: block.toolUse.name ?? '', input: block.toolUse.input }] : [],
    ),
    usage: response.usage,
  };
}
