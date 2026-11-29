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
| Lambda 4개 | 실제 일 | 요청이 없으면 비용 0, 역할별로 권한을 따로 줄 수 있음 | EC2·컨테이너: 늘 켜져 있어 비용이 들고 관리할 것이 많음 |
| SQS (+ DLQ) | 분석 작업 대기줄 | API Gateway는 응답을 약 30초만 기다리는데 분석은 1~2분. 동시 처리 수를 묶어 비용 상한을 만들고, 실패를 다시 시도하지 않아 중복 과금을 막음 | Lambda 비동기 호출 + 예약 동시성: 새 계정은 동시 실행 한도(10) 때문에 예약을 걸면 만들어지지 않음 |
| Aurora PostgreSQL Serverless v2 + Data API | 분석 작업 기록, 하루 분석 횟수, (3주차) 사용자 문서·할 일·핵심어 | 달력·일정·보관함은 날짜 범위·정렬·집계·핵심어 검색이 핵심 → SQL이 기능 확장에 유리. DB를 하나로 통일. 0 ACU 일시정지로 놀 때 비용 최소, Data API로 Lambda는 VPC 밖 | DynamoDB: 키 조회·자동 삭제에 강하지만 집계·검색이 약하고 DB가 둘이 됨. RDS 상시 인스턴스: 월 $15~25 상시 비용, 연결 관리 |
| S3 | 사진 임시 보관 | 브라우저가 서버를 거치지 않고 직접 올림. API Gateway 요청 한도(10MB)로는 사진 여러 장을 못 받음 | 사진을 API로 직접 보내기: 크기 한도에 걸리고 Lambda 비용이 늘어남 |
| Bedrock | Claude 호출 | API 키 없이 IAM 권한으로 호출 → 유출될 비밀키가 없음. **Lambda 실행 역할에만 권한을 줘서 Lambda 코드로만 접근 가능** | Anthropic API 직접 호출: 키 보관·교체 부담 |
| CloudWatch + SNS + Budgets | 감시와 알림 | 오류·호출 급증·처리 못 한 작업·예산을 이메일로 | — |

---

## 0단계. 준비

### 0-1. 계정 보안
1. 루트 계정으로 로그인 → 오른쪽 위 계정 이름 → **보안 자격 증명** → **MFA 할당** → 휴대폰 인증 앱 등록
2. (권장) 일상 작업은 루트 대신 관리자 사용자로 합니다. **IAM Identity Center**에서 사용자를 만들고 `AdministratorAccess` 권한 세트를 연결한 뒤, 그 사용자로 로그인하세요.

### 0-2. Bedrock 모델 사용 신청
1. 서비스 검색 → **Amazon Bedrock** → 왼쪽 **Model access** (또는 "모델 액세스")
2. Anthropic **Claude Opus 5**, **Claude Opus 4.8** 사용 요청 → 사용 목적 입력 → 제출
3. 화면이 다르거나 이미 "사용 가능"으로 나오면 넘어갑니다.

✅ 확인: 두 모델의 상태가 "액세스 권한 부여됨"(Access granted)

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

아래 표에 나오는 이름은 모두 `{접두사}`를 붙여서 만드세요. 예: `{접두사}easydoc-db` → `sgu-000000-easydoc-db`.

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

## 2단계. Aurora PostgreSQL: 데이터베이스

분석 작업 기록과 하루 분석 횟수를 둡니다(3주차부터 사용자 문서·할 일도). 쓰지 않으면 **0 ACU로 일시정지**해서 저장 비용만 남고,
첫 요청이 오면 약 15초 걸려 깨어납니다. 서버와 화면은 그동안 기다렸다 다시 시도하도록 만들어 두었습니다.

### 2-1. 클러스터 만들기
**Aurora and RDS** → **데이터베이스 생성** → **표준 생성**. 만드는 데 10~15분 걸립니다.

