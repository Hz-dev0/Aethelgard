/* 新版任務介面（由試玩版整合）：今天／全部，資料同步到 Firestore 的 Aethelgard/todo */
(function(){

const root=document.getElementById('todoRoot');
root.innerHTML='<div class="topbar" id="td-topbar"><div class="seg"><button class="tab" data-a="go" data-v="today">今天</button><button class="tab" data-a="go" data-v="all">全部</button></div><span class="sp"></span><button class="syn wait" id="td-sync" data-a="s-sync"><i></i><span></span></button><button class="chip" data-a="go" data-v="notes">筆記</button><button class="chip" id="td-gear">設定</button></div><div class="tmain"><div id="td-app"></div></div>';
const fl=document.createElement('div');fl.id='todoFloat';
fl.innerHTML='<div id="td-toast"></div><div id="td-fp"><button id="td-fpb" aria-label="完成紀錄">▲</button><div id="td-fpp"></div></div><div id="td-ov"></div>';
document.body.appendChild(fl);

const K='aeth_todo_v1';
let S;try{S=JSON.parse(localStorage.getItem(K))}catch(e){}
const norm=()=>{S=S||{};S.tasks=S.tasks||[];S.cfg=Object.assign({soon:3,stale:14,sugMax:3,reset:4,fx:1,tabPos:0,early:3,remindMin:10,remindDef:1,tzo:480,tok:30},S.cfg);S.cfgMod=S.cfgMod||{};S.skip=S.skip||{};S.fold=S.fold||{};S.sug=S.sug||{d:'',n:0};S.best=S.best||0;
  if(S.dead)S.tasks=S.tasks.filter(t=>!S.dead[t.id])};norm();   // 墓碑裡的 id 一律不留：舊版裝置推上來的殘留、合併漏網的，都在這裡擋掉

let view='today',fpOpen=false,sugId=null,pend=null,ovMode='';
let dirty=false,saveSeq=0,cloudReady=false,pushT=0,pullTries=0,lastErr='',errToastAt=0;
/* 完成紀錄只看最近五條：從第六條開始，備註和小步驟就不留了（任務本身和完成次數照舊保留） */
const KEEP_RECENT=5;   // 備註／小步驟保留到最近 5 條完成紀錄（畫面顯示 4 條 + 1 條緩衝，避免剛完成又取消時資料不見）
const DONE_TTL=90*864e5;   // 完成超過 90 天的任務直接清掉（畫面只用得到今天／近 7 日／最近 4 條；單日最高另外存在 S.best）
const DEAD_TTL=730*864e5;
function pruneDoneExtras(){const nowT=Date.now();
  if(S.tasks.some(t=>t.done&&t.doneTs&&nowT-t.doneTs>DONE_TTL))S.tasks=S.tasks.filter(t=>!(t.done&&t.doneTs&&nowT-t.doneTs>DONE_TTL));
  const dn=S.tasks.filter(t=>t.done).sort((a,b)=>(b.doneTs||0)-(a.doneTs||0));
  dn.slice(KEEP_RECENT).forEach(t=>{delete t.note;delete t.subs})}
/* ── 同步：以任務為單位合併（不再整份覆蓋）＋ 本機快照（最多 5 份） ── */
const tj=t=>{const {mod,...r}=t;return JSON.stringify(r)};
let snapMap=new Map();
const rebuildSnap=()=>{snapMap=new Map((S.tasks||[]).map(t=>[t.id,tj(t)]))};
function stampChanges(){let now=Date.now();S.tasks.forEach(t=>{if((t.mod||0)>=now)now=t.mod+1});const cur=new Set();   // 時鐘慢的裝置：mod 至少比已見過的最大 mod 大 1，改動才不會輸給舊版本
    // 有改動的任務蓋上修改時間；刪掉的任務記一筆墓碑，合併時才知道是刪除而不是「對方沒有」
  S.tasks.forEach(t=>{cur.add(t.id);if(snapMap.get(t.id)!==tj(t))t.mod=now});
  S.dead=S.dead||{};snapMap.forEach((_,id)=>{if(!cur.has(id))S.dead[id]=now});
  Object.keys(S.dead).forEach(id=>{if(now-S.dead[id]>DEAD_TTL)delete S.dead[id]});   // 墓碑只在超過 2 年才清（一個 id 才幾個 byte）；絕不因為『同 id 又出現』而撤銷，不然舊裝置一推就復活
  rebuildSnap()}
function mergeS(L,R){const lu=L.updatedAt||0,ru=R.updatedAt||0,dead=Object.assign({},R.dead||{});
  Object.keys(L.dead||{}).forEach(id=>{dead[id]=Math.max(dead[id]||0,L.dead[id])});
  const lm=new Map((L.tasks||[]).map(t=>[t.id,t])),rm=new Map((R.tasks||[]).map(t=>[t.id,t])),ids=[...lm.keys(),...[...rm.keys()].filter(k=>!lm.has(k))],out=[];
  let conf=0;
  ids.forEach(id=>{const a=lm.get(id),b=rm.get(id);if(a&&b&&tj(a)!==tj(b))conf++;let pick=a&&b?(((a.mod||0)!==(b.mod||0))?((a.mod||0)>(b.mod||0)?a:b):(lu>=ru?a:b)):(a||b);   // 沒有 mod 的舊任務視為「最舊」，不再借用整份文件的時間去贏過對方剛改的版本
    if(dead[id])return;   // 刪除永遠贏：任務 id 是唯一的，不會被重新使用（復原／還原備份會換新 id），所以不必也不能拿兩台裝置的時鐘比『誰比較新』
    out.push(pick)});
  const base=lu>=ru?L:R,oth=lu>=ru?R:L;
  /* 設定逐項合併：每一項各自記修改時間，誰最後改誰贏（不再整包跟著「比較新的那份」走，另一台改的設定才不會被蓋掉） */
  const lc=L.cfgMod||{},rc=R.cfgMod||{},cfg=Object.assign({},oth.cfg,base.cfg),cm={};
  Object.keys(Object.assign({},lc,rc)).forEach(k=>{const a=lc[k]||0,b=rc[k]||0;cm[k]=Math.max(a,b);const src=a>=b?L:R;if(src.cfg&&src.cfg[k]!==undefined)cfg[k]=src.cfg[k]});
  /* 「順手做一件」今天彈過幾次：同一天取較大值；今天不想做的任務：兩邊聯集 */
  const ls_=L.sug||{d:'',n:0},rs_=R.sug||{d:'',n:0},sug=ls_.d===rs_.d?{d:ls_.d,n:Math.max(ls_.n||0,rs_.n||0)}:(ls_.d>rs_.d?ls_:rs_);
  const skip=Object.assign({},R.skip||{});Object.keys(L.skip||{}).forEach(id=>{if(!skip[id]||L.skip[id]>skip[id])skip[id]=L.skip[id]});
  mergeS.conf=conf;
  return Object.assign({},base,{tasks:out,dead,best:Math.max(L.best||0,R.best||0),cfg,cfgMod:cm,sug,skip})}
const KSN=K+'_snaps';let lastSnapAt=(()=>{try{const a=JSON.parse(localStorage.getItem(KSN)||'[]');return a[0]?a[0].at:0}catch(e){return 0}})();
const readSnaps=()=>{try{return JSON.parse(localStorage.getItem(KSN)||'[]')}catch(e){return[]}};
function takeSnap(){try{const arr=readSnaps(),js=JSON.stringify(S);if(arr[0]&&arr[0].j===js)return;
  arr.unshift({at:Date.now(),n:(S.tasks||[]).length,j:js});arr.length=Math.min(arr.length,5);lastSnapAt=Date.now();
  try{localStorage.setItem(KSN,JSON.stringify(arr))}catch(e){arr.length=Math.max(1,arr.length-2);try{localStorage.setItem(KSN,JSON.stringify(arr))}catch(_){}}}catch(e){}}
/* 小步驟提醒的日期預設跟任務一致：沒有被特地固定（rl）的，日期一律對齊任務日期；重複任務永遠跟隨（任務順延到今天，提醒也跟著到今天） */
function syncSubDates(){S.tasks.forEach(t=>{if(t.done||!t.subs||!t.date||t.kind==='none')return;t.subs.forEach(x=>{if(!x.rt)return;if(isRep(t))delete x.rl;if(!x.rl&&x.rd!==t.date)x.rd=t.date})})}
function subMigrate(){if(S.subMig)return;S.subMig=1;S.tasks.forEach(t=>{if(isRep(t)||!t.date)return;(t.subs||[]).forEach(x=>{if(x.rt&&x.rd&&x.rd!==t.date)x.rl=1})})}   // 舊資料一次性：一次性任務裡本來就設成別天的提醒保留為固定日期
const save=()=>{pruneDoneExtras();syncSubDates();stampChanges();S.updatedAt=Math.max(Date.now(),(S.updatedAt||0)+1);if(Date.now()-lastSnapAt>30*6e4)takeSnap();try{localStorage.setItem(K,JSON.stringify(S))}catch(e){}dirty=true;saveSeq++;statusUpd();if(cloudReady){clearTimeout(pushT);pushT=setTimeout(push,3000)}};
const pad=n=>String(n).padStart(2,'0');
const ymd=d=>d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());
const today=()=>ymd(new Date(Date.now()-S.cfg.reset*36e5));
const diff=a=>Math.round((new Date(a+'T00:00')-new Date(today()+'T00:00'))/864e5);
/* 沒指定日期、只指定時間時：凌晨時段（00:00～每日重置時間前）今天已經過了，不會有人新增今天的 00:00 任務 → 算隔天 */
const tomorrow=()=>{const x=new Date(today()+'T12:00');x.setDate(x.getDate()+1);return ymd(x)};
const dateForTime=tm=>(tm&&+String(tm).slice(0,2)<S.cfg.reset)?tomorrow():today();
const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const $=id=>document.getElementById('td-'+id);
const by=id=>S.tasks.find(t=>t.id==id);
/* 給任務一個全新的 id（復原刪除／還原備份用）：舊 id 的墓碑留著，別台裝置上的舊副本才不會把它『刪』掉或復活 */
function reid(t){const o=t.id;let n=Date.now();while(by(n)||(S.dead&&S.dead[n]))n++;t.id=n;
  S.tasks.forEach(x=>{if(x.nextId===o)x.nextId=n});if(S.skip&&S.skip[o]!==undefined){S.skip[n]=S.skip[o];delete S.skip[o]}return t}
const age=t=>Math.floor((Date.now()-t.touched)/864e5);
const key=t=>(t.date||'9999')+(t.time||''),byDate=(a,b)=>key(a)<key(b)?-1:1;
const RM=matchMedia('(prefers-reduced-motion: reduce)').matches;
const isRep=t=>!!(t.repeat||(t.wd&&t.wd.length));
const unT=t=>t.until?'　到 '+(+t.until.slice(5,7))+'/'+(+t.until.slice(8))+' 為止':'';   // 重複任務的結束日標示
function grp(t){const d=today();if(t.on===d||(t.kind!=='none'&&t.date===d))return'today';if(t.kind==='none'||!t.date)return'later';const n=diff(t.date);return n<=7?'week':n<=30?'month':'far'}   // 有日期的任務（截止或指定）超過 30 天歸「更久以後」；「有空再說」只留沒有日期的
function dueLabel(t){const d=diff(t.date),tm=t.time?' '+t.time:'';
  const more=`<span class="dlx">（${t.date}${tm}）</span>`;   // 日期時間：卡片展開才顯示，收起時只留「剩 N 天」
  if(t.kind==='dayonly')return d===0?'今天'+tm:d>0?'剩 '+d+' 天'+more:'日子已過';
  return d===0?'今天'+tm+' 截止':d>0?'剩 '+d+' 天'+more:'已過期 '+(-d)+' 天'}
function toast(m,id,fn,ms){const t=$('toast');t.textContent=m;t.dataset.id=id||'';toast.fn=fn||null;t.style.pointerEvents=id||fn?'auto':'none';   // fn：點「復原」要做的事（刪除／新增的撤銷）
  if(id||fn){const b=document.createElement('b');b.textContent='　復原';b.style.cursor='pointer';t.append(b)}
  t.classList.add('on');clearTimeout(toast.h);toast.h=setTimeout(()=>t.classList.remove('on'),ms||(id?3500:1400))}
const ALM='<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="13" r="7"/><path d="M12 9.5V13l2.2 1.5M4 6l3-2.5M20 6l-3-2.5"/></svg>';
const remOn=t=>(t.rm===undefined?!!S.cfg.remindDef:t.rm!==0);
const bellBtn=t=>(t.time&&t.date&&!t.done)?`<button class="bell${remOn(t)?' on':''}" data-a="bell" data-id="${t.id}" aria-label="到期提醒" aria-pressed="${remOn(t)}">${ALM}</button>`:'';
const tmark=t=>{const a=t.subs||[],n=a.length;return (t.note?'<span class="nt">📝</span>':'')+(n?`<span class="nt">${a.filter(x=>x.done).length}/${n}</span>`:'')};   // 有備註／小步驟才多一個小標記
const nmIn=t=>`<span class="nmt"><span class="nmi">${esc(t.name)}</span></span>`+tmark(t);   // 名稱（收起時「…」截斷，展開時太長就跑馬燈）＋小標記
function mqRun(row){if(RM||!row||!row.classList.contains('dopen'))return;const el=row.querySelector('.nmt'),i=el&&el.firstElementChild;if(!i)return;
  const d=i.offsetWidth-el.clientWidth;if(d>2){el.style.setProperty('--mqd',-d+'px');if(!el.classList.contains('mq')){el.style.setProperty('--mqt',(d/30+1.5).toFixed(1)+'s');el.classList.add('mq')}}}   // 先馬上開始捲；動畫跑完後再校正一次終點
function row(t,o={}){const m=[],d=today();
  const dayToday=t.kind==='dayonly'&&t.date===d,auto=t.kind!=='none'&&t.date===d;
  if(o.pre){m.push(`<span class="meta warn">${t.time} · ${o.early?'還有 '+leftTxt(o.early):'時間到了'}</span>`)}   // 凌晨任務提前顯示在今天
  else if(dayToday&&o.inToday){if(t.time)m.push(`<span class="meta warn">${t.time}</span>`)}
  else if(t.kind!=='none'&&t.date)m.push(`<span class="meta ${diff(t.date)<=S.cfg.soon?'warn':''}">${dueLabel(t)}</span>`);
  if(t.wd&&t.wd.length)m.push(`<span class="meta">↻ 每週 ${wdTxt(t.wd)}${unT(t)}</span>`);else if(t.repeat)m.push(`<span class="meta">↻ ${t.repeat===1?'每天':'每 '+t.repeat+' 天'}${unT(t)}</span>`);
  let side='';
  if(auto||t.kind==='dayonly'||o.pre){}else if(!t.done&&t.on!==d)side=`<button class="b" data-a="today" data-id="${t.id}">今天做</button>`;
  else if(!t.done&&o.unmark)side=`<button class="b q" data-a="untoday" data-id="${t.id}">先不做</button>`;
  const cmp=o.cmp&&m.length;   // 沒有任何第二列資訊的任務就維持原樣，不用翻
  const open=t.id===detId,h=`<div class="row${o.early?' early':''}${open?' dopen':''}${cmp?' cmp'+(open?' show':''):''}"><button class="ckz" data-a="chk" data-id="${t.id}" aria-label="完成"><span class="ck"></span></button><div class="bd" data-a="tog" data-id="${t.id}"><div class="nmln">${nmIn(t)}</div>${cmp?`<span class="mt">${m.join(' ')}</span>`:(m.length?`<div class="mrow">${m.join(' ')}</div>`:'')}</div>${side?`<div class="side">${side}</div>`:''}${bellBtn(t)}<button class="del dk" data-a="del" data-id="${t.id}" aria-label="刪除"><span class="dl">刪除</span><span class="ed2">修改</span></button></div>`;
  return h+(t.id===detId?detPanel(t,true):'')}
function sec(k,title,n,body,def){const o=S.fold[k]===undefined?def!==false:S.fold[k]!==false;return `<h2 class="fold" data-a="fold" data-k="${k}"${def===false?' data-def="0"':''}>${o?'▾':'▸'} ${title}（${n}）</h2>`+(o?body:'')}
/* 新增區塊可收合；收合狀態只記在這支手機（不進雲端、不會觸發同步） */
const AF='aeth_todo_addfold';
let addOpen=(()=>{try{return localStorage.getItem(AF)!=='1'}catch(e){return true}})();
const addTg=()=>`<button class="addtg ${addOpen?'on':''}" data-a="addfold" aria-expanded="${addOpen}">${addOpen?'收起 ▴':'＋ 新增'}</button>`;
const CLK='<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
/* ── 快速輸入：在名稱裡直接打「明天 15:30 寄報表」「週五前 回信」「每 3 天 澆水」，自動拆出日期／時間／重複 ──
   純規則判斷（不用網路）。氣泡裡手動選的值優先；輸入框下方的小提示可以按 ✕ 取消這次的自動辨識。 */
const QW='日一二三四五六';
const WO=['1','2','3','4','5','6','0'];   // 每週重複的星期鈕順序：一～日（數字對應 Date.getDay()，日=0）
const wdTxt=wd=>[...wd].map(Number).sort((a,b)=>((a+6)%7)-((b+6)%7)).map(i=>QW[i]).join('');
function firstWd(wd,from){const f=from?new Date(from+'T00:00'):new Date(today()+'T00:00');   // 從 from（預設今天）起算，含當天，最近的那個被勾選的星期
  for(let i=0;i<7;i++){const d=new Date(f);d.setDate(d.getDate()+i);if(wd.includes(d.getDay()))return ymd(d)}return ymd(f)}
function qParse(txt){
  let s=txt,out={date:'',time:'',repeat:0,wd:[],kind:'',dl:false};
  const cut=re=>{const m=re.exec(s);if(!m)return null;
    let end=m.index+m[0].length;const tail=/^\s*(之前|以前|前|截止)/.exec(s.slice(end));   // 「週五前」的「前」一起拿掉
    if(tail&&re.dateLike){out.dl=true;end+=tail[0].length}
    s=s.slice(0,m.index)+' '+s.slice(end);return m};
  const R=(re,dateLike)=>{re.dateLike=dateLike;return re};
  let m=cut(R(/每\s*(\d{1,3})\s*天(?:\s*提醒(?:我)?)?|(\d{1,3})\s*天[後后]?\s*(?:再)?重複(?:\s*提醒(?:我)?)?/));
  if(m)out.repeat=parseInt(m[1]||m[2]);
  if(m=cut(/每\s*(?:週|周|星期|禮拜)\s*([一二三四五六日天](?:[、,，和及\s]*[一二三四五六日天])*)(?:\s*提醒(?:我)?)?/)){   // 「每週一三五」「每週二、四」→ 勾選的星期
    out.wd=[...new Set([...m[1].replace(/[^一二三四五六日天]/g,'')].map(c=>QW.indexOf(c==='天'?'日':c)))];out.repeat=0}
  const base=new Date(today()+'T12:00:00'),add=n=>{const d=new Date(base);d.setDate(d.getDate()+n);return ymd(d)};
  if(!out.repeat&&!out.wd.length&&(m=cut(/每\s*[天日](?:\s*提醒(?:我)?)?/)))out.repeat=1;   // 「每天」＝每 1 天
  if(out.repeat||out.wd.length){const s0=s,mu=cut(/(?:直到|到)\s*(\d{1,2})\s*[\/月.]\s*(\d{1,2})\s*[日號号]?\s*(?:為止|为止|止)/);   // 「到 11/30 為止」＝重複的結束日
    if(mu){const mo=+mu[1],dy=+mu[2];let d=new Date(base.getFullYear(),mo-1,dy,12);
      if(mo>=1&&mo<=12&&dy>=1&&dy<=31&&d.getMonth()===mo-1){if(d<base)d=new Date(base.getFullYear()+1,mo-1,dy,12);out.until=ymd(d)}else s=s0}}
  if(m=cut(R(/大[後后]天|[後后]天|明[天日]|今[天日]/,1)))out.date=add({大後天:3,大后天:3,後天:2,后天:2,明天:1,明日:1,今天:0,今日:0}[m[0]]);
  else if(m=cut(R(/(下)?(?:週|周|星期|禮拜)([一二三四五六日天])/,1))){
    const tg=QW.indexOf(m[2]==='天'?'日':m[2]),cur=base.getDay();
    out.date=add(m[1]?((tg+6)%7-(cur+6)%7)+7:(tg-cur+7)%7)}
  else if(m=cut(R(/(\d{1,2})\s*[\/月]\s*(\d{1,2})\s*[日號号]?(?![杯個个顆颗片份克斤匙瓶包\d])/,1))){
    const mo=+m[1],dy=+m[2];let d=new Date(base.getFullYear(),mo-1,dy,12);
    if(mo<1||mo>12||dy<1||dy>31||d.getMonth()!==mo-1){s=txt;out={date:'',time:'',repeat:out.repeat,wd:out.wd,kind:'',dl:false}}
    else{if(d<base)d=new Date(base.getFullYear()+1,mo-1,dy,12);out.date=ymd(d)}}
  else if(m=cut(R(/(\d{1,3})\s*天[後后]/,1)))out.date=add(+m[1]);
  {   // 時間一律辨識；「17:00 前」「週五前 17:00」都算截止
    const P='(早上|早晨|上午|中午|下午|晚上|晚間|凌晨)?',fix=(pre,h,mi)=>{
      if(h===12&&(pre==='晚上'||pre==='晚間'||pre==='凌晨'))h=0;   // 晚上／凌晨 12 點 = 00:00（午夜）
      if((pre==='下午'||pre==='晚上'||pre==='晚間')&&h>0&&h<12)h+=12;else if(pre==='中午'&&h<11)h+=12;
      if(h>23||mi>59)return null;
      return pad(h)+':'+pad(mi)};   // 打幾分就是幾分，不再取整
    if(m=cut(R(new RegExp(P+'\\s*(\\d{1,2})\\s*[:：]\\s*(\\d{2})'),1))){const t=fix(m[1],+m[2],+m[3]);if(t)out.time=t;else s=txt}
    else if(m=cut(R(new RegExp(P+'\\s*(\\d{1,2})\\s*點\\s*(半|\\d{1,2})?\\s*分?'),1))){
      const t=fix(m[1],+m[2],m[3]==='半'?30:(parseInt(m[3])||0));if(t)out.time=t;else s=txt}}
  if(!out.date&&!out.time&&!out.repeat&&!out.wd.length)return null;
  if(out.wd.length&&!out.date)out.date=firstWd(out.wd);   // 每週重複沒說從哪天開始：從最近的那個星期開始
  if(out.time&&!out.date)out.date=dateForTime(out.time);   // 沒說哪天：凌晨時間算隔天
  out.kind=out.dl?'deadline':out.date?'dayonly':'';   // 有「前」＝截止（可提早做）；其他有日期／時間的＝指定（那天才做）；時間都可以空白
  const name=s.replace(/\s+/g,' ').replace(/^[\s,，、:：\-－]+|[\s,，、:：\-－]+$/g,'');
  if(!name)return null;
  const dd=out.date?Math.round((new Date(out.date+'T12:00:00')-base)/864e5):null,dt=out.date?new Date(out.date+'T12:00:00'):null;
  const dl=out.date?(dd===0?'今天':dd===1?'明天':dd===2?'後天':(dt.getMonth()+1)+'/'+dt.getDate()+'（週'+QW[dt.getDay()]+'）'):'';
  out.name=name;out.label=[out.date?'📅 '+dl+(out.time?' '+out.time:'')+(out.dl?' 前':''):'',out.wd.length?'↻ 每週 '+wdTxt(out.wd):out.repeat?(out.repeat===1?'↻ 每天':'↻ 每 '+out.repeat+' 天'):'',out.until?'到 '+(+out.until.slice(5,7))+'/'+(+out.until.slice(8))+' 為止':''].filter(Boolean).join('　');
  return out}
let qhOff=false;   // 這次輸入已按 ✕ 取消自動辨識
const nmLines=v=>v.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
function qHint(){const h=document.getElementById('td-qh'),i=document.getElementById('td-nm');if(!h||!i)return;
  const ls=nmLines(i.value),x=`<button type="button" data-a="qh-x" aria-label="取消自動辨識">✕</button>`;
  if(!qhOff&&ls.length>1){const hit=ls.filter(l=>qParse(l)).length;h.style.display='flex';h.innerHTML=`<span>📋 ${ls.length} 個任務${hit?'　已辨識 '+hit+' 個':''}</span>${x}`;return}
  const q=qhOff||!ls.length?null:qParse(ls[0]);
  if(!q){h.style.display='none';h.innerHTML='';return}
  h.style.display='flex';h.innerHTML=`<span>${esc(q.label)}</span>${x}`}
document.addEventListener('input',e=>{if(e.target.id==='td-nm'){const el=e.target;if(!el.value)qhOff=false;el.style.height='auto';el.style.height=Math.min(150,el.scrollHeight)+'px';qHint()}});
/* ── 任務詳細面板：備註＋小步驟。手機長按卡片、電腦右鍵卡片，從任務下方推開（再按一次或點旁邊收起） ── */
let detId=null,detSave=0;
const SALM='<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="13" r="7.5"/><path d="M12 9.5V13l2.5 1.5M4.5 6.5l3-2.5M19.5 6.5l-3-2.5"/></svg>';
const subLeft=t=>(t.subs||[]).filter(x=>!x.done).length;   // 還沒勾的小步驟數：有的話任務不能完成
const subBlock=t=>{const n=subLeft(t);if(!n)return false;toast('還有 '+n+' 個小步驟沒完成',null,null,2200);return true};
const detSubs=t=>(t.subs||[]).map(x=>`<div class="ds${x.done?' dn':''}"><button type="button" class="dck" data-a="d-tg" data-sid="${x.id}" aria-label="完成小步驟">${x.done?'✦':'✧'}</button><span>${esc(x.text)}</span><button type="button" class="dbl${x.rd&&x.rt?' on':''}" data-a="d-bl" data-sid="${x.id}" aria-label="小步驟提醒">${SALM}</button><button type="button" class="dx" data-a="d-rm" data-sid="${x.id}" aria-label="刪除小步驟">✕</button></div>`).join('');
const linkify=txt=>{const keep=[];   // 備註裡的連結：(網址)[文字]、[文字](網址)、直接貼的網址，都會變成可以點的連結
  let h=esc(txt).replace(/\((https?:\/\/[^\s()]+)\)\[([^\]\n]+)\]|\[([^\]\n]+)\]\((https?:\/\/[^\s()]+)\)/g,(m,u1,t1,t2,u2)=>{
    keep.push(`<a href="${u1||u2}" target="_blank" rel="noopener noreferrer">${t1||t2}</a>`);return '\u0000'+(keep.length-1)+'\u0000'});
  h=h.replace(/(https?:\/\/[^\s<\u0000]+)/g,u=>{let tail='';const m=u.match(/(?:[.,;:!?)）」』。，、；：！？]|&gt;)+$/);if(m){tail=m[0];u=u.slice(0,-tail.length)}
    return `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>${tail}`});
  return h.replace(/\u0000(\d+)\u0000/g,(m,i)=>keep[i])};
