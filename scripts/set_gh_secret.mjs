#!/usr/bin/env node
/**
 * 把敏感值加密後存進 GitHub Actions repository secret。
 *
 * 為什麼要自己加密：
 *   GitHub 的 secret 寫入 API 只接受「用 repo public key 加密的 sealed box」，
 *   不接受明文，也沒有官方 CLI 可以直接塞值（gh CLI 也不行）。
 *   這支腳本用 libsodium 的 crypto_box_seal 做加密（libsodium-wrappers 是
 *   純 JS，不需要編譯，所以在 GitHub Actions / 本機 / 容器都跑得動）。
 *
 * 用法：
 *   node scripts/set_gh_secret.mjs <SECRET_NAME> <value>
 *   node scripts/set_gh_secret.mjs FB_ACCESS_TOKEN 'EAA...'
 *
 * 需要環境變數 GITHUB_TOKEN（或 GH_TOKEN）。
 *
 * 注意：value 會經過 argv → shell history 與 /proc。本機手動用時建議改用
 *   read -rs TMP_SECRET && node scripts/set_gh_secret.mjs FB_ACCESS_TOKEN "$TMP_SECRET"
 * 或直接從 stdin 讀（value 從 - 讀 stdin）：
 *   node scripts/set_gh_secret.mjs FB_ACCESS_TOKEN -   <<< "$TOKEN"
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

const NAME = process.argv[2];
const VALUE_ARG = process.argv[3];
if (!NAME || VALUE_ARG === undefined) {
  console.error('用法：node scripts/set_gh_secret.mjs <SECRET_NAME> <value|->');
  process.exit(2);
}

const TOKEN = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '';
if (!TOKEN) {
  console.error('缺少 GITHUB_TOKEN');
  process.exit(2);
}

/* 1. 讀值 */
let value = VALUE_ARG;
if (VALUE_ARG === '-') {
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  value = Buffer.concat(chunks).toString('utf8').replace(/\r?\n$/, '');
}
value = value.trim();
if (!value) { console.error('值為空'); process.exit(2); }

/* 2. 取 repo（從 git remote 推） */
function repoSlug() {
  if (process.env.GH_REPO) return process.env.GH_REPO;
  try {
    const rem = require('node:child_process').execSync('git remote get-url origin', { encoding: 'utf8' }).trim();
    const m = rem.match(/github\.com[/:]([^/]+)\/([^/\s]+?)(?:\.git)?$/);
    if (m) return `${m[1]}/${m[2]}`;
  } catch (_) {}
  return '';
}
const REPO = repoSlug();
if (!REPO) { console.error('無法判定 repo（設定 GH_REPO=owner/repo）'); process.exit(2); }

/* 3. 取 public key */
const api = path => `https://api.github.com${path}`;
const hdr = { Authorization: `Bearer ${TOKEN}`, Accept: 'application/vnd.github+json', 'User-Agent': 'whitekuma-secret-setter' };

const pkRes = await fetch(api(`/repos/${REPO}/actions/secrets/public-key`), { headers: hdr });
if (!pkRes.ok) { console.error(`取 public key 失敗 ${pkRes.status}: ${await pkRes.text()}`); process.exit(1); }
const { key_id, key } = await pkRes.json();

/* 4. 加密 */
/* libsodium-wrappers 是純 JS，但 repo 裡不安裝依賴（CI runner 也沒有）。
   需要的時候裝到暫存目錄再載入。 */
let sodium;
try {
  sodium = require('libsodium-wrappers');
} catch (_) {
  const tmp = fs.mkdtempSync('/tmp/whk-secret-');
  const { execFileSync } = await import('node:child_process');
  execFileSync('npm', ['install', '--no-save', '--prefix', tmp, 'libsodium-wrappers'], { stdio: 'ignore' });
  sodium = createRequire(path.join(tmp, 'noop.js'))('libsodium-wrappers');
}
await sodium.ready;
const pub = sodium.from_base64(key, sodium.base64_variants.ORIGINAL);
const enc = sodium.crypto_box_seal(value, pub);
const encrypted = sodium.to_base64(enc, sodium.base64_variants.ORIGINAL);

/* 5. 寫入 */
const putRes = await fetch(api(`/repos/${REPO}/actions/secrets/${encodeURIComponent(NAME)}`), {
  method: 'PUT',
  headers: { ...hdr, 'Content-Type': 'application/json' },
  body: JSON.stringify({ encrypted_value: encrypted, key_id })
});
if (!putRes.ok) {
  console.error(`寫入失敗 ${putRes.status}: ${await putRes.text()}`);
  process.exit(1);
}
console.log(`✅ 已設定 secret：${NAME}（repo ${REPO}）`);
