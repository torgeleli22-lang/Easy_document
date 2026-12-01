import { gunzipSync, gzipSync } from 'node:zlib';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import type { AnalysisResult, QuestionAnswer, ReplyDraft } from '../../../shared/schemas/result';
import { AnalysisError, type ErrorCode } from './errors';

/**
 * 분석 작업 기록 (DynamoDB).
 *
 * API Gateway는 응답을 30초 정도까지만 기다리는데 사진 분석은 1~2분 걸립니다.
 * 그래서 접수할 때 작업을 만들어 id를 돌려주고, 작업자가 끝나면 결과를 적어 두며,
 * 화면은 그 id로 결과를 찾아갑니다. 기록은 1시간 뒤 DynamoDB TTL이 자동으로 지웁니다.
 */

export type JobStatus = 'queued' | 'running' | 'done' | 'failed';

/** 작업 기록 보관 시간 */
export const JOB_TTL_SECONDS = 60 * 60;
/**
 * 이 시간이 지나도록 끝나지 않은 작업은 실패로 봅니다.
 * 작업자 제한 시간(5분)에 비동기 호출이 시작되기까지 기다리는 시간을 더해 넉넉히 잡습니다.
 */
export const STALE_AFTER_MS = 8 * 60 * 1000;
/** 하루 분석 횟수 기록은 이틀 뒤 지웁니다 (날짜가 바뀐 뒤에도 하루는 남겨 확인용으로) */
const COUNTER_TTL_SECONDS = 2 * 24 * 60 * 60;

export interface JobRecord {
  id: string;
  status: JobStatus;
  createdAt: number;
  updatedAt: number;
  /** gzip으로 줄인 결과 JSON. DynamoDB 항목 한도(400KB)를 넉넉히 피하려고 압축합니다 */
  result?: Uint8Array;
  /** 결과 종류. 없으면 분석 결과입니다 (질문·회신 기능 전에 만든 기록) */
  resultType?: ResultType;
  error?: { code: ErrorCode; message: string };
}

export type ResultType = 'analysis' | 'answer' | 'draft';

/** 작업이 끝났을 때 적는 내용 */
export type JobOutcome =
  | { result: AnalysisResult }
  | { answer: QuestionAnswer }
  | { draft: ReplyDraft }
  | { error: { code: ErrorCode; message: string } };

/** 화면에 돌려주는 모양 */
export interface JobView {
  status: JobStatus;
  result?: AnalysisResult;
  answer?: QuestionAnswer;
  draft?: ReplyDraft;
  error?: { code: string; message: string };
}

// ── 순수 로직 (테스트 대상) ─────────────────────────────

export function encodeResult(result: AnalysisResult): Uint8Array {
  // full_text는 원문 구간을 이은 것이라 저장하지 않고 꺼낼 때 다시 만듭니다.
  const { full_text: _omit, ...rest } = result;
  return gzipSync(Buffer.from(JSON.stringify(rest), 'utf8'));
}

/** 질문 답·회신 초안은 그대로 압축합니다 */
export const encodeJson = (value: unknown): Uint8Array => gzipSync(Buffer.from(JSON.stringify(value), 'utf8'));
const decodeJson = <T>(data: Uint8Array): T => JSON.parse(gunzipSync(data).toString('utf8')) as T;

export function decodeResult(data: Uint8Array): AnalysisResult {
  const parsed = JSON.parse(gunzipSync(data).toString('utf8')) as Omit<AnalysisResult, 'full_text'>;
  const full_text = [...parsed.passages]
    .sort((a, b) => a.order - b.order)
    .map((passage) => passage.text)
    .join('\n\n');
  return { ...parsed, full_text };
}

/** 저장된 작업을 화면용으로 바꿉니다. 너무 오래 멈춘 작업은 실패로 보여줍니다 */
export function toView(job: JobRecord, now: number): JobView {
  if ((job.status === 'queued' || job.status === 'running') && now - job.updatedAt > STALE_AFTER_MS) {
    return {
      status: 'failed',
      error: { code: 'timeout', message: '점검이 너무 오래 걸려 멈췄어요. 다시 시도해 주세요.' },
    };
  }
  if (job.status === 'done' && job.result) {
    if (job.resultType === 'answer') return { status: 'done', answer: decodeJson<QuestionAnswer>(job.result) };
    if (job.resultType === 'draft') return { status: 'done', draft: decodeJson<ReplyDraft>(job.result) };
    return { status: 'done', result: decodeResult(job.result) };
  }
  if (job.status === 'failed') {
    return {
      status: 'failed',
      error: job.error ?? { code: 'internal', message: '점검 중 문제가 생겼어요. 다시 시도해 주세요.' },
    };
  }
  return { status: job.status === 'done' ? 'failed' : job.status };
}

/** 한국 시간 기준 날짜. 하루 분석 횟수를 세는 단위입니다 */
export function seoulDate(now: number): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date(now));
}

// ── 저장소 ─────────────────────────────────────────────