let detNm=false;   // 面板目前顯示的是「備註」頁嗎（預設是小步驟頁）
function detPanel(t,on){const hasN=!!t.note;
  return `<div class="dpanel${on?' on':''}" id="td-dpn"><div class="dpin"><div class="dpc${detNm?' nm':''}"><button type="button" class="dtab" data-a="d-edit" aria-label="編輯">✎</button><button type="button" class="dtg" data-a="d-mode" aria-label="切換小步驟／備註"><span>›</span></button><div class="dvp"><div class="dtrk"><div class="dpa"><div id="td-ds">${detSubs(t)}</div><label class="dghost"><span class="gp">＋</span><input id="td-sn" placeholder="小步驟" autocomplete="off" enterkeyhint="done"></label></div><div class="dpb"><div id="td-nv" class="nv${hasN?'':' hid'}">${linkify(t.note||'')}</div><textarea id="td-nt" rows="3" class="${hasN?'hid':''}" placeholder="備註">${esc(t.note||'')}</textarea></div></div></div></div></div></div>`}
function detTint(){const pn=P(),t=by(detId);if(!pn||!t)return;const g=pn.querySelector('.dtg'),nm=pn.querySelector('.dpc').classList.contains('nm');
  g.classList.toggle('gold',nm?(t.subs||[]).length>0:!!(t.note&&t.note.trim()))}   // 箭頭條通往的那一頁有資料 → 金色，沒有 → 藍色
function detWire(pn){   // 面板高度跟著目前那一頁的內容走（切頁、加步驟、備註長高都會平順地伸縮）
  const c=pn.querySelector('.dpc'),vp=pn.querySelector('.dvp'),A=pn.querySelector('.dpa'),B=pn.querySelector('.dpb');
  const fit=()=>{vp.style.height=(c.classList.contains('nm')?B:A).offsetHeight+'px'};
  fit();pn._fit=fit;pn._ro=new ResizeObserver(fit);pn._ro.observe(A);pn._ro.observe(B);detTint()}
