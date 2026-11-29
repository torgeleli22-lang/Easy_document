# 서버 올리기 (AWS)

> 콘솔에서 하나씩 직접 만들려면 [`docs/aws-console-guide.md`](../docs/aws-console-guide.md)를 보세요. 이 문서는 SAM으로 한 번에 만드는 방법입니다.

`template.yaml` 하나로 서버에 필요한 것을 모두 만듭니다.

```
브라우저 ─▶ API Gateway (REST, 경로별 요청 수 제한)
             ├ POST /uploads        ─▶ λ uploads        ─▶ S3 업로드 주소 (5분)
             ├ POST /analyses       ─▶ λ startAnalysis  ─▶ Aurora(작업, 하루 횟수) + SQS
             └ GET  /analyses/{id}  ─▶ λ getAnalysis    ─▶ Aurora
                                        SQS ─▶ λ worker ─▶ S3(읽고 삭제) + Bedrock(Claude) ─▶ Aurora
```

| 만들어지는 것 | 하는 일 |
| --- | --- |
| API Gateway (REST) | 서버 주소. 경로마다 요청 수 제한, 오류에도 쉬운 말 메시지 |
| Lambda 4개 | 역할별로 나눠 각자 필요한 권한만 가짐 |
| SQS 대기열 + 실패 보관함 | 분석 작업을 줄 세워 동시 처리 수를 묶음(기본 3). 실패해도 다시 시도하지 않음(중복 과금 방지) |
| Aurora PostgreSQL Serverless v2 (+ Secrets Manager 비밀번호) | 분석 작업 기록(1시간), 하루 분석 횟수. 쓰지 않으면 0 ACU로 일시정지, Lambda는 Data API로 연결 |
| S3 버킷 | 사진 임시 보관. 분석 직후 지우고, 남은 것도 하루 뒤 자동 삭제. 암호화 안 된 연결은 거절 |
| 알림 (이메일을 넣었을 때) | 월 예산 80% 초과, 서버 오류 급증, 호출 급증, 작업자 오류, 처리 못 한 작업 |
| 로그 보관 규칙 | 2주만 보관. 문서 내용은 기록하지 않음 |

지역은 서울(`ap-northeast-2`)입니다. Claude는 Bedrock의 전역(Global) 경로로 부르므로, 문서가 서울 밖에서
처리될 수 있습니다.

## 요금이 새지 않게 막는 장치

| 장치 | 막는 것 | 기본값 |
| --- | --- | --- |
| 경로별 요청 수 제한 | 순간적으로 몰리는 호출 | 분석 접수 초당 0.2건(순간 3건), 결과 조회 초당 10건 |
| 하루 분석 상한 | 하루 종일 조금씩 두드리는 호출 | 하루 100건 (`DailyAnalysisLimit`) |
| 동시 분석 상한 | 한꺼번에 도는 AI 호출 | 3개 (`WorkerMaxConcurrency`) |
| 다시 시도 안 함 | 같은 문서를 두 번 분석 | 항상 |
| 예산 알림 | 한 달 총액 | $30의 80% (`MonthlyBudgetUsd`) |

## 처음 한 번 준비

1. AWS 콘솔 오른쪽 위에서 지역을 **아시아 태평양(서울)** 으로 고릅니다.
2. Bedrock 화면의 **Model access**에서 Anthropic Claude 모델 사용을 신청합니다.
   기본값은 Claude Opus 5(`anthropic.claude-opus-5`)이고, 거절 시 재시도용으로
   Claude Opus 4.8(`anthropic.claude-opus-4-8`)을 씁니다. 두 모델 모두 신청해 두세요.

## 올리기

AWS 콘솔 위쪽의 CloudShell(명령창 아이콘)을 열고 아래를 붙여넣습니다.
비밀키를 따로 만들 필요가 없습니다. CloudShell은 로그인한 계정 권한으로 동작합니다.

```bash
git clone https://github.com/torgeleli22-lang/Easy_document.git
cd Easy_document/infra
sam build
sam deploy --parameter-overrides AlertEmail=받을이메일@example.com
```

배포가 끝나면 표를 한 번 만듭니다(`Outputs`의 `DbClusterArn`, `DbSecretArn` 값 사용).

```bash
cd ~/Easy_document/backend && npm ci && DB_CLUSTER_ARN=여기에_DbClusterArn DB_SECRET_ARN=여기에_DbSecretArn DB_NAME=easydoc npm run db:migrate
```

`Outputs`의 `ApiUrl` 값(`https://….execute-api.ap-northeast-2.amazonaws.com/prod`)이 서버 주소입니다.
이 주소를 `frontend/.env.production`의 `VITE_API_URL`에 넣으면 화면이 실제 서버에 연결됩니다.
공개돼도 되는 값입니다.

알림 이메일을 넣었다면 AWS에서 확인 메일이 두 통(알림 구독, 예산) 오니 메일 안의 링크를 눌러 주세요.

## 고친 뒤 다시 올리기

```bash
cd Easy_document && git pull
cd infra && sam build && sam deploy
```

## 설정값

`sam deploy --parameter-overrides 이름=값`으로 바꿀 수 있습니다.

| 이름 | 기본값 | 뜻 |
| --- | --- | --- |
| `AlertEmail` | (없음) | 예산·오류 알림을 받을 이메일. 비우면 알림을 만들지 않음 |
| `MonthlyBudgetUsd` | `30` | 한 달 예산(달러) |
| `DailyAnalysisLimit` | `100` | 하루(한국 시간) 분석 상한. 0이면 제한 없음 |
| `WorkerMaxConcurrency` | `3` | 동시에 도는 분석 수 상한 (2~20) |
| `ModelId` | `anthropic.claude-opus-5` | 분석에 쓰는 모델 |
| `FallbackModelId` | `anthropic.claude-opus-4-8` | 기본 모델이 답을 거절하면 한 번 더 시도할 모델 |
| `AllowedOrigins` | GitHub Pages 주소, `http://localhost:5173` | 서버를 부를 수 있는 화면 주소 |

## 문제가 생겼을 때

- **분석이 계속 실패**: CloudWatch → 로그 그룹 → `…AnalysisWorkerFunction…`에서 `job crashed` / `bedrock error`를 찾습니다.
  문서 내용은 로그에 없습니다.
- **처리 못 한 작업 알림**: SQS의 `…AnalysisDeadLetterQueue…`에 메시지가 쌓여 있습니다. 작업자가 시간 초과로 멈춘 경우입니다.
- **"오늘 점검할 수 있는 횟수를 모두 썼어요"**: 하루 상한에 닿았습니다. 한국 시간 자정에 초기화됩니다.

## 지우기

```bash
sam delete
```

S3 버킷에 사진이 남아 있으면 지우기가 실패할 수 있습니다. 하루 기다리면 자동 삭제되니 그 뒤에 다시 실행하세요.
