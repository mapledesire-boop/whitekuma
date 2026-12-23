import fs from 'fs';
const html = fs.readFileSync(new URL('../index.html', import.meta.url).pathname,'utf8');
const mod = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];

// ---- minimal DOM stub ----
const els = {};
function mkEl(id){
  const el = {
    id, innerHTML:'', textContent:'', value:'', hidden:false,
    style:{}, dataset:{}, children:[],
    classList:{add(){},remove(){}},
    querySelectorAll:()=>[], querySelector:()=>null,
    getAttribute:()=>null, setAttribute:()=>{},
    appendChild(c){ this.children.push(c); },
    insertBefore(c){ this.children.push(c); },
  };
  return els[id] = el;
}
['myBallList','myBallCount','ballSearchResults','ballSearchInput','ballSearchClear','ballAddModal','ballAddTitle','ballAddWeightBox','ballAddWeightHint','ballAddHandBox','ballAddConfirmBtn','ballCatalogByKey'].forEach(mkEl);

global.document = {
  getElementById:(id)=>els[id]||null,
  createElement:(tag)=>mkEl('_'+tag+Math.random().toString(36).slice(2,7)),
};
global.window = global;
global.escapeHtml = (s)=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
global.canManageBalls = ()=>false;
global.state = { myBowlingBalls:{}, bowlingBallCatalog:[], ballModelSettings:{models:{}} };
global.ballImageUrl = ()=>'';
global.ballImageCandidates = ()=>[];
global.ballImgSrc = (s)=>s;
global.loadBallCatalog = ()=>Promise.resolve();
global.state.bowlingBallCatalogLoading = true;

/* 從 marker 開始抓取一個 { } 區塊（naive brace matching，與其他測試檔一致） */
function block(marker){
  const idx=mod.indexOf(marker);
  if(idx<0) throw new Error('nf: '+marker);
  const open=mod.indexOf('{', idx);
  let depth=0, started=false;
  for(let j=open;j<mod.length;j++){
    const c=mod[j];
    if(c==='{'){depth++;started=true;}
    else if(c==='}'){depth--;if(started&&depth===0) return mod.slice(idx, j+1);}
  }
  throw new Error('unbalanced: '+marker);
}
const grab=(name)=>block('function '+name+'(');

const PRELUDE = [
  'const BALL_DEFAULT_WEIGHT = 15;',
  'const BALL_WEIGHT_OPTIONS = [16,15,14,13,12,11,10,8,6];',
  "const BALL_HAND_OPTIONS = [{v:'one',label:'單手',icon:'✋',color:'blue'},{v:'two',label:'雙手',icon:'🖐️',color:'purple'}];",
  grab('ballKeyOf'), grab('myBallKeyOf'), grab('myBallBaseKeyOf'), grab('myBallInstanceOf'), grab('myBallNextInstance'), grab('ballHandInfo'), grab('ballSpecAtWeight'),
  grab('ballAvailableWeights'), grab('myBallEntries'), grab('renderMyBallList'),
].join('\n');

let pass=0,fail=0;
const t=(n,c,e)=>{c?(pass++,console.log('  ✓',n)):(fail++,console.log('  ✗',n,e??''));};

console.log('=== 我的球庫：手機排版 ===');

const api = new Function(PRELUDE + `
 return { myBallEntries, renderMyBallList };`)();

state.myBowlingBalls = {
  'Storm|Phaze Crimson@16': { brand:'Storm', model:'Phaze Crimson', weight:16, hand:'two', rg:'2.470', df:'0.056', mbDiff:'0.027', core:'Centrax Symmetrical Mass Bias' },
  'Hammer|Trophy@13': { brand:'Hammer', model:'Trophy', weight:13, hand:'', rg:'2.160', df:'0.008' },
};
api.renderMyBallList();
const h2 = els.myBallList.innerHTML;