const P=()=>document.getElementById('td-dpn');
const pq=sel=>{const p=P();return p&&p.querySelector(sel)};
function closeDet(imm){const pn=P();if(!pn){detId=null;return}
  clearTimeout(detSave);const t=by(detId),row=pn.previousElementSibling;
  if(t){const nt=pn.querySelector('#td-nt');let ch=false;   // 沒有真的改到內容就不存檔，免得只是游標滑過、切頁就變成「待同步」
    if(nt){const v=nt.value.trim()?nt.value:'';if(v!==(t.note||'')){t.note=v;ch=true}}
    if(t.subs&&!t.subs.length){delete t.subs;ch=true}
    if(ch)save()}
  detId=null;pn.removeAttribute('id');if(pn._ro)pn._ro.disconnect();
  if(row){row.classList.remove('dopen','show');if(t){const d=row.querySelector('.bd>div:first-child');if(d)d.innerHTML=nmIn(t)}}   // 只更新那張卡片的小標記，不重畫整頁（免得清掉輸入框）
  if(imm){pn.remove();return}
  pn.classList.remove('on');setTimeout(()=>pn.remove(),320)}
/* 展開後把面板捲進可視範圍：只捲「真正會捲的那一層」（手機版是 body），不用 scrollIntoView——
   它會連 overflow:hidden 的 html 也一起捲，使用者拉不回來，上方「今天／全部」就被吞掉 */
const scrollerEl=()=>{const b=document.body;return(b.scrollHeight>b.clientHeight+1&&getComputedStyle(b).overflowY!=='visible'&&getComputedStyle(b).overflowY!=='hidden')?b:null};
function revealDet(pn){if(!pn||!pn.isConnected)return;
  const row=pn.previousElementSibling,tb=document.getElementById('td-topbar'),fp=document.getElementById('td-fp');
  const top=(tb?tb.getBoundingClientRect().bottom:0)+6,bot=(fp?fp.getBoundingClientRect().top:innerHeight)-6;
  const pr=pn.getBoundingClientRect(),rr=(row||pn).getBoundingClientRect();
  let d=0;
  if(pr.bottom>bot)d=pr.bottom-bot;          // 面板下緣被擋住 → 往上捲到剛好看得到
  if(rr.top-d<top)d=rr.top-top;              // 但任務那一列不能被頂端列蓋住（面板太長時以任務列為準）
  if(Math.abs(d)<2)return;
  const sc=scrollerEl();
  if(sc)sc.scrollBy({top:d,behavior:'smooth'});else window.scrollBy({top:d,behavior:'smooth'})}
/* 保險：手機版 html 是 overflow:hidden，不該有捲動量；萬一被鍵盤／瀏覽器推動了，立刻歸零 */
addEventListener('scroll',()=>{const h=document.documentElement;if(h.scrollTop&&getComputedStyle(h).overflowY==='hidden')h.scrollTop=0},{passive:true});
function openDet(id,row){const t=by(id);if(!t)return;closePop('ok');
  if(detId===t.id)return closeDet();   // 再按一次就收起
  closeDet();detId=t.id;detNm=false;   // 舊的收合動畫和新的展開動畫同時進行；展開時一律先顯示小步驟頁，要看備註再切換
  hovLock=Date.now()+300;row.classList.add('dopen');if(row.classList.contains('cmp'))row.classList.add('show');setTimeout(()=>mqRun(row),30);setTimeout(()=>mqRun(row),380);   // 一展開就開始捲，展開動畫跑完、寬度確定後再校正終點
  row.insertAdjacentHTML('afterend',detPanel(t));
  const pn=row.nextElementSibling;detWire(pn);requestAnimationFrame(()=>requestAnimationFrame(()=>pn.classList.add('on')));
  if(matchMedia('(hover:none)').matches)setTimeout(()=>revealDet(pn),300)}
const detSet=f=>{const t=by(detId);if(!t)return;f(t);save();const l=pq('#td-ds');if(l)l.innerHTML=detSubs(t);detTint()};
function detAdd(keep){const i=pq('#td-sn'),v=i&&i.value.trim();if(!v)return;
  detSet(t=>{(t.subs=t.subs||[]).push({id:Date.now()+Math.floor(Math.random()*1000),text:v,done:false})});i.value='';if(keep!==false)i.focus()}
/* 小步驟排序：長按小步驟的名稱約 0.4 秒，手指不放、上下拖動就能換順序；星星照舊是短按勾選／取消勾選 */
let sdrag=null,sdNoClick=0;
function sdStart(){const d=sdrag;if(!d)return;d.on=true;const rows=[...d.list.children];d.rows=rows;d.from=rows.indexOf(d.row);d.to=d.from;
  d.mids=rows.map(r=>{const q=r.getBoundingClientRect();return q.top+q.height/2});d.h=d.row.getBoundingClientRect().height;
  d.row.classList.add('sdrag');rows.forEach(r=>{if(r!==d.row)r.style.transition='transform .15s'});
  if(navigator.vibrate){try{navigator.vibrate(15)}catch(_){}}}
document.addEventListener('pointerdown',e=>{const b=e.target.closest&&e.target.closest('#td-ds .ds span');if(!b||(e.pointerType==='mouse'&&e.button!==0))return;
  const row=b.closest('.ds');if(!row)return;try{b.setPointerCapture(e.pointerId)}catch(_){}
  const mouse=e.pointerType==='mouse';   // 電腦版：按住往上下拖就開始（不用長按）；手機／觸控才需要長按約 0.4 秒
  sdrag={row,list:row.parentNode,id:e.pointerId,x:e.clientX,y:e.clientY,on:false,mouse,timer:mouse?0:setTimeout(sdStart,380)}});
document.addEventListener('pointermove',e=>{const d=sdrag;if(!d||e.pointerId!==d.id)return;
  if(!d.on){const mv=Math.hypot(e.clientX-d.x,e.clientY-d.y);if(d.mouse){if(mv>4)sdStart();else return}else{if(mv>8){clearTimeout(d.timer);sdrag=null}return}}   // 還沒長按夠久就移動＝不是要拖，取消
  if(!d.on)return;const dy=e.clientY-d.y;d.row.style.transform='translateY('+dy+'px)';
  const cy=d.mids[d.from]+dy;let to=0;d.mids.forEach((m,i)=>{if(i!==d.from&&m<cy)to++});d.to=to;   // 其他小步驟有幾個還在被拖的這個上面＝它的新位置
  d.rows.forEach((r,i)=>{if(i===d.from)return;let sh=0;if(d.from<to&&i>d.from&&i<=to)sh=-d.h;else if(d.from>to&&i>=to&&i<d.from)sh=d.h;r.style.transform=sh?'translateY('+sh+'px)':''})});
function sdEnd(e){const d=sdrag;if(!d||(e&&e.pointerId!==d.id))return;clearTimeout(d.timer);sdrag=null;if(!d.on)return;
  sdNoClick=Date.now();   // 放開手指那一下不要當成勾選
  d.row.classList.remove('sdrag');d.rows.forEach(r=>{r.style.transform='';r.style.transition=''});
  if(d.to!==d.from)detSet(t=>{const a=t.subs||[],m=a.splice(d.from,1)[0];a.splice(d.to,0,m)})}
document.addEventListener('pointerup',sdEnd);document.addEventListener('pointercancel',sdEnd);
document.addEventListener('contextmenu',e=>{if(e.target.closest&&e.target.closest('#td-ds .ds span'))e.preventDefault()});
document.addEventListener('touchmove',e=>{if(sdrag&&sdrag.on&&e.cancelable)e.preventDefault()},{passive:false});   // 拖動中不讓面板跟著捲
/* 小步驟提醒：每個小步驟可以自己設日期＋時間（rd／rt），到時間推播「任務名稱｜小步驟」。時間空白＝沒有提醒 */
function openSp(btn,sid){closeSp('ok');const t=by(detId),x=t&&(t.subs||[]).find(v=>v.id==sid);if(!x)return;
  const bk=document.createElement('div');bk.id='td-sb';bk.dataset.a='sp-ok';
  const w=document.createElement('div');w.id='td-sp';w.dataset.sid=sid;
  w.innerHTML='<div class="prow dtm"><input type="date" id="td-sd"><input type="time" id="td-st"></div><div class="wbtns"><button class="b q" data-a="sp-clr">清除</button><button class="b" data-a="sp-ok">完成</button></div>';
  document.getElementById('todoFloat').append(bk,w);
  w.querySelector('#td-sd').value=x.rd||(t.date&&t.kind!=='none'?t.date:today());w.querySelector('#td-st').value=x.rt||'';
  const r=btn.getBoundingClientRect(),ww=w.offsetWidth,wh=w.offsetHeight;
  const left=Math.max(8,Math.min(r.right-ww,innerWidth-ww-8)),room=innerHeight-r.bottom-18,roomUp=r.top-18,below=wh<=room||room>=roomUp,avail=Math.max(160,below?room:roomUp);
  w.style.cssText=`left:${left}px;max-height:${avail}px;overflow-y:auto;${below?'top:'+(r.bottom+10):'bottom:'+(innerHeight-r.top+10)}px;--ax:${Math.max(16,Math.min(ww-16,r.left+r.width/2-left))}px`;w.classList.add(below?'dn':'up')}
function closeSp(mode){const w=document.getElementById('td-sp'),bk=document.getElementById('td-sb');if(!w)return;
  const sid=w.dataset.sid,d=w.querySelector('#td-sd').value,tm=w.querySelector('#td-st').value;w.remove();bk&&bk.remove();
  detSet(t=>{const x=(t.subs||[]).find(v=>v.id==sid);if(!x)return;if(mode!=='clr'&&tm){x.rt=tm;const fol=t.date&&t.kind!=='none'&&(isRep(t)||!d||d===t.date);   // 日期跟任務一致（或重複任務）＝跟隨任務日期；只有一次性任務特地改成別天才固定
    if(fol){x.rd=t.date;delete x.rl}else{x.rd=d||today();x.rl=1}}else{delete x.rd;delete x.rt;delete x.rl}})}
function noteEdit(on){const nv=pq('#td-nv'),nt=pq('#td-nt');if(!nv||!nt)return;
  if(on){nv.classList.add('hid');nt.classList.remove('hid');nt.style.height='auto';nt.style.height=Math.min(160,Math.max(64,nt.scrollHeight))+'px';nt.focus();nt.setSelectionRange(nt.value.length,nt.value.length)}
  else{const t=by(detId);if(t){const v=nt.value.trim()?nt.value:'';if(v!==(t.note||'')){t.note=v;save()}nv.innerHTML=linkify(t.note||'');detTint();
    if(t.note){nv.classList.remove('hid');nt.classList.add('hid')}}}}
document.addEventListener('input',e=>{if(e.target.id!=='td-nt')return;const el=e.target;el.style.height='auto';el.style.height=Math.min(160,Math.max(64,el.scrollHeight))+'px';
  const t=by(detId);if(!t)return;t.note=el.value;detTint();clearTimeout(detSave);detSave=setTimeout(save,500)});
document.addEventListener('focusout',e=>{if(e.target.id==='td-nt')noteEdit(false);else if(e.target.id==='td-sn')detAdd(false)});   // 打到一半點別處，小步驟也先收進去   // 寫完離開輸入框，備註就變回可以點連結的樣子
document.addEventListener('keydown',e=>{if(e.target.id==='td-sn'&&e.key==='Enter'){e.preventDefault();detAdd()}});
document.addEventListener('click',e=>{if(!detId)return;const t=e.target;
  if(t.closest&&t.closest('#td-nv')&&!t.closest('a')){noteEdit(true);return}            // 點備註的空白處 → 編輯；點連結 → 照常開連結
  if(t.closest&&(t.closest('#td-dpn')||t.closest('.row.dopen')||t.closest('#td-wp')||t.closest('#td-wb')||t.closest('#td-sp')||t.closest('#td-sb')))return;
  closeDet()});   // 點旁邊的地方收起（不攔截那一下點擊）
/* 開啟方式：手機＝點一下任務白色區塊（展開時日期資訊也一起出現）；電腦＝游標停在白色區塊一下就展開，離開才收起 */
const rowIdOf=r=>{const c=r&&r.querySelector('.ckz,.bd[data-id]');return c&&c.dataset.id};
let hovT=0,hovLeave=0,hovLock=0,hovXY=null;
const inPanelFocus=()=>{const p=P(),a=document.activeElement;return !!(p&&a&&p.contains(a)&&/^(INPUT|TEXTAREA)$/.test(a.tagName))};
function hoverEval(t){if(!t||!t.closest)return;
  const bd=t.closest('#todoRoot .row .bd'),inZone=t.closest('#td-dpn')||t.closest('#td-wp')||t.closest('#td-wb')||t.closest('#td-sp')||t.closest('#td-sb')||t.closest('#todoRoot .row.dopen');   // 整張展開的卡片（含修改鈕、圈選框）都算停留區，游標移去按修改不會收起
  clearTimeout(hovT);hovT=0;
  if(bd&&!inZone){const r=bd.closest('.row'),id=rowIdOf(r);clearTimeout(hovLeave);hovLeave=0;if(id)hovT=setTimeout(()=>{hovT=0;openDet(id,r)},HOV_MS);return}   // 稍微停一下（50ms）才展開，快速掃過不會跳動
  if(inZone){clearTimeout(hovLeave);hovLeave=0;return}
  if(detId&&!hovLeave)hovLeave=setTimeout(()=>{hovLeave=0;if(detId&&!inPanelFocus()&&!document.getElementById('td-wp')&&!document.getElementById('td-sp'))closeDet()},200)}
const HOV_MS=50;
document.addEventListener('mouseover',e=>{if(!matchMedia('(hover:hover)').matches)return;hovXY=[e.clientX,e.clientY];
  const wait=hovLock-Date.now();
  if(wait>0){   // 動畫進行中卡片會位移，先不判斷；動畫結束後再用游標目前的位置判斷一次
    clearTimeout(hovT);clearTimeout(hovLeave);hovLeave=0;clearTimeout(hoverEval._r);
    hoverEval._r=setTimeout(()=>{if(hovXY)hoverEval(document.elementFromPoint(hovXY[0],hovXY[1]))},wait+10);return}
  hoverEval(e.target)});
function addBox(){if(!addOpen)return'';
  return`<div class="add"><div class="in"><div class="nmrow"><textarea class="nm" id="td-nm" rows="1" placeholder="想到什麼，打字" autocomplete="off"></textarea><button type="button" class="tbtn${optSet()?' has':''}" data-a="opts" aria-label="期限／時間／重複">${CLK}</button></div><div class="qhint" id="td-qh" style="display:none"></div></div><button class="addb" data-a="add">新增</button></div>`}
