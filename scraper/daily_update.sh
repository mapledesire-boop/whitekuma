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
# CI runner 記憶體比較多，可以用 WHITEKUMA_NODE_MEM 覆寫。
NODE_MEM="${WHITEKUMA_NODE_MEM:---max-old-space-size=384}"

echo "=== [1/6] 抓 ReRack ==="
node $NODE_MEM scraper/crawl_bowling_balls.mjs

echo "=== [2/6] 抓 Bowl Revolution ==="
node $NODE_MEM scraper/crawl_bowlrevolution.mjs

echo "=== [2b/6] 抓日本品牌球款（ABS 日本站） ==="
node $NODE_MEM scraper/crawl_japan_balls.mjs || echo "⚠️ 日本球款抓取失敗，沿用既有資料"
node $NODE_MEM scraper/extract_japan_core_imgs.mjs || echo "⚠️ 日本核心圖擷取失敗"
node $NODE_MEM scraper/download_japan_thumbs.mjs || echo "⚠️ 日本球縮圖下載失敗，沿用既有縮圖"

echo "=== [2c/6] 抓 SUNBRIDGE 自有品牌球款（sunbridge-group.com） ==="
# SUNBRIDGE 是日本廠商的自有品牌（代理 Brunswick / RADICAL / DV8 等），
# 美國站的 ReRack / bowwwl / 123Bowl 都查不到，只能從日本官方站抓。
node $NODE_MEM scraper/crawl_sunbridge_balls.mjs || echo "⚠️ SUNBRIDGE 球款抓取失敗，沿用既有資料"

echo "=== [3/6] 抓真實球照 URL ==="
# 抓不到不該讓整條流程失敗（圖片是加分項，規格才是主體）
node $NODE_MEM scraper/crawl_ball_images2.mjs || echo "⚠️ 球照 URL 抓取失敗，沿用既有資料"

echo "=== [3a0/6] 抓 Swag 官網塑膠 spare 球 ==="
# bowling.com 沒有 Swag 分類頁 → Swag 的塑膠球只能從官網抓。
# 抓不到就沿用既有資料，不讓流程失敗。
node $NODE_MEM scraper/crawl_swag_spare_balls.mjs || echo "⚠️ Swag spare 抓取失敗，沿用既有資料"
node $NODE_MEM scraper/merge_swag_spare_balls.mjs || echo "⚠️ Swag spare 合併失敗，沿用既有資料"

echo "=== [3a/6] 抓 bowling.com 球目錄（含 Plastic / Spare 球） ==="
# ReRack 只提供「可訂做的正式球」，缺塑膠球 / spare 球
# （例：Brunswick Paint Splatter Viz-A-Ball）。bowling.com 有全品牌目錄。
# 抓不到就沿用既有資料，不讓流程失敗。
node $NODE_MEM scraper/crawl_bowling_com.mjs || echo "⚠️ bowling.com 球目錄抓取失敗，沿用既有資料"

echo "=== [3b/6] 從 bowwwl.com 補圖 ==="
node $NODE_MEM scraper/crawl_ball_images_bowwwl.mjs || echo "⚠️ bowwwl 抓取失敗，沿用既有資料"
node $NODE_MEM scraper/crawl_ball_images_bowwwl_rest.mjs || echo "⚠️ bowwwl 補充抓取失敗，沿用既有資料"
node $NODE_MEM scraper/crawl_ball_images_bowwwl_aggressive.mjs || echo "⚠️ bowwwl 進階抓取失敗，沿用既有資料"
# 把 bowwwl 的結果併入主 ball_images.json（已存在的不覆蓋）
node $NODE_MEM scraper/merge_bowwwl_images.mjs || echo "⚠️ bowwwl 合併失敗，沿用既有資料"

echo "=== [3c/6] 從官方 sitemap 補圖（停產款官網已下架但 sitemap 留著圖） ==="
# Shopify 站的 sitemap 內含 <image:title> / <image:loc>，可直接與型號比對，
# 比「猜產品頁 slug」精準得多。
node $NODE_MEM scraper/crawl_sitemap_ball_images.mjs || echo "⚠️ sitemap 補圖抓取失敗，沿用既有資料"

echo "=== [3d/6] 從 Wayback 補圖（Storm 舊站等已改版官網） ==="
# Storm 官網改版後只賣配件，球已下架 → 走 Internet Archive 的舊站存檔。
node $NODE_MEM scraper/crawl_archived_ball_images.mjs || echo "⚠️ Wayback 補圖抓取失敗，沿用既有資料"

