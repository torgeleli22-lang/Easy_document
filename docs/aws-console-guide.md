# AWS 콘솔로 서버 직접 만들기

`infra/template.yaml`(SAM)이 한 번에 만드는 것을 콘솔에서 하나씩 손으로 만드는 안내서입니다.
이름과 설정값은 템플릿과 같게 맞췄습니다. 위에서부터 순서대로 하세요. 뒤 단계가 앞 단계에서 만든 것을 씁니다.

- 지역: **아시아 태평양(서울) `ap-northeast-2`**. 콘솔 오른쪽 위에서 매번 확인하세요. 다른 지역에 만들면 서로 연결되지 않습니다.
- 각 단계 끝의 **✅ 확인**을 통과한 뒤 다음으로 넘어가세요.
- 붙여넣을 설정 파일은 `infra/console/`에 있습니다. `ACCOUNT_ID` 자리는 명령으로 자동으로 채웁니다(0-3).
- 예상 시간: 3~5시간. 중간에 멈춰도 됩니다. 만든 것은 남아 있습니다.

## 왜 이 구성인가

| 서비스 | 맡은 일 | 고른 이유 | 검토한 대안과 고르지 않은 이유 |
| --- | --- | --- | --- |
| API Gateway (REST) | 서버의 정문 | 경로별 요청 수 제한, WAF 연결(4주차), 나중에 Cognito 로그인 검사 | HTTP API: 더 싸지만 WAF를 바로 붙일 수 없음. Lambda 함수 URL: 요청 수 제한이 없음 |
| Lambda 4개 (API 경로마다 하나 + 분석 작업자) | 실제 일 | 요청이 없으면 비용 0. 함수마다 로그·오류 알람·제한 시간·메모리가 따로라 어디서 고장 났는지 바로 보이고, 하나를 고쳐도 나머지는 그대로 | 함수 하나에 모두: 로그가 섞이고 짧은 요청도 분석용 5분·1GB 설정을 같이 씀. 기능마다 더 잘게: 서로 같은 코드를 나눠 쓰는 함수가 늘어 관리할 것만 많아짐. EC2·컨테이너: 늘 켜져 있어 비용이 듦 |
| Lambda 비동기 호출 | 접수와 분석을 떼어 놓기 | API Gateway는 응답을 약 30초만 기다리는데 분석은 1~2분. 접수 Lambda가 작업자를 "맡기고 바로 돌아오는" 방식으로 부름. 재시도 0회로 중복 과금 방지 | SQS 대기열: 동시 처리 수 상한과 실패 보관함이 있지만 이 계정에서는 만들 권한이 없음 |
| DynamoDB | 분석 작업 기록·하루 분석 횟수, (3주차) 사용자 문서·할 일·핵심어 | 쓴 만큼만 과금(거의 0원), VPC·비밀번호 없이 IAM으로 Lambda와 바로 연결, 깨어나는 지연 없음, TTL로 자동 삭제. 달력 조회는 할 일 키를 기한 순으로 설계해 한 번에 가져옴 | Aurora PostgreSQL: SQL 조회는 자유롭지만 VPC·Secrets Manager 설정, 일시정지 후 깨어나는 지연(약 15초), 자동 삭제 직접 구현이 필요. RDS 상시 인스턴스: 월 $15~25 상시 비용 |
| S3 | 사진 임시 보관 | 브라우저가 서버를 거치지 않고 직접 올림. API Gateway 요청 한도(10MB)로는 사진 여러 장을 못 받음 | 사진을 API로 직접 보내기: 크기 한도에 걸리고 Lambda 비용이 늘어남 |
| Bedrock (`bedrock-runtime` Converse, 버지니아 `us-east-1`) | Claude Sonnet 5.5 호출 | API 키 없이 IAM 권한으로 호출 → 유출될 비밀키가 없음. **Lambda 실행 역할에만 권한을 줘서 Lambda 코드로만 접근 가능** | Anthropic API 직접 호출: 키 보관·교체 부담 |
| CloudWatch + SNS + Budgets | 감시와 알림 | 오류·호출 급증·처리 못 한 작업·예산을 이메일로 | — |

---

## 0단계. 준비

