#!/usr/bin/env python3
"""Push local HEAD to GitHub main via REST API (git push with the token returns HTTP 401).

Usage: GITHUB_TOKEN=xxx python3 scripts/push_gh.py [branch]

1. fetch remote HEAD tree recursively (1 API call)
2. diff against local `git ls-tree -r HEAD`
3. upload only changed/new blobs
4. create tree with base_tree=remote tree + changed entries
5. create commit + update ref
"""
import base64, json, os, subprocess, sys, time, urllib.request, urllib.error

REPO = "mapledesire-boop/whitekuma"
BRANCH = sys.argv[1] if len(sys.argv) > 1 else "main"
import pathlib
LOCAL = str(pathlib.Path(__file__).resolve().parent.parent)
TOKEN = os.environ["GITHUB_TOKEN"]
API = f"https://api.github.com/repos/{REPO}"

def api(method, path, data=None, allow404=False):
    url = path if path.startswith("http") else API + path
    body = None
    headers = {
        "Authorization": f"Bearer {TOKEN}",
        "Accept": "application/vnd.github+json",
        "User-Agent": "openclaw-push",
    }
    if data is not None:
        body = json.dumps(data).encode()
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=body, headers=headers, method=method)
    for attempt in range(6):
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                t = r.read()
                return json.loads(t) if t else {}
        except urllib.error.HTTPError as e:
            detail = e.read()[:400].decode("utf-8", "replace")
            if allow404 and e.code == 404:
                return None
            # 429/403 secondary rate limit → 退避重試
            if e.code in (403, 429) and attempt < 5:
                wait = 20 * (attempt + 1)
                print(f"HTTP {e.code}（速率限制），{wait}s 後重試 …", file=sys.stderr, flush=True)
                time.sleep(wait)
                continue
            print("HTTP", e.code, detail, file=sys.stderr)
            raise
        except urllib.error.URLError as e:
            if attempt < 5:
                wait = 15 * (attempt + 1)
                print(f"網路錯誤 {e}，{wait}s 後重試 …", file=sys.stderr, flush=True)
                time.sleep(wait)
                continue
            raise

def git(*args):
    return subprocess.run(["git", "-C", LOCAL, *args],
                          capture_output=True, text=True, check=True).stdout