let documentClient: DynamoDBDocumentClient | null = null;
function db(): DynamoDBDocumentClient {
  documentClient ??= DynamoDBDocumentClient.from(new DynamoDBClient({}), {
    marshallOptions: { removeUndefinedValues: true },
  });
  return documentClient;
}

const jobKey = (id: string) => ({ PK: `JOB#${id}`, SK: 'JOB' });
const ttlFrom = (now: number, seconds: number) => Math.floor(now / 1000) + seconds;

/**
 * 오늘 횟수를 하나 올립니다. 상한에 닿으면 올리지 않고 거절합니다.
 * 요청 수 제한이 "순간"을 막는다면, 이건 "하루 총량"을 막아 요금 폭탄을 차단합니다.
 * 분석(analyses)과 질문·회신(questions)은 비용이 달라 따로 셉니다.
 */
export async function reserveDailySlot(
  table: string,
  limit: number,
  now: number,
  counter: 'analyses' | 'questions' = 'analyses',
): Promise<void> {
  if (limit <= 0) return;
  try {
    await db().send(
      new UpdateCommand({
        TableName: table,
        Key: { PK: `COUNTER#${counter}#${seoulDate(now)}`, SK: 'COUNTER' },
        UpdateExpression: 'ADD #count :one SET #ttl = if_not_exists(#ttl, :ttl)',
        ConditionExpression: 'attribute_not_exists(#count) OR #count < :limit',
        ExpressionAttributeNames: { '#count': 'count', '#ttl': 'ttl' },
        ExpressionAttributeValues: { ':one': 1, ':limit': limit, ':ttl': ttlFrom(now, COUNTER_TTL_SECONDS) },
      }),
    );
  } catch (error) {
    if (error instanceof Error && error.name === 'ConditionalCheckFailedException') {
      throw new AnalysisError(
        'daily_limit',
        counter === 'questions'
          ? '오늘 질문할 수 있는 횟수를 모두 썼어요. 내일 다시 이용해 주세요.'
          : '오늘 점검할 수 있는 횟수를 모두 썼어요. 내일 다시 이용해 주세요.',
      );
    }
    throw error;
  }
}

export async function createJob(table: string, id: string, now: number): Promise<void> {
  await db().send(
    new PutCommand({
      TableName: table,
      Item: { ...jobKey(id), status: 'queued', createdAt: now, updatedAt: now, ttl: ttlFrom(now, JOB_TTL_SECONDS) },
      ConditionExpression: 'attribute_not_exists(PK)',
    }),
  );
}

/**
 * 작업자가 작업을 맡습니다. 대기 중인 작업만 맡을 수 있어서,
 * 같은 메시지가 두 번 와도 분석(=AI 요금)은 한 번만 일어납니다.
 */
export async function claimJob(table: string, id: string, now: number): Promise<boolean> {
  try {
    await db().send(
      new UpdateCommand({
        TableName: table,
        Key: jobKey(id),
        UpdateExpression: 'SET #status = :running, updatedAt = :now',
        ConditionExpression: '#status = :queued',
        ExpressionAttributeNames: { '#status': 'status' },
        ExpressionAttributeValues: { ':running': 'running', ':queued': 'queued', ':now': now },
      }),
    );
    return true;
  } catch (error) {
    if (error instanceof Error && error.name === 'ConditionalCheckFailedException') return false;
    throw error;
  }
}

export async function finishJob(table: string, id: string, now: number, outcome: JobOutcome): Promise<void> {
  if ('error' in outcome) {
    await db().send(
      new UpdateCommand({
        TableName: table,
        Key: jobKey(id),
        UpdateExpression: 'SET #status = :status, updatedAt = :now, #error = :error',
        ExpressionAttributeNames: { '#status': 'status', '#error': 'error' },
        ExpressionAttributeValues: { ':status': 'failed', ':now': now, ':error': outcome.error },
      }),
    );
    return;
  }
  const [resultType, value]: [ResultType, Uint8Array] =
    'result' in outcome
      ? ['analysis', encodeResult(outcome.result)]
      : 'answer' in outcome
        ? ['answer', encodeJson(outcome.answer)]
        : ['draft', encodeJson(outcome.draft)];
  await db().send(
    new UpdateCommand({
      TableName: table,
      Key: jobKey(id),
      UpdateExpression: 'SET #status = :status, updatedAt = :now, #result = :value, resultType = :type',
      ExpressionAttributeNames: { '#status': 'status', '#result': 'result' },
      ExpressionAttributeValues: { ':status': 'done', ':now': now, ':value': value, ':type': resultType },
    }),
  );
}

export async function getJob(table: string, id: string): Promise<JobRecord | null> {
  const { Item } = await db().send(new GetCommand({ TableName: table, Key: jobKey(id) }));
  if (!Item) return null;
  return {
    id,
    status: Item.status as JobStatus,
    createdAt: Number(Item.createdAt),
    updatedAt: Number(Item.updatedAt),
    result: Item.result as Uint8Array | undefined,
    resultType: Item.resultType as ResultType | undefined,
    error: Item.error as JobRecord['error'],
  };
}