### 0-1. 계정 보안
1. 루트 계정으로 로그인 → 오른쪽 위 계정 이름 → **보안 자격 증명** → **MFA 할당** → 휴대폰 인증 앱 등록
2. (권장) 일상 작업은 루트 대신 관리자 사용자로 합니다. **IAM Identity Center**에서 사용자를 만들고 `AdministratorAccess` 권한 세트를 연결한 뒤, 그 사용자로 로그인하세요.

### 0-2. Bedrock 모델 사용 신청
1. 서비스 검색 → **Amazon Bedrock** → 왼쪽 **Model access** (또는 "모델 액세스")
2. 오른쪽 위 리전을 **미국 동부(버지니아 북부) us-east-1**로 바꾼 뒤, Anthropic **Claude Sonnet 5.5** 사용 요청 → 사용 목적 입력 → 제출 (학교 계정은 이미 열려 있을 수 있음)
3. 화면이 다르거나 이미 "사용 가능"으로 나오면 넘어갑니다.

✅ 확인: 모델 상태가 "액세스 권한 부여됨"(Access granted)

### 0-3. CloudShell 열기와 코드 받기
콘솔 위쪽 `>_` 아이콘이 **CloudShell**입니다. 로그인한 권한으로 명령을 실행하는 창이라 비밀키가 필요 없습니다.

```bash
git clone https://github.com/torgeleli22-lang/Easy_document.git
```

```bash
cd ~/Easy_document && aws sts get-caller-identity --query Account --output text
```

두 번째 명령이 출력하는 12자리 숫자가 **계정 번호(ACCOUNT_ID)** 입니다. 메모해 두세요.

### 0-4. 이름 접두사 정하기
학교·회사에서 받은 계정은 **"리소스 이름은 내 사용자 이름으로 시작해야 한다"** 같은 규칙이 걸려 있는 경우가 많습니다.
규칙을 어기면 `explicit deny in an identity-based policy` 오류가 납니다. 이 안내서의 모든 이름은 `{접두사}easydoc-…` 모양이고,
`{접두사}`에 그 규칙에 맞는 값을 넣습니다.

- 학교 계정 예: 사용자 이름이 `sgu-000000`이면 접두사는 `sgu-000000-` (끝에 `-` 포함)
- 이름 규칙이 없는 개인 계정이면 접두사 없이 씁니다. 단, S3 버킷 이름은 전 세계에서 하나뿐이어야 하므로 계정 번호를 붙입니다(아래 두 번째 줄).

CloudShell에서 한 번만 실행하면, 이후 명령과 설정 파일이 이 값을 자동으로 씁니다(CloudShell을 다시 열어도 유지됨).

```bash
echo 'export PREFIX=여기에_사용자이름-' >> ~/.bashrc && source ~/.bashrc && echo "접두사: $PREFIX"
```

```bash
# 이름 규칙이 없는 개인 계정일 때만
echo "export PREFIX= BUCKET_NAME=easydoc-uploads-$(aws sts get-caller-identity --query Account --output text)" >> ~/.bashrc && source ~/.bashrc
```

아래 표에 나오는 이름은 모두 `{접두사}`를 붙여서 만드세요. 예: `{접두사}easydoc-app` → `sgu-000000-easydoc-app`.

---

## 1단계. S3: 사진 임시 보관함

### 1-1. 버킷 만들기
**S3** → **버킷 만들기**

| 항목 | 값 |
| --- | --- |
| 버킷 이름 | `{접두사}easydoc-uploads` (예: `sgu-000000-easydoc-uploads`) |
| 객체 소유권 | ACL 비활성화됨 |
| 퍼블릭 액세스 차단 | **모두 차단** (기본값 그대로) |
| 버전 관리 | 비활성화 |
| 기본 암호화 | SSE-S3 (기본값) |

### 1-2. 하루 뒤 자동 삭제 (수명 주기 규칙)
> 이 규칙은 **분석하려고 잠깐 올리는 복사본(`uploads/`)에만** 걸립니다. 원본 보관과는 별개입니다.
> - 1주차: 원본은 사용자 기기(보관함)에 저장됩니다. `uploads/`의 사진은 분석 직후 Lambda가 바로 지우고, 이 규칙은 그때 못 지운 찌꺼기만 치웁니다.
> - 3주차(로그인 후): 원본은 `originals/{사용자}/`에 **사용자가 지울 때까지** 보관합니다. 이 규칙의 범위(`uploads/`) 밖이라 지워지지 않습니다.
>
> 그러니 **범위를 반드시 접두사 `uploads/`로 지정**하세요. "모든 객체에 적용"을 고르면 안 됩니다.