/* 新增任務的選填項目：全部放在一個氣泡裡。選的值先存在這幾個變數，按「新增」才套用 */
let kdVal='',dtVal='',tmVal='',rpVal='',rmVal='',wdVal='',unVal='',fqVal='d',dtAuto=false;   // dtAuto：日期是程式預設填的（不是使用者自己選的），才會隨時間自動算今天／隔天
const defKd=()=>'none',effKd=()=>kdVal||defKd();   // 新增任務預設「沒有期限」（今天標籤新增的，addTask 會自動放進今天）
const defTm=()=>pad(new Date().getHours())+':00';
/* 三種期限：沒有期限＝沒日期；截止＝在那之前做完就好（可提早做，有「今天做」）；指定＝那天（或那個時間）才做（沒有「今天做」）。截止、指定的時間都可以空白。舊資料原本就有 kind，不用搬 */
const uiKind=t=>isRep(t)?'repeat':(!t.date||t.kind==='none')?'none':t.kind==='dayonly'?'dayonly':'deadline';   // 四種：沒有期限／截止／指定／重複（重複一律是「那天才做」）
const optSet=()=>!!(dtVal||tmVal||rpVal||wdVal||(kdVal&&kdVal!==defKd()));
function autoDate(){if(!dtAuto||effKd()==='none')return;const w=document.getElementById('td-wp');if(!w)return;
  const d=tmVal?dateForTime(tmVal):today();if(d!==dtVal){dtVal=d;const di=w.querySelector('#td-dt');if(di)di.value=d}}
const popIn=e=>{const t=e.target;if(!t.id)return;
  if(t.id==='td-kd'){kdVal=t.value;if(kdVal!=='repeat'){rpVal=wdVal=unVal='';fqVal='d';const w=document.getElementById('td-wp');if(w){const f=w.querySelector('#td-fq');if(f)f.value='d';const r=w.querySelector('#td-rp'),u=w.querySelector('#td-un');if(r)r.value='';if(u)u.value='';wdMark(w)}}popFill()}else if(t.id==='td-dt'){dtVal=t.value;dtAuto=false}else if(t.id==='td-un'){unVal=t.value;unFlag()}else if(t.id==='td-fq'){fqVal=t.value;fqApply()}else if(t.id==='td-rp'){rpVal=t.value;if(rpVal&&wdVal){wdVal='';wdMark(document.getElementById('td-wp'))}}else if(t.id==='td-tm'){tmVal=t.value;autoDate();tmFlag()}else if(t.id==='td-rm')rmVal=t.checked?'1':'0'};
document.addEventListener('input',popIn);document.addEventListener('change',popIn);
function unFlag(){const w=document.getElementById('td-wp');if(w)w.classList.toggle('nount',!unVal)}   // 結束日沒填就不顯示 ✕
/* 頻率三選一：每天／每週／每隔幾天。切換時把沒用到的設定清掉，避免兩套並存 */
function fqApply(){const w=document.getElementById('td-wp');if(!w)return;const r=w.querySelector('#td-rp');
  if(fqVal==='d'){rpVal='1';wdVal='';if(r)r.value=''}
  else if(fqVal==='w'){rpVal='';if(r)r.value='';if(!wdVal)wdVal=String(new Date((dtVal||today())+'T12:00:00').getDay())}   // 每週：先勾起始日那天的星期
  else{wdVal='';rpVal=(parseInt(rpVal)>1)?rpVal:'2';if(r)r.value=rpVal}
  wdMark(w);popFill()}
const wdMark=w=>{if(w)w.querySelectorAll('.wdb').forEach(b=>b.classList.toggle('on',wdVal.includes(b.dataset.d)))};
function popFill(){const w=document.getElementById('td-wp');if(!w)return;const k=effKd();w.dataset.kd=k;   // 依類型顯示／隱藏日期和時間
  const di=w.querySelector('#td-dt');
  if(k!=='none'&&!dtVal){dtVal=today();dtAuto=true;if(di)di.value=dtVal}   // 截止、指定一定有日期
  if(k!=='none'){const ti=w.querySelector('#td-tm');if(ti&&ti.value!==tmVal)ti.value=tmVal;autoDate();tmFlag()}w.dataset.fq=fqVal;unFlag()}   // 時間欄空白＝沒有時間
function tmFlag(){const w=document.getElementById('td-wp');if(w)w.classList.toggle('notm',!tmVal)}   // 沒有時間就不用問要不要提醒
const rmOn=()=>rmVal===''?!!S.cfg.remindDef:rmVal==='1';   // 這個任務要不要提醒（沒動過就跟著設定裡的預設）
let popTask=null,addBak=null;   // popTask：氣泡正在編輯哪個任務（null = 新增任務用）
function renderKeep(){const el=document.getElementById('td-nm'),v=el?el.value:'';render();const n=document.getElementById('td-nm');if(n&&v){n.value=v;n.style.height='auto';n.style.height=Math.min(150,n.scrollHeight)+'px';qHint()}}
function closePop(commit){const w=document.getElementById('td-wp'),bk=document.getElementById('td-wb');if(!w)return;
  const pnEl=w.querySelector('#td-pn'),newName=pnEl?pnEl.value.trim():'';
  if(commit==='clr'){kdVal=dtVal=tmVal=rpVal=rmVal=wdVal=unVal='';fqVal='d';dtAuto=false}
  else if(effKd()!=='none'&&w.querySelector('#td-tm')){if(dtAuto)dtVal=tmVal?dateForTime(tmVal):today()}
  w.remove();bk&&bk.remove();
  if(popTask){const t=by(popTask);popTask=null;
    if(t){let k,date,time,rp;
      if(commit==='clr'){k='none';date='';time='';rp=0}
      else{k=effKd();rp=(k==='repeat'&&!wdVal)?(parseInt(rpVal)||1):0;   // 選了「重複」沒填頻率＝每天
        date=k==='none'?'':(dtVal||(wdVal?firstWd(wdVal.split('').map(Number)):today()));time=k==='none'?'':(tmVal||'')}
      t.kind=k==='repeat'?'dayonly':k;
      t.date=k==='none'?'':date;t.time=time;t.repeat=rp;if(wdVal)t.wd=wdVal.split('').map(Number);else delete t.wd;if(time)t.rm=rmOn()?1:0;else delete t.rm;if(newName)t.name=newName;if(k==='repeat'&&unVal&&unVal>=date)t.until=unVal;else delete t.until;save();
      if(addBak){({kdVal,dtVal,tmVal,rpVal,rmVal,wdVal,unVal,fqVal,dtAuto}=addBak);addBak=null}renderKeep();return}
    if(addBak){({kdVal,dtVal,tmVal,rpVal,rmVal,wdVal,unVal,fqVal,dtAuto}=addBak);addBak=null}}
  const b=document.querySelector('#todoRoot .tbtn');if(b)b.classList.toggle('has',optSet())}
function openPop(btn,tid){closePop('ok');
  if(tid){const t=by(tid);if(!t)return;addBak={kdVal,dtVal,tmVal,rpVal,rmVal,wdVal,unVal,fqVal,dtAuto};popTask=tid;dtAuto=false;kdVal=uiKind(t);dtVal=t.date||'';tmVal=t.time||'';rpVal=t.repeat?String(t.repeat):'';wdVal=(t.wd||[]).length?WO.filter(x=>t.wd.includes(+x)).join(''):'';unVal=t.until||'';fqVal=(t.wd||[]).length?'w':(+t.repeat>1?'n':'d');rmVal=t.rm===0?'0':t.rm===1?'1':''}
  const bk=document.createElement('div');bk.id='td-wb';bk.dataset.a='w-ok';
  const w=document.createElement('div');w.id='td-wp';
  w.innerHTML=`<div class="prow"><select id="td-kd"><option value="none">沒有期限</option><option value="deadline">截止・可提早做</option><option value="dayonly">指定・到時才做</option><option value="repeat">重複・每天或每週</option></select></div>
<div class="prow dtm r-dt r-tm"><input type="date" id="td-dt"><input type="time" id="td-tm"><button type="button" class="tclr" data-a="tm-clr" aria-label="清除時間">✕</button></div>
<label class="prow r-rm"><input type="checkbox" id="td-rm"> 時間前提醒我</label>
<div class="prow r-fq"><select id="td-fq"><option value="d">每天</option><option value="w">每週</option><option value="n">每隔幾天</option></select><span class="fqn"><input type="number" id="td-rp" min="2" max="365" inputmode="numeric" placeholder="2"> 天後再出現</span></div>
<div class="prow wdr"><div class="wds">${WO.map(d=>`<button type="button" class="wdb" data-a="wd" data-d="${d}">${QW[+d]}</button>`).join('')}</div></div>
<div class="prow r-un"><span>結束日（選填）</span><input type="date" id="td-un"><button type="button" class="tclr" data-a="un-clr" aria-label="清除結束日">✕</button></div>
<div class="wbtns"><button class="b q" data-a="w-clr">清除</button><button class="b" data-a="w-ok">完成</button></div>`;
  if(tid){const tt=by(tid);w.insertAdjacentHTML('afterbegin',`<div class="prow"><input id="td-pn" value="${esc(tt.name)}" placeholder="名稱" autocomplete="off"></div>`)}
  document.getElementById('todoFloat').append(bk,w);
  w.querySelector('#td-kd').value=effKd();w.querySelector('#td-dt').value=dtVal;w.querySelector('#td-un').value=unVal;w.querySelector('#td-fq').value=fqVal;w.querySelector('#td-rp').value=rpVal;w.querySelector('#td-rm').checked=rmOn();w.querySelector('#td-tm').value=tmVal;
  wdMark(w);popFill();
  const r=btn.getBoundingClientRect(),ww=w.offsetWidth,wh=w.offsetHeight;
  const left=Math.max(8,Math.min(r.right-ww,innerWidth-ww-8)),room=innerHeight-r.bottom-18,roomUp=r.top-18,below=wh<=room||room>=roomUp,avail=Math.max(160,below?room:roomUp);   // 放得下就照原位；兩邊都放不下就挑大的那邊並限制高度（可捲動）
  w.style.cssText=`left:${left}px;max-height:${avail}px;overflow-y:auto;${below?'top:'+(r.bottom+10):'bottom:'+(innerHeight-r.top+10)}px;--ax:${Math.max(16,Math.min(ww-16,r.left+r.width/2-left))}px`;w.classList.add(below?'dn':'up')}
const dayStats=()=>S.tasks.filter(t=>t.done&&t.doneAt===today()).length;
/* 月曆圖示：點下去會展開手機的日期選擇器（透明的日期欄位蓋在圖示上，點到的就是它） */
const CAL='<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v3.5M16 3v3.5"/><circle cx="8.5" cy="14.5" r=".9" fill="currentColor"/><circle cx="12" cy="14.5" r=".9" fill="currentColor"/><circle cx="15.5" cy="14.5" r=".9" fill="currentColor"/></svg>';
document.addEventListener('click',e=>{const i=e.target.closest&&e.target.closest('.cal input');if(i&&i.showPicker){try{i.showPicker()}catch(_){}}});   // 電腦版也能點圖示就開月曆
/* 凌晨任務提前出現：任務日期是「明天」、時間早於每日重置時間（例如 00:00），實際上今晚一過午夜就要做，
   但依日期要等到重置時間後才算「今天」→ 設定的小時數之前，先放進今天標籤（淺紅底）。純顯示，不改資料、不存檔、不碰雲端。 */
const leftTxt=ms=>{const m=Math.max(1,Math.ceil(ms/6e4)),h=Math.floor(m/60),r=m%60;return h?h+' 小時'+(r?' '+r+' 分':''):r+' 分鐘'};
function earlyItems(open){const c=S.cfg,now=Date.now();if(!(c.early>0))return[];
  return open.filter(t=>t.kind!=='none'&&t.time&&t.date&&diff(t.date)===1&&+t.time.slice(0,2)<c.reset)
    .map(t=>({t,ms:new Date(t.date+'T'+t.time).getTime()-now})).filter(x=>x.ms<=c.early*36e5).sort((a,b)=>a.ms-b.ms)}
const earlySigOf=a=>a.map(x=>x.t.id+':'+(x.ms>0?leftTxt(x.ms):'0')).join('|');
let earlySig='';
/* 舊資料修正：設了重複卻沒有日期（掉在「有空再說」）的任務，補成「截止」＋日期 */
function fixRep(){let ch=false;S.tasks.forEach(t=>{if(t.done||!isRep(t))return;
  if(t.kind!=='dayonly'){t.kind='dayonly';ch=true}   // 舊資料：重複任務一律改成「指定」，才不會跑進快到期
  if(!t.date){t.date=(t.wd&&t.wd.length)?firstWd(t.wd):today();t.repeat=+t.repeat||0;ch=true}});if(ch)save()}
/* 重複任務漏做：自動順延成今天（不問）。已經過了結束日的不順延，照一般的「過了日期」處理 */
function rollRep(){let ch=false;const d=today();S.tasks.forEach(t=>{if(t.done||!isRep(t)||!t.date||t.date>=d||(t.until&&t.until<d))return;t.date=d;if(t.subs)t.subs.forEach(x=>{if(x.rt){delete x.rl;x.rd=d}});snapMap.set(t.id,tj(t));ch=true});if(ch)save()}
function renderToday(){fixRep();const d=today(),c=S.cfg,open=S.tasks.filter(t=>!t.done);
  const early=earlyItems(open);earlySig=earlySigOf(early);
  const lapsed=open.filter(t=>t.kind!=='none'&&t.date&&diff(t.date)<0);
  const soon=open.filter(t=>(t.kind==='deadline'||(isRep(t)&&t.until&&t.date===t.until))&&t.date&&diff(t.date)>=1&&diff(t.date)<=c.soon&&t.on!==d&&!early.some(x=>x.t===t)).sort(byDate);
  const mine=open.filter(t=>!lapsed.includes(t)&&grp(t)==='today').sort((a,b)=>(a.kind!=='none'&&a.time||'99:99')<(b.kind!=='none'&&b.time||'99:99')?-1:1);
  let h=`<div class="hrow"><h1>${new Date(Date.now()-c.reset*36e5).getMonth()+1} 月 ${new Date(Date.now()-c.reset*36e5).getDate()} 日</h1>${addTg()}</div><div class="sub">今天已解決 ${dayStats()} 件</div>${addBox()}`;
  if(lapsed.length)h+='<h2>過了日期，要怎麼處理？</h2>'+lapsed.map(t=>{const op=t.id===detId;return `<div class="row lapsed${op?' dopen':''}"><div class="bd" data-a="tog" data-id="${t.id}"><div class="nmln">${nmIn(t)}</div><span class="meta warn">${dueLabel(t)}</span></div><label class="cal" aria-label="改到別天"><span>${CAL}</span><input type="date" data-a="resched" data-id="${t.id}" min="${d}"></label><button class="del dk wide" data-a="del" data-id="${t.id}">不用做了</button></div>`+(op?detPanel(t,true):'')}).join('');
  h+='<h2>今天要做</h2>'+((mine.length||early.length)?mine.map(t=>row(t,{unmark:1,inToday:1})).join('')+early.map(x=>row(x.t,{unmark:1,inToday:1,pre:1,early:x.ms>0?x.ms:0})).join(''):'<div class="empty">還沒有。打字新增，或從「全部」挑幾件過來。</div>');
  if(soon.length)h+=sec('t-soon','快到期',soon.length,`<div class="soon">${soon.map(t=>row(t)).join('')}</div>`);
  return h}