echo "=== [3e/6] 建立可信圖源索引（自動修復錯配球圖用）==="
# 背景（使用者回報「滑到不是球的圖片」）：
#   來源站自己的 featured_image / sitemap image 就會配到別的球甚至球包的圖，
#   爬蟲層級擋不掉 → 必須換來源重新取圖。
#   這三個索引是可交叉比對的可信來源：
#     .bowwwl_index_cache.json          bowwwl 球資料庫（型號 → 標準化檔名圖）
#     .bowling_com_index_cache.json     bowling.com 全球目錄
#     .brand_sitemap_index_cache.json    品牌官網 sitemap（<image:title> 精準比對）
node $NODE_MEM scraper/build_bowwwl_index.mjs || echo "⚠️ bowwwl 索引建立失敗"
node $NODE_MEM scraper/build_bowling_com_index.mjs || echo "⚠️ bowling.com 索引建立失敗"
node $NODE_MEM scraper/build_brand_sitemap_index.mjs || echo "⚠️ 品牌 sitemap 索引建立失敗"
# Storm 舊站（Wayback）索引：停產款的球照只剩存檔，
# 而且舊站 slug 帶色款（big-hit-blue-red-pearl）→ 色款錯配的最佳交叉比對來源。
node $NODE_MEM scraper/build_wayback_storm_index.mjs || echo "⚠️ Wayback Storm 索引建立失敗"

echo "=== [3f/6] 自動修復錯配球圖（全自動，不需人工維護）==="
# 只改「確定是錯圖」的球；找不到可靠替代就保留原圖並記錄到
# ball_image_unresolved.json，隔天再試（來源可能已上線新頁）。
node $NODE_MEM scraper/fix_ball_image_mismatch.mjs || echo "⚠️ 錯配球圖自動修復失敗，沿用既有資料"

echo "=== [4/6] 下載縮圖 ==="
# 先把 bowling.com 的圖片 URL 寫進 ball_images.json，下載器才知道要抓什麼。
node $NODE_MEM scraper/merge_bowling_com.mjs || echo "⚠️ bowling.com 合併失敗，沿用既有資料"
node $NODE_MEM scraper/download_ball_thumbs.mjs || echo "⚠️ 縮圖下載失敗，沿用既有縮圖"

echo "=== [5/6] 合併資料庫 ==="
node $NODE_MEM scraper/merge_bowling_balls.mjs

echo "=== [5a/6] 再併一次 bowling.com（把 img 換成本機縮圖路徑） ==="
# merge_bowling_balls 會重寫 bowling_db.json，所以要在它之後再跑一次，
# 這次 img 會指向已下載的本機 420px WebP。
node $NODE_MEM scraper/merge_bowling_com.mjs || echo "⚠️ bowling.com 合併失敗，沿用既有資料"

echo "=== [5b/6] 併入日本品牌球款（必須在 merge_bowling_balls 之後，會覆寫 bowling_db.json） ==="
node $NODE_MEM scraper/merge_japan_balls.mjs || echo "⚠️ 日本球款合併失敗，沿用既有資料"

echo "=== [5b2/6] 併入 SUNBRIDGE 自有品牌球款（同樣必須在 merge_bowling_balls 之後） ==="
node $NODE_MEM scraper/merge_sunbridge_balls.mjs || echo "⚠️ SUNBRIDGE 球款合併失敗，沿用既有資料"

echo "=== [5c/6] 抓分磅數規格 + 核心圖（bowwwl） ==="
node $NODE_MEM scraper/crawl_ball_weights.mjs || echo "⚠️ 分磅數規格抓取失敗，沿用既有資料"
node $NODE_MEM scraper/merge_ball_weights.mjs || echo "⚠️ 分磅數合併失敗，沿用既有資料"
node $NODE_MEM scraper/download_core_thumbs.mjs || echo "⚠️ 核心圖下載失敗，沿用既有縮圖"

echo "=== [5c2/6] 抓色款（多顏色版本）並併入資料庫 ==="
node $NODE_MEM scraper/crawl_colourways.mjs || echo "⚠️ 色款抓取失敗，沿用既有資料"
node $NODE_MEM scraper/merge_colourways.mjs || echo "⚠️ 色款合併失敗，沿用既有資料"
node $NODE_MEM scraper/download_colourway_thumbs.mjs || echo "⚠️ 色款球照下載失敗，沿用既有圖片"

