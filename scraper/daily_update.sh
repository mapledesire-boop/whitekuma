#!/usr/bin/env bash
# 保齡球規格 + 圖片資料庫每日自動更新
# 1. 抓 ReRack（用快取，只抓新增/變更）
# 2. 抓 Bowl Revolution
# 2b. 抓日本品牌球款（ABS 日本站：NANODESU / PRO-am / ABS 等）
# 3. 抓真實球照 URL（sitemap 枚舉各品牌所有產品頁，含退休款）
# 3b. 從 bowwwl.com 結構化球款資料庫補圖（精確/包含型號比對）
# 4. 下載縮圖到 balls/ballimg/（420px webp，避免來源站失效）
# 5. 合併 → bowling_db.json
# 6. 產生比較圖 bowling_compare.html + balls/index.html
# 7. 有變更就 commit + push（有變更才動，沒變更不動）
set -euo pipefail

cd "$(dirname "$0")/.."

# 不要設定 NO_PROXY='*'：那會讓 api.github.com 繞過 egress proxy，
# 而 proxy 才能正確帶著 GITHUB_TOKEN（直連會被判成 Bad credentials 401）。
# 爬蟲需要的站（rerackbowling / bowlrevolution / 各品牌官網）走 proxy 都能正常連線。
unset NO_PROXY no_proxy || true

# 每個 node 行程的 heap 上限。
# 這台 pod 的總記憶體上限 960MB，同時還有瀏覽器與本機伺服器在跑；
# 不設上限的話，單一爬蟲被 OOM killer 砍掉時會留下半寫入的 JSON。
# 設上限 → 變成 Node 自己丟清楚的錯誤，流程可以走 fallback 分支。
NODE_MEM="--max-old-space-size=384"

echo "=== [1/6] 抓 ReRack ==="
node $NODE_MEM scraper/crawl_bowling_balls.mjs

echo "=== [2/6] 抓 Bowl Revolution ==="
node $NODE_MEM scraper/crawl_bowlrevolution.mjs

echo "=== [2b/6] 抓日本品牌球款（ABS 日本站） ==="
node $NODE_MEM scraper/crawl_japan_balls.mjs || echo "⚠️ 日本球款抓取失敗，沿用既有資料"
node $NODE_MEM scraper/extract_japan_core_imgs.mjs || echo "⚠️ 日本核心圖擷取失敗"
node $NODE_MEM scraper/download_japan_thumbs.mjs || echo "⚠️ 日本球縮圖下載失敗，沿用既有縮圖"

echo "=== [3/6] 抓真實球照 URL ==="
# 抓不到不該讓整條流程失敗（圖片是加分項，規格才是主體）
node $NODE_MEM scraper/crawl_ball_images2.mjs || echo "⚠️ 球照 URL 抓取失敗，沿用既有資料"

echo "=== [3b/6] 從 bowwwl.com 補圖 ==="
node $NODE_MEM scraper/crawl_ball_images_bowwwl.mjs || echo "⚠️ bowwwl 抓取失敗，沿用既有資料"
node $NODE_MEM scraper/crawl_ball_images_bowwwl_rest.mjs || echo "⚠️ bowwwl 補充抓取失敗，沿用既有資料"
node $NODE_MEM scraper/crawl_ball_images_bowwwl_aggressive.mjs || echo "⚠️ bowwwl 進階抓取失敗，沿用既有資料"
# 把 bowwwl 的結果併入主 ball_images.json（已存在的不覆蓋）
node $NODE_MEM scraper/merge_bowwwl_images.mjs || echo "⚠️ bowwwl 合併失敗，沿用既有資料"

echo "=== [4/6] 下載縮圖 ==="
node $NODE_MEM scraper/download_ball_thumbs.mjs || echo "⚠️ 縮圖下載失敗，沿用既有縮圖"

echo "=== [5/6] 合併資料庫 ==="
node $NODE_MEM scraper/merge_bowling_balls.mjs

echo "=== [5b/6] 併入日本品牌球款（必須在 merge_bowling_balls 之後，會覆寫 bowling_db.json） ==="
node $NODE_MEM scraper/merge_japan_balls.mjs || echo "⚠️ 日本球款合併失敗，沿用既有資料"

echo "=== [5c/6] 抓分磅數規格 + 核心圖（bowwwl） ==="
node $NODE_MEM scraper/crawl_ball_weights.mjs || echo "⚠️ 分磅數規格抓取失敗，沿用既有資料"
node $NODE_MEM scraper/merge_ball_weights.mjs || echo "⚠️ 分磅數合併失敗，沿用既有資料"
node $NODE_MEM scraper/download_core_thumbs.mjs || echo "⚠️ 核心圖下載失敗，沿用既有縮圖"

echo "=== [5c2/6] 抓色款（多顏色版本）並併入資料庫 ==="
node $NODE_MEM scraper/crawl_colourways.mjs || echo "⚠️ 色款抓取失敗，沿用既有資料"
node $NODE_MEM scraper/merge_colourways.mjs || echo "⚠️ 色款合併失敗，沿用既有資料"
node $NODE_MEM scraper/download_colourway_thumbs.mjs || echo "⚠️ 色款球照下載失敗，沿用既有圖片"

echo "=== [6/6] 產生比較圖 ==="
node $NODE_MEM scraper/build_compare_html.mjs

# 同步短網址版本
cp scraper/bowling_compare.html balls/index.html

# 有沒有變更
if git diff --quiet -- scraper/bowling_db.json scraper/bowling_compare.html balls/index.html \
   scraper/bowling_balls.json scraper/bowlrevolution_balls.json \
   scraper/ball_images.json scraper/ball_images_local.json scraper/ball_colourways.json balls/ballimg; then
  echo "=== 沒有變更，跳過 commit/push ==="
  exit 0
fi

echo "=== 有變更，commit + push ==="
git add scraper/bowling_db.json scraper/bowling_compare.html balls/index.html \
    scraper/bowling_balls.json scraper/bowlrevolution_balls.json \
    scraper/ball_images.json scraper/ball_images_local.json scraper/ball_colourways.json balls/ballimg
# .github/workflows/ 需要 PAT 的 workflow scope，現有 token 只有 repo scope。
# 若索引裡殘留 workflow 檔案，commit 會把它一起帶進去，導致 push 被 GitHub 拒絕
# （refusing to allow a Personal Access Token to create or update workflow ...）。
# 所以 commit 前先把它們移出索引（檔案本身留在工作目錄，不刪除）。
git restore --staged .github/workflows 2>/dev/null || true
git -c user.name="OpenClaw Bot" -c user.email="openclaw-bot@users.noreply.github.com" commit -m "chore(balls): 每日自動更新保齡球資料庫與圖片 $(date +%Y-%m-%d)"

# git push 帶 token 會回 HTTP 401「Invalid username or token」，改走 GitHub REST API
if ! python3 scripts/push_gh.py main; then
  echo "=== push_gh.py 推送失敗，改用 git push 嘗試 ==="
  git push "https://x-access-token:${GITHUB_TOKEN}@github.com/mapledesire-boop/whitekuma.git" HEAD:main || {
    echo "=== 推送失敗（兩種方式都不行） ==="
    exit 1
  }
fi
echo "=== 完成 ==="