function renderAll(){fixRep();const G={week:[],far:[],later:[],rep:[]},N={week:'這週（7 天內）',far:'更久以後（7 天後）',later:'有空再說',rep:'重複任務'};
  S.tasks.filter(t=>!t.done).forEach(t=>(isRep(t)?G.rep:G[({today:'week',month:'far'})[grp(t)]||grp(t)]).push(t));   // 重複任務自己一區（預設收合），不混在其他區塊裡
  let h=`<div class="hrow"><h1>全部</h1>${addTg()}</div><div class="sub">共 ${S.tasks.filter(t=>!t.done).length} 件未完成</div>${addBox()}`;
  for(const k of['week','far','later','rep']){if((k==='far'||k==='rep')&&!G[k].length)continue;   // 沒有就不顯示這區
    h+=sec('a-'+k,N[k],G[k].length,G[k].length?G[k].sort(byDate).map(t=>row(t,{cmp:1})).join(''):'<div class="empty">空的</div>',k==='rep'?false:true)}
  return h}
function renderFp(){const dn=S.tasks.filter(t=>t.done).sort((a,b)=>(b.doneTs||0)-(a.doneTs||0)).slice(0,4);   // 畫面只列 4 條（可撤回的）；第 5 條的備註／小步驟還留著當緩衝，第 6 條起才清
  const wk=S.tasks.filter(t=>t.done&&t.doneAt&&diff(t.doneAt)>=-6).length,tl=(n,l)=>`<div class="tile"><b>${n}</b><span>${l}</span></div>`;
  $('fpp').style.display=fpOpen?'block':'none';$('fpb').textContent=fpOpen?'▼':'▲';
  $('fpp').innerHTML=`<div class="tiles">${tl(dayStats(),'今天')}${tl(wk,'近 7 日')}${tl(S.best,'單日最高')}</div><div class="meta">最近完成</div>`+(dn.length?dn.map(t=>`<div class="rm"><span>${esc(t.name)}</span><span class="meta" style="flex:none">${t.doneTs?new Date(t.doneTs).toTimeString().slice(0,5):''}</span><button class="b" data-a="chk" data-id="${t.id}">復原</button></div>`).join(''):'<div class="empty">還沒有完成的事</div>')}
function render(){rollRep();$('app').innerHTML=view==='today'?renderToday():renderAll();renderFp();const pn=P();if(pn&&!pn._ro)detWire(pn);if(detId&&!P())detId=null;if(detId){const r=document.querySelector('.row.dopen');if(r){setTimeout(()=>mqRun(r),30);setTimeout(()=>mqRun(r),380)}}}
function addTask(){const raw=$('nm').value.trim();if(!raw)return;closePop('ok');
  const lines=qhOff?[raw.replace(/\s*\n\s*/g,' ')]:nmLines(raw),made=[];   // 換行 = 一行一個任務，每行各自辨識日期／時間
  lines.forEach((ln,idx)=>{const q=qhOff?null:qParse(ln),n=q?q.name:ln;   // 氣泡裡手動選的優先，沒選的才用辨識結果
    let wdA=wdVal?wdVal.split('').map(Number):(q&&q.wd)||[],rp=wdA.length?0:(parseInt(rpVal)||(q&&q.repeat)||0);
    if(kdVal==='repeat'&&!rp&&!wdA.length)rp=1;   // 選了「重複」沒填頻率＝每天
    if(kdVal&&kdVal!=='repeat'){rp=0;wdA=[]}   // 氣泡手動選了別的類型：不採用輸入辨識出的重複
    const isRp=!!(rp||wdA.length);
    let date=dtVal||(q&&q.date)||'',tm=tmVal||(q&&q.time)||'';
    if(kdVal==='none'&&!isRp){date='';tm=''}   // 沒期限＋沒重複才清空；有重複一定要有日期
    else if(kdVal){date=date||(tm?dateForTime(tm):today())}   // 氣泡選了截止／指定：一定有日期，時間可空白
    if(!date&&tm)date=dateForTime(tm);
    if(wdA.length&&!date)date=firstWd(wdA);
    if(rp&&!date)date=today();
    const k=!date?'none':isRp?'dayonly':(kdVal==='deadline'||kdVal==='dayonly')?kdVal:(q&&q.kind)||'dayonly';   // 重複任務一律「那天才做」   // 氣泡手動選的優先，其次是輸入辨識（有「前」＝截止），其餘有日期的＝指定
    const t={id:Date.now()+idx,name:n,kind:k,date,time:k==='none'?'':tm,repeat:rp,done:false,touched:Date.now()};
    if(wdA.length)t.wd=wdA;
    const un=isRp?(unVal||(q&&q.until)||''):'';if(un&&un>=date)t.until=un;
    if(t.time)t.rm=rmOn()?1:0;
    if(view==='today'&&(k==='none'||date===today()))t.on=today();
    S.tasks.push(t);made.push(t)});
  kdVal=dtVal=tmVal=rpVal=rmVal=wdVal=unVal='';fqVal='d';dtAuto=false;qhOff=false;save();render();$('nm').focus();
  toast(made.length>1?'已新增 '+made.length+' 個':'已新增',null,()=>{S.tasks=S.tasks.filter(x=>!made.includes(x));save();render()},5000)}
let askBack=null;
function ask(msg,ok,back){pend=ok;askBack=back||null;ovMode='ask';$('ov').innerHTML=`<div class="box"><div class="t">${esc(msg)}</div><div class="foot"><button class="b q" data-a="c-no">取消</button><button class="b dk" data-a="c-yes">確定</button></div></div>`;$('ov').className='on'}
function suggest(){const d=today();if(S.sug.d!==d)S.sug={d,n:0};if(S.sug.n>=S.cfg.sugMax)return;
  const pool=S.tasks.filter(t=>!t.done&&(grp(t)==='later'||grp(t)==='far')&&!(t.kind==='dayonly'&&t.date)&&S.skip[t.id]!==d);   // 「指定・到時才做」的任務（日期超過 30 天也一樣）不能被抽來問要不要提早做
  if(!pool.length)return;
  const old=pool.filter(t=>age(t)>=S.cfg.stale).sort((a,b)=>a.touched-b.touched)[0];
  const t=old||pool[Math.floor(Math.random()*pool.length)];sugId=t.id;ovMode='sug';S.sug.n++;save();
  $('ov').innerHTML=`<div class="box"><div class="t"><div class="meta">順手做一件？（今天第 ${S.sug.n}／${S.cfg.sugMax} 次）</div><p style="font-size:18px;margin:8px 0 4px">${esc(t.name)}</p><div class="meta">${age(t)>=S.cfg.stale?'放了 '+age(t)+' 天了':'沒有急的期限'}</div></div><div class="foot"><button class="b" data-a="m-today">今天做</button><button class="b q" data-a="m-skip">改天</button><button class="b dk" data-a="m-del">放掉</button></div></div>`;$('ov').className='on'}
/* 完成任務特效：① 卡片「瞬間」罩上一層半透明的白金色（任務名稱仍看得到），並微微放大發光
   → ② 白光從左掃過 → ③ 碎成藍／金／白交雜的方塊落下，同時迸出幾顆金色小星星 → ④ 卡片消失。
   全部用程式直接建立元素與動畫（不依賴 CSS 檔，不會被舊快取或樣式蓋掉）。 */
/* ── 完成動畫：依「今天第幾件」換不同的版本（只有破紀錄才會碎裂） ──
   1～2 件：星星原地快速放大縮小、淡出　3～5 件：星星往上飄出（比 1～2 件大一點點）
   6 件以上：往上飄的星星＋爆開（越多件越強）　破今日紀錄：碎裂＋最大版＋星星雨＋文字 */
const fxR=(a,b)=>a+Math.random()*(b-a);
const fxMk=(css,txt)=>{const e=document.createElement('i');e.style.cssText='position:fixed;pointer-events:none;font-style:normal;line-height:1;'+css;if(txt)e.textContent=txt;document.body.append(e);return e};
const fxGo=(e,kf,o)=>{e.animate(kf,Object.assign({fill:'forwards'},o)).onfinish=()=>e.remove()};
const fxStar=(x,y,sz,col)=>fxMk(`left:${x}px;top:${y}px;font-size:${sz}px;color:${col||'#e8c35a'};text-shadow:0 0 8px rgba(232,195,90,.95),0 0 16px rgba(232,195,90,.6);z-index:22`,'✦');
function fxTwinkle(b,n){   // 1～2 件：原地閃，快速小幅放大縮小，然後淡出
  for(let i=0;i<6+n*2;i++){const st=fxStar(b.left-10+fxR(0,b.width+20),b.top-14+fxR(0,b.height+28),fxR(18,28),i%3?'#e8c35a':'#fff');
    fxGo(st,[{opacity:0,transform:'scale(.3)'},{opacity:1,transform:'scale(1)',offset:.15},{opacity:1,transform:'scale(1.3)',offset:.3},{opacity:.85,transform:'scale(.8)',offset:.45},
      {opacity:1,transform:'scale(1.25)',offset:.6},{opacity:.85,transform:'scale(.85)',offset:.75},{opacity:0,transform:'scale(.5)'}],{duration:fxR(1150,1500),delay:fxR(0,400),easing:'ease-in-out'})}}
function fxRise(b,big){   // 金色小星星從卡片往上迸出（big：3～5 件用，比 1～2 件大一點點）
  for(let k=0;k<6;k++){const st=fxStar(b.left+b.width*fxR(.1,.9),b.top+b.height*fxR(.2,.7),big?fxR(24,36):fxR(10,20));
    fxGo(st,[{transform:'translate(0,0) scale(.3) rotate(0)',opacity:0},{transform:`translate(${fxR(-25,25)}px,${fxR(-54,-24)}px) scale(1.2) rotate(40deg)`,opacity:1,offset:.35},{transform:`translate(${fxR(-35,35)}px,${fxR(-90,-50)}px) scale(.5) rotate(90deg)`,opacity:0}],{duration:fxR(700,1000),delay:fxR(0,150),easing:'ease-out'})}}
function fxBurst(b,n,rec){const L=rec?12:n-5,cx=b.left+b.width/2,cy=b.top+b.height/2,N=Math.min(16+L*6,rec?90:68),far=Math.min(100+L*16,rec?300:230);
  for(let i=0;i<N;i++){const a=fxR(0,6.283),d=fxR(far*.4,far),big=i%4===0,st=fxStar(cx,cy,big?fxR(20,32):fxR(10,18),i%3?'#e8c35a':(i%2?'#fff':'#9ec1ea'));
    fxGo(st,[{transform:'translate(-50%,-50%) scale(.2)',opacity:0},{transform:`translate(calc(-50% + ${Math.cos(a)*d*.7}px),calc(-50% + ${Math.sin(a)*d*.7}px)) scale(1.2) rotate(${fxR(-90,90)}deg)`,opacity:1,offset:.4},
      {transform:`translate(calc(-50% + ${Math.cos(a)*d}px),calc(-50% + ${Math.sin(a)*d+30}px)) scale(.3) rotate(${fxR(-180,180)}deg)`,opacity:0}],{duration:fxR(900,1500),delay:fxR(0,120),easing:'cubic-bezier(.2,.7,.3,1)'})}
  const rings=1+(L>=3)+(L>=6)+(rec?1:0);
  for(let k=0;k<rings;k++){const o=fxMk(`left:${cx}px;top:${cy}px;width:20px;height:20px;border:${3-(k>1)}px solid ${k%2?'#fff':'#e8c35a'};border-radius:50%;z-index:19;box-shadow:0 0 14px rgba(232,195,90,.7)`);
    fxGo(o,[{transform:'translate(-50%,-50%) scale(.3)',opacity:.9},{transform:`translate(-50%,-50%) scale(${far/10+k*3})`,opacity:0}],{duration:900+k*200,delay:k*140,easing:'ease-out'})}
  if(L>=4||rec){const f=fxMk(`inset:0;z-index:18;background:radial-gradient(circle at ${cx}px ${cy}px,rgba(255,244,200,${rec?.7:.35}),transparent 65%)`);fxGo(f,[{opacity:0},{opacity:1,offset:.15},{opacity:0}],{duration:rec?1400:700})}}
function fxRecord(b){fxBurst(b,0,true);
  for(let i=0;i<46;i++){const st=fxStar(fxR(0,innerWidth),-30,fxR(12,28),i%3?'#e8c35a':'#fff'),x=fxR(-30,30);
    fxGo(st,[{transform:'translate(0,0) rotate(0)',opacity:0},{opacity:1,offset:.12},{opacity:.4,offset:.35},{opacity:1,offset:.55},{opacity:.4,offset:.75},{transform:`translate(${x}px,${innerHeight+60}px) rotate(${fxR(-120,120)}deg)`,opacity:0}],{duration:fxR(2200,3600),delay:fxR(200,1600),easing:'linear'})}
  const t=fxMk('left:50%;top:38%;z-index:30;font-size:26px;font-weight:700;letter-spacing:.12em;color:#fff;white-space:nowrap;text-shadow:0 0 18px rgba(232,195,90,.95),0 2px 10px rgba(0,0,0,.35)','✦ 今日新紀錄 ✦');
  fxGo(t,[{transform:'translate(-50%,-50%) scale(.5)',opacity:0},{transform:'translate(-50%,-50%) scale(1.15)',opacity:1,offset:.2},{transform:'translate(-50%,-50%) scale(1)',opacity:1,offset:.75},{transform:'translate(-50%,-70%) scale(1)',opacity:0}],{duration:2200,delay:300,easing:'ease-out'})}
function fx(r,cb,n,rec){let ok=0;const fin=()=>{if(!ok){ok=1;cb()}};
  try{fxRun(r,fin,n,rec)}catch(e){console.error('fx',e);fin()}}