echo "=== [5c3/6] 自動修復色款錯圖（色款資料更新後再跑一次）==="
# 色款錯配的修正來源是 ball_colourways.json（每個色款各自的圖），
# 而那份資料是在 5c2 才更新的 → 所以自動修復要在那之後再跑一次。
# 第一次執行（3f）處理「型號／品牌」層級的錯圖，這次處理色款層級。
node $NODE_MEM scraper/fix_ball_image_mismatch.mjs || echo "⚠️ 色款錯圖自動修復失敗，沿用既有資料"

echo "=== [5c4/6] 重抓被修正的縮圖 ==="
# fix_ball_image_mismatch.mjs 會把受影響的縮圖標成 stale，
# download_ball_thumbs.mjs 看到 stale 或來源 URL 變了就會重抓。
# 否則線上仍是舊的錯圖。
node $NODE_MEM scraper/download_ball_thumbs.mjs || echo "⚠️ 縮圖重抓失敗，沿用既有縮圖"

echo "=== [5d/6] 補齊材質類型與核心對稱性（珍珠/霧面/… 、對稱/非對稱）==="
# 來源站 ReRack 的對稱性欄位名是 "Symmetry"，舊版抓 "Layout" 所以永遠抓不到；
# 舊球頁面又常缺 "Cover type"，因此另外用 bowwwl 的欄位頁與品牌目錄表補齊。
node $NODE_MEM scraper/backfill_symmetry_cover.mjs 6 || echo "⚠️ ReRack 對稱性/材質補抓失敗，沿用既有資料"
node $NODE_MEM scraper/backfill_bowwwl_types.mjs 6 || echo "⚠️ bowwwl 類型補抓失敗，沿用既有資料"
node $NODE_MEM scraper/backfill_bowwwl_dir_types.mjs 6 || echo "⚠️ bowwwl 品牌目錄表抓取失敗，沿用既有資料"
# 新增來源：
#   PBA 註冊頁的「顏色+材質」欄（官方登記資料，材質詞最明確）
#   ABS 日本官方站的產品頁材質 tag（pearl-cover / hybrid-cover / …，官方分類）
node $NODE_MEM scraper/backfill_pba_cover_types.mjs || echo "⚠️ PBA 材質欄抓取失敗，沿用既有資料"
node $NODE_MEM scraper/backfill_abs_cover_tags.mjs || echo "⚠️ ABS 材質 tag 抓取失敗，沿用既有資料"
# 人工查證值（官方站逐顆核對過、最後幾顆冷門球只存在於人工來源）：
# Columbia 300 官方站只有 Coverstock 文字沒有 Cover Type 欄、bowwwl 沒有
# Ebonite/Storm/Track 這幾顆的球頁 → 這些由人工查證檔補上。
node $NODE_MEM scraper/backfill_manual_types.mjs || echo "⚠️ 人工查證值寫入失敗，沿用既有資料"
node $NODE_MEM scraper/enrich_cover_core_types.mjs || echo "⚠️ 材質/對稱性合併失敗，沿用既有資料"

echo "=== [5e/6] 品牌名大小寫統一（DV8 / KR Strikeforce） ==="
# 來源站寫法不一致（ReRack 用官方寫法，bowwwl 把 slug 標題化 → Dv8），
# 兩種寫法混在資料庫裡會讓品牌篩選分裂成兩組 → 統一成正寫法。
node $NODE_MEM scraper/fix_brand_casing.mjs || {
  echo "=== 品牌名仍不一致，中止 ==="
  exit 1
}

echo "=== [6/6] 產生比較圖 ==="
node $NODE_MEM scraper/build_compare_html.mjs

# 同步短網址版本
cp scraper/bowling_compare.html balls/index.html

# ═══════════════════════════════════════════════════════════════════
# 安全網：球數異常下滑 → 自動還原
#
# 需求（使用者）：以後掃描只新增新球並更新，不要刪掉既有的球。
# 個別腳本已經加了保護，但整條流程仍可能因任一步驟異常而少球。
# 這裡做最後一道防線：與更新前的版本比對，掉的球超過門檻就整包還原。
# ═══════════════════════════════════════════════════════════════════
node $NODE_MEM scraper/guard_ball_count.mjs || {
  echo "=== 球數異常下滑 → 還原 bowling_db.json ==="
  git checkout -- scraper/bowling_db.json 2>/dev/null || true
  node $NODE_MEM scraper/build_compare_html.mjs
  cp scraper/bowling_compare.html balls/index.html
}