버킷 → **관리** 탭 → **수명 주기 규칙 생성**

| 항목 | 값 |
| --- | --- |
| 규칙 이름 | `delete-leftover-uploads` |
| 범위 | 접두사로 필터링: `uploads/` |
| 규칙 작업 | ☑ 객체의 현재 버전 만료, ☑ 만료된 객체 삭제 마커 또는 불완전한 멀티파트 업로드 삭제 |
| 객체 생성 후 일수 | `1` |
| 불완전한 멀티파트 업로드 삭제 | ☑, 일수 `1` |

### 1-3. 암호화되지 않은 연결 거절 (버킷 정책)
CloudShell에서 아래를 실행하고, 출력된 JSON을 복사합니다.

```bash
bash infra/console/fill.sh infra/console/s3-bucket-policy.json
```

버킷 → **권한** 탭 → **버킷 정책** → 편집 → 붙여넣기 → 변경 사항 저장

### 1-4. 브라우저 업로드 허용 (CORS)
버킷 → **권한** 탭 → **CORS(Cross-origin 리소스 공유)** → 편집 → `infra/console/s3-cors.json` 내용을 붙여넣기 → 저장
(이 파일에는 계정 번호가 없어서 그대로 씁니다)

```bash
cat infra/console/s3-cors.json
```

✅ 확인 (CloudShell):

```bash
B=${BUCKET_NAME:-${PREFIX}easydoc-uploads}; aws s3api get-public-access-block --bucket $B && aws s3api get-bucket-lifecycle-configuration --bucket $B && aws s3api get-bucket-cors --bucket $B
```

세 결과가 모두 나오고, 퍼블릭 액세스 차단 네 값이 모두 `true`이면 통과입니다.

---

## 2단계. DynamoDB: 작업 기록 테이블

### 2-1. 테이블 만들기
**DynamoDB** → **테이블 생성**

| 항목 | 값 |
| --- | --- |
| 테이블 이름 | `{접두사}easydoc-app` |
| 파티션 키 | `PK` (문자열) |
| 정렬 키 | `SK` (문자열) |
| 테이블 설정 | **설정 사용자 지정** → 용량 모드 **온디맨드** |

### 2-2. 자동 삭제(TTL)와 백업
테이블 → **추가 설정** 탭
- **TTL(Time to Live)** → 켜기 → 속성 이름 `ttl`
- **특정 시점으로 복구(PITR)** → 켜기

✅ 확인:

```bash
aws dynamodb describe-time-to-live --table-name ${PREFIX}easydoc-app
```

`"TimeToLiveStatus": "ENABLED"`(또는 `ENABLING`), `"AttributeName": "ttl"`이면 통과입니다.

---

## 3단계. Lambda 코드 zip 준비

두 방법 중 하나를 고르세요.

**방법 A: CloudShell에서 만들고 그대로 올리기 (추천)**

```bash
cd ~/Easy_document/backend && npm ci && npm run package && ls dist/*.zip
```

`uploads.zip`, `startAnalysis.zip`, `getAnalysis.zip`, `worker.zip` 네 개가 보이면 됩니다. 코드는 4단계에서 함수를 만든 뒤 명령으로 올립니다.

**방법 B: GitHub에서 내려받아 콘솔에서 올리기**
저장소 → **Actions** → `main`의 가장 최근 **CI** 실행 → 아래 **Artifacts**의 `lambda-zips` 내려받기 → 압축 풀기.

---

## 4단계. Lambda 4개

**왜 4개인가.** 하는 일과 필요한 설정이 다른 것끼리 나눴습니다. 함수 하나에 다 넣으면 로그가 섞여 어디서 고장 났는지 찾기 어렵고, 1초면 끝나는 요청도 분석용 설정(5분·1GB)을 같이 쓰게 됩니다.