def main():
    ref = api("GET", f"/git/ref/heads/{BRANCH}")
    remote = ref["object"]["sha"]
    local = git("rev-parse", "HEAD").strip()
    print("remote:", remote, "local:", local, flush=True)
    if remote == local:
        print("already up to date"); return

    rcommit = api("GET", f"/git/commits/{remote}")
    base_tree_sha = rcommit["tree"]["sha"]
    rtree = api("GET", f"/git/trees/{base_tree_sha}?recursive=1")
    remote_map = {e["path"]: e["sha"] for e in rtree["tree"] if e["type"] == "blob"}

    local_map = {}
    modes = {}
    for line in git("ls-tree", "-r", "HEAD").strip().splitlines():
        meta, path = line.split("\t", 1)
        mode, typ, sha = meta.split()
        local_map[path] = sha
        modes[path] = mode

    changed = [p for p in local_map if remote_map.get(p) != local_map[p]]

    # 遠端有、本地 HEAD 沒有的路徑 → 理論上是「刪除」，但不能無腦照做。
    #
    # 為什麼：本地 clone 不等於遠端的完整內容。GitHub Actions 在雲端下載的
    # 圖檔（本 repo 有 5000+ 張 balls/ballimg/*.webp 是在 CI runner 上產生的）
    # 只存在於遠端，本地永遠沒有。若把這些路徑全部當成刪除送出去，
    # 遠端會被刪掉幾百張圖，網站上就出現破圖。
    #
    # 2026-12-24 實測：91d8ec3 就因此刪掉 368 張圖。
    #
    # 修法：預設「不刪除」。要真的刪檔必須明確列出路徑：
    #   DELETE_PATHS="balls/ballimg/old.webp,docs/x.md" python3 scripts/push_gh.py main
    # 未列出的遠端獨有檔案一律保留（只是留在遠端，本地看不到）。
    delete_paths = set()
    for spec in os.environ.get("DELETE_PATHS", "").split(","):
        spec = spec.strip()
        if spec:
            delete_paths.add(spec)
    remote_only = [p for p in remote_map if p not in local_map]
    deleted = [p for p in remote_only if p in delete_paths]
    kept = [p for p in remote_only if p not in delete_paths]
    print(f"changed: {len(changed)}, deleted: {len(deleted)}, "
          f"remote-only(kept): {len(kept)}", flush=True)
    if kept:
        print(f"  註：遠端獨有 {len(kept)} 個路徑未刪除（預設保留；"
              f"要刪請用 DELETE_PATHS 明確指定）", flush=True)

    # 檔案內容完全相同 → 不用建 tree（GitHub 會回 422 Invalid tree info）
    if not changed and not deleted:
        print("內容與遠端相同，跳過 push")
        print("tree match:", base_tree_sha == git("rev-parse", "HEAD^{tree}").strip())
        return

    entries = []
    # 用 inline content 直接建 tree：一次 API 呼叫就完成，不用先傳 500+ 個 blob
    # （逐一 POST /git/blobs 會觸發 GitHub secondary rate limit）。
    inline_count = 0
    for p in changed:
        content = open(os.path.join(LOCAL, p), "rb").read()
        entry = {"path": p, "mode": modes[p], "type": "blob"}
        try:
            entry["content"] = content.decode("utf-8")
            inline_count += 1
        except UnicodeDecodeError:
            # 二進位檔（webp/png）必須走 blob API
            res = api("POST", "/git/blobs", {
                "content": base64.b64encode(content).decode(), "encoding": "base64"})
            if res["sha"] != local_map[p]:
                print("blob sha mismatch", p, res["sha"], local_map[p], file=sys.stderr)
            entry["sha"] = local_map[p]
        entries.append(entry)
        time.sleep(0.01)  # 避免打太快觸發 rate limit
    for p in deleted:
        # 刪除檔案：GitHub 的 tree API 要用 sha=null（不是全 0 的 sha），
        # 否則會回 422 "tree.sha 000...0 is not a valid blob"
        entries.append({"path": p, "mode": "100644", "type": "blob", "sha": None})

    # ── 安全網：推上去之前先檢查球圖完整性 ──
    # 如果 DB 裡某顆球指向的 /whitekuma/balls/ballimg/xxx.webp 在樹中不存在，
    # 網站就會顯示破圖。這通常是「圖被誤刪」或「合併腳本寫了路徑但圖沒下載到」。
    # 在這裡擋下來，比推上去之後再發現好。
    missing_imgs = []
    db_path = os.path.join(LOCAL, "scraper", "bowling_db.json")
    try:
        db = json.load(open(db_path, encoding="utf-8"))
        balls = db if isinstance(db, list) else (db.get("balls") or [])
        for b in balls:
            for field in ("img", "coreImg"):
                v = b.get(field)
                if not isinstance(v, str):
                    continue
                for one in ([v] if isinstance(v, str) else v):
                    if not one.startswith("/whitekuma/balls/ballimg/"):
                        continue
                    rel = "balls/ballimg/" + one.split("/")[-1]
                    if rel not in local_map and rel not in remote_map:
                        missing_imgs.append(f"{b.get('brand')} | {b.get('model')} → {one}")
    except Exception as e:  # 檢查本身不該擋住 push
        print(f"（球圖完整性檢查略過：{e}）", file=sys.stderr, flush=True)
    if missing_imgs:
        print(f"❌ 有 {len(missing_imgs)} 顆球指向不存在的圖檔，拒絕 push：",
              file=sys.stderr, flush=True)
        for line in missing_imgs[:20]:
            print("  " + line, file=sys.stderr, flush=True)
        sys.exit(1)

    print(f"tree entries: {len(entries)}（inline {inline_count}）", flush=True)
    tree = api("POST", "/git/trees", {"base_tree": base_tree_sha, "tree": entries})
    print("tree:", tree["sha"], flush=True)

    msg = git("log", "-1", "--format=%B", local).strip()
    a = git("log", "-1", "--format=%an|%ae|%aI", local).strip().split("|")
    c = git("log", "-1", "--format=%cn|%ce|%cI", local).strip().split("|")
    commit = api("POST", "/git/commits", {
        "message": msg, "tree": tree["sha"], "parents": [remote],
        "author": {"name": a[0], "email": a[1], "date": a[2]},
        "committer": {"name": c[0], "email": c[1], "date": c[2]},
    })
    api("PATCH", f"/git/refs/heads/{BRANCH}", {"sha": commit["sha"], "force": False})
    final = api("GET", f"/git/ref/heads/{BRANCH}")["object"]["sha"]
    print("pushed commit:", commit["sha"])
    print("final remote:", final, "| local:", local)
    print("tree match:", tree["sha"] == git("rev-parse", "HEAD^{tree}").strip())

main()