| 항목 | 값 | 이유 |
| --- | --- | --- |
| 엔진 유형 | **Aurora (PostgreSQL Compatible)** | |
| 엔진 버전 | 기본값(가장 최근) | 0 ACU 일시정지와 Data API를 지원하는 버전 |
| 템플릿 | 개발/테스트 | |
| DB 클러스터 식별자 | `{접두사}easydoc-db` | |
| 마스터 사용자 이름 | `easydoc_admin` | |
| 자격 증명 관리 | **AWS Secrets Manager에서 관리** | 비밀번호를 사람이 보지 않고, Lambda는 비밀을 읽을 권한만 받음 |
| 클러스터 스토리지 구성 | Aurora Standard | 사용량이 적을 때 더 쌈 |
| 인스턴스 구성 | **Serverless v2**, 최소 **0 ACU**, 최대 **2 ACU** | 놀 때 0, 바쁠 때도 2를 넘지 않음(비용 상한) |
| 자동 일시 중지 | 켬, **5분**(300초) 뒤 | 마지막 요청 5분 뒤 잠듦 |
| 가용성 및 내구성 | Aurora 복제본 생성 안 함 | 포트폴리오 규모 |
| 컴퓨팅 리소스 | EC2 연결 안 함 | |
| VPC / 서브넷 그룹 | 기본값 | Lambda는 Data API로 붙으므로 VPC 안 경로가 필요 없음 |
| 퍼블릭 액세스 | **아니요** | 인터넷에서 DB 포트로 직접 접속 불가 |
| VPC 보안 그룹 | 기본값 (인바운드 규칙 추가 안 함) | |
| **RDS Data API** | **☑ 활성화** | Lambda가 HTTP로 SQL을 보내는 통로. 꼭 켜세요 |
| 추가 구성 → 초기 데이터베이스 이름 | `easydoc` | |
| 백업 보존 기간 | 1일 | |
| 암호화 | 활성화(기본값) | |
| 삭제 방지 | 끔 | 4주차에 지우고 SAM으로 다시 만들 예정 |

> 학교 계정에서 "자격 증명 관리: Secrets Manager"로 만들 때 권한 오류가 나면, 오류 메시지를 그대로 Claude에게 보여 주세요.
> RDS가 자동으로 만드는 비밀의 이름(`rds!cluster-…`)이 이름 규칙과 부딪힐 수 있습니다.

### 2-2. 클러스터 정보를 CloudShell에 저장
상태가 **사용 가능**이 되면 CloudShell에서 실행합니다. 이후 단계가 이 값을 씁니다.

```bash
read -r CLUSTER_ARN SECRET_ARN < <(aws rds describe-db-clusters --db-cluster-identifier ${PREFIX}easydoc-db --query 'DBClusters[0].[DBClusterArn,MasterUserSecret.SecretArn]' --output text) && printf 'export DB_CLUSTER_ARN=%s DB_SECRET_ARN=%s DB_NAME=easydoc\n' "$CLUSTER_ARN" "$SECRET_ARN" >> ~/.bashrc && source ~/.bashrc && echo "$DB_CLUSTER_ARN" && echo "$DB_SECRET_ARN"
```

두 줄(`arn:aws:rds:…:cluster:…`, `arn:aws:secretsmanager:…`)이 출력되면 됩니다. `None`이 나오면 2-1의 자격 증명 관리 설정을 확인하세요.

### 2-3. 표 만들기
`backend/db/schema.sql`을 실행합니다. 여러 번 실행해도 안전합니다. 처음에는 DB가 깨어나느라 30초쯤 기다릴 수 있습니다.

```bash
cd ~/Easy_document/backend && npm ci && npm run db:migrate
```

`✓ create table …` 세 줄과 `완료: 문장 3개`가 나오면 됩니다.
(콘솔로 하려면: **Aurora and RDS** → **쿼리 편집기** → 클러스터 `{접두사}easydoc-db`, Secrets Manager ARN, 데이터베이스 `easydoc`로 연결 → `schema.sql` 내용을 붙여넣고 실행)

✅ 확인:

```bash
aws rds-data execute-statement --resource-arn "$DB_CLUSTER_ARN" --secret-arn "$DB_SECRET_ARN" --database easydoc --sql "select table_name from information_schema.tables where table_schema = 'public' order by 1" --query 'records[*][0].stringValue' --output text
```