| 함수 | 하는 일 | 불리는 곳 | 고장 나면 |
| --- | --- | --- | --- |
| uploads | 사진 업로드 주소 발급 | `POST /uploads` | 사진을 못 올림 (글 붙여넣기는 됨) |
| start-analysis | 하루 횟수 확인, 작업 접수, 작업자 호출 | `POST /analyses` | 점검 접수가 안 됨 |
| get-analysis | 작업 결과 조회 | `GET /analyses/{id}` | 결과를 못 받음 |
| analysis-worker | 사진 읽기, Bedrock 분석, 결과 저장 | start-analysis가 비동기로 | 결과가 `failed`로 나옴 |

공통 코드(입력 검사, 작업 기록, 오류 메시지)는 `backend/src/core/`에 한 벌만 두고 네 함수가 나눠 씁니다. 3주차에 보관함·할 일 API가 생기면 그때 함수를 더합니다.

네 함수 모두 공통으로 이렇게 만듭니다. **Lambda** → **함수 생성** → **새로 작성**

| 항목 | 값 |
| --- | --- |
| 런타임 | **Node.js 22.x** |
| 아키텍처 | **arm64** (같은 성능에 더 쌈) |
| 실행 역할 | **학교 계정**: **기존 역할 사용** → `SafeRole-{사용자 이름}` (예: `SafeRole-sgu-202688`). 개인 계정: **기본 Lambda 권한을 가진 새 역할 생성** |

> **학교 계정은 역할을 고칠 수 없습니다** (`iam:PutRolePolicy` 거절). 대신 미리 만들어진 SafeRole을 네 함수가 같이 씁니다. 점검용 함수로 시험해 보니 S3 올리기·읽기·지우기, DynamoDB 쓰기·읽기·고치기, 작업자 Lambda 호출이 모두 허용되어 있었습니다. 그래서 아래 4-1의 **6번(권한 추가)은 건너뜁니다**.
> 대가: 함수마다 꼭 필요한 권한만 주는 "최소 권한"은 이 계정에서는 못 합니다. 개인 계정이나 4주차 SAM 배포(`infra/template.yaml`)에서는 함수마다 따로 권한을 줍니다.

함수별 값:

| 함수 이름 | 핸들러 | 메모리 | 제한 시간 | 권한 파일 |
| --- | --- | --- | --- | --- |
| `{접두사}easydoc-uploads` | `uploads.handler` | 256MB | 10초 | `uploads-policy.json` |
| `{접두사}easydoc-start-analysis` | `startAnalysis.handler` | 256MB | 10초 | `start-analysis-policy.json` |
| `{접두사}easydoc-get-analysis` | `getAnalysis.handler` | 256MB | 10초 | `get-analysis-policy.json` |
| `{접두사}easydoc-analysis-worker` | `worker.handler` | **1024MB** | **5분** | `worker-policy.json` |

### 4-1. 함수마다 할 일 (네 번 반복)
1. **함수 생성** (위 공통 값 + 이름)
2. **코드 올리기**
   - 방법 A (CloudShell):
     ```bash
     cd ~/Easy_document/backend && aws lambda update-function-code --function-name ${PREFIX}easydoc-uploads --zip-file fileb://dist/uploads.zip --query LastUpdateStatus
     ```
     (함수 이름과 zip 이름을 바꿔 가며 네 번. 네 함수를 모두 만든 뒤라면 아래 한 줄로 한꺼번에 올릴 수도 있습니다)
     ```bash
     cd ~/Easy_document/backend && for f in uploads:uploads start-analysis:startAnalysis get-analysis:getAnalysis analysis-worker:worker; do aws lambda update-function-code --function-name ${PREFIX}easydoc-${f%%:*} --zip-file fileb://dist/${f##*:}.zip --query FunctionName --output text; done
     ```
   - 방법 B (콘솔): **코드** 탭 → **업로드 위치** → .zip 파일
3. **핸들러 바꾸기**: **코드** 탭 아래 **런타임 설정** → 편집 → 핸들러를 표의 값으로 (기본값 `index.handler`가 아님에 주의)
4. **메모리·제한 시간**: **구성** 탭 → **일반 구성** → 편집
5. **환경 변수**: **구성** 탭 → **환경 변수** → 편집 (아래 4-2 표)
6. **권한 추가** (학교 계정은 건너뜀): **구성** 탭 → **권한** → 역할 이름 클릭(IAM으로 이동) → **권한 추가** → **인라인 정책 생성** → **JSON** → 아래 명령 출력 붙여넣기 → 정책 이름 `{접두사}easydoc-access`

   ```bash
   cd ~/Easy_document && bash infra/console/fill.sh infra/console/uploads-policy.json
   ```

   (함수에 맞는 파일 이름으로)

