import fs from 'fs';
const html = fs.readFileSync(new URL('../index.html', import.meta.url),'utf8');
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
 'ballEditModal','ballEditTitle','ballEditWeightBox','ballEditWeightHint','ballEditHandBox',
 'ballEditConfirmBtn','ballEditSpecPreview','ballImgOverlay','ballImgTitle',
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
global.signInWithGoogle=()=>{ global.__signedIn=true; };
global.__set=[]; global.__removed=[];
global.set=async(path,payload)=>{ global.__set.push([path,payload]); };
global.remove=async(refObj)=>{ global.__removed.push(refObj && refObj.path ? refObj.path : String(refObj)); };
global.ref=(db,path)=>({path});
global.db={};
global.renderBallAdminList=()=>{};
global.refreshBallCatalogMerged=()=>{};
global.ballModelOverrides=()=> state.ballModelSettings.models;
global.renderBallSearchResults=()=>{};
global.renderMyBallList=()=>{ global.__rendered=(global.__rendered||0)+1; };
global.openBallImageModal=(...a)=>{ global.__imgArgs=a; };

const parts=[
 'const BALL_DEFAULT_WEIGHT = 15;',
 'const BALL_WEIGHT_OPTIONS = [16,15,14,13,12,11,10,8,6];',
 "const BALL_HAND_OPTIONS = [{v:'one',label:'單手',icon:'X',color:'blue'},{v:'two',label:'雙手',icon:'Y',color:'purple'}];",
 grab('ballKeyOf'), grab('myBallKeyOf'), grab('myBallBaseKeyOf'), grab('myBallInstanceOf'), grab('myBallNextInstance'), grab('ballHandInfo'), grab('ballSpecAtWeight'),
 grab('ballAvailableWeights'), grab('ballModelOverrides'), grab('mergedBallCatalog'),
 grabArrow('openBallEditModal'), grabArrow('closeBallEditModal'), grabArrow('pickBallEditWeight'),
 grabArrow('pickBallEditHand'), grabArrow('_syncBallEditPreview'), grabArrow('confirmEditMyBall'),
].join('\n');
const exportList=['openBallEditModal','closeBallEditModal','pickBallEditWeight','pickBallEditHand','_syncBallEditPreview','confirmEditMyBall','mergedBallCatalog'];
const api = new Function(parts + '\nreturn {' + exportList.join(',') + '};')();
for(const k of exportList){ global.window[k]=api[k]; }

const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
let pass=0,fail=0;
const t=(n,c,e)=>{ if(c){pass++;console.log('  OK  '+n);} else {fail++;console.log('  XX  '+n+'  '+(e===undefined?'':e));} };