function fxRun(r,cb,n,rec){
  navigator.vibrate&&navigator.vibrate(rec?[20,40,20,40,40]:15);
  const shatter=rec,D=640,b0=r.getBoundingClientRect();
  const o=document.createElement('div');   // 蓋在卡片上的白金色薄紗（半透明：底下的字還看得到）
  o.style.cssText=`position:fixed;z-index:21;left:${b0.left}px;top:${b0.top}px;width:${b0.width}px;height:${b0.height}px;border-radius:10px;overflow:hidden;pointer-events:none;`
    +'background:rgba(236,224,184,.5);opacity:0';
  const sw=document.createElement('div');  // 白光掃過的光帶
  sw.style.cssText='position:absolute;top:0;bottom:0;left:0;width:100%;background:linear-gradient(105deg,transparent 10%,rgba(255,255,255,.5) 36%,#fff 50%,rgba(255,255,255,.5) 64%,transparent 90%);transform:translateX(-120%)';
  o.append(sw);document.body.append(o);
  const pop=[{transform:'scale(1)',boxShadow:'0 0 0 rgba(214,196,140,0)'},{transform:'scale(1.035)',boxShadow:'0 0 22px rgba(214,196,140,.85)',offset:.15},{transform:'scale(1.02)',boxShadow:'0 0 14px rgba(214,196,140,.55)'}];
  o.animate([{opacity:0},{opacity:1,offset:.06},{opacity:1}],{duration:D,fill:'forwards'});   // 約 40ms 內罩上 = 瞬間
  o.animate(pop,{duration:D,easing:'ease-out',fill:'forwards'});
  r.animate(pop,{duration:D,easing:'ease-out',fill:'forwards'});
  sw.animate([{transform:'translateX(-120%)'},{transform:'translateX(120%)'}],{duration:D-110,delay:80,easing:'linear',fill:'forwards'});
  setTimeout(()=>{o.remove();
    if(!shatter){   // 不碎：卡片輕輕縮小淡出，畫面留給星星
      r.animate([{opacity:1,transform:'scale(1.02)'},{opacity:0,transform:'scale(.96)'}],{duration:380,easing:'ease-in',fill:'forwards'});
      if(n<3)fxTwinkle(b0,n);else if(n<6)fxRise(b0,true);else{fxRise(b0);fxBurst(b0,n)}
      setTimeout(cb,360);return}
    const b=r.getBoundingClientRect(),cols=12,rows=3,w=b.width/cols,h=b.height/rows,C=['#e8c35a','#f3dc8f','#3A6EA5','#b9c9dd','#ffffff'];
    for(let i=0;i<cols;i++)for(let j=0;j<rows;j++){const p=fxMk(`z-index:20;left:${b.left+i*w}px;top:${b.top+j*h}px;width:${w}px;height:${h}px;background:${C[(i*7+j*3)%5]}`);
      fxGo(p,[{transform:'none',opacity:1},{transform:`translate(${fxR(-40,40)}px,${fxR(140,260)}px) rotate(${fxR(-80,80)}deg)`,opacity:0}],{duration:fxR(650,1000),delay:fxR(0,120),easing:'cubic-bezier(.5,0,1,.6)'})}
    fxRise(b);
    if(rec)fxRecord(b);
    r.style.visibility='hidden';setTimeout(cb,350)},D+20)}
function act(a,id,val){const t=by(id);if(!t)return;
  if(a==='chk'){if(!t.done&&subBlock(t))return;t.done=!t.done;t.doneAt=t.done?today():null;t.doneTs=t.done?Date.now():0;
    if(t.done){const n=dayStats();let m='解決了 ✓';if(S.best>0&&n>S.best)m+='　單日新紀錄 '+n+' 件！';S.best=Math.max(S.best,n);
      const wk=t.wd&&t.wd.length;
      if(t.repeat||wk){let x;
        if(wk){const bs=t.date&&t.date>today()?t.date:today(),f=new Date(bs+'T00:00');f.setDate(f.getDate()+1);x=new Date(firstWd(t.wd,ymd(f))+'T00:00')}   // 每週：從「今天或任務日期（取較晚）」的隔天起，找下一個勾選的星期
        else{x=new Date((t.date&&t.date>today()?t.date:today())+'T00:00');x.setDate(x.getDate()+(+t.repeat||1))}   // 每 N 天：從「今天或任務日期（取較晚）」算起，提早勾掉未來的那筆不會產生同一天的重複項
        if(t.until&&ymd(x)>t.until){m+='　已到結束日，不再重複 🎉'}else{   // 超過結束日就不再長出下一次
        const nx={id:Date.now()+1,name:t.name,kind:'dayonly',date:ymd(x),time:t.time||'',repeat:wk?0:(+t.repeat||1),done:false,touched:Date.now()};if(wk)nx.wd=t.wd.slice();if(t.rm!==undefined)nx.rm=t.rm;if(t.until)nx.until=t.until;
        if(t.note)nx.note=t.note;if(t.subs&&t.subs.length){const b=Date.now();const off=Math.round((new Date(ymd(x)+'T12:00:00')-new Date((t.date||today())+'T12:00:00'))/864e5);   // 小步驟的提醒日期跟著任務一起往後挪相同天數，時間不變
        nx.subs=t.subs.map((y,i)=>{const n={id:b+i,text:y.text,done:false};if(y.rt){n.rd=ymd(x);n.rt=y.rt}return n})}   // 重複任務：備註和小步驟一起帶到下一次，小步驟全部重設為未完成
        S.tasks.push(nx);t.nextId=nx.id;m+=wk?'　下次 '+(x.getMonth()+1)+'/'+x.getDate()+'（週'+QW[x.getDay()]+'）提醒':'　'+(+t.repeat||1)+' 天後再提醒'}}
      toast(m,t.id)}
    else{if(t.nextId){const n=by(t.nextId);if(n&&!n.done)S.tasks=S.tasks.filter(x=>x!==n);t.nextId=null}toast('已取消完成')}}
  else if(a==='today'){t.on=today();t.touched=Date.now()}
  else if(a==='untoday')t.on=null;
  else if(a==='resched'){if(!val)return;t.date=val;t.touched=Date.now()}
  else if(a==='del'){const i=S.tasks.indexOf(t);S.tasks=S.tasks.filter(x=>x!==t);save();render();   // 直接刪，5 秒內可按「復原」放回原位
    toast('已刪除',null,()=>{S.tasks.splice(Math.min(i,S.tasks.length),0,reid(t));save();render()},5000);return}
  else return;save();render()}
document.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.isComposing&&e.target.closest&&e.target.closest('.add')){
  if(e.target.id==='td-nm'&&(e.shiftKey||matchMedia('(pointer:coarse)').matches))return;   // Shift+Enter／手機的 Enter = 換行，按「新增」才送出
  e.preventDefault();addTask()}});
document.addEventListener('click',e=>{
  if(fpOpen&&!e.target.closest('#td-fp')){fpOpen=false;renderFp()}
  if(!e.target.closest('#todoRoot,#todoFloat'))return;
  const el=e.target.closest('[data-a]');if(!el||el.matches('select,input'))return;const a=el.dataset.a,id=el.dataset.id;
  if(a==='tog'){if(!matchMedia('(hover:none)').matches)return;openDet(id,el.closest('.row'));return}   // 電腦版用游標停留展開，不用點
  if(a==='del'&&el.closest('.row.dopen:not(.lapsed)'))return openPop(el,id);   // 展開時刪除鈕變成修改鈕（手機、電腦都一樣）
  if(a==='opts')return openPop(el);
  if(a==='d-ok')return closeDet();
  if(a==='d-edit')return openPop(el,detId);   // 電腦版面板頂端的小鈕：修改（名稱／期限／時間／重複）
  if(a==='d-mode'){const pn=P(),c=pn&&pn.querySelector('.dpc');if(!c)return;c.classList.add('sw');clearTimeout(c._sw);c._sw=setTimeout(()=>c.classList.remove('sw'),800);
    detNm=c.classList.toggle('nm');if(pn._fit)pn._fit();detTint();
    if(detNm){const t=by(detId);if(t&&!t.note)setTimeout(()=>{const nt=pq('#td-nt');if(nt&&detNm)nt.focus()},600)}   // 還沒寫備註就直接可以打字
    else{const ae=document.activeElement;if(ae&&pn.contains(ae)&&ae.blur)ae.blur()}
    return}
  if(a==='d-add')return detAdd();
  if(a==='d-tg'){if(Date.now()-sdNoClick<500)return;const sid=el.dataset.sid;detSet(t=>{const x=(t.subs||[]).find(v=>v.id==sid);if(x)x.done=!x.done});
    const b=pq('.dck[data-sid="'+sid+'"]');if(b&&b.parentNode.classList.contains('dn'))b.classList.add('pop');return}   // 勾起來的星星閃一下
  if(a==='d-bl')return openSp(el,el.dataset.sid);
  if(a==='sp-ok')return closeSp('ok');
  if(a==='sp-clr')return closeSp('clr');
  if(a==='d-rm'){detSet(t=>{t.subs=(t.subs||[]).filter(v=>v.id!=el.dataset.sid)});return}
  if(a==='qh-x'){qhOff=true;qHint();const i=$('nm');i&&i.focus();return}
  if(a==='bell'){const t=by(el.dataset.id);if(!t)return;t.rm=remOn(t)?0:1;save();el.classList.toggle('on',t.rm===1);el.setAttribute('aria-pressed',t.rm===1);return}
  if(a==='un-clr'){const w=document.getElementById('td-wp'),u=w&&w.querySelector('#td-un');unVal='';if(u)u.value='';unFlag();return}
  if(a==='tm-clr'){const w=document.getElementById('td-wp'),ti=w&&w.querySelector('#td-tm');tmVal='';if(ti)ti.value='';autoDate();tmFlag();return}
  if(a==='wd'){const w=document.getElementById('td-wp');if(!w)return;   // 每週重複：點星期鈕複選；跟「幾天後重複」二選一
    const st=new Set(wdVal.split('').filter(Boolean)),d=el.dataset.d;if(st.has(d)){if(st.size>1)st.delete(d)}else st.add(d);wdVal=WO.filter(x=>st.has(x)).join('');   // 至少留一天：最後一個星期取消不掉
    if(wdVal){rpVal='';const r=w.querySelector('#td-rp');if(r)r.value='';
      if(effKd()!=='repeat'){kdVal='repeat';const k=w.querySelector('#td-kd');if(k)k.value='repeat';popFill()}   // 沒期限的任務沒辦法算下一次：自動改成「指定」
      if(dtAuto&&effKd()!=='none'&&!wdVal.includes(String(new Date(dtVal+'T12:00:00').getDay()))){dtVal=firstWd(wdVal.split('').map(Number));dtAuto=false;const di=w.querySelector('#td-dt');if(di)di.value=dtVal}}   // 預設日期不在勾選的星期內：改成最近的那天
    wdMark(w);return}
  if(a==='w-ok')return closePop('ok');
  if(a==='w-clr')return closePop('clr');
  if(a==='add')return addTask();
  if(a==='go')return go(el.dataset.v);
  if(a==='addfold'){addOpen=!addOpen;try{localStorage.setItem(AF,addOpen?'0':'1')}catch(e){}render();if(addOpen)setTimeout(()=>{const n=$('nm');if(n)n.focus()},0);return}
  if(a==='fold'){const k=el.dataset.k,cur=S.fold[k]===undefined?el.dataset.def!=='0':S.fold[k]!==false;S.fold[k]=!cur;save();return render()}
  if(a==='s-close'){$('ov').className='';return}
  if(a==='s-sync'){syncClick();return}
  if(a==='s-out'){$('ov').className='';if(typeof window.ownerSignOut==='function')window.ownerSignOut();return}
  if(a==='s-tdur'){const mm=parseInt(el.dataset.m);S.cfg.tok=mm;S.cfgMod.tok=Date.now();save();if(typeof window._setTokenMinutes==='function')window._setTokenMinutes(mm);
    document.querySelectorAll('#td-tkp [data-m]').forEach(x=>{const on=x===el;x.classList.toggle('dk',on);x.classList.toggle('q',!on)});return}
  if(a==='s-tgen'){if(typeof window.generateToken==='function')window.generateToken();return}
  if(a==='s-link'){const say=m=>typeof window.showToast==='function'&&window.showToast(m);
    if(typeof window._fbLinkGoogle!=='function')return say('Firebase 尚未就緒');
    window._fbLinkGoogle().then(()=>{say('✅ 已綁定 Google，之後用 Google 登入會讀到同一份資料');openSet()}).catch(err=>{
      const m={'auth/credential-already-in-use':'這個 Google 帳號已經是另一個獨立帳號。請到 Firebase 主控台 → Authentication → Users 刪掉它，再回來綁定一次',
        'auth/provider-already-linked':'已經綁定過 Google 了','auth/popup-closed-by-user':'已取消','auth/cancelled-popup-request':'已取消',
        'auth/operation-not-allowed':'Firebase 後台尚未啟用 Google 登入方式','auth/unauthorized-domain':'這個網址尚未加入 Firebase 授權網域'};
      say('❌ '+(m[err.code]||('綁定失敗：'+(err.code||err.message))))});return}
  if(a==='s-n'){const f=window[el.dataset.f];if(typeof f==='function')f();return}
  if(a==='s-ntf-on'||a==='s-ntf-off'||a==='s-ntf-test'){const P=window._push;if(!P)return toast('通知模組尚未載入');
    if(a==='s-ntf-test'){P.test().then(m=>toast(m),e=>toast(e.message||'失敗'));return}
    if(a==='s-ntf-on'){S.cfg.tzo=-new Date().getTimezoneOffset();S.cfgMod.tzo=Date.now();save();P.enable().then(()=>{openSet();toast('已開啟通知')},e=>toast(e.message||'開啟失敗',null,null,3500))}
    else P.disable().then(()=>{openSet();toast('已關閉通知')},e=>toast(e.message||'失敗'));return}
  if(a==='s-tab'){stab=el.dataset.k;bkMsg='';bkUndo=false;return openSet()}
  if(a==='s-do'){const v=$('bk').value;
    if(v==='full')dl('aethelgard-backup-'+today()+'.json',JSON.stringify(fullBackup(),null,1));
    else if(v==='tasks')dl('tasks-'+today()+'.json',JSON.stringify(S,null,1));
    else{const f=window[{notesJson:'notesExportJson',notesMd:'notesExportMd',notesTxt:'notesExportTxt'}[v]];if(typeof f==='function')f()}
    return}
  if(a==='s-snap'){const x=readSnaps()[+$('sp').value];if(!x)return;ask('還原到 '+snapFmt(x.at)+'？\n任務：目前 '+S.tasks.length+' 件 → '+x.n+' 件',()=>{bkMsg=applyBackup({tasks:JSON.parse(x.j)});bkUndo=true;openSet()},openSet);return}
  if(a==='s-undo'){const pv=readPrev();if(!pv)return;ask('復原上次還原？\n會把任務'+(pv.tabs?'和筆記':'')+'換回還原之前的樣子。',()=>{bkMsg=applyBackup({tasks:pv.tasks,tabs:pv.tabs})+'（已復原）';bkUndo=false;openSet()},openSet);return}
  if(a==='c-no'){pend=null;$('ov').className='';if(askBack){const b=askBack;askBack=null;b()}return}
  if(a==='c-yes'){const f=pend;pend=null;askBack=null;$('ov').className='';f&&f();return}
  if(a.startsWith('m-')){const t=by(sugId);$('ov').className='';if(!t)return;
    if(a==='m-today')act('today',t.id);else if(a==='m-skip'){S.skip[t.id]=today();save()}else act('del',t.id);return}
  const t=by(id);if(a==='chk'&&t&&!t.done&&subBlock(t))return;   // 小步驟沒全勾完：連完成特效都不跑
  if(a==='chk'&&t&&!t.done&&S.cfg.fx){const r=el.closest('.row');if(r){const n=dayStats()+1;return fx(r,()=>act(a,id),n,S.best>0&&n>S.best)}}
  act(a,id)});
