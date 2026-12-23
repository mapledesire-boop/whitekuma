import fs from 'fs';
const html = fs.readFileSync(new URL('../index.html', import.meta.url).pathname,'utf8');
const mod = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];

// ---- minimal DOM stub ----
const els = {};
function mkEl(id){
  const el = {
    id, innerHTML:'', textContent:'', value:'', hidden:false,
    style:{}, dataset:{}, children:[], classList:{ _s:new Set(),
      add(c){this._s.add(c);}, remove(c){this._s.delete(c);}, contains(c){return this._s.has(c);} },
    querySelectorAll:()=>[], querySelector:()=>null,
    getAttribute:()=>null, setAttribute:()=>{},
    appendChild(c){ this.children.push(c); },
    insertBefore(c){ this.children.push(c); },
  };
  return els[id] = el;
}
['myBallList','myBallCount','ballSearchResults','ballSearchInput','ballSearchClear','ballFilterBtn','ballFilterBar','ballFilterModal','ballFilterBrands','ballFilterHands','ballFilterWeights','myBallsModal','ballCatalogByKey'].forEach(mkEl);

global.document = {
  getElementById:(id)=>els[id]||null,
  createElement:(tag)=>mkEl('_'+tag+Math.random().toString(36).slice(2,7)),
};
global.window = global;
global.escapeHtml = (s)=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
global.canManageBalls = ()=>false;
global.state = { myBowlingBalls:{}, bowlingBallCatalog:[], ballModelSettings:{models:{}}, myBallFilter:{brands:[],hands:[],weights:[]} };
global.ballImageUrl = ()=>'';
global.ballImageCandidates = ()=>[];
global.ballImgSrc = (s)=>s;
global.loadBallCatalog = ()=>Promise.resolve();
global.state.bowlingBallCatalogLoading = true;

// 資料：
//  Storm Phaze A.I. 16磅 單手
//  Storm Phaze A.I. 14磅 雙手
//  Hammer Trophy 13磅 雙手
//  Hammer Vicious 12磅 飛碟
//  Brunswick Rhino 15磅 (打法未設定)
global.state.bowlingBallCatalog = [
  { brand:'Storm', model:'IQ Tour A.I.', slug:'storm-iq-tour-a-i', weights:{'16':{rg:'2.48',diff:'0.037'},'14':{rg:'2.50',diff:'0.045'}} },
  { brand:'Hammer', model:'Trophy', slug:'hammer-trophy', weights:{'13':{rg:'2.16',diff:'0.008'}} },
  { brand:'Brunswick', model:'Rhino', slug:'brunswick-rhino', weights:{'15':{rg:'2.49',diff:'0.040'}} },
];
global.mergedBallCatalog = ()=>global.state.bowlingBallCatalog;
global.state.myBowlingBalls = {
  'storm_iq_tour_a_i@16': { brand:'Storm', model:'IQ Tour A.I.', slug:'storm-iq-tour-a-i', weight:16, hand:'one', rg:'2.48', df:'0.037' },
  'storm_iq_tour_a_i@14': { brand:'Storm', model:'IQ Tour A.I.', slug:'storm-iq-tour-a-i', weight:14, hand:'two', rg:'2.50', df:'0.045' },
  'hammer_trophy@13':   { brand:'Hammer', model:'Trophy', slug:'hammer-trophy', weight:13, hand:'two', rg:'2.16', df:'0.008' },
  'hammer_vicious@12':  { brand:'Hammer', model:'Vicious', slug:'hammer-vicious', weight:12, hand:'fly', rg:'2.19', df:'0.030' },
  'brunswick_rhino@15': { brand:'Brunswick', model:'Rhino', slug:'brunswick-rhino', weight:15, hand:'', rg:'2.49', df:'0.040' },
};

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
  "const BALL_HAND_OPTIONS = [{v:'one',label:'單手',icon:'✋',color:'blue'},{v:'two',label:'雙手',icon:'🖐️',color:'purple'},{v:'fly',label:'飛碟',icon:'🥏',color:'green'}];",
  grab('ballKeyOf'), grab('myBallKeyOf'), grab('myBallBaseKeyOf'), grab('myBallInstanceOf'), grab('myBallNextInstance'), grab('ballHandInfo'), grab('ballSpecAtWeight'),
  grab('ballAvailableWeights'), grab('myBallEntries'),
  grab('myBallFilter'), grab('myBallFilterActive'), grab('myBallFilterBrandOptions'),
  grab('filteredMyBallEntries'),
].join('\n');

let pass=0, fail=0;
const t=(n,c,e)=>{c?(pass++,console.log('  ✓',n)):(fail++,console.log('  ✗',n,e??''));};

