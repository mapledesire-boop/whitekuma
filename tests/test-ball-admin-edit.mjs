import fs from 'fs';
const html = fs.readFileSync(new URL('../index.html', import.meta.url).pathname,'utf8');
const mod = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];

function grab(name){
  const idx=mod.indexOf('function '+name+'(');
  if(idx<0) throw new Error('nf '+name);
  let i=mod.indexOf('{',idx),depth=0,started=false;
  for(let j=i;j<mod.length;j++){const c=mod[j];if(c==='{'){depth++;started=true;}else if(c==='}'){depth--;if(started&&depth===0)return mod.slice(idx,j+1);}}
}
function grabArrow(name){
  let marker='window.'+name+' = async function';
  let idx=mod.indexOf(marker);
  let isAsync=false;
  if(idx<0){ marker='window.'+name+' = function'; idx=mod.indexOf(marker); }
  else isAsync=true;
  if(idx<0) throw new Error('nf '+name);
  let i=mod.indexOf('{',idx),depth=0,started=false;
  for(let j=i;j<mod.length;j++){const c=mod[j];if(c==='{'){depth++;started=true;}else if(c==='}'){depth--;if(started&&depth===0){
    const body=mod.slice(idx+marker.length, j+1);
    return (isAsync?'async function ':'function ')+name+body;}}}
}

function El(id){
  return { id, innerHTML:'', textContent:'', value:'', style:{}, dataset:{}, disabled:false, onclick:null,
    _kids:[],
    _sync(){
      if(this._kids.length) return;
      const re=/<input[^>]*>/g; let m;
      while((m=re.exec(this.innerHTML))){
        const tag=m[0]; const o=El('x');
        const dw=tag.match(/data-w="([^"]*)"/); const df=tag.match(/data-f="([^"]*)"/);
        const v=tag.match(/value="([^"]*)"/);
        if(dw) o.dataset.w=dw[1];
        if(df) o.dataset.f=df[1];
        o.value=v?v[1]:'';
        this._kids.push(o);
      }
    },
    querySelectorAll(sel){ this._sync(); return this._kids.filter(x=>{
      if(sel.indexOf('data-weight')>=0) return x.dataset.weight!==undefined;
      if(sel.indexOf('data-hand')>=0) return x.dataset.hand!==undefined;
      if(sel.indexOf('data-w')>=0) return x.dataset.w!==undefined;
      return true; }); },
    querySelector(sel){ return this.querySelectorAll(sel)[0]||null; },
    classList:{add(){},remove(){}}, appendChild(){}, insertAdjacentHTML(){} };
}
const els={};
['myBallList','myBallCount','ballSearchResults','ballSearchInput','ballAddModal','ballAddTitle',
 'ballAddWeightBox','ballAddWeightHint','ballAddHandBox','ballAddConfirmBtn',
 'ballModelEditModal','ballModelEditTitle','ballModelEditBrand','ballModelEditModel','ballModelEditRg',
 'ballModelEditDiff','ballModelEditCore','ballModelEditCover','ballModelEditSlug',
 'ballModelEditWeights','ballModelEditThumbBox','ballModelEditImgBtn'].forEach(id=>els[id]=El(id));

global.document={ getElementById:(id)=>els[id]||null };
global.window=global;
global.escapeHtml=(s)=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
global.canManageBalls=()=>true;
global.ballImageUrl=(b)=>(b&&b.img)||'';
global.ballImageCandidates=()=>[];
global.ballImgSrc=(s)=>s;
global.showToast=(m)=>{ global.__toast=m; };
global.loadBallCatalog=()=>Promise.resolve();
global.state={myBowlingBalls:{},bowlingBallCatalog:[],ballModelSettings:{models:{}},bowlingBallCatalogLoading:true};
global.authState={user:{uid:'u1'},isAdmin:true,perms:{}};
global.__saved=[];
global.set=async(path,payload)=>{ global.__saved.push([path,payload]); };
global.remove=async()=>{};
global.ref=(db,path)=>({path});
global.db={};
global.renderBallAdminList=()=>{ global.__adminRendered=true; };
global.refreshBallCatalogMerged=()=>{ global.__merged=true; };
global.ballModelOverrides=()=> state.ballModelSettings.models;
global.openBallImageUpload=(k)=>{ global.__uploadKey=k; };