$('ov').addEventListener('click',e=>{if(e.target.id!=='td-ov')return;if(ovMode==='sug'){const t=by(sugId);if(t){S.skip[t.id]=today();save()}}pend=null;$('ov').className=''});
document.addEventListener('change',e=>{const el=e.target;if(el.matches('input[type=date][data-a]'))act(el.dataset.a,el.dataset.id,el.value)});
$('toast').onclick=()=>{if(toast.fn){const f=toast.fn;toast.fn=null;$('toast').classList.remove('on');f();return}const id=$('toast').dataset.id;if(id){$('toast').classList.remove('on');act('chk',id)}};
$('fpb').onclick=e=>{e.stopPropagation();fpOpen=!fpOpen;renderFp()};
let stab='gen',bkMsg='',bkUndo=false;
/* ── 備份／還原 ── */
const KB=K+'_lastbak',KP=K+'_prev';   // 上次備份時間、還原前自動留的一份
const notesTabs=()=>{try{const p=typeof window._notesGetSyncPayload==='function'&&window._notesGetSyncPayload();return p&&Array.isArray(p.tabs)?p.tabs:null}catch(e){return null}};
function dl(name,text){const u=URL.createObjectURL(new Blob([text],{type:'application/json'})),x=document.createElement('a');x.href=u;x.download=name;document.body.appendChild(x);x.click();x.remove();setTimeout(()=>URL.revokeObjectURL(u),1000);
  try{localStorage.setItem(KB,String(Date.now()))}catch(e){}}
function fullBackup(){const tabs=notesTabs();return Object.assign({app:'aethelgard',exportedAt:new Date().toISOString()},S,tabs?{notes:{tabs}}:{})}
/* 看懂各種備份檔：完整備份、舊版只有任務的備份、只有筆記的備份 */
function parseBackup(j){if(!j||typeof j!=='object')return null;let tasks=null,tabs=null;
  if(Array.isArray(j.tasks)){tasks=Object.assign({},j);delete tasks.notes;delete tasks.exportedAt;delete tasks.app}
  const nt=(j.notes&&j.notes.tabs)||j.tabs||(Array.isArray(j)?j:null);if(Array.isArray(nt)&&nt.length)tabs=nt;
  return tasks||tabs?{tasks,tabs,at:j.exportedAt||''}:null}
const readPrev=()=>{try{return JSON.parse(localStorage.getItem(KP))}catch(e){return null}};
function applyBackup(b){   // 還原前先把目前的資料留一份，之後可以按「復原」
  try{localStorage.setItem(KP,JSON.stringify({at:Date.now(),tasks:S,tabs:notesTabs()}))}catch(e){}
  const out=[];
  if(b.tasks){const dead0=S.dead||{};S=b.tasks;norm();S.dead=Object.assign({},S.dead||{});   // 還原不能把刪除紀錄一起換掉，不然別台裝置上已刪的任務會被帶回來
    Object.keys(dead0).forEach(id=>{if(!S.dead[id]||dead0[id]>S.dead[id])S.dead[id]=dead0[id]});
    S.tasks.forEach(t=>{if(S.dead[t.id])reid(t)});save();render();out.push('任務 '+S.tasks.length+' 件')}
  if(b.tabs&&typeof window.notesApplyTabs==='function'){window.notesApplyTabs(b.tabs);out.push('筆記 '+b.tabs.length+' 個標籤')}
  return '已還原：'+out.join('、')}
const ago=ts=>{if(!ts)return null;const n=Math.floor((Date.now()-ts)/864e5);return n<=0?'今天':n===1?'昨天':n+' 天前'};
const snapFmt=ts=>{const d=new Date(ts);return (d.getMonth()+1)+'/'+d.getDate()+' '+pad(d.getHours())+':'+pad(d.getMinutes())};
function backupPane(){
  const pv=readPrev(),sn=readSnaps();
  return `<div class="sh">匯出</div>
<div class="brow"><select id="td-bk" style="flex:1;min-width:0;padding:8px"><option value="full">任務＋筆記（完整備份）</option><option value="tasks">只有任務</option><option value="notesJson">筆記 JSON</option><option value="notesMd">筆記 MD</option><option value="notesTxt">筆記 TXT</option></select><button class="b dk" data-a="s-do" style="border-radius:10px;padding:0 18px">匯出</button></div>
<div class="sh">還原</div>
<label class="b q sbtn upl">選擇備份檔…<input type="file" id="td-imp" accept=".json,application/json"></label>
${sn.length?`<div class="brow" style="margin-top:8px"><select id="td-sp" style="flex:1;min-width:0;padding:8px">${sn.map((x,i)=>`<option value="${i}">${snapFmt(x.at)}（${x.n} 件）</option>`).join('')}</select><button class="b q" data-a="s-snap" style="border-radius:10px;padding:0 18px">還原</button></div>`:''}
${bkMsg?`<div class="bkmsg">${esc(bkMsg)}</div>`:''}
${bkMsg&&bkUndo&&pv?`<div class="brow" style="margin-top:8px"><button class="b q sbtn" data-a="s-undo">復原</button></div>`:''}`}
function openSet(){ovMode='set';const o=(k,min,max)=>`<input type="number" data-c="${k}" min="${min}" max="${max}" inputmode="numeric">`;
  const row=(t,d,c)=>`<div class="srow"><div class="sx"><div class="st">${t}</div>${d?`<div class="sd">${d}</div>`:''}</div><div class="sc">${c}</div></div>`;
  const TB=[['gen','⚙','一般'],['tok','🔑','通行碼'],['ntf','🔔','通知'],['acct','◉','帳號'],['exp','⇩','備份']];
  if(!TB.some(t=>t[0]===stab))stab=TB[0][0];
  const info=(window._fbAuthInfo&&window._fbAuthInfo())||{},email=info.email||(window._fbAuth&&window._fbAuth.currentUser&&window._fbAuth.currentUser.email)||'',
    hasG=(info.providers||[]).includes('google.com');
  const P={gen:row('快到期提醒','截止前幾天，列入「快到期」',o('soon',0,60)+'天')
    +row('久放任務優先','沒期限的任務放太久，會優先彈出',o('stale',1,365)+'天')
    +row('凌晨任務提前顯示','隔天凌晨（早於重置時間）的任務，提前幾小時出現在今天（0＝不提前）',o('early',0,12)+'小時')
    +row('順手做一件','每天最多彈出幾次',o('sugMax',0,20)+'次')
    +row('每日重置時間','過了這個時間才算新的一天',`<select data-c="reset">${Array.from({length:24},(_,i)=>`<option value="${i}">${pad(i)}:00</option>`).join('')}</select>`)
    +row('完成特效','勾掉任務時的動畫','<select data-c="fx"><option value="1">開啟</option><option value="0">關閉</option></select>'),
  tok:`<div class="sh">有效時間</div>
<div id="td-tkp" class="tkchips">${[[30,'30 分鐘'],[60,'1 小時'],[180,'3 小時'],[480,'8 小時']].map(([m,l])=>`<button class="b ${(window._getTokenMinutes?window._getTokenMinutes():30)===m?'dk':'q'}" data-a="s-tdur" data-m="${m}">${l}</button>`).join('')}</div>
<div class="sh">通行碼</div>
<div class="tkrow"><div id="td-tkcode" class="tkcode">——————</div><button class="b dk" data-a="s-tgen">產生</button></div>
<div class="meta" id="td-tkst" style="margin-top:8px;min-height:16px"></div>`,
  ntf:row('這支手機接收通知','',window._push&&window._push.on()?'<span class="okmark">✓ 已開啟</span><button class="b q" data-a="s-ntf-off" style="border-radius:8px;min-height:36px;padding:0 14px">關閉</button>':'<button class="b" data-a="s-ntf-on" style="border-radius:8px;min-height:36px;padding:0 14px">開啟</button>')
    +row('提前提醒','到期前幾分鐘通知（0＝準時）',o('remindMin',0,1440)+'分鐘')
    +row('新任務預設提醒','有時間的新任務','<select data-c="remindDef"><option value="1">要</option><option value="0">不要</option></select>')
    +`<button class="b q sbtn" data-a="s-ntf-test" style="margin-top:12px">測試通知</button>`,
  acct:(email?row('登入帳號',`<span style="word-break:break-all">${esc(email)}</span>`,''):'')
    +(hasG?row('Google 登入','已綁定，用 Google 登入會看到同一份資料','<span class="okmark">✓ 已綁定</span>')
          :row('Google 登入','綁定後，也能用 Google 登入並看到同一份資料','<button class="b q" data-a="s-link" style="border-radius:8px;min-height:36px;padding:0 14px">綁定</button>'))
    +`<button class="b dk sbtn" data-a="s-out" style="margin-top:14px">登出</button><div class="ver">版本 ${esc(window._BUILD||'—')}</div>`,
  exp:backupPane()};
  $('ov').innerHTML=`<div class="box sb p1" style="height:clamp(380px,60vh,540px);max-height:92vh;overflow:hidden"><div class="tabs">${TB.map(([k,i,l])=>`<button class="tb ${k===stab?'on':''}" data-a="s-tab" data-k="${k}"><i>${i}</i>${l}</button>`).join('')}</div><div class="pane" style="min-height:0"><div class="pc" style="min-height:0;overflow-y:auto">${P[stab]}</div><div class="foot"><button class="b" data-a="s-close">完成</button></div></div></div>`;
  $('ov').querySelectorAll('[data-c]').forEach(el=>{const k=el.dataset.c;el.value=S.cfg[k];el.onchange=()=>{const v=parseInt(el.value);if(v>=0){S.cfg[k]=v;S.cfgMod[k]=Date.now();save();render();}}});
  const im=$('imp');if(im)im.onchange=e=>{const f=e.target.files[0];e.target.value='';if(!f)return;
    f.text().then(txt=>{let j;try{j=JSON.parse(txt)}catch(x){}const b=parseBackup(j);
      if(!b){bkMsg='這個檔案看不出是備份檔（需要是從這裡下載的 .json）';return openSet()}
      const when=b.at&&!isNaN(new Date(b.at))?'（'+new Date(b.at).toLocaleDateString()+' 的備份）':'';
      const nt=notesTabs(),L=['還原「'+f.name+'」'+when+'？'];
      if(b.tasks)L.push('任務：目前 '+S.tasks.length+' 件 → 備份裡 '+b.tasks.tasks.length+' 件');
      if(b.tabs)L.push('筆記：目前 '+(nt?nt.length:0)+' 個標籤 → 備份裡 '+b.tabs.length+' 個標籤');
      L.push('這些會取代目前的資料。');
      ask(L.join('\n'),()=>{bkMsg=applyBackup(b);bkUndo=true;openSet()},openSet)})};
  if(typeof window._tokRestore==='function')window._tokRestore();
  $('ov').className='on'}
$('gear').onclick=openSet;
render();

/* ===== 與整個 app 的銜接 ===== */
const REF=()=>window._fbDoc(window._fbDb,'Aethelgard','todo');
/* 「待同步」判斷：本機最後修改時間 > 最後一次確認與雲端一致的時間。存在 localStorage，重開 App 也算得出來
   （Firestore 離線時只把寫入暫存在記憶體，關掉 App 就沒了，所以不能靠它） */
const KS=K+'_synced';
function markSynced(){try{localStorage.setItem(KS,String(S.updatedAt||0))}catch(e){}dirty=false;statusUpd()}
let lastPushJson='';   // 上次成功寫進雲端的內容：一樣就不重複寫（雲端寫入有免費額度）
/* 判斷「誰有新東西」不再拿兩台裝置的時鐘互相比大小（時鐘差幾分鐘就會誤判成「雲端比較舊」而把對方的修改蓋掉）：
   雲端版本只跟「這台上次看到／寫入的雲端版本」比有沒有變；本機有沒有改，只跟本機自己的時間比。 */
const KC=K+'_cloudv';
let memCV=Number(localStorage.getItem(KC))||0;   // 這個實例「自己的資料」是以哪一版雲端為基準：放記憶體，不看 localStorage（同台裝置開兩個分頁／PWA 時，另一個實例改了 localStorage，不能讓這個舊實例誤以為雲端沒變）
const getCV=()=>memCV,setCV=v=>{memCV=v;try{localStorage.setItem(KC,String(v))}catch(e){}};
function noteErr(where,e){lastErr=(e&&(e.code||e.message))||'unknown';console.warn('[todo '+where+']',e);if(Date.now()-errToastAt>60000){errToastAt=Date.now();try{toast('⚠ 雲端'+where+'失敗（'+lastErr+'），畫面可能是舊資料')}catch(_){}}statusUpd()}
let rLater=false;
function applyTok(){if(S.cfg&&S.cfg.tok&&typeof window._setTokenMinutes==='function')window._setTokenMinutes(S.cfg.tok)}
function remoteApplied(){   // 收到別台裝置的內容後：設定值、畫面都跟著更新
  applyTok();
  const a=document.activeElement,tag=a&&/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName),inOv=!!(a&&a.closest&&a.closest('#td-ov'));
  if(ovMode==='set'&&$('ov').className==='on'&&!(tag&&inOv))openSet();   // 設定視窗開著：重畫，新值才會顯示
  if(tag&&!inOv){rLater=true;return}   // 正在打字：先不重畫，放開輸入框再更新
  render()}
