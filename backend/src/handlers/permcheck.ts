import { AnthropicBedrock, AnthropicBedrockMantle } from '@anthropic-ai/bedrock-sdk';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';

/**
 * 권한 점검용 Lambda (배포용 아님).
 *
 * 학교 계정처럼 실행 역할을 직접 고칠 수 없을 때, 그 역할로 쉬운말에 필요한 동작을 실제로 한 번씩 해 보고
 * 항목별로 "OK" 또는 거절 사유를 돌려줍니다. 콘솔 안내서 4단계에서 쓰고, 확인이 끝나면 함수를 지웁니다.
 *
 * 환경 변수: UPLOAD_BUCKET, TABLE_NAME, WORKER_FUNCTION_NAME, MODEL_ID (작업자와 같은 값)
 *   LEGACY_MODEL_IDS (선택): 기존 방식(bedrock:InvokeModel)으로 시험할 모델 ID들, 쉼표로 구분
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
  const model = process.env.MODEL_ID ?? 'anthropic.claude-opus-5';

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

  // Bedrock: 아주 짧은 요청 하나 (비용 1원 미만)
  await check(results, `Bedrock (${model})`, () =>
    new AnthropicBedrockMantle({ awsRegion: process.env.BEDROCK_REGION || process.env.AWS_REGION }).messages.create({
      model,
      max_tokens: 64,
      messages: [{ role: 'user', content: '"OK"라고만 답해 주세요.' }],
    }),
  );

  // Bedrock 기존 방식(bedrock-runtime InvokeModel). Mantle 권한이 없는 역할도 이쪽은 허용될 수 있어 함께 봅니다.
  const legacyModels = (
    process.env.LEGACY_MODEL_IDS ?? 'global.anthropic.claude-opus-5,apac.anthropic.claude-opus-5,global.anthropic.claude-sonnet-5'
  )
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
  const legacy = new AnthropicBedrock({ awsRegion: process.env.BEDROCK_REGION || process.env.AWS_REGION });
  for (const id of legacyModels) {
    await check(results, `Bedrock 기존 방식 InvokeModel (${id})`, () =>
      legacy.messages.create({ model: id, max_tokens: 64, messages: [{ role: 'user', content: '"OK"라고만 답해 주세요.' }] }),
    );
  }

  console.log(JSON.stringify(results));
  return results;
}
