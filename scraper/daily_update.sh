#!/usr/bin/env bash
# 保齡球規格資料庫每日自動更新
# 1. 抓 ReRack（用快取，只抓新增/變更）
# 2. 抓 Bowl Revolution
# 3. 合併 → bowling_db.json
# 4. 產生比較圖 bowling_compare.html + balls/index.html
# 5. 有變更就 commit + push（有變更才動，沒變更不動）
set -euo pipefail

cd "$(dirname "$0")/.."
export NO_PROXY='*' no_proxy='*'

echo "=== [1/4] 抓 ReRack ==="
node scraper/crawl_bowling_balls.mjs

echo "=== [2/4] 抓 Bowl Revolution ==="
node scraper/crawl_bowlrevolution.mjs

echo "=== [3/4] 合併資料庫 ==="
node scraper/merge_bowling_balls.mjs

echo "=== [4/4] 產生比較圖 ==="
node scraper/build_compare_html.mjs

# 同步短網址版本
cp scraper/bowling_compare.html balls/index.html

# 有沒有變更
if git diff --quiet -- scraper/bowling_db.json scraper/bowling_compare.html balls/index.html scraper/bowling_balls.json scraper/bowlrevolution_balls.json; then
  echo "=== 沒有變更，跳過 commit/push ==="
  exit 0
fi

echo "=== 有變更，commit + push ==="
git add scraper/bowling_db.json scraper/bowling_compare.html balls/index.html scraper/bowling_balls.json scraper/bowlrevolution_balls.json
git -c user.name="OpenClaw Bot" -c user.email="openclaw-bot@users.noreply.github.com" commit -m "chore(balls): 每日自動更新保齡球規格資料庫 $(date +%Y-%m-%d)"
git push "https://x-access-token:${GITHUB_TOKEN}@github.com/mapledesire-boop/whitekuma.git" HEAD:main
echo "=== 完成 ==="