`analysis_daily_counts  analysis_jobs`가 나오면 통과입니다.

---

## 3단계. SQS: 분석 대기열

**실패 보관함(DLQ)을 먼저** 만듭니다. 본 대기열이 DLQ를 가리키기 때문입니다.

### 3-1. 실패 보관함
**SQS** → **대기열 생성**

| 항목 | 값 |
| --- | --- |
| 유형 | 표준 |
| 이름 | `{접두사}easydoc-analysis-dlq` |
| 메시지 보존 기간 | 4일 |
| 암호화 | SSE-SQS (기본값) |

### 3-2. 분석 대기열
**대기열 생성**

| 항목 | 값 | 이유 |
| --- | --- | --- |
| 유형 | 표준 | |
| 이름 | `{접두사}easydoc-analysis` | |
| 표시 제한 시간 | **6분** (360초) | 작업자 제한 시간(5분)보다 길어야 처리 중인 작업이 다시 나오지 않음 |
| 메시지 보존 기간 | **1시간** | 그보다 오래 기다린 작업은 화면이 이미 포기함 |
| 배달 못한 편지 대기열 | 활성화 → `{접두사}easydoc-analysis-dlq`, **최대 수신 수 `1`** | 실패해도 다시 시도하지 않음(중복 과금 방지) |
| 암호화 | SSE-SQS | |

생성 후 대기열 화면의 **URL**을 메모해 둡니다(5단계에서 씀).

✅ 확인:

```bash
aws sqs get-queue-attributes --queue-url $(aws sqs get-queue-url --queue-name ${PREFIX}easydoc-analysis --query QueueUrl --output text) --attribute-names VisibilityTimeout MessageRetentionPeriod RedrivePolicy
```

`VisibilityTimeout` 360, `MessageRetentionPeriod` 3600, `RedrivePolicy`에 `maxReceiveCount":1`이면 통과입니다.

---

## 4단계. Lambda 코드 zip 준비

두 방법 중 하나를 고르세요.

**방법 A: CloudShell에서 만들고 그대로 올리기 (추천)**

```bash
cd ~/Easy_document/backend && npm ci && npm run package && ls dist/*.zip
```

`uploads.zip`, `startAnalysis.zip`, `getAnalysis.zip`, `worker.zip` 네 개가 보이면 됩니다. 코드는 5단계에서 함수를 만든 뒤 명령으로 올립니다.

**방법 B: GitHub에서 내려받아 콘솔에서 올리기**
저장소 → **Actions** → `main`의 가장 최근 **CI** 실행 → 아래 **Artifacts**의 `lambda-zips` 내려받기 → 압축 풀기.

---

## 5단계. Lambda 4개

네 함수 모두 공통으로 이렇게 만듭니다. **Lambda** → **함수 생성** → **새로 작성**

| 항목 | 값 |
| --- | --- |
| 런타임 | **Node.js 22.x** |
| 아키텍처 | **arm64** (같은 성능에 더 쌈) |
| 실행 역할 | **기본 Lambda 권한을 가진 새 역할 생성** (로그 쓰기 권한만 들어 있음. 나머지는 아래에서 함수마다 추가) |

함수별 값:

| 함수 이름 | 핸들러 | 메모리 | 제한 시간 | 권한 파일 |
| --- | --- | --- | --- | --- |
| `{접두사}easydoc-uploads` | `uploads.handler` | 256MB | **25초** | `uploads-policy.json` |
| `{접두사}easydoc-start-analysis` | `startAnalysis.handler` | 256MB | **25초** | `start-analysis-policy.json` |
| `{접두사}easydoc-get-analysis` | `getAnalysis.handler` | 256MB | **25초** | `get-analysis-policy.json` |
| `{접두사}easydoc-analysis-worker` | `worker.handler` | **1024MB** | **5분** | `worker-policy.json` |

