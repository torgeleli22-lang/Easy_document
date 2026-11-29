-- 쉬운말 데이터베이스 (Aurora PostgreSQL)
--
-- 여러 번 실행해도 안전합니다(if not exists). 실행 방법은 docs/aws-console-guide.md 2단계.
-- 3주차에 사용자 데이터(문서·할 일·핵심어) 표가 여기에 추가됩니다(docs/development-plan.md §3).

-- 분석 작업 기록. 화면이 접수 번호(id)로 결과를 찾아갑니다. 1시간 지난 기록은 새 작업을 받을 때 지웁니다.
create table if not exists analysis_jobs (
  id         uuid primary key,
  status     text not null check (status in ('queued', 'running', 'done', 'failed')),
  result     jsonb,
  error      jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists analysis_jobs_created_at on analysis_jobs (created_at);

-- 한국 시간 하루 분석 횟수. 하루 상한(요금 폭탄 차단)에 씁니다.
create table if not exists analysis_daily_counts (
  day   date primary key,
  count integer not null
);