t('型號與品牌分開顯示（型號大字）', /class="mb-name">\s*<a[^>]*>Phaze Crimson<\/a>/.test(h2), h2.slice(0,400));
t('品牌獨立一行', h2.includes('class="mb-brand">Storm</span>'));
t('型號旁有「編輯」提示', h2.includes('mb-edit-hint'));
t('磅數與打法同一列（mb-badges）', h2.includes('class="mb-badges"'));
t('⚖️ 磅數徽章保留', h2.includes('⚖️ 16 磅') && h2.includes('⚖️ 13 磅'));
t('單手/雙手/未設定都保留', h2.includes('雙手') && h2.includes('打法未設定'));
t('RG/Diff 規格保留', h2.includes('RG 2.470') && h2.includes('Diff 0.056'));
t('MB Diff 保留', h2.includes('MB Diff 0.027'));
t('垃圾桶按鈕保留', h2.includes('class="mb-del"'));
t('縮圖位保留（無圖時為佔位）', h2.includes('class="mb-thumb"') || h2.includes('class="mb-thumb mb-nophoto"'), h2.slice(0,400));

/* ── 搜尋結果面板：沒輸入時要隱藏（不要留一塊空白） ── */
const api2 = new Function(PRELUDE +
  block('window.renderBallSearchResults = function()') +
  '\nreturn { renderBallSearchResults: window.renderBallSearchResults };')();

global.mergedBallCatalog = ()=>[];
api2.renderBallSearchResults();
t('搜尋框空白 → 結果面板隱藏', els.ballSearchResults.hidden === true);
t('搜尋框空白 → 清除鈕隱藏', els.ballSearchClear.hidden === true);

els.ballSearchInput.value = 'Storm';
global.mergedBallCatalog = ()=>[
  {brand:'Storm',model:'Phaze Crimson',slug:'x',rg:'2.470',weights:{15:{rg:'2.470'}}},
  {brand:'Storm',model:'Eos',slug:'y',rg:'2.480',weights:{15:{rg:'2.480'}}},
];
api2.renderBallSearchResults();
t('有搜尋字 → 結果面板顯示', els.ballSearchResults.hidden === false);
t('有搜尋字 → 清除鈕顯示', els.ballSearchClear.hidden === false);
t('搜尋結果列出型號', els.ballSearchResults.innerHTML.includes('Phaze Crimson'));
t('「加入」鈕文案精簡', els.ballSearchResults.innerHTML.includes('＋ 加入') && !els.ballSearchResults.innerHTML.includes('加入我的球庫'));
t('磅數提示在名錄列內', els.ballSearchResults.innerHTML.includes('bs-spec'));

/* ── 清除搜尋 ── */
const api3 = new Function(block('window.clearBallSearch = function()') +
  '\nreturn { clearBallSearch: window.clearBallSearch };')();
api3.clearBallSearch();
t('清除搜尋 → 輸入框清空', els.ballSearchInput.value === '');
t('清除搜尋 → 結果面板隱藏', els.ballSearchResults.hidden === true);
t('清除搜尋 → 清除鈕隱藏', els.ballSearchClear.hidden === true);

/* ── CSS 檢查 ── */
t('彈窗為 flex 直向欄位', /#myBallsModal \.modal-content\{[^}]*display:flex;flex-direction:column/.test(html));
t('列表不自己捲動（整個彈窗捲動）', /#myBallsModal \.mb-list\{[^}]*overflow:visible/.test(html));
t('列表沒有高度上限（避免小框 + 外面空白）', !/#myBallsModal \.mb-list\{[^}]*max-height/.test(html));
t('搜尋列固定不縮（flex:none）', /#myBallsModal \.mb-searchrow\{[^}]*flex:none/.test(html));
t('縮圖有 min-width（圖壞掉不會縮成 0）', /\.mb-thumb\{[^}]*min-width:56px/.test(html));
t('圖片失敗時有「找不到圖片」佔位', html.includes('mb-nophoto') && html.includes('找不到圖片'));

console.log(`\n${pass} 通過 / ${fail} 失敗`);
process.exit(fail?1:0);