### 4-2. 환경 변수

버킷 이름 등 이름에는 접두사를 붙입니다.

| 함수 | 키 | 값 |
| --- | --- | --- |
| 모두 | `TABLE_NAME` | `{접두사}easydoc-app` |
| 모두 | `ALLOWED_ORIGINS` | `https://torgeleli22-lang.github.io,http://localhost:5173` |
| uploads, worker | `UPLOAD_BUCKET` | `{접두사}easydoc-uploads` |
| start-analysis | `WORKER_FUNCTION_NAME` | `{접두사}easydoc-analysis-worker` (분석 작업자 함수 이름) |
| start-analysis | `DAILY_ANALYSIS_LIMIT` | `100` |
| start-analysis | `DAILY_QUESTION_LIMIT` | `300` (문서에 질문하기·회신 초안 하루 상한. 비우면 300) |
Bedrock 리전(`us-east-1`)과 모델(`us.anthropic.claude-sonnet-5-5`)은 **코드에 고정**되어 있어 환경 변수로 넣지 않습니다. 예전에 넣은 `MODEL_ID`·`BEDROCK_REGION`·`FALLBACK_MODEL_ID`가 남아 있어도 쓰이지 않습니다.

`us.`는 **추론 프로필** 접두사로, 미국 리전들 중 여유 있는 곳에서 처리한다는 뜻입니다. 그래서 `BEDROCK_REGION`도 미국 리전(`us-east-1`)이어야 합니다. Lambda는 서울에 두고 Bedrock만 버지니아로 부르는 구성이라, 문서 내용이 분석하는 동안 미국 리전을 거칩니다(저장은 하지 않음).

### 4-3. 작업자 비동기 호출 설정
접수 Lambda(`start-analysis`)는 작업자를 **비동기로** 부릅니다. "맡겼다"는 답만 받고 바로 돌아오므로 분석이 1~2분 걸려도 접수는 즉시 끝납니다.
작업자가 실패해도 **다시 시도하지 않게** 설정합니다. 같은 문서를 두 번 분석하면 AI 요금이 두 번 나가기 때문입니다.

`{접두사}easydoc-analysis-worker` → **구성** 탭 → **비동기식 호출** → 편집

| 항목 | 값 | 이유 |
| --- | --- | --- |
| 최대 이벤트 사용 기간 | **1시간** | 그보다 오래 기다린 호출은 화면이 이미 포기함 |
| 재시도 횟수 | **0** | 중복 과금 방지. 실패 사유는 작업 기록에 남아 화면에 보임 |

CloudShell로 하려면:

```bash
aws lambda put-function-event-invoke-config --function-name ${PREFIX}easydoc-analysis-worker --maximum-retry-attempts 0 --maximum-event-age-in-seconds 3600
```

(선택) **동시 실행 상한**: 작업자에 **구성 → 동시성 → 예약된 동시성**을 3 정도로 주면 동시에 도는 AI 호출 수가 묶여 비용 상한이 생깁니다. 다만 계정 전체 한도가 작으면(새 계정은 10) 설정이 거절됩니다. 그때는 넘어가세요. 분석 접수 요청 수 제한(5-5)과 하루 상한(100건)이 비용을 막습니다.

```bash
aws lambda get-account-settings --query 'AccountLimit.[ConcurrentExecutions,UnreservedConcurrentExecutions]'
```

첫 숫자가 100 이상이면 예약 동시성을 걸어도 됩니다.

### 4-4. 로그 보관 기간
함수를 한 번 실행하면 **CloudWatch** → **로그 그룹**에 `/aws/lambda/{접두사}easydoc-…`가 생깁니다. 각각 → **작업** → **보존 설정 편집** → **2주(14일)**. 기본값은 "만료 없음"이라 계속 쌓입니다.

✅ 확인: 콘솔 **테스트** 탭에서 이벤트를 만들어 실행합니다. 아직 API Gateway가 없어도 Lambda만으로 서버 전체를 시험할 수 있습니다.