### 5-1. 함수마다 할 일 (네 번 반복)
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
5. **환경 변수**: **구성** 탭 → **환경 변수** → 편집 (아래 5-2 표)
6. **권한 추가**: **구성** 탭 → **권한** → 역할 이름 클릭(IAM으로 이동) → **권한 추가** → **인라인 정책 생성** → **JSON** → 아래 명령 출력 붙여넣기 → 정책 이름 `{접두사}easydoc-access`

   ```bash
   cd ~/Easy_document && bash infra/console/fill.sh infra/console/uploads-policy.json
   ```

   (함수에 맞는 파일 이름으로)

### 5-2. 환경 변수

`QUEUE_URL`은 3단계에서 메모한 대기열 URL입니다. 버킷 이름에는 계정 번호를 넣습니다.

| 함수 | 키 | 값 |
| --- | --- | --- |
| start-analysis, get-analysis, worker | `DB_CLUSTER_ARN` | 2-2에서 출력된 `arn:aws:rds:…` (CloudShell에서 `echo $DB_CLUSTER_ARN`) |
| start-analysis, get-analysis, worker | `DB_SECRET_ARN` | 2-2에서 출력된 `arn:aws:secretsmanager:…` (`echo $DB_SECRET_ARN`) |
| start-analysis, get-analysis, worker | `DB_NAME` | `easydoc` |
| worker | `DB_RESUME_WAIT_MS` | `60000` (작업자는 DB가 깨어나기를 1분까지 기다림) |
| 모두 | `ALLOWED_ORIGINS` | `https://torgeleli22-lang.github.io,http://localhost:5173` |
| uploads, worker | `UPLOAD_BUCKET` | `{접두사}easydoc-uploads` |
| start-analysis | `QUEUE_URL` | `https://sqs.ap-northeast-2.amazonaws.com/계정번호/{접두사}easydoc-analysis` |
| start-analysis | `DAILY_ANALYSIS_LIMIT` | `100` |
| worker | `MODEL_ID` | `anthropic.claude-opus-5` |
| worker | `FALLBACK_MODEL_ID` | `anthropic.claude-opus-4-8` |

### 5-3. 작업자에 대기열 연결
`{접두사}easydoc-analysis-worker` → **트리거 추가** → **SQS**

| 항목 | 값 | 이유 |
| --- | --- | --- |
| SQS 대기열 | `{접두사}easydoc-analysis` | |
| 배치 크기 | `1` | 문서 하나씩 처리 |
| 최대 동시성 | `3` | 동시에 도는 AI 호출 수 = 비용 상한 |

"권한이 없다"는 오류가 나면 worker 인라인 정책(SQS 읽기 권한)을 먼저 넣었는지 확인하세요.

### 5-4. 로그 보관 기간
함수를 한 번 실행하면 **CloudWatch** → **로그 그룹**에 `/aws/lambda/{접두사}easydoc-…`가 생깁니다. 각각 → **작업** → **보존 설정 편집** → **2주(14일)**. 기본값은 "만료 없음"이라 계속 쌓입니다.

✅ 확인: 콘솔 **테스트** 탭에서 이벤트를 만들어 실행합니다. 아직 API Gateway가 없어도 Lambda만으로 서버 전체를 시험할 수 있습니다.

1. `{접두사}easydoc-get-analysis`에 아래 이벤트 → **404 "점검 결과를 찾을 수 없어요"** 가 나오면 Aurora(Data API) 권한까지 정상입니다(403이나 500이면 권한·환경 변수 확인. DB가 자고 있으면 첫 실행은 15초쯤 걸리거나 503 "서버를 깨우고 있어요"가 나올 수 있으니 한 번 더 실행).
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
   - `"status":"failed"`면 메시지를 보고, `{접두사}easydoc-analysis-worker`의 CloudWatch 로그에서 `bedrock error`를 찾으세요. Bedrock 권한·모델 신청 문제일 가능성이 큽니다.

이 4번까지 통과하면 **AI 분석이 실제로 동작하는 것**입니다.

---

## 6단계. API Gateway: 서버 주소

### 6-1. API와 경로 만들기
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

### 6-2. CORS
리소스마다(`/uploads`, `/analyses`, `/analyses/{id}`) 선택 → **CORS 활성화**

