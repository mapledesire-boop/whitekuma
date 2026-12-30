#!/bin/sh
# 設定 git 使用 Gateway 受管的 GitHub 憑證（持久、會自動續期）。
#
# 為什麼不用 /tmp 放 token：
#   /tmp 會被清掉（pod 重啟、或系統定期清理）。
#   2026-12-30 就發生過：/tmp/gh_token_store.txt 消失 → push 直接 401，
#   只好又走一次 device flow 授權。
#
# 為什麼不用 device flow：
#   GitHub 的 device flow token 只活約 8 小時，授權碼 15 分鐘就過期，
#   每次都要人手动按一次authorize 很煩。
#   Gateway 的 managed profile 會在到期前自動 refresh，不需要人介入。
#
# 用法：sh scripts/setup_git_credential.sh
set -e

PROFILE=$(ls /home/node/.openclaw/credentials/github/agents/*/ghp_*/hosts.yml 2>/dev/null | head -1)
if [ -z "$PROFILE" ]; then
  echo "找不到 Gateway 的 GitHub profile。請先在 Control UI 完成 GitHub 連線。" >&2
  exit 1
fi

TOKEN=$(sed -n 's/^[[:space:]]*oauth_token:[[:space:]]*//p' "$PROFILE" | head -1)
if [ -z "$TOKEN" ]; then
  echo "profile 裡讀不到 oauth_token：$PROFILE" >&2
  exit 1
fi

# 驗證 token 真的能用
CODE=$(timeout 25 curl -s --noproxy '*' -o /dev/null -w '%{http_code}' \
       -H "Authorization: Bearer $TOKEN" https://api.github.com/user 2>/dev/null || echo 000)
if [ "$CODE" != "200" ]; then
  echo "token 驗證失敗（HTTP $CODE）。可能需要重新授權。" >&2
  exit 1
fi

# credential helper 直接從 profile 讀 token → 不依賴 /tmp，也不會過期
git config --global credential.helper '!f() { echo username=x-access-token; echo "password=$(sed -n "s/^[[:space:]]*oauth_token:[[:space:]]*//p" $(ls /home/node/.openclaw/credentials/github/agents/*/ghp_*/hosts.yml 2>/dev/null | head -1) 2>/dev/null | head -1)"; }; f'

echo "✅ git credential.helper 已設定，從 Gateway 受管 profile 讀取"
echo "   profile: $PROFILE"
echo "   token 驗證: HTTP $CODE OK"

# 順手確認 git 真的能用這個憑證
cd "$(git rev-parse --show-toplevel 2>/dev/null || echo .)" 2>/dev/null || exit 0
if timeout 60 git ls-remote origin >/dev/null 2>&1; then
  echo "   git ls-remote: OK"
else
  echo "   ⚠️ git ls-remote 失敗，請檢查 remote"
fi