1. `{접두사}easydoc-get-analysis`에 아래 이벤트 → **404 "점검 결과를 찾을 수 없어요"** 가 나오면 DynamoDB 권한까지 정상입니다(403이나 500이면 권한·환경 변수 확인).
   ```json
   {"headers":{"origin":"https://torgeleli22-lang.github.io"},"pathParameters":{"id":"00000000-0000-4000-8000-000000000000"}}
   ```
2. `{접두사}easydoc-uploads`에 아래 이벤트 → **200**과 `uploadId`, `slots`
   ```json
   {"headers":{"origin":"https://torgeleli22-lang.github.io"},"body":"{\"contentTypes\":[\"image/jpeg\"]}"}
   ```
3. `{접두사}easydoc-start-analysis`에 아래 이벤트 → **202**와 `id` (응답의 `id`를 복사)
   ```json
   {"headers":{"origin":"https://torgeleli22-lang.github.io"},"body":"{\"kind\":\"text\",\"text\":\"신청서 제출 마감은 2026년 12월 10일입니다. 기한을 넘기면 접수되지 않습니다.\"}"}
   ```
4. 30초~1분 뒤, 1번 이벤트의 `id`를 3번에서 받은 값으로 바꿔 `{접두사}easydoc-get-analysis`를 다시 실행 → `"status":"done"`과 분석 결과
   - `"status":"failed"`면 메시지를 보고, `{접두사}easydoc-analysis-worker`의 CloudWatch 로그에서 `bedrock error`를 찾으세요. `name`이 `AccessDeniedException`이면 권한·모델 신청 문제, `ValidationException`이면 `MODEL_ID`가 틀린 것입니다.

이 4번까지 통과하면 **AI 분석이 실제로 동작하는 것**입니다.

---

## 5단계. API Gateway: 서버 주소

### 5-1. API와 경로 만들기
**API Gateway** → **API 생성** → **REST API** → 구축 → 새 API, 이름 `{접두사}easydoc-api`, 엔드포인트 유형 **지역**

리소스 만들기 (**리소스 생성**):

| 리소스 경로 | 상위 | CORS 체크 |
| --- | --- | --- |
| `/uploads` | `/` | ☑ |
| `/analyses` | `/` | ☑ |
| `/{id}` | `/analyses` | ☑ |

메서드 만들기 (각 리소스 선택 → **메서드 생성**):

| 리소스 | 메서드 | 통합 유형 | Lambda 프록시 통합 | 함수 |
| --- | --- | --- | --- | --- |
| `/uploads` | POST | Lambda 함수 | **켜기** | `{접두사}easydoc-uploads` |
| `/analyses` | POST | Lambda 함수 | **켜기** | `{접두사}easydoc-start-analysis` |
| `/analyses/{id}` | GET | Lambda 함수 | **켜기** | `{접두사}easydoc-get-analysis` |

"API Gateway에 Lambda 호출 권한을 추가할까요?"가 나오면 확인을 누릅니다.

### 5-2. CORS
리소스마다(`/uploads`, `/analyses`, `/analyses/{id}`) 선택 → **CORS 활성화**

| 항목 | 값 |
| --- | --- |
| 게이트웨이 응답 | ☑ 기본 4XX, ☑ 기본 5XX |
| Access-Control-Allow-Methods | 그 리소스의 메서드 + OPTIONS |
| Access-Control-Allow-Headers | `content-type` |
| Access-Control-Allow-Origin | `*` |

사전 요청(OPTIONS)에 `*`를 쓰는 이유: 쿠키를 쓰지 않고, 실제 응답은 Lambda가 허용된 화면 주소일 때만 내보내기 때문입니다.

### 5-3. 요청 수 초과 응답을 쉬운 말로
왼쪽 **게이트웨이 응답** → **제한됨(Throttled)** → 편집
- 상태 코드: `429`
- 응답 헤더: `Access-Control-Allow-Origin` = `'*'` (작은따옴표 포함)
- 응답 템플릿: 콘텐츠 유형 `application/json`, 본문은 아래 파일 내용

```bash
cat infra/console/throttled-response.json
```

### 5-4. 배포
**API 배포** → 새 스테이지 `prod` → 배포.
스테이지 화면의 **호출 URL**(`https://….execute-api.ap-northeast-2.amazonaws.com/prod`)이 **서버 주소**입니다. 메모하세요.

