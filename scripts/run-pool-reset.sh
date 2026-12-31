#!/bin/sh
# 給排程用的包裝：把金鑰讀進來、設好環境變數，再跑場次池重置檢查。
# 這樣排程指令本身不必帶著金鑰內容。
set -e
cd "$(dirname "$0")/.."

SECRET="/home/node/.openclaw/workspace/.secrets/fb-sa.json"
if [ ! -f "$SECRET" ]; then
  echo "找不到金鑰檔案: $SECRET"
  exit 2
fi

export FIREBASE_DB_URL="https://bowling-team-default-rtdb.asia-southeast1.firebasedatabase.app"
export FIREBASE_SERVICE_ACCOUNT="$(cat "$SECRET")"
export NO_PROXY='*'
export no_proxy='*'

exec node scripts/pool_reset_job.mjs