document.addEventListener('focusout',()=>{if(!rLater)return;setTimeout(()=>{const a=document.activeElement;if(!(a&&/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))){rLater=false;render()}},60)});
/* 拿雲端內容跟本機對一次。回傳 true＝本機還有東西要推上去 */
function reconcile(d){
  const cu=d.updatedAt||0,ls=Number(localStorage.getItem(KS))||0,cloudNew=cu!==getCV(),localNew=(S.updatedAt||0)>ls;
  if(!cloudNew){if(!localNew)markSynced();return localNew}
  takeSnap();
  if(!localNew){S=JSON.parse(d.json||'{}');norm();S.updatedAt=cu;setCV(cu);try{localStorage.setItem(K,JSON.stringify(S))}catch(e){}markSynced()}
  else{const R=JSON.parse(d.json||'{}'),nu=Math.max(Date.now(),(S.updatedAt||0)+1,(R.updatedAt||0)+1);   // 兩邊上次同步後都改過 → 合併，不整份覆蓋
    S=mergeS(S,R);norm();S.updatedAt=nu;setCV(cu);try{localStorage.setItem(K,JSON.stringify(S))}catch(e){}
    if(mergeS.conf)setTimeout(()=>toast('已合併 '+mergeS.conf+' 個兩台都改過的任務'),300)}
  rebuildSnap();remoteApplied();return localNew}
async function pushRaw(){const seq=saveSeq,js=JSON.stringify(S),u=S.updatedAt||Date.now();
  if(js===lastPushJson){if(seq===saveSeq)markSynced();return}
  await window._fbSetDoc(REF(),{json:js,updatedAt:u},{merge:true});lastPushJson=js;setCV(u);if(seq===saveSeq)markSynced()}
async function pushLegacy(){   // 推之前先看雲端有沒有別台裝置的新版本：有就先合併再推，不會整份蓋掉對方
  try{const snap=await window._fbGetDoc(REF());
    if(snap.exists()&&!reconcile(snap.data())){statusUpd();return}
    await pushRaw()}
  catch(e){console.warn('[todo push]',e)}
  statusUpd()}
async function pullLegacy(){
  if(!(window._fbIsOwner&&window._fbUid&&window._fbDb&&window._fbGetDoc))return false;
  try{const snap=await window._fbGetDoc(REF());
    if(snap.exists()){if(reconcile(snap.data()))await pushRaw()}
    else if((S.tasks&&S.tasks.length)||S.updatedAt)await pushRaw();
    else markSynced();
    cloudReady=true;lastPullAt=Date.now();statusUpd();return true}catch(e){console.warn('[todo pull]',e);return false}}
/* ── 交易式同步：「讀雲端 → 合併 → 寫回」在同一個 Firestore 交易裡完成 ──
   舊作法是 getDoc 之後再 setDoc，兩台裝置剛好同時寫就會互相覆蓋；交易在雲端被別台改過時會自動重跑 */
const hasTx=()=>typeof window._fbRunTransaction==='function'&&!!window._fbDb;
let txChain=Promise.resolve(),txBusy=false,lsnLate=false;
function pushTx(){const p=txChain.then(txRun);txChain=p.catch(()=>{});return p}   // 排隊一個一個跑，不會兩個交易互搶
async function txRun(){
  const seq0=saveSeq,ls=Number(localStorage.getItem(KS))||0;let r={};txBusy=true;
  try{
    await window._fbRunTransaction(window._fbDb,async tx=>{   // 交易函式可能被重跑：只算、不碰畫面和本機狀態
      r={};const ref=REF(),snap=await tx.get(ref),d=snap.exists()?snap.data():null;
      const cu=d?(d.updatedAt||0):0,cloudNew=!!d&&cu!==getCV(),localNew=(S.updatedAt||0)>ls;
      if(!d){   // 雲端還沒有這份文件：本機有東西才建立
        if((S.tasks&&S.tasks.length)||S.updatedAt){const u=S.updatedAt||Date.now(),js=JSON.stringify(S);tx.set(ref,{json:js,updatedAt:u},{merge:true});r={wrote:true,cv:u,js}}
        else r={idle:true};
        return}
      if(cloudNew){const R=JSON.parse(d.json||'{}');
        if(!localNew){r={X:R,cv:cu};return}   // 只有雲端有新東西：不用寫，拿來用
        const nu=Math.max(Date.now(),(S.updatedAt||0)+1,(R.updatedAt||0)+1),M=mergeS(S,R);M.updatedAt=nu;const js=JSON.stringify(M);
        tx.set(ref,{json:js,updatedAt:nu},{merge:true});r={X:M,wrote:true,cv:nu,js,conf:mergeS.conf};return}
      if(!localNew){r={idle:true};return}
      const u=S.updatedAt||Date.now(),js0=JSON.stringify(S);
      if(js0===lastPushJson){r={idle:true};return}
      /* 墓碑只增不減：就算「雲端沒變」，寫出去之前也先把雲端現有的墓碑併進來，並濾掉已被刪的任務 */
      const R0=JSON.parse(d.json||'{}'),dd=Object.assign({},R0.dead||{});Object.keys(S.dead||{}).forEach(k=>{dd[k]=Math.max(dd[k]||0,S.dead[k])});
      const keep=(S.tasks||[]).filter(t=>!dd[t.id]),W=Object.assign({},S,{dead:dd,tasks:keep}),js=JSON.stringify(W);
      tx.set(ref,{json:js,updatedAt:u},{merge:true});r={wrote:true,cv:u,js};if(keep.length!==(S.tasks||[]).length)r.X=W});
    const edited=saveSeq!==seq0;   // 交易進行中使用者又改了東西：套用雲端內容時要再合併一次，不能直接蓋掉
    if(r.X){takeSnap();
      if(edited){S=mergeS(S,r.X);norm();S.updatedAt=Math.max(Date.now(),S.updatedAt||0,r.X.updatedAt||0)+1}
      else{S=r.X;norm();S.updatedAt=r.cv}
      setCV(r.cv);try{localStorage.setItem(K,JSON.stringify(S))}catch(e){}
      rebuildSnap();remoteApplied();if(r.wrote)lastPushJson=r.js;
      if(r.conf)setTimeout(()=>toast('已合併 '+r.conf+' 個兩台都改過的任務'),300);
      if(edited){dirty=true;statusUpd();clearTimeout(pushT);pushT=setTimeout(push,1500)}else markSynced()}
    else if(r.wrote){setCV(r.cv);lastPushJson=r.js;if(!edited)markSynced()}
    else if(r.idle&&!edited)markSynced();
  }finally{txBusy=false;if(lsnLate){lsnLate=false;setTimeout(()=>{if(!txBusy&&hasTx())pushTx().catch(()=>{})},300)}}}
async function push(){   // 先合併再推；有交易就走交易，沒有（舊版 firebase-init.js 還在快取）才退回舊作法
  if(!hasTx())return pushLegacy();
  try{if(navigator.onLine!==false){await pushTx();lastErr=''}}catch(e){noteErr('寫入',e)}
  statusUpd()}
async function pull(){
  if(!hasTx())return pullLegacy();
  if(!(window._fbIsOwner&&window._fbUid))return false;
  try{await pushTx();cloudReady=true;lastErr='';lastPullAt=Date.now();statusUpd();return true}catch(e){noteErr('讀取',e);return false}}
/* 即時監聽：別台裝置一推上雲端，這台馬上跟著更新（不用等切回前景或重新整理） */
let unsubTodo=null;
function listen(){
  if(unsubTodo||!(window._fbIsOwner&&window._fbUid&&window._fbDb&&window._fbOnSnapshot))return;
  unsubTodo=window._fbOnSnapshot(REF(),snap=>{
    if(!cloudReady||!snap.exists()||snap.metadata.hasPendingWrites||snap.metadata.fromCache)return;   // 自己剛寫的／還沒到伺服器的不理
    if(txBusy){lsnLate=true;return}   // 交易進行中：交易自己會讀最新的，結束後再補看一次
    const d=snap.data();if((d.updatedAt||0)===getCV())return;   // 已經對過了
    lastPullAt=Date.now();
    if(reconcile(d)){dirty=true;statusUpd();clearTimeout(pushT);pushT=setTimeout(push,1500)}},
    e=>{console.warn('[todo listen]',e);unsubTodo=null;setTimeout(listen,15000)})}
/* 立刻同步一次（連上網、切回前景、點狀態點時用）；剛恢復連線時 Firestore 可能還沒接上，失敗就稍後再試 */
let lastPullAt=0;   // 上次成功跟雲端對過的時間
let syncAt=0;   // 同步鎖：離線時 Firestore 的寫入會一直「等待中」不回應，所以鎖要有逾時，不能永遠卡住
async function syncNow(tries){if(syncAt&&Date.now()-syncAt<15000)return false;
  if(!(window._fbIsOwner&&window._fbUid&&window._fbDb&&window._fbGetDoc))return false;
  syncAt=Date.now();clearTimeout(pushT);let ok=false;
  try{ok=await Promise.race([pull(),new Promise(r=>setTimeout(()=>r(false),15000))])}finally{syncAt=0}
  if(!ok&&(tries||0)<3&&navigator.onLine!==false)setTimeout(()=>syncNow((tries||0)+1),3000);
  if(ok){try{if(typeof _pushNotesEmergency==='function')_pushNotesEmergency('同步')}catch(e){}}
  statusUpd();return ok}
window._todoSyncNow=syncNow;window._todoToast=toast;window._todoState=()=>S;

/* ===== 同步狀態點（頂列）：已同步 / 待同步 / 離線 / 連線中 ===== */
function stateNow(){
  const nd=(typeof _notesDirty!=='undefined'&&_notesDirty)||(typeof window._notesPendingGet==='function'&&window._notesPendingGet()),pend=dirty||nd;
  if(navigator.onLine===false)return[pend?'off pend':'off','離線'];
  if(!(window._fbIsOwner&&window._fbUid)&&(cloudReady||window._fbUid))return['lock','無同步權限'];   // 通行碼過期／未登入：syncNow 不會動，燈不能再顯示成綠色   // 離線且有待同步：同樣顯示「離線」，圓點改橘色
  if(lastErr)return['lock','同步失敗：'+lastErr];
  if(pend)return['pend','待同步'];
  if(!cloudReady)return[lastErr?'lock':'wait',lastErr?'未連上雲端：'+lastErr:'連線中'];
  return['ok','']}
function statusUpd(){const el=document.getElementById('td-sync');if(!el)return;
  const [c,t]=stateNow();el.className='syn '+c;el.querySelector('span').textContent=t;
  el.setAttribute('aria-label','同步狀態：'+(t||'已同步'))}
const SYNMSG={lock:'目前沒有同步權限（未登入或通行碼已過期），修改只存在這台，請重新登入',ok:'已同步到雲端',pend:'有修改還沒同步，連上網就會送出',off:'目前離線，修改都先存在手機，連上網會自動同步（橘點＝有修改還沒送出）',wait:'正在連線雲端…'};
function syncClick(){const c=stateNow()[0].split(' ')[0];toast(SYNMSG[c]);if(navigator.onLine===false)return;
  syncNow().then(async ok=>{if(!ok||!window._fbGetDoc)return;   // 同步完再讀一次雲端，數量對不上就明講，不再假裝已同步
    try{const sn=await window._fbGetDoc(REF());if(!sn.exists())return;const R=JSON.parse(sn.data().json||'{}'),a=(S.tasks||[]).length,b=(R.tasks||[]).length;
      toast(a===b?'已核對：本機與雲端都是 '+a+' 件任務':'⚠ 本機 '+a+' 件、雲端 '+b+' 件，還沒對上，請再按一次')}catch(e){}})}
addEventListener('online',()=>{statusUpd();if(dirty||Date.now()-lastPullAt>2*6e4)syncNow()});   // 恢復連線：有東西要送、或超過 2 分鐘沒對過才連雲端
addEventListener('offline',statusUpd);
setInterval(statusUpd,1500);
setInterval(()=>{if(view!=='today'||document.hidden||detId||document.getElementById('td-wp')||document.getElementById('td-sp'))return;   // 每分鐘看一次：凌晨任務該出現／倒數文字要更新時才重畫（不碰雲端）
  const a=document.activeElement;if(a&&/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))return;
  if(earlySigOf(earlyItems(S.tasks.filter(t=>!t.done)))!==earlySig)render()},60000);

function startCloud(){
  /* 常駐監看登入狀態：訪客通行證到期→重新輸入通行碼（同一頁面）後，要重新對雲端＋重掛監聽。
     原本只在第一次登入時跑一次，之後 B 重新登入就不會再讀雲端，畫面停在舊資料。 */
  let armedKey='';
  const dropListener=()=>{if(unsubTodo){try{unsubTodo()}catch(_){}unsubTodo=null}};
  setInterval(()=>{
    const ok=!!(window._fbIsOwner&&window._fbUid&&window._fbGetDoc&&!window._fbGuestAccessPending);
    if(!ok){if(armedKey){armedKey='';dropListener()}return}
    const key=(window._fbAuthUid||'')+'|'+window._fbUid;
    if(key===armedKey)return;
    armedKey=key;dropListener();pullTries=0;
    const go=async()=>{if(armedKey!==key)return;if(await pull()){applyTok();listen();setTimeout(suggest,1500)}else setTimeout(go,Math.min(8000*(++pullTries),60000))};go()},800);   // 讀不到雲端就一直重試（最長間隔 60 秒），不再 6 次後放棄；cloudReady 沒成立前 save() 不會推雲端
  document.addEventListener('visibilitychange',()=>{   // 切回前景：有東西要送、或超過 10 分鐘沒對過才讀雲端（不再每次切回來都讀一次）
    if(document.hidden){if(dirty&&cloudReady){clearTimeout(pushT);(hasTx()?pushTx():pushRaw()).catch(e=>console.warn('[todo push]',e))}return}   // 離開前把還沒送的先送出（debounce 拉長後的保險）
    if(dirty||Date.now()-lastPullAt>15*1e3)syncNow()})}
const OLD=['tree','tasks','sandbox','wishzone','stats'];
let cur='today';
function markTabs(c){cur=c;document.querySelectorAll('#td-topbar [data-v]').forEach(b=>b.classList.toggle('on',b.dataset.v===c))}
function go(v){closePop('ok');closeDet(true);if(v==='notes'){if(typeof window.showPage==='function')window.showPage('notes');markTabs('notes');return}
  view=v;render();if(typeof window.showPage==='function')window.showPage('todo');markTabs(v)}
window.todoGo=go;
function wrapShowPage(){const sp=window.showPage;if(typeof sp!=='function'||sp._td)return;
  window.showPage=function(id,skip){if(OLD.includes(id))id='todo';const r=sp.call(this,id,skip);markTabs(id==='notes'?'notes':view);return r};window.showPage._td=1}
function setTop(){const b=document.getElementById('td-topbar');if(b)document.documentElement.style.setProperty('--tdtop',b.offsetHeight+'px')}
function boot(){subMigrate();wrapShowPage();rebuildSnap();applyTok();
  try{dirty=(S.updatedAt||0)>(Number(localStorage.getItem(KS))||0)}catch(e){}statusUpd();
  setTop();addEventListener('resize',setTop);go('today');startCloud()}

boot();
})();
