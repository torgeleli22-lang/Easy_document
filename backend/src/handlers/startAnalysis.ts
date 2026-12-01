import { randomUUID } from 'node:crypto';
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import type { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import { AnalysisError } from '../core/errors';
import { createJob, finishJob, reserveDailySlot } from '../core/jobs';
import { isFollowUp, parseAnalyzeRequest } from '../core/requests';
import { env, handle, parseBody } from '../http';

/**
 * POST /analyses — 분석을 접수합니다. 문서에 질문하기와 회신 초안도 같은 길로 접수합니다
 * (새 경로·Lambda 없이 같은 접수·작업자·조회를 씀).
 *
 * 형식을 검사하고, 하루 분석 상한을 확인한 뒤, 작업을 만들고 작업자 Lambda를 비동기로 부릅니다.
 * 비동기 호출은 "맡겼다"는 답만 받고 바로 돌아오므로, 분석이 1~2분 걸려도 접수는 즉시 끝납니다.
 * 분석은 작업자(worker.ts)가 하고, 화면은 돌려받은 id로 결과를 조회합니다.
 */
const lambda = new LambdaClient({});

export async function handler(event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> {
  return handle(event, async () => {
    const request = parseAnalyzeRequest(parseBody(event));
    const table = env('TABLE_NAME');
    const now = Date.now();

    // 질문·회신은 짧은 출력이라 분석보다 훨씬 싸서 상한을 따로, 넉넉히 둡니다.
    if (isFollowUp(request)) {
      await reserveDailySlot(table, Number(process.env.DAILY_QUESTION_LIMIT ?? 300), now, 'questions');
    } else {
      await reserveDailySlot(table, Number(process.env.DAILY_ANALYSIS_LIMIT ?? 0), now);
    }

    const id = randomUUID();
    await createJob(table, id, now);
    try {
      await lambda.send(
        new InvokeCommand({
          FunctionName: env('WORKER_FUNCTION_NAME'),
          InvocationType: 'Event',
          Payload: Buffer.from(JSON.stringify({ jobId: id, request })),
        }),
      );
    } catch (error) {
      // 작업자를 부르지 못했으면 기다리게 두지 않고 바로 실패로 적습니다
      console.error('worker invoke failed', error instanceof Error ? error.name : error);
      const failure = {
        code: 'upstream' as const,
        message: '점검을 시작하지 못했어요. 잠시 뒤에 다시 시도해 주세요.',
      };
      await finishJob(table, id, Date.now(), { error: failure });
      throw new AnalysisError(failure.code, failure.message);
    }

    return { status: 202, body: { id, status: 'queued' } };
  });
}