| 항목 | 값 |
| --- | --- |
| 게이트웨이 응답 | ☑ 기본 4XX, ☑ 기본 5XX |
| Access-Control-Allow-Methods | 그 리소스의 메서드 + OPTIONS |
| Access-Control-Allow-Headers | `content-type` |
| Access-Control-Allow-Origin | `*` |

사전 요청(OPTIONS)에 `*`를 쓰는 이유: 쿠키를 쓰지 않고, 실제 응답은 Lambda가 허용된 화면 주소일 때만 내보내기 때문입니다.

### 6-3. 요청 수 초과 응답을 쉬운 말로
왼쪽 **게이트웨이 응답** → **제한됨(Throttled)** → 편집
- 상태 코드: `429`
- 응답 헤더: `Access-Control-Allow-Origin` = `'*'` (작은따옴표 포함)
- 응답 템플릿: 콘텐츠 유형 `application/json`, 본문은 아래 파일 내용

```bash
cat infra/console/throttled-response.json
```

### 6-4. 배포
**API 배포** → 새 스테이지 `prod` → 배포.
스테이지 화면의 **호출 URL**(`https://….execute-api.ap-northeast-2.amazonaws.com/prod`)이 **서버 주소**입니다. 메모하세요.

### 6-5. 경로별 요청 수 제한
콘솔에서는 스테이지 기본값만 쉽게 바꿀 수 있어서, 경로별 값은 명령으로 넣습니다. `API_ID`는 호출 URL의 `https://` 바로 뒤 10자리입니다.

```bash
API_ID=여기에_10자리
```

```bash
aws apigateway update-stage --rest-api-id $API_ID --stage-name prod --patch-operations \
  'op=replace,path=/*/*/throttling/rateLimit,value=5' \
  'op=replace,path=/*/*/throttling/burstLimit,value=10' \
  'op=replace,path=/~1analyses/POST/throttling/rateLimit,value=0.2' \
  'op=replace,path=/~1analyses/POST/throttling/burstLimit,value=3' \
  'op=replace,path=/~1uploads/POST/throttling/rateLimit,value=0.5' \
  'op=replace,path=/~1uploads/POST/throttling/burstLimit,value=3' \
  'op=replace,path=/~1analyses~1{id}/GET/throttling/rateLimit,value=10' \
  'op=replace,path=/~1analyses~1{id}/GET/throttling/burstLimit,value=20' \
  --query methodSettings
```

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

## 7단계. 감시와 알림

### 7-1. 알림 받을 곳 (SNS)
**SNS** → **주제** → 생성 → 표준, 이름 `{접두사}easydoc-alerts` → **구독 생성** → 프로토콜 이메일, 내 이메일 → 받은 메일의 **Confirm subscription** 클릭

### 7-2. 알람 4개
콘솔(**CloudWatch** → **경보** → **경보 생성**)로 만들어도 되고, 아래 명령으로 한 번에 만들어도 됩니다.

| 알람 | 지표 | 조건 |
| --- | --- | --- |
| 처리 못 한 작업 | SQS `{접두사}easydoc-analysis-dlq` · ApproximateNumberOfMessagesVisible | 5분 최대 ≥ 1 |
| 작업자 오류 | Lambda `{접두사}easydoc-analysis-worker` · Errors | 5분 합계 ≥ 1 |
| 서버 오류 | API Gateway `{접두사}easydoc-api` · 5XXError | 5분 합계 ≥ 5 |
| 호출 급증 | API Gateway `{접두사}easydoc-api` · Count | 5분 합계 ≥ 600 |

```bash
TOPIC=$(aws sns list-topics --query "Topics[?ends_with(TopicArn, ':${PREFIX}easydoc-alerts')].TopicArn" --output text)
alarm() { aws cloudwatch put-metric-alarm --alarm-name "$1" --namespace "$2" --metric-name "$3" --dimensions "$4" --statistic "$5" --period 300 --evaluation-periods 1 --threshold "$6" --comparison-operator GreaterThanOrEqualToThreshold --treat-missing-data notBreaching --alarm-actions "$TOPIC"; }
alarm ${PREFIX}easydoc-dead-letter AWS/SQS ApproximateNumberOfMessagesVisible Name=QueueName,Value=${PREFIX}easydoc-analysis-dlq Maximum 1
alarm ${PREFIX}easydoc-worker-errors AWS/Lambda Errors Name=FunctionName,Value=${PREFIX}easydoc-analysis-worker Sum 1
alarm ${PREFIX}easydoc-api-5xx AWS/ApiGateway 5XXError Name=ApiName,Value=${PREFIX}easydoc-api Sum 5
alarm ${PREFIX}easydoc-api-spike AWS/ApiGateway Count Name=ApiName,Value=${PREFIX}easydoc-api Sum 600
aws cloudwatch describe-alarms --alarm-name-prefix ${PREFIX}easydoc --query 'MetricAlarms[].[AlarmName,StateValue]' --output table
```