const names = (arr)=>arr.map(x=>`${x.brand} ${x.model} ${x.weight}磅 ${x.hand||'未設定'}`);

global.myBallFilter = undefined;
const src = PRELUDE + `
return { myBallFilter, myBallFilterActive, myBallFilterBrandOptions, filteredMyBallEntries, myBallEntries };`;
const F = new Function('state','mergedBallCatalog', 'global', src)(global.state, global.mergedBallCatalog, global);

console.log('=== 我的球庫：篩選（廠牌／球路／磅數）===');

const all = F.myBallEntries();
t('我的球共 5 顆', all.length===5, all.length);

// --- 廠牌篩選 ---
global.state.myBallFilter = { brands:['Storm'], hands:[], weights:[] };
let r = F.filteredMyBallEntries();
t('廠牌 Storm → 2 顆', r.length===2, names(r));
t('廠牌 Storm → 都是 Storm', r.every(x=>x.brand==='Storm'), names(r));

global.state.myBallFilter = { brands:['Storm','Hammer'], hands:[], weights:[] };
r = F.filteredMyBallEntries();
t('廠牌 Storm+Hammer → 4 顆', r.length===4, names(r));

// --- 球路篩選 ---
global.state.myBallFilter = { brands:[], hands:['two'], weights:[] };
r = F.filteredMyBallEntries();
t('球路 雙手 → 2 顆', r.length===2, names(r));
t('球路 雙手 → hand 都 two', r.every(x=>x.hand==='two'), names(r));

global.state.myBallFilter = { brands:[], hands:['fly'], weights:[] };
r = F.filteredMyBallEntries();
t('球路 飛碟 → 1 顆', r.length===1, names(r));
t('球路 飛碟 → Hammer Vicious', r[0] && r[0].model==='Vicious', names(r));

global.state.myBallFilter = { brands:[], hands:['one'], weights:[] };
r = F.filteredMyBallEntries();
t('球路 單手 → 1 顆', r.length===1, names(r));

// 打法未設定 → 不會被任何球路篩選誤植
global.state.myBallFilter = { brands:[], hands:['one','two','fly'], weights:[] };
r = F.filteredMyBallEntries();
t('三種球路都選 → 未設定打法的球被排除', r.length===4 && !r.some(x=>x.model==='Rhino'), names(r));

// --- 磅數篩選 ---
global.state.myBallFilter = { brands:[], hands:[], weights:[13] };
r = F.filteredMyBallEntries();
t('磅數 13 → 1 顆', r.length===1 && r[0].weight===13, names(r));

global.state.myBallFilter = { brands:[], hands:[], weights:[14,16] };
r = F.filteredMyBallEntries();
t('磅數 14+16 → 2 顆（都是 Storm）', r.length===2 && r.every(x=>x.brand==='Storm'), names(r));

// --- 組合 ---
global.state.myBallFilter = { brands:['Storm'], hands:['two'], weights:[] };
r = F.filteredMyBallEntries();
t('Storm + 雙手 → 1 顆（14磅）', r.length===1 && r[0].weight===14, names(r));

global.state.myBallFilter = { brands:['Storm'], hands:['two'], weights:[16] };
r = F.filteredMyBallEntries();
t('Storm + 雙手 + 16磅 → 0 顆（條件互斥）', r.length===0, names(r));

// --- 清除 ---
global.state.myBallFilter = { brands:[], hands:[], weights:[] };
r = F.filteredMyBallEntries();
t('清除篩選 → 回到全部 5 顆', r.length===5, names(r));
t('未篩選時 myBallFilterActive = false', F.myBallFilterActive()===false);

global.state.myBallFilter = { brands:['Storm'], hands:[], weights:[] };
t('有篩選時 myBallFilterActive = true', F.myBallFilterActive()===true);

// --- 廠牌選項：來自資料庫 ---
global.state.myBallFilter = { brands:[], hands:[], weights:[] };
const brands = F.myBallFilterBrandOptions();
t('廠牌選項含資料庫品牌（Storm/Hammer/Brunswick）',
  ['Storm','Hammer','Brunswick'].every(b=>brands.includes(b)), brands);
t('廠牌選項已排序', JSON.stringify(brands)===JSON.stringify(brands.slice().sort((a,b)=>a.localeCompare(b))), brands);

// --- 邊界：壞掉的篩選值不應讓列表爆掉 ---
global.state.myBallFilter = { brands:'壞掉', hands:null, weights:'x' };
r = F.filteredMyBallEntries();
t('壞掉的篩選值 → 退回全部（不 crash）', r.length===5, names(r));

console.log(`\n${pass} 通過 / ${fail} 失敗`);
process.exit(fail?1:0);
