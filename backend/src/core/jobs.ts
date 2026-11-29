import type { AnalysisResult } from '../../../shared/schemas/result';
import { query } from './db';
import { AnalysisError, type ErrorCode } from './errors';

/**
 * 분석 작업 기록 (Aurora PostgreSQL, 표 이름은 db/schema.sql).
 *
 * API Gateway는 응답을 30초 정도까지만 기다리는데 사진 분석은 1~2분 걸립니다.
 * 그래서 접수할 때 작업을 만들어 id를 돌려주고, 작업자가 끝나면 결과를 적어 두며,
 * 화면은 그 id로 결과를 찾아갑니다. 기록은 1시간만 보이고, 새 작업을 받을 때 지난 것을 지웁니다.
 */

export type JobStatus = 'queued' | 'running' | 'done' | 'failed';

/**
 * 이 시간이 지나도록 끝나지 않은 작업은 실패로 봅니다.
 * 작업자 제한 시간(5분)에 대기열에서 기다리는 시간을 더해 넉넉히 잡습니다.
 */
export const STALE_AFTER_MS = 8 * 60 * 1000;

export interface JobRecord {
  status: JobStatus;
  /** 마지막으로 상태가 바뀐 뒤 지난 시간 */
  ageMs: number;
  result: AnalysisResult | null;
  error: { code: string; message: string } | null;
}

/** 화면에 돌려주는 모양 */
export interface JobView {
  status: JobStatus;
  result?: AnalysisResult;
  error?: { code: string; message: string };
}

// ── 순수 로직 (테스트 대상) ─────────────────────────────

/** full_text는 원문 구간을 이은 것이라 저장하지 않고, 꺼낼 때 다시 만듭니다 */
export function withoutFullText(result: AnalysisResult): Omit<AnalysisResult, 'full_text'> {
  const { full_text: _omit, ...rest } = result;
  return rest;
}

export function withFullText(stored: Omit<AnalysisResult, 'full_text'>): AnalysisResult {
  const full_text = [...stored.passages]
    .sort((a, b) => a.order - b.order)
    .map((passage) => passage.text)
    .join('\n\n');
  return { ...stored, full_text };
}

/** 저장된 작업을 화면용으로 바꿉니다. 너무 오래 멈춘 작업은 실패로 보여줍니다 */
export function toView(job: JobRecord): JobView {
  if ((job.status === 'queued' || job.status === 'running') && job.ageMs > STALE_AFTER_MS) {
    return {
      status: 'failed',
      error: { code: 'timeout', message: '점검이 너무 오래 걸려 멈췄어요. 다시 시도해 주세요.' },
    };
  }
  if (job.status === 'done' && job.result) return { status: 'done', result: job.result };
  if (job.status === 'failed') {
    return {
      status: 'failed',
      error: job.error ?? { code: 'internal', message: '점검 중 문제가 생겼어요. 다시 시도해 주세요.' },
    };
  }
  return { status: job.status === 'done' ? 'failed' : job.status };
}

/** jsonb 열은 Data API에서 글자로 옵니다 */
function parseJson<T>(value: unknown): T | null {
  if (value === null || value === undefined) return null;
  return (typeof value === 'string' ? JSON.parse(value) : value) as T;
}

// ── 저장소 ─────────────────────────────────────────────

/**
 * 오늘(한국 시간) 분석 횟수를 하나 올립니다. 상한에 닿으면 올리지 않고 거절합니다.
 * 요청 수 제한이 "순간"을 막는다면, 이건 "하루 총량"을 막아 요금 폭탄을 차단합니다.
 * 한 문장 안에서 "올리기 + 상한 확인"을 함께 해서, 동시에 요청이 와도 상한을 넘지 않습니다.
 */
export async function reserveDailySlot(limit: number): Promise<void> {
  if (limit <= 0) return;
  const { rows } = await query(
    `insert into analysis_daily_counts (day, count)
     values (cast(now() at time zone 'Asia/Seoul' as date), 1)
     on conflict (day) do update set count = analysis_daily_counts.count + 1
       where analysis_daily_counts.count < :limit
     returning count`,
    { limit },
  );
  if (rows.length === 0) {
    throw new AnalysisError('daily_limit', '오늘 점검할 수 있는 횟수를 모두 썼어요. 내일 다시 이용해 주세요.');
  }
}

export async function createJob(id: string): Promise<void> {
  // 1시간이 지난 기록과 일주일 지난 횟수 기록은 여기서 함께 지웁니다(따로 청소 작업을 두지 않음).
  await query(`delete from analysis_jobs where created_at < now() - interval '1 hour'`);
  await query(`delete from analysis_daily_counts where day < current_date - 7`);
  await query(`insert into analysis_jobs (id, status) values (:id, 'queued')`, { id: { uuid: id } });
}

/**
 * 작업자가 작업을 맡습니다. 대기 중인 작업만 맡을 수 있어서,
 * 같은 메시지가 두 번 와도 분석(=AI 요금)은 한 번만 일어납니다.
 */
export async function claimJob(id: string): Promise<boolean> {
  const { updated } = await query(
    `update analysis_jobs set status = 'running', updated_at = now()
     where id = :id and status = 'queued'`,
    { id: { uuid: id } },
  );
  return updated === 1;
}

export async function finishJob(
  id: string,
  outcome: { result: AnalysisResult } | { error: { code: ErrorCode; message: string } },
): Promise<void> {
  const done = 'result' in outcome;
  await query(
    `update analysis_jobs
     set status = :status, updated_at = now(), result = :result, error = :error
     where id = :id`,
    {
      id: { uuid: id },
      status: done ? 'done' : 'failed',
      result: done ? { json: withoutFullText(outcome.result) } : null,
      error: done ? null : { json: outcome.error },
    },
  );
}

export async function getJob(id: string): Promise<JobRecord | null> {
  const { rows } = await query(
    `select status, cast(result as text) as result, cast(error as text) as error,
            cast(extract(epoch from now() - updated_at) * 1000 as bigint) as age_ms
     from analysis_jobs
     where id = :id and created_at > now() - interval '1 hour'`,
    { id: { uuid: id } },
  );
  const row = rows[0];
  if (!row) return null;
  const stored = parseJson<Omit<AnalysisResult, 'full_text'>>(row.result);
  return {
    status: row.status as JobStatus,
    ageMs: Number(row.age_ms),
    result: stored ? withFullText(stored) : null,
    error: parseJson<{ code: string; message: string }>(row.error),
  };
}