### 7-3. 예산
**Billing and Cost Management** → **예산** → 예산 생성 → 비용 예산, 월별, 금액 **$30** → 알림 임계값 **실제 80%**, **예상 100%** → 이메일

✅ 확인: 알람 4개가 `OK` 또는 `INSUFFICIENT_DATA`로 보이면 통과입니다(아직 데이터가 없어서).

---

## 8단계. 화면 연결

6-4단계의 **서버 주소**를 Claude에게 알려 주세요. `frontend/.env.production`에 넣어 PR로 올립니다. 합치면 GitHub Pages가 다시 배포되면서:

- 체험판 표시가 사라지고
- 실제 문서 사진·글이 실제로 분석됩니다.

✅ 최종 확인: 사이트에서 실제 문서 사진을 올려 결과가 나오면 **1주차 완료(G1)** 입니다.

---

## 문제가 생겼을 때

| 증상 | 먼저 볼 곳 |
| --- | --- |
| 무엇을 만들든 `explicit deny in an identity-based policy` | 이름 규칙(0-4). 접두사를 붙였는지, `echo $PREFIX`가 비어 있지 않은지 |
| Lambda 테스트에서 500 `서버에 문제가 생겼어요` | 그 함수의 CloudWatch 로그. `환경 변수 …이(가) 없습니다`면 5-2 확인 |
| `AccessDeniedException` | 오류 메시지의 동작 이름(`rds-data:ExecuteStatement`, `secretsmanager:GetSecretValue` 등)이 그 함수의 인라인 정책에 있는지, ARN이 맞는지 |
| 503 `서버를 깨우고 있어요`가 계속 | Aurora가 깨어나는 중. 1분 안에 풀리지 않으면 클러스터 상태(사용 가능인지)와 2-1의 Data API 활성화를 확인 |
| `HttpEndpointNotEnabledException` | 2-1의 **RDS Data API** 활성화를 켜지 않음. 클러스터 → 수정에서 켤 수 있음 |
| 분석이 `failed`, 로그에 `bedrock error` 403 | 0-2 모델 신청 상태. 오류에 나온 동작 이름이 `bedrock-mantle:CreateInference`와 다르면 그 이름을 Claude에게 알려 주세요 |
| 브라우저에서 CORS 오류 | 6-2를 리소스 세 개 모두에 했는지, 6-4 **다시 배포**했는지 (API Gateway는 고친 뒤 배포해야 반영됨) |
| 사진 올리기 실패 | 1-4 S3 CORS |
| `오늘 점검할 수 있는 횟수를 모두 썼어요` | 하루 상한(100). 한국 시간 자정에 초기화 |
| 계속 `queued` | 5-3 트리거가 켜져 있는지, 3-2 표시 제한 시간이 5분보다 긴지 |

## 나중에: 지우고 SAM으로 다시 만들기 (4주차)

손으로 만든 것과 `infra/template.yaml`은 같은 구성입니다. 4주차에 콘솔로 만든 것을 지우고 `sam deploy` 한 줄로 다시 만들어 보면, 손으로 만든 것과 코드로 만든 것의 차이(시간, 실수, 재현성)를 직접 비교할 수 있습니다.

지울 때는 기대는 관계의 거꾸로 합니다: 알람·SNS → API Gateway → Lambda 트리거와 함수 → IAM 역할 → SQS(본 대기열 → DLQ) → Aurora 클러스터 → S3(비운 뒤).