### 5-5. 경로별 요청 수 제한
콘솔에서는 스테이지 기본값만 쉽게 바꿀 수 있어서, 경로별 값은 명령으로 넣습니다. `API_ID`는 호출 URL의 `https://` 바로 뒤 10자리입니다.

```bash
API_ID=여기에_10자리
```

```bash
aws apigateway update-stage --rest-api-id $API_ID --stage-name prod --query methodSettings --patch-operations '[
  {"op":"replace","path":"/*/*/throttling/rateLimit","value":"5"},
  {"op":"replace","path":"/*/*/throttling/burstLimit","value":"10"},
  {"op":"replace","path":"/~1analyses/POST/throttling/rateLimit","value":"0.2"},
  {"op":"replace","path":"/~1analyses/POST/throttling/burstLimit","value":"3"},
  {"op":"replace","path":"/~1uploads/POST/throttling/rateLimit","value":"0.5"},
  {"op":"replace","path":"/~1uploads/POST/throttling/burstLimit","value":"3"},
  {"op":"replace","path":"/~1analyses~1{id}/GET/throttling/rateLimit","value":"10"},
  {"op":"replace","path":"/~1analyses~1{id}/GET/throttling/burstLimit","value":"20"}
]'
```

(`{id}`의 중괄호 때문에 짧은 형식(`op=replace,path=…`)으로 쓰면 CLI가 오류를 냅니다. 그래서 JSON 형식으로 씁니다.)

| 경로 | 초당 | 순간 최대 | 이유 |
| --- | --- | --- | --- |
| 전체 기본 | 5 | 10 | |
| `POST /analyses` | 0.2 | 3 | AI 비용이 드는 유일한 경로 |
| `POST /uploads` | 0.5 | 3 | |
| `GET /analyses/{id}` | 10 | 20 | 화면이 2초마다 결과를 물어봄 |

✅ 확인 (CloudShell, `API=` 뒤에 서버 주소):

```bash
API=https://여기에_서버주소/prod
```

```bash
curl -s -X POST "$API/analyses" -H 'origin: https://torgeleli22-lang.github.io' -H 'content-type: application/json' -d '{"kind":"text","text":"신청서 제출 마감은 2026년 12월 10일입니다."}'
```

`{"id":"…","status":"queued"}`가 나오면 그 id로 확인합니다.

```bash
curl -s "$API/analyses/여기에_id" -H 'origin: https://torgeleli22-lang.github.io' | head -c 300; echo
```

`"status":"done"`이 나올 때까지 몇 번 반복하세요. 허용되지 않은 출처로 막히는지도 확인합니다.

```bash
curl -s -o /dev/null -w '%{http_code}\n' "$API/analyses/00000000-0000-4000-8000-000000000000" -H 'origin: https://evil.example'
```

`403`이면 통과입니다.

---

## 6단계. 감시와 알림

### 6-1. 알림 받을 곳 (SNS)
**SNS** → **주제** → 생성 → 표준, 이름 `{접두사}easydoc-alerts` → **구독 생성** → 프로토콜 이메일, 내 이메일 → 받은 메일의 **Confirm subscription** 클릭

### 6-2. 알람 3개
콘솔(**CloudWatch** → **경보** → **경보 생성**)로 만들어도 되고, 아래 명령으로 한 번에 만들어도 됩니다.

| 알람 | 지표 | 조건 |
| --- | --- | --- |
| 작업자 오류 | Lambda `{접두사}easydoc-analysis-worker` · Errors | 5분 합계 ≥ 1 |
| 서버 오류 | API Gateway `{접두사}easydoc-api` · 5XXError | 5분 합계 ≥ 5 |
| 호출 급증 | API Gateway `{접두사}easydoc-api` · Count | 5분 합계 ≥ 600 |

