/*!
 * _oil_fixture.mjs — 產生測試用的 animated WebP
 *
 * 為什麼需要這個：
 *   原本的測試直接讀 /tmp/anim.webp 與 /tmp/test_anim.webp，
 *   那兩個檔是某台機器上事先用 ffmpeg 生出來的，沒有進版控。
 *   換台機器跑就會炸：ENOENT: no such file or directory。
 *   同樣是「環境假設」造成的失敗，不是產品有問題。
 *
 * 解法：用 ffmpeg 現場生成一張多格 animated WebP。
 *   沒有 ffmpeg 就明確報錯（而不是假裝通過）。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

let dir = null;

function tmpDir() {
  if (!dir) dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oil-fixture-'));
  return dir;
}

/* 產生一張 N 格的 animated WebP（每格不同顏色，確保內容確實不同） */
export function makeAnimatedWebp(file, frames = 3) {
  const out = file || path.join(tmpDir(), 'anim.webp');
  const d = tmpDir();
  /* 先做幾張不同顏色的 png，再編成 animated webp */
  const colors = ['red', 'green', 'blue'];
  const inputs = [];
  for (let i = 0; i < frames; i++) {
    const png = path.join(d, `f${i}.png`);
    const r = spawnSync('ffmpeg', [
      '-y', '-f', 'lavfi', '-i', `color=c=${colors[i % colors.length]}:s=64x64:d=1`,
      '-frames:v', '1', png
    ], { encoding: 'utf8' });
    if (r.status !== 0) {
      throw new Error(
        '需要 ffmpeg 才能產生測試用的 animated WebP。\n' +
        '（ffmpeg: ' + (r.stderr || '').slice(-200) + '）'
      );
    }
    inputs.push(png);
  }
  const r = spawnSync('ffmpeg', [
    '-y',
    ...inputs.flatMap(p => ['-loop', '0', '-t', '0.5', '-i', p]),
    '-filter_complex', `[0:v][1:v][2:v]concat=n=3:v=1:a=0[out]`,
    '-map', '[out]', '-loop', '0', '-t', '3', out
  ], { encoding: 'utf8' });
  if (r.status !== 0 || !fs.existsSync(out)) {
    throw new Error('產生 animated WebP 失敗：' + (r.stderr || '').slice(-300));
  }
  return out;
}

/* 測試專用：確保 fixture 存在就回傳路徑，不存在就現場生 */
export function ensureAnimWebp(file) {
  const out = file || '/tmp/anim.webp';
  if (fs.existsSync(out)) return out;
  return makeAnimatedWebp(out);
}

/* 產生兩張「內容不同」的 animated WebP（測試去重需要） */
export function makeTwoDifferentWebps() {
  const a = makeAnimatedWebp(path.join(tmpDir(), 'anim_a.webp'), 3);
  /* 第二張用不同顏色組合 → sha256 不同 */
  const b = path.join(tmpDir(), 'anim_b.webp');
  const colors = ['yellow', 'magenta', 'cyan'];
  const d = tmpDir();
  const inputs = [];
  for (let i = 0; i < 3; i++) {
    const png = path.join(d, `g${i}.png`);
    const r = spawnSync('ffmpeg', [
      '-y', '-f', 'lavfi', '-i', `color=c=${colors[i]}:s=64x64:d=1`,
      '-frames:v', '1', png
    ], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error('需要 ffmpeg');
    inputs.push(png);
  }
  const r = spawnSync('ffmpeg', [
    '-y',
    ...inputs.flatMap(p => ['-loop', '0', '-t', '0.5', '-i', p]),
    '-filter_complex', `[0:v][1:v][2:v]concat=n=3:v=1:a=0[out]`,
    '-map', '[out]', '-loop', '0', '-t', '3', b
  ], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error('產生第二張 WebP 失敗');
  return { a, b };
}
