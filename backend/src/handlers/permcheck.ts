import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import { converse, DEFAULT_BEDROCK_REGION, DEFAULT_MODEL_ID } from '../core/bedrock';

/**
 * 권한 점검용 Lambda (배포용 아님).
 *
 * 학교 계정처럼 실행 역할을 직접 고칠 수 없을 때, 그 역할로 쉬운말에 필요한 동작을 실제로 한 번씩 해 보고
 * 항목별로 "OK" 또는 거절 사유를 돌려줍니다. 콘솔 안내서 4단계에서 쓰고, 확인이 끝나면 함수를 지웁니다.
 *
 * 환경 변수: UPLOAD_BUCKET, TABLE_NAME, WORKER_FUNCTION_NAME, MODEL_ID, BEDROCK_REGION (작업자와 같은 값)
 *   MODEL_CANDIDATES (선택): MODEL_ID 말고도 시험해 볼 모델 ID들, 쉼표로 구분
 */
type Result = Record<string, string>;

async function check(results: Result, name: string, action: () => Promise<unknown>) {
  try {
    await action();
    results[name] = 'OK';
  } catch (error) {
    const err = error as { name?: string; message?: string };
    results[name] = `거절 또는 오류 — ${err.name ?? 'Error'}: ${(err.message ?? String(error)).slice(0, 500)}`;
  }
}

export async function handler(): Promise<Result> {
  const results: Result = {};
  const bucket = process.env.UPLOAD_BUCKET ?? '';
  const table = process.env.TABLE_NAME ?? '';
  const worker = process.env.WORKER_FUNCTION_NAME ?? '';

  // S3: 브라우저 업로드 주소 서명(PutObject), 작업자의 읽기·지우기
  const s3 = new S3Client({});
  const key = `uploads/permcheck-${Date.now()}.txt`;
  await check(results, 's3:PutObject (uploads/)', () =>
    s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: 'permcheck' })),
  );
  await check(results, 's3:GetObject (uploads/)', () => s3.send(new GetObjectCommand({ Bucket: bucket, Key: key })));
  await check(results, 's3:DeleteObject (uploads/)', () =>
    s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key })),
  );

  // DynamoDB: 작업 기록·하루 횟수 (시험 항목은 5분 뒤 TTL로 사라짐)
  const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  const item = { PK: 'PERMCHECK', SK: 'PERMCHECK' };
  const ttl = Math.floor(Date.now() / 1000) + 300;
  await check(results, 'dynamodb:PutItem', () =>
    db.send(new PutCommand({ TableName: table, Item: { ...item, ttl } })),
  );
  await check(results, 'dynamodb:GetItem', () => db.send(new GetCommand({ TableName: table, Key: item })));
  await check(results, 'dynamodb:UpdateItem', () =>
    db.send(
      new UpdateCommand({
        TableName: table,
        Key: item,
        UpdateExpression: 'SET checkedAt = :now',
        ExpressionAttributeValues: { ':now': Date.now() },
      }),
    ),
  );

  // Lambda: 접수 Lambda가 작업자를 부를 권한. DryRun은 권한만 확인하고 실제로 실행하지 않습니다.
  await check(results, 'lambda:InvokeFunction (작업자)', () =>
    new LambdaClient({}).send(new InvokeCommand({ FunctionName: worker, InvocationType: 'DryRun' })),
  );

  // Bedrock: 작업자와 같은 코드(bedrock-runtime Converse)로 아주 짧은 요청. 모델마다 1원 미만
  const region = process.env.BEDROCK_REGION || DEFAULT_BEDROCK_REGION;
  const models = [process.env.MODEL_ID || DEFAULT_MODEL_ID, ...(process.env.MODEL_CANDIDATES ?? '').split(',')]
    .map((id) => id.trim())
    .filter((id, index, all) => id && all.indexOf(id) === index);
  for (const id of models) {
    await check(results, `bedrock Converse (${id}, ${region})`, async () => {
      const reply = await converse(region, id, { maxTokens: 64, content: '"OK"라고만 답해 주세요.' });
      return reply.text;
    });
  }

  console.log(JSON.stringify(results));
  return results;
}
