/* 合併兩個來源，產生保齡球比較資料庫
 *
 * 來源 A：scraper/bowling_balls.json        （ReRack，2,432 顆，完整規格）
 * 來源 B：scraper/bowlrevolution_balls.json （Bowl Revolution，在售球 + USBC 核准日期）
 *
 * 合併策略：
 *   - 以 A 為主（規模大、欄位齊）
 *   - B 補上「USBC 核准日期」與「Mass bias」
 *   - 用正規化的名稱（品牌+型號）比對兩邊
 *   - 標記「🔥 新品」= USBC 核准日期在近 N 天內
 *
 * 用法：node scraper/merge_bowling_balls.mjs [newDays]
 * 輸出：scraper/bowling_db.json
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.join(process.cwd(), 'scraper');
const NEW_DAYS = Number(process.argv[2] || 120);

const read = (f) => {
  try { return JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); }
  catch { return []; }
};

const a = read('bowling_balls.json');
const b = read('bowlrevolution_balls.json');
const imgMap = read('ball_images.json');   // 真實球照 {ballKey: {url,...}}
const imgLocal = read('ball_images_local.json'); // 已下載縮圖 {ballKey: {file,...}}
console.log(`來源 A (ReRack): ${a.length} 顆`);
console.log(`來源 B (Bowl Revolution): ${b.length} 顆`);
console.log(`來源 C (真實球照): ${Object.keys(imgMap).length} 顆`);
console.log(`來源 D (本機縮圖): ${Object.keys(imgLocal).length} 顆`);

/* 正規化比對鍵：品牌 + 型號，小寫、去掉空白與標點 */
const norm = (s) => (s || '')
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, '');

const keyOf = (brand, model) => norm(brand) + '|' + norm(model);

/* ball_images.json 的鍵是前端 ballKeyOf() 規則（不是 keyOf），所以另建一張對照表 */
const imgIndex = new Map();
for (const ball of a) {
  const frontKey = String((ball.brand || '') + '|' + (ball.model || ''))
    .toLowerCase()
    .replace(/[^a-z0-9一-鿿]+/g, '_')
    .replace(/^_+|_+$/g, '') || 'ball';
  const img = imgMap[frontKey];
  if (img && img.url) imgIndex.set(frontKey, img.url);
  const loc = imgLocal[frontKey];
  if (loc && loc.file) imgIndex.set(frontKey, '/whitekuma/balls/ballimg/' + loc.file);
}

/* 來源 B 建立索引：多個鍵都試（品牌可能不同寫法） */
const bIndex = new Map();
for (const ball of b) {
  const keys = [
    keyOf(ball.brand, ball.ball),
    keyOf(ball.brand, ball.ball + ' ' + ball.cover),
  ];
  for (const k of keys) if (!bIndex.has(k)) bIndex.set(k, ball);
}

const now = new Date();
const cutoff = new Date(now.getTime() - NEW_DAYS * 86400000);

const merged = [];
let matched = 0;
for (const ball of a) {
  const k = keyOf(ball.brand, ball.model);
  const hit = bIndex.get(k) || bIndex.get(keyOf(ball.brand, ball.model + ' ' + (ball.coverType || '')));
  const usbc = hit ? (hit.usbcApproved || '') : '';
  const massBias = hit ? (hit.massBias || '') : '';
  if (hit) matched++;

  /* releaseDate 才是真正的上市日期；released 欄位是狀態列（Released / In Production） */
  const release = ball.releaseDate || '';
  /* 解析 "Aug 2020" / "2020-08" */
  const parsed = release ? new Date(release) : null;
  const releaseTs = parsed && !isNaN(parsed) ? parsed.getTime() : null;

  merged.push({
    slug: ball.slug,
    img: imgIndex.get(
      String((ball.brand || '') + '|' + (ball.model || ''))
        .toLowerCase()
        .replace(/[^a-z0-9一-鿿]+/g, '_')
        .replace(/^_+|_+$/g, '') || 'ball'
    ) || '',
    brand: ball.brand || '',
    model: ball.model || '',
    rg: ball.rg || '',
    differential: ball.differential || '',
    intDiff: ball.intDiff && ball.intDiff !== '—' ? ball.intDiff : '',
    core: ball.core || '',
    coreType: ball.core && /asym/i.test(ball.core) ? 'Asymmetric'
      : ball.core && /sym/i.test(ball.core) ? 'Symmetric' : '',
    coverstock: ball.coverstock || '',
    coverType: ball.coverType || '',
    finish: ball.finish || '',
    massBias,
    usbcApproved: usbc,
    released: release,
    releaseTs,
    status: ball.status || null,
    isNew: usbc ? (new Date(usbc).getTime() >= cutoff.getTime()) : false,
  });
}

merged.sort((x, y) => {
  if (x.isNew !== y.isNew) return x.isNew ? -1 : 1;
  return (y.releaseTs || 0) - (x.releaseTs || 0);
});

/* 原子寫入：先寫暫存檔再 rename，避免中途被 kill 掉時留下半截的 JSON */
{
  const out = path.join(DIR, 'bowling_db.json');
  const tmp = out + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(merged, null, 2), 'utf8');
  fs.renameSync(tmp, out);
}

const brands = {};
for (const m of merged) brands[m.brand] = (brands[m.brand] || 0) + 1;
const withRg = merged.filter(m => m.rg).length;
const withDiff = merged.filter(m => m.differential).length;
const withCore = merged.filter(m => m.core).length;
const withUsbc = merged.filter(m => m.usbcApproved).length;
const withImg = merged.filter(m => m.img).length;
const newBalls = merged.filter(m => m.isNew);

console.log(`\n合併結果: ${merged.length} 顆（對上來源 B: ${matched}）`);
console.log(`欄位覆蓋： RG ${withRg}  Diff ${withDiff}  Core ${withCore}  USBC日期 ${withUsbc}  真實球照 ${withImg}`);
console.log(`🔥 新品（近 ${NEW_DAYS} 天核准）: ${newBalls.length} 顆`);
console.log('\n品牌分布:');
Object.entries(brands).sort((a, b) => b[1] - a[1]).forEach(([k, v]) => console.log(`  ${String(k).padEnd(18)} ${v}`));
console.log('\n=== 最新 15 顆 ===');
merged.slice(0, 15).forEach(m => console.log(
  `  ${m.isNew ? '🔥' : '  '} ${(m.released || '?').padEnd(9)} ${String(m.brand).padEnd(16)} ${String(m.model).padEnd(26)} RG ${m.rg.padEnd(6)} Diff ${m.differential}`
));
console.log('\n→ scraper/bowling_db.json');
