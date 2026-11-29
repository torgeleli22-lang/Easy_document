# 쉬운말 개발 계획 (4주)

> 작성: 2026-11-29 · 대상 기간: 2026-11-30(월) ~ 2026-12-27(일)
> 이 문서가 개발의 기준입니다. 범위나 결정이 바뀌면 코드보다 이 문서를 먼저 고칩니다.

## 0. 전제

| 항목 | 결정 |
| --- | --- |
| 목적 | **포트폴리오·학습.** AWS 서버리스와 생성형 AI로 실제 동작하는 서비스를 처음부터 끝까지 만들고, 설계 근거와 측정 결과를 보여준다 |
| 기간 | 4주 (주 단위 마일스톤, 마지막 주 후반은 여유분) |
| 인원 | 혼자 + Claude. 모든 변경은 작은 PR로, CI가 통과해야 합친다 |
| 저장 원칙 | **바꾼다.** 로그인한 사용자의 일정·보관함과 **원본 문서**를 서버에 저장한다. 원본은 암호화해 본인만 열람하고, 사용자가 지울 때까지 보관한다 ([결정 5](#결정-5-저장-원칙-변경), 2026-11-29 개정) |

## 1. 목표와 완료 기준

4주 뒤 아래가 모두 참이면 완료입니다.

| # | 완료 기준 | 확인 방법 |
| --- | --- | --- |
| G1 | 공개 주소에서 실제 문서 사진·글을 올려 AI 분석 결과를 받을 수 있다 | 시연 영상, 공개 URL |
| G2 | 로그인하면 PC와 휴대폰에서 같은 일정·보관함이 보인다 | 두 기기 시연 |
| G3 | 마감 하루 전 이메일 알림이 온다 | 실제 수신 화면 |
| G4 | 평가 세트 30건으로 **기한 추출 정확도 90% 이상**, 근거 인용 유효율 95% 이상 | `eval/` 보고서 |
| G5 | 문서 1건당 **비용과 처리 시간**을 측정해 공개한다 | `eval/` 보고서 |
| G6 | 인프라 전체가 코드(SAM)로 정의되고, 명령 한 줄로 배포·삭제된다 | `infra/` |
| G7 | 보안 점검표(§6)의 필수 항목을 모두 충족한다 | 점검표 체크 |
| G8 | README에 구조도, 설계 결정, 측정 결과, 한계가 정리되어 있다 | README |

## 2. 범위

**포함**
- 문서 분석: 붙여넣은 글, 사진 여러 장, **PDF**
- 비동기 분석(접수 → 결과 조회)과 진행 상태 표시
- 로그인(이메일), 일정·보관함 서버 동기화, 비로그인 체험(기기 저장) 유지
- **원본 문서 보관과 대조**: 할 일·기한에서 원본의 해당 부분으로 바로 이동 (기기 보관은 1주차, 서버 보관은 3주차)
- 마감 하루 전 이메일 알림
- API Gateway 요청 제한, WAF, 권한 최소화, 감시 알람
- 평가 세트와 측정 스크립트, 모델 비교(Opus vs Sonnet)

**제외** (4주 안에 하지 않음)
- 휴대폰 앱, 푸시 알림, 문자 알림
- 결제, 팀·공유 기능, 다국어
- 상용 출시 수준의 법률 검토 (처리방침 초안까지만)

**일정이 밀리면 이 순서로 뺍니다**: PDF → 모델 비교 → WAF(요청 제한만 유지) → 마감 알림 메일

## 3. 목표 구조

```
브라우저 (GitHub Pages: React)
  │  HTTPS
  ├──▶ Cognito 관리형 로그인 ──(토큰)──┐
  │                                    ▼
  └──▶ API Gateway (REST, 요청 제한 + WAF + Cognito 인증)
         ├ POST /uploads            ─▶ λ upload-urls  ─▶ S3 업로드 주소 (5분)
         ├ POST /analyses           ─▶ λ analyze-start ─▶ Aurora(작업 기록, 하루 횟수)
         │                                  └ SQS 대기열 ─▶ λ analyze-worker ─▶ S3 읽고 삭제
         │                                                        └▶ Bedrock(Claude) ─▶ Aurora(결과)
         ├ GET  /analyses/{id}      ─▶ λ analyze-get   ─▶ Aurora(작업 기록)
         └ /me/documents, /me/tasks ─▶ λ user-data     ─▶ Aurora PostgreSQL (Data API)   ※ 로그인 필요

EventBridge Scheduler (매일 09:00 KST) ─▶ λ reminders ─▶ Aurora(내일 마감) ─▶ SES 이메일
CloudWatch 알람 · AWS Budgets ─▶ 이메일
```

### 스택

| 영역 | 기술 | 비고 |
| --- | --- | --- |
| 화면 | React 18, TypeScript, Vite, GitHub Pages | 유지 |
| API | API Gateway **REST API** | WAF와 Cognito 인증을 붙이기 위해 ([결정 3](#결정-3-api-gateway는-rest-api)) |
| 서버 | Lambda (Node.js 22, arm64), 역할별 분리 | |
| 대기열 | SQS + 실패 보관함(DLQ) | 동시 분석 수 상한, 재시도 없음 ([결정 4](#결정-4-분석은-비동기)) |
| AI | Bedrock Claude Opus 5 (+ 거절 시 Opus 4.8) | 2주차에 Sonnet과 비교 |
| DB | Aurora PostgreSQL Serverless v2 + Data API 하나로 통일: 분석 작업 기록·하루 횟수(1주차), 문서·할 일·핵심어(3주차). 쓰지 않을 때 0 ACU로 일시정지 | ([결정 6](#결정-6-db는-aurora-postgresql-하나로)) |
| 파일 | S3 두 곳: 분석용 임시(`uploads/`, 하루 뒤 자동 삭제)와 **원본 보관용**(`originals/{sub}/`, KMS 암호화, 사용자가 지울 때까지) | 원본 보관 추가 |
| 로그인 | Cognito 사용자 풀 + 관리형 로그인(PKCE) | |
| 알림 | EventBridge Scheduler + SES | SES 샌드박스: 인증한 주소로만 발송 |
| 인프라 | AWS SAM | 유지 |
| CI/CD | GitHub Actions: PR마다 타입 검사·테스트, main 반영 시 화면 배포 | |

### 데이터 설계

**분석 작업 (1주차, `backend/db/schema.sql`)**

| 표 | 내용 | 비고 |
| --- | --- | --- |
| `analysis_jobs` | 분석 상태(접수/진행/완료/실패), 결과(jsonb), 오류 | 1시간 지난 기록은 새 작업을 받을 때 지움 |
| `analysis_daily_counts` | 한국 시간 하루 분석 수 | "올리기 + 상한 확인"을 한 SQL 문장으로(동시 요청에도 상한 유지) |

**사용자 데이터 (3주차, 같은 DB에 표 추가)**

```sql
create table documents (
  id            uuid primary key,
  user_id       text not null,             -- Cognito sub
  title         text not null,
  doc_type      text not null,
  category      text not null,
  summary       text not null default '',
  memo          text not null default '',
  full_text     text not null default '',  -- 개인정보 가린 전체 글 (검색용)
  result        jsonb not null,            -- 구간 풀이·용어·주의할 점 (가린 글)
  original_files jsonb,                    -- S3 originals/ 키·형식·크기 목록 (보관했을 때만)
  saved_at      timestamptz not null default now(),
  viewed_at     timestamptz not null default now()
);
create index on documents (user_id, viewed_at desc);

create table document_keywords (
  document_id uuid not null references documents(id) on delete cascade,
  user_id     text not null,
  keyword     text not null,
  primary key (document_id, keyword)
);
create index on document_keywords (user_id, keyword);

create table tasks (
  id            uuid primary key,
  user_id       text not null,
  document_id   uuid references documents(id) on delete cascade,  -- 직접 추가한 일은 null
  action        text not null,
  deadline      date,
  deadline_kind text not null,
  if_missed     text not null default '',
  evidence      text not null default '',
  passage_id    text,
  done          boolean not null default false,
  done_at       timestamptz
);
create index on tasks (user_id, deadline);
create index on tasks (deadline) where not done;  -- 마감 알림

create table profiles (
  user_id text primary key,
  email   text,
  notify  boolean not null default true
);
```

화면이 쓰는 대표 쿼리 (달력 한 달 + 핵심어):

```sql
select t.deadline, t.action, t.done, d.id as document_id, d.title,
       coalesce(array_agg(k.keyword) filter (where k.keyword is not null), '{}') as keywords
from tasks t
left join documents d on d.id = t.document_id
left join document_keywords k on k.document_id = d.id
where t.user_id = :user and t.deadline between :month_start and :month_end
group by t.id, d.id
order by t.deadline;
```

- 모든 쿼리는 `user_id = :user` 조건을 붙여 본인 데이터만 다룹니다(사용자 id는 토큰에서만 꺼냄).
- 원본 파일은 DB가 아니라 S3 `originals/{sub}/{docId}/{순번}`에 두고, `documents.original_files`에는 목록만 적습니다.
- 문서를 지우면 할 일·핵심어는 `on delete cascade`로 함께 지우고, 원본 파일은 Lambda가 지웁니다.
- 회원 탈퇴 시 그 사용자의 행과 S3 `originals/{sub}/`를 모두 지우고 Cognito 사용자도 삭제합니다.
- 검색이 더 필요해지면 PostgreSQL의 `pg_trgm`(부분 일치)이나 전문 검색을 붙입니다.

## 4. 주차별 계획

각 작업은 PR 하나 정도 크기입니다. 👤 표시는 사용자가 직접 해야 하는 일입니다.

### 0주차: 기반 다지기 (11/30 ~ 12/1)

- [x] **체험판 표시**: 목업 모드에서는 "예시 결과" 배너를 띄워 실제 분석으로 오해하지 않게 함
- [x] **CI 강화**: PR마다 화면 타입 검사·빌드, 서버 타입 검사·테스트
- [x] **Dependabot** 설정 (npm, GitHub Actions)
- [x] 이 계획서와 설계 결정(§7) 확정
- [x] (추가) 화면을 옮기면 맨 위부터 보이게 수정. 휴대폰에서 결과가 중간부터 보이던 문제
- [ ] 👤 AWS 루트 계정 MFA, 작업용 사용자(IAM Identity Center) 만들기
- [ ] 👤 GitHub `main` 브랜치 보호 (PR 필수, CI 통과 필수)
- [ ] 👤 Bedrock 모델 사용 신청 (Opus 5, Opus 4.8, 비교용 Sonnet. 서울·전역 경로에서 제공되는지 함께 확인)
- [ ] 👤 평가용 문서 모으기 시작 (§5. 실제 개인 문서 말고 공개 서식·직접 만든 가상 문서)

**완료 조건**: PR에서 CI가 돌고, 공개 사이트에 체험판 표시가 보인다.

### 1주차: 서버 1단계와 첫 배포 (12/2 ~ 12/8)

- [x] SAM 템플릿 재구성: API Gateway REST, DB, Lambda 4개로 분리
- [x] 비동기 분석: `POST /analyses` → 202 + 작업 id, **SQS 대기열**로 작업자에 전달(재시도 없음, 실패는 DLQ), `GET /analyses/{id}` (계획 변경: [결정 4](#결정-4-분석은-비동기))
- [x] 화면: 결과를 2초 간격으로 조회(최대 5분), 접수/분석 중 단계 표시
- [x] 요청 제한: 경로별 (분석 접수 초당 0.2건·순간 3건, 결과 조회 초당 10건), 동시 분석 3개
- [x] (추가) **하루 분석 상한**(기본 100건, SQL 한 문장으로 원자적 증가): 요금 폭탄의 실제 차단선
- [x] 권한 최소화: Lambda마다 필요한 동작만, S3는 `uploads/*`만, DB는 이 클러스터의 Data API와 그 비밀 하나만
- [x] (변경) **DB를 Aurora PostgreSQL 하나로 통일**: DynamoDB 제거, Data API 연결, 깨어나는 동안 서버는 기다렸다 재시도하고 화면은 "서버를 깨우고 있어요" 안내 후 재시도, 스키마와 `npm run db:migrate`, 실제 PostgreSQL로 모든 SQL 시험
- [ ] 권한 최소화 남은 것: Bedrock 호출 권한을 실제 모델 ARN으로 좁히기 (첫 배포 후 ARN 확인)
- [x] S3 HTTPS 강제, CloudWatch 알람(서버 오류, 호출 급증, 작업자 오류, 처리 못 한 작업) → 이메일
- [x] 검증: cfn-lint·`sam validate`·`sam build` 통과, 묶인 Lambda 오프라인 시험, 가짜 API로 화면 흐름 시험
- [x] **기기 보관함에 원본 함께 저장**: 사진·붙여넣은 글을 IndexedDB에 보관, 보관한 문서에서 원본과 풀이 나란히 보기, 할 일에서 원본 해당 부분으로 이동
- [x] 저장 화면에 "원본도 함께 보관" 선택(기본 켬)과 "원본에는 개인정보가 그대로 담길 수 있어요" 안내
- [ ] ~~공용 코드 빌드 구조 정리~~ → 실제로 필요한 3주차로 옮김 ([결정 7](#결정-7-개인정보-가림-지점))
- [x] (추가) 원본만 지우기, 일정에서 "원본 보기"로 바로 이동, 백업 파일에 원본 포함(불러오기 시 data URL만 허용)
- [x] (추가) 달력을 위아래로 이어진 달들을 휠·손가락으로 스크롤해 보는 방식으로 변경 (끝에 가까우면 앞뒤 달을 더 불러옴, 버튼·오늘 이동 유지)
- [ ] 👤 첫 배포: **콘솔에서 직접 구성**([`docs/aws-console-guide.md`](aws-console-guide.md)), 서버 주소 전달 → 화면 연결
- [x] (추가) 콘솔 구성용 Lambda zip(`npm run package`, CI 아티팩트)과 붙여넣을 IAM·S3 설정 파일(`infra/console/`)

**완료 조건 (G1)**: 공개 사이트에서 실제 문서 사진으로 분석 결과를 받는다.

### 2주차: 품질 측정과 개선 (12/9 ~ 12/15)

- [ ] `eval/` 평가 세트 30건: 문서 + 정답(문서 종류, 할 일, 기한, 주의할 점)
- [ ] 측정 스크립트: 기한 정확도, 할 일 재현율, 근거 인용 유효율, 종류 판별 정확도, 건당 비용·시간
- [ ] **상대 기한은 코드가 계산**: AI는 "기준일 + 기간"만 내고 날짜 계산은 코드가 함 (원래 설계 원칙 복원)
- [ ] PDF 지원 (Bedrock 문서 입력)
- [ ] 모델 비교: Opus 5 vs Bedrock에서 쓸 수 있는 최신 Sonnet, 정확도·비용·시간표
- [ ] 측정 결과로 프롬프트 개선 1~2회

**완료 조건 (G4, G5)**: 측정 보고서가 있고, 기한 정확도 90% 이상.

### 3주차: 로그인과 동기화 (12/16 ~ 12/22)

- [ ] 사용자 데이터 표(§3)를 `schema.sql`에 추가하고 쿼리 테스트(실제 PostgreSQL)
- [ ] 화면은 기기에 저장해 둔 데이터를 먼저 보여 주고 뒤에서 서버와 동기화(DB가 깨어나는 지연을 가림)
- [ ] Cognito 사용자 풀, 관리형 로그인(이메일), API 인증 연결
- [ ] `/me/documents`, `/me/tasks` API (사용자 본인 데이터만 접근)
- [ ] 화면: 로그인/로그아웃, 로그인 시 서버 저장, 비로그인은 지금처럼 기기 저장
- [ ] 처음 로그인할 때 기기 보관함을 계정으로 옮기기(사용자 동의 후)
- [ ] 서버 저장 직전 개인정보 가림 + 테스트 (글로 된 결과에 적용. 원본 파일은 가리지 않고 암호화·접근 제한으로 보호)
- [ ] **원본 서버 보관**: 분석에 쓴 파일을 `originals/{sub}/`로 옮김(사용자가 보관을 선택한 경우), KMS 암호화
- [ ] 원본 열람: 본인 확인 후 몇 분짜리 임시 주소로만 열람, 다른 사람 문서 접근 차단 테스트
- [ ] 기기 보관함 → 계정 옮기기에 원본 파일 포함
- [ ] 회원 탈퇴(데이터 전부 삭제), 내 데이터 내려받기
- [ ] 개인정보 처리방침 초안 페이지 (수집 항목(원본 문서 포함), 목적, 보관 기간(사용자가 지울 때까지), 국외 처리 가능성, 삭제 방법)

**완료 조건 (G2)**: 두 기기에서 같은 일정이 보이고, 탈퇴하면 데이터가 사라진다.

### 4주차: 알림, 보안 마무리, 포트폴리오 정리 (12/23 ~ 12/27)

- [ ] EventBridge Scheduler(매일 09:00 KST) + SES로 내일 마감 알림 메일, 수신 끄기 설정
- [ ] 👤 SES 발신·수신 이메일 인증 (샌드박스)
- [ ] WAF: IP별 요청 제한, AWS 관리형 규칙
- [ ] 화면 CSP, 공용 PC 안내와 "기기 보관함 지우기"
- [ ] 보안 점검표(§6) 전체 확인
- [ ] README: 구조도, 설계 결정, 측정 결과, 비용, 한계, 시연 영상
- [ ] 콘솔로 만든 환경을 지우고 SAM(`infra/template.yaml`)으로 다시 구성, 손 구성과 코드 구성 비교 정리
- [ ] 회고: 계획 대비 결과, 남은 과제

**완료 조건 (G3, G6~G8)**

## 5. 평가 계획

- **문서 구성(30건)**: 근로계약서 6, 임대차 계약서 4, 학과·행정 공문 8, 고지서 6, 증명서·설명서 6. 사진 15 / 글 10 / PDF 5
- **개인정보**: 실제 개인 문서는 쓰지 않습니다. 공개 표준 서식에 가상의 이름·번호를 넣어 만듭니다.
- **지표**

| 지표 | 정의 | 목표 |
| --- | --- | --- |
| 기한 정확도 | 정답 기한과 날짜가 정확히 같은 비율 | ≥ 90% |
| 할 일 재현율 | 정답 할 일 중 찾아낸 비율 | ≥ 85% |
| 근거 유효율 | 인용이 원문에 실제로 있는 비율 (검증 후) | ≥ 95% |
| 종류 판별 | 문서 종류(category)가 맞은 비율 | ≥ 90% |
| 건당 비용·시간 | 평균과 최댓값 | 기록 |

- 평가는 비용이 들므로 실행 전에 예상 비용을 확인하고 돌립니다.

## 6. 보안·개인정보 점검표

**필수**
- [ ] 루트 MFA, 일상 작업은 별도 사용자
- [ ] API 요청 제한, Lambda 동시 실행 제한, 예산 알림
- [ ] IAM 최소 권한 (모델 ARN, 버킷 경로, 테이블 단위)
- [x] **Bedrock은 Lambda 코드로만 접근**: 브라우저에 AWS 자격 증명 없음, Bedrock 호출 권한은 분석 작업자 Lambda 실행 역할에만 (남은 일: 대상 모델 ARN으로 좁히기)
- [ ] 로그인 사용자는 본인 데이터만 접근 (토큰의 `sub`로만 키를 만든다)
- [ ] 저장 전 글 결과의 개인정보 가림, 로그에 문서 내용 없음
- [ ] 원본 보관: KMS 암호화, 공개 접근 차단, 본인만 짧은 임시 주소로 열람, 문서·계정 삭제 시 함께 삭제
- [ ] 마감 알림 메일·공유 문구에는 할 일 제목과 날짜만 (원본·개인정보 미포함)
- [ ] 모든 저장소 암호화(S3, Aurora 저장 암호화), HTTPS 강제
- [ ] 회원 탈퇴 시 전체 삭제, 처리방침 페이지
- [ ] `main` 보호, CI 필수, Dependabot

**권장**
- [ ] WAF, CloudWatch 이상 알람, CloudTrail
- [ ] 화면 CSP
- [ ] 문서 속 지시문 무시(프롬프트), 입력 길이·형식 제한 (이미 적용)

## 7. 설계 결정

### 결정 1. 서버리스 AWS
쓰는 만큼만 과금되고 서버 관리가 없습니다. 포트폴리오 규모에 맞고, AWS 핵심 서비스를 고르게 다룰 수 있습니다.

### 결정 2. Bedrock으로 Claude 호출
API 키 없이 IAM 권한으로 부르므로 비밀키 관리가 사라집니다. 대가로 구조화 출력 대신 도구 호출로 결과를 받고 코드로 검증합니다.

### 결정 3. API Gateway는 REST API
HTTP API가 더 싸고 빠르지만 WAF를 직접 붙일 수 없습니다. 공개 AI 서비스라 요금 남용 방어가 중요해 REST API를 씁니다.

### 결정 4. 분석은 비동기
API Gateway는 응답을 약 30초까지만 기다리는데 사진 분석은 1~2분 걸립니다. 접수 후 결과를 조회하는 방식으로 바꿉니다. 같은 문서를 두 번 분석해 두 번 과금되는 일이 없도록 재시도하지 않습니다.

**2026-11-29 변경: 작업자 호출을 Lambda 비동기 호출 → SQS 대기열로.**
처음 계획은 작업자 Lambda에 "예약 동시성 5"를 거는 것이었습니다. 그런데 새 AWS 계정은 계정 전체 동시 실행 한도가 10이고, 예약 후에도 10을 남겨야 해서 **배포가 실패**합니다. SQS 이벤트 소스의 `MaximumConcurrency`는 계정 한도와 상관없이 동시 처리 수를 묶을 수 있어 대신 씁니다.
- 실패한 메시지는 다시 시도하지 않고 DLQ로 보냅니다(`maxReceiveCount: 1`).
- 작업 기록의 상태를 "대기 → 진행"으로 바꿀 때 조건을 걸어, 같은 메시지가 두 번 와도 분석은 한 번만 합니다.
- 결과는 jsonb로 저장하고, 원문 구간을 이은 전체 글(full_text)은 저장하지 않고 꺼낼 때 다시 만듭니다.

**함께 추가: 하루 분석 상한.** 요청 수 제한은 순간적인 폭주만 막습니다. 하루 종일 조금씩 두드리는 호출은 못 막습니다. 그래서 한국 시간 하루 분석 수를 세고, 상한(기본 100건)을 넘으면 거절합니다. "올리기 + 상한 확인"을 SQL 한 문장(`insert … on conflict … where count < 상한 returning`)으로 해서 동시 요청에도 상한을 넘지 않습니다. 예산 "알림"이 아니라 비용의 "차단선"입니다.

### 결정 5. 저장 원칙 변경
로그인한 사용자의 일정·보관함을 서버에 저장합니다. 여러 기기 동기화와 마감 알림에 꼭 필요하기 때문입니다.

**2026-11-29 개정: 원본 문서도 보관합니다.**
일정 관리 도구에서 원본은 근거입니다. AI 요약만 남으면 "정말 그 날짜였나?"를 확인할 수 없고, AI가 틀렸을 때 알아챌 방법도 없습니다. 그래서 "원본 미보관"을 철회합니다.
- 원본은 사용자가 지울 때까지 보관합니다. 자동 삭제는 하지 않습니다.
- 문서마다 보관 여부를 고를 수 있게 하고, 기본값은 보관입니다.
- 비로그인: 기기(IndexedDB)에 보관합니다. 로그인: S3 개인 경로에 KMS로 암호화해 보관하고, 본인만 짧은 임시 주소로 엽니다.
- 감수하는 점: 사진 속 개인정보(주민번호 등)는 가릴 수 없습니다. 저장 전에 안내하고, 암호화·접근 제한·삭제 기능으로 보호합니다.

지키는 선:
- 글로 된 결과(요약·풀이·전체 글·핵심어)는 개인정보를 가린 뒤 저장합니다.
- 분석용 임시 업로드는 지금처럼 하루 안에 지웁니다.
- 문서를 지우면 원본도, 탈퇴하면 전부 지웁니다.
- 알림 메일에는 할 일과 날짜만 넣습니다.

### 결정 6. DB는 Aurora PostgreSQL 하나로
**2026-11-29 두 번 바뀜.** 처음엔 전부 DynamoDB → 같은 날 "임시 데이터는 DynamoDB, 사용자 데이터는 Aurora"로 나눔 → 사용자 결정으로 **Aurora 하나로 통일**.

**Aurora PostgreSQL Serverless v2 + Data API를 고른 이유**
- 달력·일정·보관함 화면은 날짜 범위·상태 조건·정렬·집계·핵심어 검색이 핵심이고, 기능이 늘수록 조회도 늘어남 → SQL이 기능 확장에 유리
- DB가 하나라 만들 것·관리할 것·배울 것이 줄고, 모든 데이터를 같은 방식(SQL)으로 다룸
- **Serverless v2 + 최소 0 ACU**: 쓰지 않을 때 자동 일시정지되어 저장 비용만 남음(상시 인스턴스 RDS는 켜 두기만 해도 월 $15~25)
- **Data API**: Lambda가 HTTP로 SQL을 보냄 → Lambda를 VPC 밖에 그대로 둘 수 있고(NAT 비용 없음), 연결 수 관리가 필요 없음

**검토한 대안**
- 전부 DynamoDB: 키 조회·자동 삭제(TTL)에 강하고 깨어나는 지연이 없지만, 새 조회마다 보조 인덱스를 설계해야 하고 집계·검색이 약함
- DynamoDB + Aurora 함께: 분석 경로에 지연이 없지만 DB가 둘이라 복잡함
- RDS(상시 인스턴스): 상시 비용과 VPC·연결 관리 부담
- Aurora DSQL: 비교적 새 서비스라 지역·기능 제약 확인이 필요

**감수하는 점과 대응**
- 일시정지 후 첫 요청이 약 15초 걸림 → 서버는 `DatabaseResumingException`이면 기다렸다 다시 시도(API Lambda는 20초, 작업자는 60초까지), 화면은 503 `waking`이면 "서버를 깨우고 있어요"를 보여 주고 다시 보냄
- 1시간 뒤 자동 삭제(TTL)가 없음 → 새 작업을 받을 때 지난 기록을 지우고, 조회할 때도 1시간 지난 기록은 보이지 않게 함
- Aurora용 VPC(기본값)·Secrets Manager가 필요함
- Data API 안의 SQL에서는 `::` 형 변환 대신 `cast(… as …)`를 씀(`:이름` 매개변수와 헷갈리지 않게)

### 결정 7. 개인정보 가림 지점
서버 저장이 생기므로 서버에서도 가립니다. 이를 위해 서버가 `shared/`의 실제 코드를 쓸 수 있도록 빌드 구조를 정리합니다(npm workspaces 또는 SAM 빌드 경로 조정). 지금은 SAM이 `backend/`만 복사해서 묶기 때문에 타입만 공유하고 있습니다(`sam build` 로그의 `CopySource` 단계에서 확인). 서버 저장이 시작되는 3주차에 합니다.

## 8. 비용 추정 (월, 2주차에 실측으로 교체)

| 항목 | 추정 | 근거 |
| --- | --- | --- |
| Bedrock (문서 100건) | 약 $15~25 | 사진 문서 1건 입력 1만·출력 5천 토큰 안팎 가정 |
| WAF | 약 $6 | 웹 ACL 1개 + 규칙 1~2개 |
| API Gateway, Lambda, SQS, S3, SES, Cognito | $1 미만 | 사용량이 작아 대부분 무료 사용량 안 |
| KMS 키 (원본 암호화) | 약 $1 | 고객 관리 키 1개 월 $1 + 요청당 소액 |
| Aurora Serverless v2 | 약 $1~5 | 일시정지 중에는 저장 비용만. 깨어 있는 동안 ACU 시간 과금. 일시정지까지의 대기 시간에 따라 달라짐 |
| Secrets Manager | 약 $0.4 | DB 자격 증명 1개 |
| S3 원본 보관 | 거의 0 | 문서 1건 약 1MB, 1,000건이어도 1GB |
| **합계** | **약 $23~42** | |

예산 알림을 월 $10에서 **$30**으로 올리길 권합니다. WAF는 시연 기간에만 켜는 것도 방법입니다.

## 9. 위험과 대응

| 위험 | 영향 | 대응 |
| --- | --- | --- |
| Bedrock 모델 사용 승인·한도 문제 | 배포 지연 | 0주차에 미리 신청, 안 되면 다른 리전·모델로 |
| 실제 분석 품질이 기대보다 낮음 | G4 미달 | 2주차를 통째로 품질에 배정, 실패 사례 분류 후 개선 |
| 비용 초과 | 요금 | 요청 제한·동시 실행 제한·예산 알림, 평가 실행 전 비용 확인 |
| SES 샌드박스 제한 | 알림을 아무에게나 못 보냄 | 포트폴리오 시연은 인증한 주소로 충분. 필요하면 운영 승인 신청 |
| 혼자 하는 일정 부족 | 범위 미달 | §2의 빼는 순서대로 범위 축소, 마지막 주 후반 여유분 |
| 로그인 도입으로 복잡도 증가 | 버그·보안 실수 | 비로그인 흐름 유지, 사용자 데이터 접근 테스트 필수 |
| 학교 계정에서 Aurora·Secrets Manager가 막혀 있음 | 서버 전체 진행 불가 | 콘솔 2단계에서 바로 드러남. 막히면 관리자에게 요청, 안 되면 개인 계정 또는 DB 재검토 |
| Aurora 일시정지 후 깨어나는 지연(약 15초) | 오랜만의 첫 분석 접수·첫 화면이 느림 | 서버·화면 양쪽 재시도와 안내 문구, 사용자 데이터는 기기 저장분을 먼저 보여 줌 |

## 10. 작업 방식

- 브랜치 → 작은 PR → CI 통과 → 합치기. PR 설명에 "무엇을, 왜, 어떻게 확인했는지"를 적습니다.
- 하나의 PR은 하루 안에 검토할 수 있는 크기로 합니다.
- 매주 끝에 이 문서의 체크박스와 §8 비용을 갱신합니다.
- 결정이 바뀌면 §7에 날짜와 이유를 남깁니다 (지운 결정도 줄을 그어 남김).
