#!/usr/bin/env bash
# 설정 파일의 자리표시자를 내 값으로 채워서 화면에 출력합니다.
#   ACCOUNT_ID     → 내 AWS 계정 번호 (자동으로 알아냄)
#   PREFIX         → 리소스 이름 앞에 붙일 접두사 (환경 변수 PREFIX, 예: export PREFIX=sgu-000000-)
#   BUCKET_NAME    → S3 버킷 이름 (기본: ${PREFIX}easydoc-uploads, 환경 변수 BUCKET_NAME으로 바꿀 수 있음)
#   DB_CLUSTER_ARN → Aurora 클러스터 ARN (${PREFIX}easydoc-db에서 자동으로 알아냄)
#   DB_SECRET_ARN  → Aurora 비밀번호가 든 Secrets Manager ARN (클러스터에서 자동으로 알아냄)
#
# CloudShell에서:  bash infra/console/fill.sh infra/console/worker-policy.json
set -euo pipefail
: "${PREFIX?먼저 접두사를 정하세요. 예: export PREFIX=sgu-000000-   (이름 규칙이 없는 계정이면 export PREFIX=)}"
account_id=$(aws sts get-caller-identity --query Account --output text)
bucket_name="${BUCKET_NAME:-${PREFIX}easydoc-uploads}"
cluster_arn=""
secret_arn=""
if grep -q 'DB_CLUSTER_ARN\|DB_SECRET_ARN' "$1"; then
  read -r cluster_arn secret_arn < <(aws rds describe-db-clusters --db-cluster-identifier "${PREFIX}easydoc-db" \
    --query 'DBClusters[0].[DBClusterArn,MasterUserSecret.SecretArn]' --output text)
fi
sed -e "s|DB_CLUSTER_ARN|${cluster_arn}|g" -e "s|DB_SECRET_ARN|${secret_arn}|g" \
    -e "s/BUCKET_NAME/${bucket_name}/g" -e "s/ACCOUNT_ID/${account_id}/g" -e "s/PREFIX/${PREFIX}/g" "$1"
