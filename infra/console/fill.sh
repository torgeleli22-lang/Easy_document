#!/usr/bin/env bash
# 설정 파일의 ACCOUNT_ID 자리에 내 AWS 계정 번호를 채워서 화면에 출력합니다.
# CloudShell에서:  bash infra/console/fill.sh infra/console/worker-policy.json
set -euo pipefail
account_id=$(aws sts get-caller-identity --query Account --output text)
sed "s/ACCOUNT_ID/${account_id}/g" "$1"
