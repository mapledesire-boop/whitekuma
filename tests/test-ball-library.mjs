import fs from 'fs';
const html = fs.readFileSync(new URL('../index.html', import.meta.url).pathname,'utf8');
const mod = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];

function grab(name, kind='function') {
  // find "function name(" then match braces
  const idx = mod.indexOf(`function ${name}(`);
  if (idx < 0) throw new Error('not found '+name);
  let i = mod.indexOf('{', idx), depth=0, started=false;
  for (let j=i;j<mod.length;j++){
    const c=mod[j];
    if(c==='{'){depth++;started=true;}
    else if(c==='}'){depth--; if(started&&depth===0) return mod.slice(idx,j+1);}
  }
  throw new Error('unbalanced '+name);
}
const src = [
  grab('ballKeyOf'), grab('myBallKeyOf'), grab('myBallBaseKeyOf'), grab('myBallInstanceOf'), grab('myBallNextInstance'), grab('ballHandInfo'),
  grab('ballSpecAtWeight'), grab('ballAvailableWeights'),
].join('\n');
const consts = `
const BALL_DEFAULT_WEIGHT = 15;
const BALL_WEIGHT_OPTIONS = [16,15,14,13,12,11,10,8,6];
const BALL_HAND_OPTIONS = [
  { v:'one', label:'單手', icon:'✋', color:'blue' },
  { v:'two', label:'雙手', icon:'🖐️', color:'purple' },
];
`;
const mod2 = new Function(consts + src + `
return { ballKeyOf, myBallKeyOf, ballHandInfo, ballSpecAtWeight, ballAvailableWeights, BALL_DEFAULT_WEIGHT, BALL_WEIGHT_OPTIONS, BALL_HAND_OPTIONS };`)();

let pass=0, fail=0;
function t(name, cond, extra){
  if(cond){pass++;console.log('  ✓',name);}
  else {fail++;console.log('  ✗',name, extra??'');}
}
console.log('=== whitekuma 我的球庫：磅數／單手雙手 ===');

t('myBallKeyOf 帶磅數', mod2.myBallKeyOf('Storm','Phazon','15') === mod2.ballKeyOf('Storm','Phazon')+'@15', mod2.myBallKeyOf('Storm','Phazon','15'));
t('不同磅數 → 不同 key', mod2.myBallKeyOf('Storm','Phazon','15') !== mod2.myBallKeyOf('Storm','Phazon','16'));
t('非數字磅數 → 15', mod2.myBallKeyOf('Storm','Phazon','x') === mod2.ballKeyOf('Storm','Phazon')+'@15');
t('ballKeyOf 正規化', mod2.ballKeyOf('Storm','Phazon') === 'storm_phazon', mod2.ballKeyOf('Storm','Phazon'));

// spec at weight
const cat = { rg:'2.508', df:'0.054', weights: {
  '13':{rg:'2.574',diff:'0.040',mbDiff:''},
  '15':{rg:'2.508',diff:'0.054',mbDiff:'0.01'},
  '16':{rg:'2.517',diff:'0.047',mbDiff:''},
}};
const s16 = mod2.ballSpecAtWeight(cat,16);
t('16 磅取到該磅數 RG', s16.rg==='2.517', JSON.stringify(s16));
t('16 磅取到該磅數 Diff', s16.df==='0.047', JSON.stringify(s16));
const s13 = mod2.ballSpecAtWeight(cat,13);
t('13 磅取到該磅數 Diff', s13.df==='0.040', JSON.stringify(s13));
t('無該磅數 → 回退主規格', mod2.ballSpecAtWeight({rg:'2.5',df:'0.05'},15).rg==='2.5');
t('無該磅數 → mbDiff 空', mod2.ballSpecAtWeight({rg:'2.5',df:'0.05'},15).mbDiff==='');
t('availableWeights 排序大→小', JSON.stringify(mod2.ballAvailableWeights(cat))==='[16,15,13]', JSON.stringify(mod2.ballAvailableWeights(cat)));
t('availableWeights 無資料 → [15]', JSON.stringify(mod2.ballAvailableWeights({}))==='[15]');

// hand
t('hand two', mod2.ballHandInfo('two').label==='雙手');
t('hand one', mod2.ballHandInfo('one').label==='單手');
t('hand 未設定 → null', mod2.ballHandInfo('')===null && mod2.ballHandInfo('x')===null);
t('hand options 兩個', mod2.BALL_HAND_OPTIONS.length===2);

console.log(`\n${pass} 通過 / ${fail} 失敗`);
process.exit(fail?1:0);
