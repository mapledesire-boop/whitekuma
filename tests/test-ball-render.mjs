import { grab, BALL_COMMON_DEPS } from './_ball_harness.mjs';

// minimal DOM stub
const els = {};
function mkEl(id){ return els[id] = { id, innerHTML:'', textContent:'', value:'', style:{}, dataset:{}, querySelectorAll:()=>[], querySelector:()=>null, classList:{add(){},remove(){}} }; }
['myBallList','myBallCount','ballSearchResults','ballSearchInput','ballAddModal','ballAddTitle','ballAddWeightBox','ballAddWeightHint','ballAddHandBox','ballAddConfirmBtn','ballCatalogByKey'].forEach(mkEl);
global.document = { getElementById:(id)=>els[id]||null };
global.window = global;
global.escapeHtml = (s)=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
global.canManageBalls = ()=>false;
global.state = { myBowlingBalls:{}, bowlingBallCatalog:[], ballModelSettings:{models:{}} };
global.ballImageUrl = ()=>'';
global.ballImageCandidates = ()=>[];
global.ballImgSrc = (s)=>s;
global.loadBallCatalog = ()=>Promise.resolve();
global.state.bowlingBallCatalogLoading = true;

const src = [
 'const BALL_DEFAULT_WEIGHT = 15;',
 'const BALL_WEIGHT_OPTIONS = [16,15,14,13,12,11,10,8,6];',
 "const BALL_HAND_OPTIONS = [{v:'one',label:'單手',icon:'✋',color:'blue'},{v:'two',label:'雙手',icon:'🖐️',color:'purple'}];",
 grab('ballKeyOf'), grab('myBallKeyOf'), grab('myBallBaseKeyOf'), grab('myBallInstanceOf'), grab('myBallNextInstance'), grab('ballHandInfo'), grab('ballSpecAtWeight'),
 grab('ballAvailableWeights'), grab('myBallEntries'), grab('renderMyBallList'),
 ...BALL_COMMON_DEPS,
].join('\n');
const api = new Function(src + `
 return { myBallEntries, renderMyBallList };`)();

let pass=0,fail=0;
const t=(n,c,e)=>{c?(pass++,console.log('  ✓',n)):(fail++,console.log('  ✗',n,e??''));};

console.log('=== 我的球庫列表渲染 ===');
state.myBowlingBalls = {
  'storm_phazon': { brand:'Storm', model:'Phazon', rg:'2.49', df:'0.04' },   // 舊資料無 weight/hand
  'storm_nuke@16': { brand:'Storm', model:'Nuke', weight:16, hand:'one', rg:'2.51', df:'0.05', mbDiff:'0.02' },
  'ebonite_gotimes@15': { brand:'Ebonite', model:'Go Time', weight:15, hand:'two', rg:'2.508', df:'0.054' },
};
const e = api.myBallEntries();
t('舊資料 weight 預設 15', e.find(x=>x.key==='storm_phazon').weight===15);
t('舊資料 hand 空（不亂猜）', e.find(x=>x.key==='storm_phazon').hand==='');
t('排序：Ebonite 在 Storm 前', e[0].brand==='Ebonite', JSON.stringify(e.map(x=>x.brand)));
t('同品牌內依型號排序', e[1].model==='Nuke' || e[2].model==='Phazon', JSON.stringify(e.map(x=>x.model)));

api.renderMyBallList();
const listHtml = els.myBallList.innerHTML;
t('顯示磅數徽章', listHtml.includes('⚖️ 15 磅') && listHtml.includes('⚖️ 16 磅'));
t('顯示單手標記', listHtml.includes('單手'));
t('顯示雙手標記', listHtml.includes('雙手'));
t('未設定打法有提示', listHtml.includes('打法未設定'));
t('顯示 MB Diff', listHtml.includes('MB Diff 0.02'));
t('計數正確', els.myBallCount.textContent==='3', els.myBallCount.textContent);

console.log(`\n${pass} 通過 / ${fail} 失敗`);
process.exit(fail?1:0);
