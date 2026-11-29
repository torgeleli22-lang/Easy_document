import {
  ExecuteStatementCommand,
  RDSDataClient,
  type ExecuteStatementCommandOutput,
  type Field,
  type SqlParameter,
} from '@aws-sdk/client-rds-data';
import { AnalysisError } from './errors';

/**
 * Aurora PostgreSQL 연결 (RDS Data API).
 *
 * Data API는 SQL을 HTTP로 보내므로 Lambda를 VPC 밖에 그대로 둘 수 있고, 연결 수를 관리할 필요가 없습니다.
 * DB 자격 증명은 Secrets Manager에 있고, Lambda 실행 역할에 그 비밀을 읽을 권한만 줍니다.
 *
 * Aurora Serverless v2는 쓰지 않으면 0 ACU로 일시정지했다가 첫 요청에 깨어납니다(약 15초).
 * 그동안 Data API는 DatabaseResumingException을 내므로 잠시 기다렸다 다시 시도합니다.
 */

/** 깨어나기를 기다리는 최대 시간. API Gateway가 약 29초만 기다리므로 그 안에서 끝냅니다 */
const RESUME_WAIT_MS = Number(process.env.DB_RESUME_WAIT_MS ?? 20000);
const RETRY_DELAY_MS = 2000;

const client = new RDSDataClient({});

const config = () => {
  const resourceArn = process.env.DB_CLUSTER_ARN;
  const secretArn = process.env.DB_SECRET_ARN;
  const database = process.env.DB_NAME;
  if (!resourceArn || !secretArn || !database) {
    throw new Error('환경 변수 DB_CLUSTER_ARN, DB_SECRET_ARN, DB_NAME이 필요합니다');
  }
  return { resourceArn, secretArn, database };
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export type ParamValue = string | number | boolean | null | { json: unknown } | { uuid: string };

/** 이름 붙은 값을 Data API 매개변수로 바꿉니다. 값은 SQL에 직접 이어 붙이지 않습니다(주입 방지) */
export function toParameters(values: Record<string, ParamValue>): SqlParameter[] {
  return Object.entries(values).map(([name, value]): SqlParameter => {
    if (value === null) return { name, value: { isNull: true } };
    if (typeof value === 'string') return { name, value: { stringValue: value } };
    if (typeof value === 'boolean') return { name, value: { booleanValue: value } };
    if (typeof value === 'number') {
      return Number.isInteger(value)
        ? { name, value: { longValue: value } }
        : { name, value: { doubleValue: value } };
    }
    if ('uuid' in value) return { name, value: { stringValue: value.uuid }, typeHint: 'UUID' };
    return { name, value: { stringValue: JSON.stringify(value.json) }, typeHint: 'JSON' };
  });
}

function fieldValue(field: Field): unknown {
  if (field.isNull) return null;
  if (field.stringValue !== undefined) return field.stringValue;
  if (field.longValue !== undefined) return field.longValue;
  if (field.doubleValue !== undefined) return field.doubleValue;
  if (field.booleanValue !== undefined) return field.booleanValue;
  if (field.blobValue !== undefined) return field.blobValue;
  return null;
}

/** 결과를 { 열 이름: 값 } 행 목록으로 바꿉니다 */
export function rowsOf(output: Pick<ExecuteStatementCommandOutput, 'records' | 'columnMetadata'>) {
  const names = (output.columnMetadata ?? []).map((column) => column.name ?? '');
  return (output.records ?? []).map((record) =>
    Object.fromEntries(record.map((field, index) => [names[index], fieldValue(field)])),
  ) as Record<string, unknown>[];
}

export async function query(sql: string, values: Record<string, ParamValue> = {}) {
  const deadline = Date.now() + RESUME_WAIT_MS;
  for (;;) {
    try {
      const output = await client.send(
        new ExecuteStatementCommand({
          ...config(),
          sql,
          parameters: toParameters(values),
          includeResultMetadata: true,
        }),
      );
      return { rows: rowsOf(output), updated: output.numberOfRecordsUpdated ?? 0 };
    } catch (error) {
      const resuming = error instanceof Error && error.name === 'DatabaseResumingException';
      if (resuming && Date.now() + RETRY_DELAY_MS < deadline) {
        await sleep(RETRY_DELAY_MS);
        continue;
      }
      if (resuming) {
        throw new AnalysisError('waking', '서버를 깨우고 있어요. 잠시 뒤에 다시 시도해 주세요.');
      }
      throw error;
    }
  }
}
