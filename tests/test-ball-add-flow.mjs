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
  const marker='window.'+name+' = function';
  const idx=mod.indexOf(marker);
  if(idx<0) throw new Error('nf '+name);
  let i=mod.indexOf('{',idx),depth=0,started=false;
  for(let j=i;j<mod.length;j++){const c=mod[j];if(c==='{'){depth++;started=true;}else if(c==='}'){depth--;if(started&&depth===0)return 'function '+name+mod.slice(idx+marker.length, j+1);}}
}

function El(id){
  return { id, innerHTML:'', textContent:'', value:'', style:{}, dataset:{}, disabled:false,
    _kids:[],
    querySelectorAll(sel){
      return this._kids.filter(x=>{
        if(sel.indexOf('data-weight')>=0) return x.dataset.weight!==undefined;
        if(sel.indexOf('data-hand')>=0) return x.dataset.hand!==undefined;
        if(sel.indexOf('data-w')>=0) return x.dataset.w!==undefined;
        return true;
      });
    },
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
global.ballImageUrl=()=>'';
global.ballImageCandidates=()=>[];
global.ballImgSrc=(s)=>s;
global.showToast=(m)=>{ global.__toast=m; };
global.loadBallCatalog=()=>Promise.resolve();
global.state={myBowlingBalls:{},bowlingBallCatalog:[],ballModelSettings:{models:{}},bowlingBallCatalogLoading:true};
global.authState={user:{uid:'u1'},isAdmin:true,perms:{}};
global.signInWithGoogle=()=>{ global.__signedIn=true; };
global.__saved=[];
global.set=async(path,payload)=>{ global.__saved.push([path,payload]); };
global.remove=async()=>{};
global.ref=(db,path)=>({path});
global.db={};
global.renderBallAdminList=()=>{ global.__adminRendered=true; };
global.refreshBallCatalogMerged=()=>{ global.__merged=true; };
global.ballModelOverrides=()=> state.ballModelSettings.models;
global.renderBallSearchResults=()=>{};
global.renderMyBallList=()=>{};

const parts=[
 'const BALL_DEFAULT_WEIGHT = 15;',
 'const BALL_WEIGHT_OPTIONS = [16,15,14,13,12,11,10,8,6];',
 "const BALL_HAND_OPTIONS = [{v:'one',label:'單手',icon:'X',color:'blue'},{v:'two',label:'雙手',icon:'Y',color:'purple'}];",
 grab('ballKeyOf'), grab('myBallKeyOf'), grab('myBallBaseKeyOf'), grab('myBallInstanceOf'), grab('myBallNextInstance'), grab('safeRtdbKey'), grab('ballHandInfo'), grab('ballSpecAtWeight'),
 grab('ballAvailableWeights'), grab('ballModelOverrides'), grab('mergedBallCatalog'),
 grabArrow('addMyBall'), grabArrow('closeBallAddModal'), grabArrow('pickBallAddWeight'),
 grabArrow('pickBallAddHand'), grabArrow('_syncBallAddConfirm'), grabArrow('confirmAddMyBall'),
].join('\n');

const exportList=['addMyBall','closeBallAddModal','pickBallAddWeight','pickBallAddHand','_syncBallAddConfirm','confirmAddMyBall','mergedBallCatalog'];
const api = new Function(parts + '\nreturn {' + exportList.join(',') + '};')();
for(const k of exportList){ global.window[k]=api[k]; }

const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
let pass=0,fail=0;
const t=(n,c,e)=>{ if(c){pass++;console.log('  OK  '+n);} else {fail++;console.log('  XX  '+n+'  '+(e===undefined?'':e));} };

async function main(){
  console.log('=== 加入球款流程（磅數 + 打法）===');
  state.bowlingBallCatalog=[{brand:'Storm',model:'Phaze Crimson',slug:'storm-phaze',rg:'2.470',df:'0.053',img:'/x.webp',
    weights:{'16':{rg:'2.470',diff:'0.053',mbDiff:''},'15':{rg:'2.470',diff:'0.053',mbDiff:''},'14':{rg:'2.520',diff:'0.052',mbDiff:''},'13':{rg:'2.580',diff:'0.047',mbDiff:''}}}];

  api.addMyBall('storm_phaze_crimson');
  t('加入彈窗開啟', els.ballAddModal.style.display==='flex', els.ballAddModal.style.display);
  t('標題含品牌型號', els.ballAddTitle.textContent.indexOf('Phaze Crimson')>=0, els.ballAddTitle.textContent);
  t('磅數按鈕列出 4 種', (els.ballAddWeightBox.innerHTML.match(/data-weight/g)||[]).length===4, els.ballAddWeightBox.innerHTML);
  t('按鈕顯示該磅數 RG', els.ballAddWeightBox.innerHTML.indexOf('RG 2.580')>=0, els.ballAddWeightBox.innerHTML);
  t('提示列出可選磅數', els.ballAddWeightHint.textContent.indexOf('16/15/14/13')>=0, els.ballAddWeightHint.textContent);
  t('未選時確認鍵停用', els.ballAddConfirmBtn.disabled===true);

  api.pickBallAddWeight(13);
  t('選 13 磅後仍停用（還缺打法）', els.ballAddConfirmBtn.disabled===true);
  t('按鈕文字提示缺打法', els.ballAddConfirmBtn.textContent.indexOf('單手')>=0, els.ballAddConfirmBtn.textContent);
  api.pickBallAddHand('two');
  t('選打法後解除停用', els.ballAddConfirmBtn.disabled===false);
  t('按鈕文字恢復', els.ballAddConfirmBtn.textContent.indexOf('加入球庫')>=0, els.ballAddConfirmBtn.textContent);

  api.confirmAddMyBall();
  await sleep(80);
  const saved=JSON.stringify(global.__saved);
  t('寫入 Firebase 路徑含 @13', saved.indexOf('@13')>=0, saved);
  t('payload 含 weight=13', saved.indexOf('"weight":13')>=0, saved);
  t('payload 含 hand=two', saved.indexOf('"hand":"two"')>=0, saved);
  t('payload RG 用 13 磅的值 2.580', saved.indexOf('2.580')>=0, saved);
  t('payload Diff 用 13 磅的值 0.047', saved.indexOf('0.047')>=0, saved);
  t('加入後關閉彈窗', els.ballAddModal.style.display==='none', els.ballAddModal.style.display);
  t('toast 顯示磅數與打法', !!global.__toast && global.__toast.indexOf('13 磅')>=0 && global.__toast.indexOf('雙手')>=0, global.__toast);

  console.log('');
  console.log(pass+' 通過 / '+fail+' 失敗');
}
main();