```bash
TOPIC=$(aws sns list-topics --query "Topics[?ends_with(TopicArn, ':${PREFIX}easydoc-alerts')].TopicArn" --output text)
alarm() { aws cloudwatch put-metric-alarm --alarm-name "$1" --namespace "$2" --metric-name "$3" --dimensions "$4" --statistic "$5" --period 300 --evaluation-periods 1 --threshold "$6" --comparison-operator GreaterThanOrEqualToThreshold --treat-missing-data notBreaching --alarm-actions "$TOPIC"; }
alarm ${PREFIX}easydoc-worker-errors AWS/Lambda Errors Name=FunctionName,Value=${PREFIX}easydoc-analysis-worker Sum 1
alarm ${PREFIX}easydoc-api-5xx AWS/ApiGateway 5XXError Name=ApiName,Value=${PREFIX}easydoc-api Sum 5
alarm ${PREFIX}easydoc-api-spike AWS/ApiGateway Count Name=ApiName,Value=${PREFIX}easydoc-api Sum 600
aws cloudwatch describe-alarms --alarm-name-prefix ${PREFIX}easydoc --query 'MetricAlarms[].[AlarmName,StateValue]' --output table
```

### 6-3. 예산
**Billing and Cost Management** → **예산** → 예산 생성 → 비용 예산, 월별, 금액 **$30** → 알림 임계값 **실제 80%**, **예상 100%** → 이메일

✅ 확인: 알람 3개가 `OK` 또는 `INSUFFICIENT_DATA`로 보이면 통과입니다(아직 데이터가 없어서).

---

## 7단계. 화면 연결

5-4단계의 **서버 주소**를 Claude에게 알려 주세요. `frontend/.env.production`에 넣어 PR로 올립니다. 합치면 GitHub Pages가 다시 배포되면서:

- 체험판 표시가 사라지고
- 실제 문서 사진·글이 실제로 분석됩니다.

✅ 최종 확인: 사이트에서 실제 문서 사진을 올려 결과가 나오면 **1주차 완료(G1)** 입니다.

---

## 문제가 생겼을 때

| 증상 | 먼저 볼 곳 |
| --- | --- |
| 무엇을 만들든 `explicit deny in an identity-based policy` | 이름 규칙(0-4). 접두사를 붙였는지, `echo $PREFIX`가 비어 있지 않은지 |
| Lambda 테스트에서 500 `서버에 문제가 생겼어요` | 그 함수의 CloudWatch 로그. `환경 변수 …이(가) 없습니다`면 4-2 확인 |
| `AccessDeniedException` | 오류 메시지의 동작 이름(`dynamodb:PutItem` 등)이 그 함수의 인라인 정책에 있는지, 계정 번호가 맞는지. 학교 계정은 SafeRole에 그 권한이 없는 것이니 관리자에게 요청 |
| CLI에서 `aws lambda invoke`가 `explicit deny` | 학교 계정은 사용자가 Lambda를 직접 실행할 수 없음. 콘솔 **테스트** 탭으로 실행 |
| 분석이 `failed`, 로그에 `bedrock error` `AccessDeniedException` | 0-2 모델 신청 상태, 실행 역할에 `bedrock:InvokeModel`이 있는지 |
| 분석이 `failed`, 로그에 `bedrock error` `ValidationException` | 작업자에 최신 코드가 올라갔는지(`unzip -p dist/worker.zip worker.mjs \| grep -c us.anthropic.claude-sonnet-5-5`가 1 이상), 메시지 내용 |
| 브라우저에서 CORS 오류 | 5-2를 리소스 세 개 모두에 했는지, 5-4 **다시 배포**했는지 (API Gateway는 고친 뒤 배포해야 반영됨) |
| 사진 올리기 실패 | 1-4 S3 CORS |
| `오늘 점검할 수 있는 횟수를 모두 썼어요` | 하루 상한(100). 한국 시간 자정에 초기화 |
| 계속 `queued` | start-analysis의 `WORKER_FUNCTION_NAME`이 작업자 함수 이름과 같은지, start-analysis 정책에 `lambda:InvokeFunction`이 있는지, 작업자 CloudWatch 로그 |

## 나중에: 지우고 SAM으로 다시 만들기 (4주차)

손으로 만든 것과 `infra/template.yaml`은 같은 구성입니다. 4주차에 콘솔로 만든 것을 지우고 `sam deploy` 한 줄로 다시 만들어 보면, 손으로 만든 것과 코드로 만든 것의 차이(시간, 실수, 재현성)를 직접 비교할 수 있습니다.

지울 때는 기대는 관계의 거꾸로 합니다: 알람·SNS → API Gateway → Lambda 함수 → IAM 역할 → DynamoDB → S3(비운 뒤).
