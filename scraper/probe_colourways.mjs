/* 一次性調查工具：掃描資料庫裡每個球的 ReRack 頁面，
 * 找出哪些頁面有「Released in N colourways」清單（色款清單）。
 *
 * 用法：node scraper/probe_colourways.mjs [併發數]
 * 輸出：scraper/.colourway_probe.json
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = path.dirname(new URL(import.meta.url).pathname);
const OUT = path.join(DIR, '.colourway_probe.json');
const CONC = Number(process.argv[2] || 12);

const db = JSON.parse(fs.readFileSync(path.join(DIR, 'bowling_db.json'), 'utf8'));
const slugs = db.map(b => b.slug).filter(Boolean);

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';

const PILL = 'bg-ink-700/40 px-2.5 py-1 text-xs text-ink-200';

async function probe(slug) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(`https://rerackbowling.com/balls/${slug}`, {
        headers: { 'user-agent': UA, 'accept-language': 'en-US,en;q=0.9' },
        signal: AbortSignal.timeout(30000),
      });
      if (!res.ok) return { slug, err: 'HTTP ' + res.status };
      const html = await res.text();
      const out = { slug };
      const m = html.match(/Released in <!-- -->(\d+)<!-- --> colourway/);
      out.declared = m ? Number(m[1]) : 0;
      const pills = [...html.matchAll(new RegExp(`${PILL.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}">([^<]+)</li>`, 'g'))]
        .map(x => x[1].trim());
      /* 同一個顏色可能在 SSR HTML 與 RSC payload 各出現一次，去重 */
      out.colours = [...new Set(pills)];
      const cm = html.match(/"children":"Colour".{0,400}?"children":\["([^"]{1,60})"/s);
      out.colour = cm ? cm[1] : '';
      return out;
    } catch (e) {
      if (attempt === 2) return { slug, err: (e && e.message) || String(e) };
      await new Promise(r => setTimeout(r, 1500 * (attempt + 1)));
    }
  }
}

let done = 0;
const results = [];
const queue = slugs.slice();
const workers = Array.from({ length: CONC }, async () => {
  while (queue.length) {
    const slug = queue.shift();
    results.push(await probe(slug));
    done++;
    if (done % 100 === 0) {
      console.log(`  ${done}/${slugs.length}`);
      fs.writeFileSync(OUT, JSON.stringify(results));
    }
  }
});
await Promise.all(workers);
fs.writeFileSync(OUT, JSON.stringify(results));

const ok = results.filter(r => !r.err);
const withCols = ok.filter(r => (r.colours || []).length > 0);
console.log(`\n完成 ${results.length}/${slugs.length}`);
console.log(`  成功 ${ok.length}，失敗 ${results.length - ok.length}`);
console.log(`  有色款清單 ${withCols.length} = ${(withCols.length / Math.max(ok.length, 1) * 100).toFixed(1)}%`);
console.log(`  色款總數 ${withCols.reduce((s, r) => s + r.colours.length, 0)}`);
console.log(`→ ${OUT}`);
