import { randomUUID } from 'node:crypto';
import { SQSClient, SendMessageCommand } from '@aws-sdk/client-sqs';
import type { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import { createJob, reserveDailySlot } from '../core/jobs';
import { parseAnalyzeRequest } from '../core/requests';
import { env, handle, parseBody } from '../http';

/**
 * POST /analyses — 분석을 접수합니다.
 *
 * 형식을 검사하고, 하루 분석 상한을 확인한 뒤, 작업을 만들어 대기열(SQS)에 넣습니다.
 * 분석은 작업자(worker.ts)가 하고, 화면은 돌려받은 id로 결과를 조회합니다.
 */
const sqs = new SQSClient({});

export async function handler(event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> {
  return handle(event, async () => {
    const request = parseAnalyzeRequest(parseBody(event));
    const table = env('TABLE_NAME');
    const now = Date.now();

    await reserveDailySlot(table, Number(process.env.DAILY_ANALYSIS_LIMIT ?? 0), now);

    const id = randomUUID();
    await createJob(table, id, now);
    await sqs.send(
      new SendMessageCommand({
        QueueUrl: env('QUEUE_URL'),
        MessageBody: JSON.stringify({ jobId: id, request }),
      }),
    );

    return { status: 202, body: { id, status: 'queued' } };
  });
}