# ═══════════════════════════════════════════════════════════════════
# 球圖完整性檢查：DB 指向的本機縮圖必須真的存在。
# 2026-12-24 曾因 push 工具把「遠端有、本地無」的路徑當成刪除，
# 誤刪 368 張圖 → 線上大量破圖。缺圖時直接中止，不推上去。
# ═══════════════════════════════════════════════════════════════════
node $NODE_MEM scraper/check_ball_images.mjs || {
  echo "=== 球圖完整性檢查失敗，中止 ==="
  exit 1
}

# ═══════════════════════════════════════════════════════════════════
# 球圖錯配檢查：圖片必須真的是那顆球。
# 2026-12-24 使用者回報「滑到不是球的圖片」—— 來源站的 featured_image
# 會配到別顆球甚至保齡球包。自動修復跑完仍會有找不到替代的個案，
# 這些要人工看過才能推 → 檢查不通過就中止 push。
# ═══════════════════════════════════════════════════════════════════
node $NODE_MEM scraper/check_ball_image_mismatch.mjs || {
  echo "=== 球圖錯配檢查失敗（仍有錯圖或待解個案），中止 ==="
  node $NODE_MEM scraper/report_unresolved_images.mjs || true
  exit 1
}

# ───────────────────────────────────────────────────────────────────
# --no-push：只跑資料流程，不 commit/push。
#
# 為什麼需要這個模式：
#   GitHub Actions 的每日 workflow 與這支腳本原本各自維護一份流程，
#   結果兩邊漂移 —— workflow 少了 merge_bowling_com 等 14 個步驟，
#   跑出來的球庫比正式版少 ~1300 顆，剛好被 guard_ball_count 擋下並還原，
#   等於每天的自動更新都在「跑完再丟掉」，從來沒有真正更新過。
#   改成 workflow 直接呼叫這支腳本 → 流程只有一份，不會再漂移。
#   workflow 端再自己做 commit + push（需要 CI 的 git 設定與 origin）。
# ───────────────────────────────────────────────────────────────────
if [ "${1:-}" = "--no-push" ]; then
  echo "=== --no-push：資料流程完成，跳過 commit/push ==="
  exit 0
fi

# 有沒有變更
if git diff --quiet -- scraper/ balls/index.html balls/ballimg; then
  echo "=== 沒有變更，跳過 commit/push ==="
  exit 0
fi
# 把 scraper/ 底下所有（含點檔快取，例如 .bowwwl_img_cache.json）與 balls/ 的產物一起納入。
# 理由見 workflow 註解：白名單曾漏掉 ball_core_local.json；而 bash 的 * 不匹配點檔，
# 所以 glob 也會漏掉點檔快取。用 -A 但把範圍限於 scraper/ 與 balls/。
git add -A scraper/ scraper/bowling_compare.html balls/index.html balls/ballimg
# .github/workflows/ 需要 PAT 的 workflow scope，現有 token 只有 repo scope。
# 若索引裡殘留 workflow 檔案，commit 會把它一起帶進去，導致 push 被 GitHub 拒絕
# （refusing to allow a Personal Access Token to create or update workflow ...）。
# 所以 commit 前先把它們移出索引（檔案本身留在工作目錄，不刪除）。
git restore --staged .github/workflows 2>/dev/null || true
git -c user.name="OpenClaw Bot" -c user.email="openclaw-bot@users.noreply.github.com" commit -m "chore(balls): 每日自動更新保齡球資料庫與圖片 $(date +%Y-%m-%d)"

# git push 帶 token 會回 HTTP 401「Invalid username or token」，改走 GitHub REST API
if ! python3 scripts/push_gh.py main; then
  echo "=== push_gh.py 推送失敗，改用 git push 嘗試 ==="
  # ⚠️ 不要用 --force：本地 clone 不等於遠端完整內容（雲端 CI 下載的圖檔本地沒有），
  #    force push 會把那些圖從遠端刪掉 → 線上破圖。
  #    一般 git push 會因為「遠端有、本地無」而拒絕（非 fast-forward），
  #    這是安全的：寧可推不上去，也不要刪掉別人的圖。
  git push "https://x-access-token:${GITHUB_TOKEN}@github.com/mapledesire-boop/whitekuma.git" HEAD:main || {
    echo "=== 推送失敗（兩種方式都不行） ==="
    exit 1
  }
fi
echo "=== 完成 ==="
