import type { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import { AnalysisError } from './core/errors';

/**
 * API Gateway(REST) 요청·응답 도우미. 각 Lambda가 함께 씁니다.
 *
 * 브라우저 사전 요청(OPTIONS)과 API Gateway가 직접 내는 오류(요청 수 초과 등)의 CORS는
 * infra/template.yaml이 처리하고, Lambda 응답에는 허용된 출처를 그대로 돌려줍니다.
 */

export const env = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`환경 변수 ${name}이(가) 없습니다`);
  return value;
};

const allowedOrigins = (process.env.ALLOWED_ORIGINS ?? '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

function originOf(event: APIGatewayProxyEvent): string {
  const headers = event.headers ?? {};
  return headers.origin ?? headers.Origin ?? '';
}

export function json(event: APIGatewayProxyEvent, statusCode: number, body: unknown): APIGatewayProxyResult {
  const origin = originOf(event);
  return {
    statusCode,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...(allowedOrigins.includes(origin) ? { 'access-control-allow-origin': origin, vary: 'Origin' } : {}),
    },
    body: JSON.stringify(body),
  };
}

export function parseBody(event: APIGatewayProxyEvent): Record<string, unknown> {
  const raw = event.isBase64Encoded ? Buffer.from(event.body ?? '', 'base64').toString('utf8') : (event.body ?? '');
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // 아래에서 같은 오류로 처리합니다.
  }
  throw new AnalysisError('bad_request', '요청 형식이 올바르지 않아요.');
}

/**
 * 공통 처리: 출처 확인과 오류 응답.
 * 출처 확인은 브라우저 밖에서는 속일 수 있어 완전한 차단이 아닙니다.
 * 요청 수 제한과 하루 분석 상한이 실제 방어선입니다.
 */
export async function handle(
  event: APIGatewayProxyEvent,
  work: () => Promise<{ status: number; body: unknown }>,
): Promise<APIGatewayProxyResult> {
  try {
    if (!allowedOrigins.includes(originOf(event))) {
      throw new AnalysisError('forbidden_origin', '허용되지 않은 곳에서 온 요청이에요.');
    }
    const { status, body } = await work();
    return json(event, status, body);
  } catch (error) {
    if (error instanceof AnalysisError) {
      return json(event, error.status, { error: { code: error.code, message: error.message } });
    }
    console.error('unexpected error', error instanceof Error ? { name: error.name, message: error.message } : error);
    return json(event, 500, {
      error: { code: 'internal', message: '서버에 문제가 생겼어요. 잠시 뒤에 다시 시도해 주세요.' },
    });
  }
}
