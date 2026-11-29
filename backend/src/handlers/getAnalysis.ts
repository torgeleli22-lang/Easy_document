import type { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import { AnalysisError } from '../core/errors';
import { getJob, toView } from '../core/jobs';
import { env, handle } from '../http';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * GET /analyses/{id} — 분석 상태와 결과를 돌려줍니다.
 * id는 추측할 수 없는 무작위 값이고, 기록은 1시간 뒤 지워집니다.
 */
export async function handler(event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> {
  return handle(event, async () => {
    const id = event.pathParameters?.id ?? '';
    if (!UUID.test(id)) throw new AnalysisError('bad_request', '요청 형식이 올바르지 않아요.');

    const job = await getJob(env('TABLE_NAME'), id);
    if (!job) {
      throw new AnalysisError('not_found', '점검 결과를 찾을 수 없어요. 시간이 지나 지워졌을 수 있어요.');
    }
    return { status: 200, body: toView(job, Date.now()) };
  });
}