async function main(){
  console.log('=== 我的球庫：點型號編輯磅數 / 單手雙手 ===');
  state.bowlingBallCatalog=[{brand:'Storm',model:'Phaze Crimson',slug:'storm-phaze',rg:'2.470',df:'0.053',img:'/x.webp',
    weights:{'16':{rg:'2.470',diff:'0.053',mbDiff:''},'15':{rg:'2.470',diff:'0.053',mbDiff:''},'14':{rg:'2.520',diff:'0.052',mbDiff:''},'13':{rg:'2.580',diff:'0.047',mbDiff:''}}}];
  state.myBowlingBalls={'storm_phaze_crimson@16':{brand:'Storm',model:'Phaze Crimson',slug:'storm-phaze',
    weight:16,hand:'one',rg:'2.470',df:'0.053',mbDiff:'',img:'/x.webp',addedAt:1}};

  api.openBallEditModal('storm_phaze_crimson@16');
  t('編輯彈窗開啟', els.ballEditModal.style.display==='flex', els.ballEditModal.style.display);
  t('標題含型號', els.ballEditTitle.textContent.indexOf('Phaze Crimson')>=0, els.ballEditTitle.textContent);
  t('磅數按鈕 4 種', (els.ballEditWeightBox.innerHTML.match(/data-weight/g)||[]).length===4, els.ballEditWeightBox.innerHTML);
  t('按鈕顯示該磅數 RG', els.ballEditWeightBox.innerHTML.indexOf('RG 2.580')>=0);
  t('預覽顯示目前磅數與打法', els.ballEditSpecPreview.innerHTML.indexOf('16 磅')>=0 && els.ballEditSpecPreview.innerHTML.indexOf('單手')>=0, els.ballEditSpecPreview.innerHTML);
  t('儲存鍵可用', els.ballEditConfirmBtn.disabled===false);

  // 改磅數 → 13，預覽應帶入 13 磅規格
  api.pickBallEditWeight(13);
  t('預覽更新為 13 磅', els.ballEditSpecPreview.innerHTML.indexOf('13 磅')>=0, els.ballEditSpecPreview.innerHTML);
  t('預覽帶入 13 磅 RG 2.580', els.ballEditSpecPreview.innerHTML.indexOf('2.580')>=0, els.ballEditSpecPreview.innerHTML);
  t('預覽帶入 13 磅 Diff 0.047', els.ballEditSpecPreview.innerHTML.indexOf('0.047')>=0, els.ballEditSpecPreview.innerHTML);

  // 改打法 → 雙手
  api.pickBallEditHand('two');
  t('預覽顯示雙手', els.ballEditSpecPreview.innerHTML.indexOf('雙手')>=0, els.ballEditSpecPreview.innerHTML);

  await api.confirmEditMyBall();
  await sleep(50);
  t('寫入新 key（含 @13）', JSON.stringify(global.__set).indexOf('@13')>=0, JSON.stringify(global.__set));
  t('刪除舊 key（含 @16）', global.__removed.some(p=>p.indexOf('@16')>=0), JSON.stringify(global.__removed));
  t('payload weight=13', JSON.stringify(global.__set).indexOf('"weight":13')>=0);
  t('payload hand=two', JSON.stringify(global.__set).indexOf('"hand":"two"')>=0);
  t('payload RG=2.580', JSON.stringify(global.__set).indexOf('2.580')>=0);
  t('payload Diff=0.047', JSON.stringify(global.__set).indexOf('0.047')>=0);
  t('本地狀態：舊 key 移除', !state.myBowlingBalls['storm_phaze_crimson@16']);
  t('本地狀態：新 key 存在', !!state.myBowlingBalls['storm_phaze_crimson@13']);
  t('儲存後關閉彈窗', els.ballEditModal.style.display==='none', els.ballEditModal.style.display);
  t('toast 顯示 13 磅 · 雙手', !!global.__toast && global.__toast.indexOf('13 磅')>=0 && global.__toast.indexOf('雙手')>=0, global.__toast);

  // 只改打法（key 不變）→ 不應刪任何東西
  global.__set=[]; global.__removed=[];
  state.myBowlingBalls={'storm_phaze_crimson@13':{brand:'Storm',model:'Phaze Crimson',slug:'storm-phaze',
    weight:13,hand:'two',rg:'2.580',df:'0.047',mbDiff:'',img:'/x.webp'}};
  api.openBallEditModal('storm_phaze_crimson@13');
  api.pickBallEditHand('one');
  await api.confirmEditMyBall();
  await sleep(50);
  t('只改打法：key 不變（仍 @13）', JSON.stringify(global.__set).indexOf('@13')>=0, JSON.stringify(global.__set));
  t('只改打法：不刪舊 key', global.__removed.length===0, JSON.stringify(global.__removed));
  t('只改打法：hand=one', JSON.stringify(global.__set).indexOf('"hand":"one"')>=0);

  // 打法可設為未設定
  global.__set=[];
  api.openBallEditModal('storm_phaze_crimson@13');
  api.pickBallEditHand('');
  t('可選「打法未設定」', els.ballEditPreview !== undefined || els.ballEditSpecPreview.innerHTML.indexOf('打法未設定')>=0, els.ballEditSpecPreview.innerHTML);
  await api.confirmEditMyBall();
  await sleep(50);
  t('hand 可存空字串', JSON.stringify(global.__set).indexOf('"hand":""')>=0, JSON.stringify(global.__set));

  console.log('');
  console.log(pass+' 通過 / '+fail+' 失敗');
}
main();