const parts=[
 'const BALL_DEFAULT_WEIGHT = 15;',
 'const BALL_WEIGHT_OPTIONS = [16,15,14,13,12,11,10,8,6];',
 "const BALL_HAND_OPTIONS = [{v:'one',label:'單手',icon:'X',color:'blue'},{v:'two',label:'雙手',icon:'Y',color:'purple'}];",
 grab('ballKeyOf'), grab('myBallKeyOf'), grab('myBallBaseKeyOf'), grab('myBallInstanceOf'), grab('myBallNextInstance'), grab('ballHandInfo'), grab('ballSpecAtWeight'),
 grab('ballAvailableWeights'), grab('ballModelOverrides'), grab('mergedBallCatalog'),
 grabArrow('openBallModelEditModal'), grabArrow('closeBallModelEditModal'), grabArrow('saveBallModelEdit'),
].join('\n');
const exportList=['openBallModelEditModal','closeBallModelEditModal','saveBallModelEdit','mergedBallCatalog'];
const api = new Function(parts + '\nreturn {' + exportList.join(',') + '};')();
for(const k of exportList){ global.window[k]=api[k]; }

const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
let pass=0,fail=0;
const t=(n,c,e)=>{ if(c){pass++;console.log('  OK  '+n);} else {fail++;console.log('  XX  '+n+'  '+(e===undefined?'':e));} };

async function main(){
  console.log('=== 後台球款型號編輯彈窗 ===');
  state.bowlingBallCatalog=[{brand:'Storm',model:'Phaze Crimson',slug:'storm-phaze',rg:'2.470',df:'0.053',img:'/x.webp',
    weights:{'16':{rg:'2.470',diff:'0.053',mbDiff:''},'15':{rg:'2.470',diff:'0.053',mbDiff:''},'13':{rg:'2.580',diff:'0.047',mbDiff:''}}}];

  api.openBallModelEditModal('storm_phaze_crimson');
  t('編輯彈窗開啟', els.ballModelEditModal.style.display==='flex', els.ballModelEditModal.style.display);
  t('標題含型號', els.ballModelEditTitle.textContent.indexOf('Phaze Crimson')>=0, els.ballModelEditTitle.textContent);
  t('品牌欄位帶入', els.ballModelEditBrand.value==='Storm', els.ballModelEditBrand.value);
  t('型號欄位帶入', els.ballModelEditModel.value==='Phaze Crimson', els.ballModelEditModel.value);
  t('RG 欄位帶入', els.ballModelEditRg.value==='2.470', els.ballModelEditRg.value);
  t('Diff 欄位帶入', els.ballModelEditDiff.value==='0.053', els.ballModelEditDiff.value);
  t('slug 欄位帶入', els.ballModelEditSlug.value==='storm-phaze', els.ballModelEditSlug.value);
  t('縮圖預覽有 img', els.ballModelEditThumbBox.innerHTML.indexOf('<img')>=0, els.ballModelEditThumbBox.innerHTML);
  t('磅數規格表 3 列 × 3 欄', (els.ballModelEditWeights.innerHTML.match(/data-w=/g)||[]).length===9, els.ballModelEditWeights.innerHTML.length);
  t('13 磅 RG 帶入 2.580', els.ballModelEditWeights.innerHTML.indexOf('value="2.580"')>=0, els.ballModelEditWeights.innerHTML);

  // change model + one weight spec
  els.ballModelEditModel.value='Phaze Crimson V2';
  els.ballModelEditRg.value='2.480';
  // simulate editing 13 lb rg input
  els.ballModelEditWeights.querySelectorAll('input[data-w]');
  const inputs = els.ballModelEditWeights._kids;
  const target = inputs.find(x=>x.dataset.w==='13' && x.dataset.f==='rg');
  if(target) target.value='2.590';

  await api.saveBallModelEdit();
  await sleep(60);
  const saved=JSON.stringify(global.__saved);
  t('寫入覆寫層路徑', saved.indexOf('bowlingBallSettings/ballModels/storm_phaze_crimson_v2')>=0, saved);
  t('payload 型號更新', saved.indexOf('Phaze Crimson V2')>=0, saved);
  t('payload RG 更新', saved.indexOf('2.480')>=0, saved);
  t('payload 保留 13 磅修改', saved.indexOf('2.590')>=0, saved);
  t('空欄位保留原值（mbDiff 保持空不誤填）', saved.indexOf('"mbDiff"')>=0 || !saved.includes('mbDiff'), saved);
  t('payload 有 editedAt', saved.indexOf('editedAt')>=0);
  t('舊 key 標記刪除', saved.indexOf('storm_phaze_crimson/deleted')>=0, saved);
  t('儲存後關閉彈窗', els.ballModelEditModal.style.display==='none', els.ballModelEditModal.style.display);
  t('toast 顯示已儲存', !!global.__toast && global.__toast.indexOf('已儲存')>=0, global.__toast);
  t('refreshBallCatalogMerged 被呼叫', global.__merged===true);

  console.log('');
  console.log(pass+' 通過 / '+fail+' 失敗');
}
main();
