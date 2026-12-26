/* 驗證 line_oil_intake.mjs 的 extractFirstFrame 真的能從 animated WebP 抽出第一格
 * （直接重用腳本裡的函式，不複製一份，避免測試跟實作脫節） */
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { ensureAnimWebp } from './_oil_fixture.mjs';

const ROOT = process.argv[2] || '/home/node/.openclaw/workspace/whitekuma';
let pass = 0, fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass++; console.log('  ✅', name); }
  else { fail++; console.log('  ❌', name, extra); }
};

/* 把 extractFirstFrame 抽出來獨立跑（用同一份原始碼） */
const src = fs.readFileSync(ROOT + '/scripts/line_oil_intake.mjs', 'utf8');
const start = src.indexOf('function extractFirstFrame');
const end = src.indexOf('function toWebp');
const fnSrc = src.slice(start, end);
const mod = await import('data:text/javascript;base64,' +
  Buffer.from('import fs from "node:fs";\n' + fnSrc + '\nexport { extractFirstFrame };').toString('base64'));

console.log('\n[測試 A] animated WebP 抽第一格');
const out = '/tmp/verify_frame.webp';
try { fs.unlinkSync(out); } catch (_) {}
/* 測試素材現場產生（原本寫死 /tmp/anim.webp，換台機器就會 ENOENT） */
const animWebp = ensureAnimWebp();
const got = mod.extractFirstFrame(animWebp, out);
check('抽出成功', !!got, String(got));
if (got) {
  const b = fs.readFileSync(out);
  check('是合法 RIFF/WEBP', b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP');
  check('fourcc 為 VP8/VP8L', /^VP8/.test(b.toString('latin1', 12, 16)), b.toString('latin1', 12, 16));
  check('RIFF 尺寸欄位正確', b.readUInt32LE(4) === b.length - 8, `${b.readUInt32LE(4)} vs ${b.length - 8}`);
  /* ffmpeg 能解碼 = 真的可用 */
  const ff = spawnSync('ffmpeg', ['-y', '-i', out, '-frames:v', '1', '/tmp/verify_out.png'], { encoding: 'utf8' });
  check('ffmpeg 可解碼（圖片有效）', ff.status === 0 && fs.existsSync('/tmp/verify_out.png'),
    (ff.stderr || '').slice(-150));
}

console.log('\n[測試 B] 靜態 WebP（正式站目前的格式）');
const prod = ROOT + '/oil/taichung/current.webp';
if (fs.existsSync(prod)) {
  const out2 = '/tmp/verify_static.webp';
  try { fs.unlinkSync(out2); } catch (_) {}
  const got2 = mod.extractFirstFrame(prod, out2);
  check('靜態圖處理成功', !!got2, String(got2));
  /* 靜態 WebP 會直接回傳原檔路徑（不需重組），驗證該檔可解碼 */
  const target2 = got2 === prod ? prod : out2;
  const ff2 = spawnSync('ffmpeg', ['-y', '-i', target2, '-frames:v', '1', '/tmp/verify_static.png'], { encoding: 'utf8' });
  check('ffmpeg 可解碼', ff2.status === 0 && fs.existsSync('/tmp/verify_static.png'), (ff2.stderr || '').slice(-150));
} else {
  console.log('  （略過：找不到正式油圖檔）');
}

console.log('\n[測試 C] 非 WebP（jpg）→ 應原樣複製不報錯');
const out3 = '/tmp/verify_jpg.webp';
try { fs.unlinkSync(out3); } catch (_) {}
const got3 = mod.extractFirstFrame('/tmp/verify_out.png', out3);
check('非 WebP 回傳 false（交給 toWebp 用 ffmpeg 轉檔）', got3 === false, String(got3));

console.log(`\n=== 結果：${pass} 通過 / ${fail} 失敗 ===`);
process.exit(fail ? 1 : 0);
