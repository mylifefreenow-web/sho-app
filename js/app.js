const SWIPE_W=164;

"use strict";
/* 買い物メモ v1.9.18: 利用期間の管理を追加。期間終了時も記録データは削除・初期化しない。
   v1.9.12: LINE風の左スワイプ操作を品目行と購入履歴に追加（灰色と赤の大きなボタン。品目は詳細/削除、履歴は再追加/削除。削除は確認付きのまま）。静的検査1件追加で件数基準30→31、基準指紋は不変。実機の感触は未確認
   v1.9.7 — 単一ファイル / データはlocalStorageに保存。
   v1.9.7: 想定指紋をMY LIFE現行の73c62b80-278へ追随（旧0a640bae-278）。埋め込みの共通基準もMY LIFE現行値へ更新し、件数・Lint基準は買い物メモ固有のまま。基準を緩める変更ではない。
   v1.9.6: ヘッダー整理（日付を削除し版は短く表示、更新/設定/監査を1つのスリムなカプセルに）。
   v1.9.4: 3アプリ共通スタイルへ統一（配色表記・ヘッダー縦伸び防止・更新表示文言・監査の進み具合バー・共通スタイル判定追加）。
   v1.9.3: iPhone純正UI化（薄グレー背景・白カード・枠線なし・青は文字色・緑はトグルのみ・赤は削除/警告のみ）。
   夜モードで白文字が乗る塗り色は濃い塗り専用色のまま、コントラスト4.5以上を維持。
   MY LIFEと同じオリジンで開くと、MY LIFEの残高を読み、家計簿へ直接送る。
   読めない場合は保留キューに保存し、画面でその旨を表示する。 */
const APP_VERSION="v1.9.18";
function shortVersion(){const p=APP_VERSION.replace(/^v/,"").split(".");return "v"+p.slice(-2).join(".")}
let __auditRunning=false,__auditLastText="",__auditSuppressed=0;
const KEY="shopping-memo-v1";
const QUEUE_KEY="shopping-memo-v1-mylife-queue";
const MYLIFE_KEY="mylife-rebuild-v1";
const MYLIFE_LAST_SAVED_KEY=MYLIFE_KEY+"-last-saved-at";
const CATS=[
 {id:"food",label:"食品",mylifeCat:"食費",desc:"食べ物・飲み物・調味料"},
 {id:"daily",label:"日用品",mylifeCat:"雑費",desc:"使うと減って、なくなったら買い替えるもの。洗剤・歯磨き粉・ラップ・ゴミ袋・シャンプー・ティッシュなど"},
 {id:"zakka",label:"雑貨",mylifeCat:"雑費",desc:"残って使う道具や小物。文房具・収納・キッチン用品・掃除道具・100均の小物など"},
 {id:"tobacco",label:"タバコ",mylifeCat:"タバコ",desc:"おまけ。コンビニで現金かPayPay、多くても1〜2個"}
];
const PAYMENTS=[{id:"cash",label:"現金"},{id:"paypay",label:"PayPay"},{id:"gyomu",label:"業務スーパー"},{id:"ecos",label:"エコス"}];
const STORES=["コンビニ","業務スーパー","エコス","Amazon","100均","ドラッグストア","その他"];
const $=id=>document.getElementById(id);
const esc=s=>String(s??"").replace(/[&<>\"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,9);
const fmt=n=>Math.round(Number(n)||0).toLocaleString("ja-JP");
const yen=n=>fmt(n)+"円";
function dstr(d){return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0")}
const todayStr=()=>dstr(new Date());
function isValidDate(v){
 if(typeof v!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(v))return false;
 const[y,m,d]=v.split("-").map(Number);const dt=new Date(y,m-1,d);
 return dt.getFullYear()===y&&dt.getMonth()===m-1&&dt.getDate()===d;
}
function parsePrice(v){
 const t=String(v??"").replace(/[,，\s　円]/g,"");
 if(t==="")return null;
 if(!/^\d+$/.test(t))return NaN;
 return Number(t);
}
function fmtPriceInput(el){
 const raw=String(el.value).replace(/[^\d]/g,"").replace(/^0+(?=\d)/,"");
 el.value=raw===""?"":Number(raw).toLocaleString("ja-JP");
 return raw===""?null:Number(raw);
}
const catOf=id=>CATS.find(c=>c.id===id)||CATS[0];
const allStoresOf=s=>[...STORES.slice(0,-1),...(s.customStores||[]),"その他"];
const allStores=()=>allStoresOf(state);
const payLabel=id=>(PAYMENTS.find(p=>p.id===id)||{}).label||id;

/* ---------- 状態 ---------- */
function seedState(){return{
 version:1,items:[],history:[],
 payment:"cash",store:"コンビニ",date:todayStr(),
 budgetFood:0,manualBalances:{cash:"",paypay:"",gyomu:"",ecos:""},
 pendingBatch:null,customStores:[],mylifeLink:true
}}
function normalizeState(d){
 try{d=JSON.parse(JSON.stringify(d).replace(/百均/g,"100均"))}catch(e){}
 const s=seedState();
 if(!d||typeof d!=="object"||Array.isArray(d))return s;
 if(Array.isArray(d.items))s.items=d.items.filter(x=>x&&typeof x==="object"&&CATS.some(c=>c.id===x.cat)&&typeof x.name==="string"&&x.name.trim())
  .map(x=>({id:String(x.id||uid()),cat:x.cat,name:x.name,
   price:(x.price===null||x.price===undefined||x.price==="")?null:Math.max(0,Math.round(Number(x.price))||0),
   qty:Math.min(99,Math.max(1,Math.round(Number(x.qty))||1)),checked:!!x.checked,sentHist:!!x.sentHist,sentLedger:!!x.sentLedger,balDeducted:!!x.balDeducted}));
 if(Array.isArray(d.history))s.history=d.history.filter(x=>x&&typeof x==="object"&&CATS.some(c=>c.id===x.cat)&&typeof x.name==="string"&&isValidDate(x.date))
  .map(x=>({id:String(x.id||uid()),batchId:String(x.batchId||""),cat:x.cat,name:x.name,
   qty:Math.min(99,Math.max(1,Math.round(Number(x.qty))||1)),
   unitPrice:Math.max(0,Math.round(Number(x.unitPrice))||0),
   amount:Math.max(0,Math.round(Number(x.amount))||0),
   date:x.date,store:String(x.store||""),payment:String(x.payment||"cash")}));
 if(PAYMENTS.some(p=>p.id===d.payment))s.payment=d.payment;
 if(Array.isArray(d.customStores))s.customStores=[...new Set(d.customStores.filter(x=>typeof x==="string"&&x.trim()&&!STORES.includes(x.trim())).map(x=>x.trim()))];
 if(allStoresOf(s).includes(d.store))s.store=d.store;
 /* 購入日は開いた日がデフォルト。前回と違う日なら当日に戻す */
 s.date=(isValidDate(d.date)&&d.date===todayStr())?d.date:todayStr();
 s.budgetFood=Math.max(0,Math.round(Number(d.budgetFood))||0);
 if(d.manualBalances&&typeof d.manualBalances==="object")
  for(const p of PAYMENTS)s.manualBalances[p.id]=String(d.manualBalances[p.id]??"");
 s.mylifeLink=d.mylifeLink!==false;
 if(d.pendingBatch&&typeof d.pendingBatch==="object"&&typeof d.pendingBatch.batchId==="string"
   &&Array.isArray(d.pendingBatch.itemIds))s.pendingBatch=d.pendingBatch;
 return s;
}
let state=seedState();
let lastPersistedText=null;
try{
 const raw=localStorage.getItem(KEY);
 if(raw){state=normalizeState(JSON.parse(raw));lastPersistedText=raw}
}catch(e){state=seedState()}
const ui={view:"list",cat:"food",editMode:false,editingId:null,detailId:null,
 histQ:"",histPeriod:"all",histStore:"",histSort:"date",histEdit:false,histChecked:{},sending:false,suppressBlankUntil:0};
let toastTimer=null,centerPopTimer=null;
/* 設定などの完了は、画面中央付近に大きく出す（キーボードに隠れない位置） */
function centerPopup(msg,isErr){
 if(__auditRunning){__auditSuppressed++;return}
 const el=$("centerpop");if(!el){toast(msg,isErr);return}
 try{if(document.activeElement&&document.activeElement.blur)document.activeElement.blur()}catch(e){}
 el.innerHTML='<div class="centerpopmsg'+(isErr?" err":"")+'" role="status" onclick="closeCenterPopup()">'
  +'<span class="popicon">'+(isErr?"！":"✓")+"</span>"+esc(msg)+"</div>";
 if(centerPopTimer)clearTimeout(centerPopTimer);
 centerPopTimer=setTimeout(closeCenterPopup,isErr?4600:2400);
}
function closeCenterPopup(){
 const el=$("centerpop");if(el)el.innerHTML="";
 if(centerPopTimer){clearTimeout(centerPopTimer);centerPopTimer=null}
}
function toast(msg,isErr){
 if(__auditRunning){__auditSuppressed++;return}
 const el=$("toast");if(!el)return;
 el.innerHTML='<div class="toastmsg'+(isErr?" err":"")+'">'+esc(msg)+"</div>";
 if(toastTimer)clearTimeout(toastTimer);
 toastTimer=setTimeout(()=>{el.innerHTML=""},isErr?3000:1000);
}
function persist(){
 try{
  const text=JSON.stringify(state);
  localStorage.setItem(KEY,text);
  if(localStorage.getItem(KEY)!==text)throw new Error("保存内容を確認できませんでした");
  lastPersistedText=text;return true;
 }catch(e){return false}
}
/* 変更を保存し、失敗したら画面とデータを一緒に巻き戻す */
function commit(mutator,opts){
 opts=opts||{};
 const backup=JSON.stringify(state);
 mutator(state);
 if(!persist()){
  state=normalizeState(JSON.parse(backup));
  if(!opts.quiet)toast("保存できなかったため、今の変更は取り消しました",true);
  render();return false;
 }
 if(opts.render!==false)render();
 return true;
}
function snapshotState(){return JSON.stringify(state)}
function persistOrRollback(backup){
 if(persist())return true;
 state=normalizeState(JSON.parse(backup));
 toast("保存できなかったため、今の変更は取り消しました",true);
 render();return false;
}
/* ---------- 集計 ---------- */
const itemAmount=i=>(i.price==null?0:i.price)*(i.qty||1);
function totals(){
 let checked=0,all=0,checkedCount=0;
 for(const i of state.items){all+=itemAmount(i);if(i.checked){checked+=itemAmount(i);checkedCount++}}
 return{checked,all,checkedCount};
}
function checkedItems(){return state.items.filter(i=>i.checked&&!i.sentLedger)}
function histSendItems(){return state.items.filter(i=>i.checked&&!i.sentHist&&i.name.trim())}
function foodBudgetUsed(){
 const ym=todayStr().slice(0,7);
 return state.history.filter(h=>h.cat==="food"&&h.date.slice(0,7)===ym)
  .reduce((s,h)=>s+h.amount,0);
}
function purchaseCount(cat,name){
 return state.history.filter(h=>h.cat===cat&&h.name===name).length;
}
/* ---------- MY LIFE 読み取り ---------- */
function readMyLife(){
 let raw=null;
 try{raw=localStorage.getItem(MYLIFE_KEY)}catch(e){return{status:"broken"}}
 if(!raw)return{status:"absent"};
 let d=null;
 try{d=JSON.parse(raw)}catch(e){return{status:"broken"}}
 if(!d||typeof d!=="object"||!Array.isArray(d.accounts)||!Array.isArray(d.transactions)
   ||!Array.isArray(d.expenseCats))return{status:"broken"};
 return{status:"ok",data:d,raw};
}
function myLifeBalance(d,accountId){
 const acc=d.accounts.find(a=>a&&a.id===accountId);
 let bal=acc?(Number(acc.initial)||0):0;
 for(const t of d.transactions){
  if(!t||t.deletedAt)continue;
  const amt=Number(t.amount)||0;
  if(t.type==="income"&&t.accountId===accountId)bal+=amt;
  else if(t.type==="expense"&&t.accountId===accountId)bal-=amt;
  else if(t.type==="transfer"){
   if(t.accountId===accountId)bal-=amt;
   if(t.toAccountId===accountId)bal+=amt;
  }
 }
 return bal;
}

/* ---------- GitHub連携（my-data） ---------- */
const LINK_KEY="shopping-memo-link-key";
const LINK_BAL_KEY="shopping-memo-link-balances";
const LINK_REPO="mylifefreenow-web/my-data";
function linkKey(){try{return (localStorage.getItem(LINK_KEY)||"").trim()}catch(e){return""}}
/* 利用期間の管理。期間終了時も記録データは削除・初期化しない。
   例外は、接続確認が取れた連携の鍵を持つ端末だけ。 */
const TRIAL_LOCK_DAYS=7;
const TRIAL_LOCK_KEY=KEY+"-trial-lock";
const LINK_VERIFIED_KEY=KEY+"-link-key-verified";
function linkKeyDigest(v){
 const s=String(v||"");let h1=0x811c9dc5,h2=0x01000193;
 for(let i=0;i<s.length;i++){const ch=s.charCodeAt(i);h1=Math.imul(h1^ch,0x01000193)>>>0;h2=Math.imul(h2+ch,0x85ebca6b)>>>0}
 return ("00000000"+h1.toString(16)).slice(-8)+("00000000"+h2.toString(16)).slice(-8)+":"+s.length;
}
function linkVerifiedRecord(){
 try{const o=JSON.parse(localStorage.getItem(LINK_VERIFIED_KEY)||"null");return o&&typeof o==="object"?o:null}catch(e){return null}
}
function markLinkKeyVerified(){
 const key=linkKey();if(!key)return false;
 try{localStorage.setItem(LINK_VERIFIED_KEY,JSON.stringify({schema:1,digest:linkKeyDigest(key),verifiedAt:Date.now()}));return true}catch(e){return false}
}
function clearLinkKeyVerified(){
 try{localStorage.setItem(LINK_VERIFIED_KEY,JSON.stringify({schema:1,digest:"",verifiedAt:0}))}catch(e){}
}
function trialOwnerDevice(){
 const key=linkKey();if(!key)return false;
 const rec=linkVerifiedRecord();
 return !!(rec&&rec.digest&&rec.digest===linkKeyDigest(key));
}
function trialLockState(nowMs){
 const now=Number.isFinite(Number(nowMs))?Number(nowMs):Date.now();
 let rec=null;try{rec=JSON.parse(localStorage.getItem(TRIAL_LOCK_KEY)||"null")}catch(e){}
 let first=rec&&Number(rec.firstSeenAt),last=rec&&Number(rec.lastSeenAt);
 if(!Number.isFinite(first)||first<=0){first=now;last=now}
 if(!Number.isFinite(last)||last<first)last=first;
 const effective=Math.max(now,last);
 const expires=first+TRIAL_LOCK_DAYS*24*60*60*1000;
 if(!rec||rec.firstSeenAt!==first||effective-last>=60000){
  try{localStorage.setItem(TRIAL_LOCK_KEY,JSON.stringify({schema:1,firstSeenAt:first,lastSeenAt:effective}))}catch(e){}
 }
 const owner=trialOwnerDevice();
 return{owner,firstSeenAt:first,lastSeenAt:effective,expiresAt:expires,remainingMs:Math.max(0,expires-effective),locked:!owner&&effective>=expires};
}
function trialLockDateLabel(ms){
 const d=new Date(ms);return d.getFullYear()+"年"+(d.getMonth()+1)+"月"+d.getDate()+"日 "+String(d.getHours()).padStart(2,"0")+":"+String(d.getMinutes()).padStart(2,"0");
}
function trialLockHTML(st){
 st=st||trialLockState();
 return '<div class="card triallock"><h1>利用期限が終了しました</h1>'
  +'<p class="muted">この端末では利用期間が終了したため、買い物メモを開けません。期限は'+esc(trialLockDateLabel(st.expiresAt))+'でした。</p>'
  +'<p class="muted">記録データは削除していません。</p>'
  +'<div class="field"><span class="lab">連携の鍵</span>'
  +'<input type="password" id="trial-linkkey" autocomplete="off" placeholder="鍵を貼り付け"></div>'
  +'<div class="btnrow"><button type="button" class="btn primary" onclick="trialSaveOwnerKey()">確認して開く</button>'
  +'<button type="button" class="btn" onclick="render()">再確認</button></div></div>';
}
async function verifyLinkKeyConnection(){
 const key=linkKey();if(!key)return false;
 try{
  const r=await fetch("https://api.github.com/repos/"+LINK_REPO,{method:"GET",
   headers:{Authorization:"Bearer "+key,Accept:"application/vnd.github+json","X-GitHub-Api-Version":"2022-11-28"},cache:"no-store"});
  if(!r||!r.ok)return false;
  const j=await r.json().catch(()=>null);
  if(!j||j.full_name!==LINK_REPO)return false;
  return markLinkKeyVerified();
 }catch(e){return false}
}
async function trialSaveOwnerKey(){
 const el=$("trial-linkkey");const v=el?el.value.trim():"";
 if(v){
  try{localStorage.setItem(LINK_KEY,v)}catch(e){centerPopup("鍵を保存できませんでした",true);return}
  clearLinkKeyVerified();
 }else if(!linkKey()){centerPopup("連携の鍵を入れてね",true);return}
 const ok=await verifyLinkKeyConnection();
 centerPopup(ok?"確認できました":"確認できませんでした",!ok);
 render();
 return ok;
}
let __trialVerifyStarted=false;
function maybeVerifyOwnerKey(){
 if(__trialVerifyStarted||!linkKey()||trialOwnerDevice())return;
 __trialVerifyStarted=true;
 verifyLinkKeyConnection().then(ok=>{if(ok)render()}).catch(()=>{});
}
function b64enc(text){const bytes=new TextEncoder().encode(text);let bin="";bytes.forEach(b=>bin+=String.fromCharCode(b));return btoa(bin)}
function b64dec(b64){const bin=atob(String(b64||"").replace(/\s/g,""));const bytes=Uint8Array.from(bin,c=>c.charCodeAt(0));return new TextDecoder().decode(bytes)}
async function ghReq(path,opt){
 const key=linkKey();if(!key)throw new Error("連携の鍵が入っていません");
 const r=await fetch("https://api.github.com/repos/"+LINK_REPO+"/contents/"+path,Object.assign({
  headers:{Authorization:"Bearer "+key,Accept:"application/vnd.github+json","X-GitHub-Api-Version":"2022-11-28"},
  cache:"no-store"},opt||{}));
 return r;
}
async function ghGetJSON(path){
 const r=await ghReq(path);
 if(r.status===404)return{data:null,sha:null};
 if(!r.ok)throw new Error("GitHubに接続できません（"+r.status+"）");
 const j=await r.json();
 return{data:JSON.parse(b64dec(j.content)),sha:j.sha};
}
async function ghPutJSON(path,data,sha,message){
 const body={message:message,content:b64enc(JSON.stringify(data,null,1))};
 if(sha)body.sha=sha;
 const r=await ghReq(path,{method:"PUT",headers:{Authorization:"Bearer "+linkKey(),Accept:"application/vnd.github+json","Content-Type":"application/json"},body:JSON.stringify(body)});
 if(!r.ok)throw new Error("GitHubへ保存できません（"+r.status+"）");
 return r.json();
}
function cachedLinkBalances(){
 try{const o=JSON.parse(localStorage.getItem(LINK_BAL_KEY)||"null");
  return o&&o.balances&&typeof o.balances==="object"?o:null}catch(e){return null}
}
let linkBalFetching=false;
async function fetchLinkBalances(){
 if(!state.mylifeLink||!linkKey()||linkBalFetching)return;
 linkBalFetching=true;
 try{
  const r=await ghGetJSON("link/balances.json");
  if(r.data&&r.data.balances){
   localStorage.setItem(LINK_BAL_KEY,JSON.stringify(r.data));
   render();
  }
 }catch(e){}finally{linkBalFetching=false}
}
async function saveLinkKey(){
 const el=$("set-linkkey");if(!el)return;
 const v=el.value.trim();
 const prev=linkKey();
 try{
  if(v)localStorage.setItem(LINK_KEY,v);else localStorage.removeItem(LINK_KEY);
 }catch(e){centerPopup("鍵を保存できませんでした",true);return}
 if(v!==prev)clearLinkKeyVerified();
 centerPopup(v?"連携の鍵を保存しました":"連携の鍵を消しました");
 if(v){await testLink();fetchLinkBalances()}
 render();
}
async function testLink(){
 if(!linkKey()){centerPopup("先に連携の鍵を入れてね",true);return false}
 const ok=await verifyLinkKeyConnection();
 centerPopup(ok?"GitHubとつながっています":"つながりません\n鍵を確認してね",!ok);
 return ok;
}
function balancesView(){
 const ml=state.mylifeLink?readMyLife():{status:"off",data:null};
 const gh=state.mylifeLink&&linkKey()?cachedLinkBalances():null;
 const out={status:gh?"github":ml.status,values:{}};
 for(const p of PAYMENTS){
  const m=parsePrice(state.manualBalances[p.id]);
  if(gh&&typeof gh.balances[p.id]==="number")out.values[p.id]={amount:gh.balances[p.id],source:"github"};
  else if(m!=null&&!Number.isNaN(m))out.values[p.id]={amount:m,source:"manual"};
  else if(ml.status==="ok"&&ml.data.accounts.some(a=>a&&a.id===p.id))
   out.values[p.id]={amount:myLifeBalance(ml.data,p.id),source:"mylife"};
  else out.values[p.id]={amount:null,source:"none"};
 }
 return out;
}
/* ---------- 保留キュー ---------- */
function readQueue(){
 try{const a=JSON.parse(localStorage.getItem(QUEUE_KEY)||"[]");return Array.isArray(a)?a:[]}
 catch(e){return[]}
}
function writeQueue(list){
 const text=JSON.stringify(list);
 localStorage.setItem(QUEUE_KEY,text);
 if(localStorage.getItem(QUEUE_KEY)!==text)throw new Error("保留の保存を確認できませんでした");
}
/* ---------- 送信計画 ---------- */
function validateSend(itemsOpt){
 const items=itemsOpt||checkedItems();
 if(!items.length)return{error:"チェックした品がありません。買った品にチェックを入れてね"};
 const noName=items.filter(i=>!i.name.trim());
 if(noName.length)return{error:"商品名が空の項目があります。商品名を入れるか、チェックを外してね"};
 const noPrice=items.filter(i=>i.price==null||!(i.price>0));
 if(noPrice.length)return{error:"値段が入っていない品があります："+noPrice.map(i=>i.name).join("、")+"\n値段を入れてね"};
 if(!isValidDate(state.date))return{error:"購入日が正しくありません。日付を選び直してね"};
 if(!PAYMENTS.some(p=>p.id===state.payment))return{error:"支払い方法を選んでね"};
 if(!state.store)return{error:"買う場所を選んでね"};
 return{items};
}
function buildPlan(items,batchId){
 const groups={};
 for(const i of items){
  const catName=catOf(i.cat).mylifeCat;
  (groups[catName]=groups[catName]||[]).push(i);
 }
 const recs=[];
 for(const catName of Object.keys(groups)){
  const list=groups[catName];
  const amount=list.reduce((s,i)=>s+itemAmount(i),0);
  const names=list.map(i=>i.name+(i.qty>1?"×"+i.qty:"")).join("、");
  recs.push({catName,amount,memo:(state.store+" "+names).trim()});
 }
 return{batchId,date:state.date,store:state.store,payment:state.payment,
  recs,total:recs.reduce((s,r)=>s+r.amount,0),
  items:items.map(i=>({id:i.id,cat:i.cat,name:i.name,qty:i.qty,unitPrice:i.price,amount:itemAmount(i)}))};
}
/* MY LIFE本体のsave()と同じ形で書く:
   localStorageへ書き、読み戻して確認し、IndexedDBへも二重保存する。
   ただしIndexedDBがまだ無い場合は作らない（空のDBを作ると
   MY LIFE側の写真保存が壊れるため）。その場合はMY LIFEの次回保存で同期される。 */
async function dualSaveMyLifeIDB(text){
 try{
  if(!window.indexedDB||typeof indexedDB.databases!=="function")return false;
  const dbs=await indexedDB.databases();
  if(!dbs.some(d=>d&&d.name==="mylife-photos"))return false;
  const db=await new Promise((res,rej)=>{
   const r=indexedDB.open("mylife-photos",1);
   r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error);
  });
  try{
   if(!db.objectStoreNames.contains("photos"))return false;
   const all=await new Promise((res,rej)=>{
    const out={};const cur=db.transaction("photos").objectStore("photos").openCursor();
    cur.onsuccess=()=>{const c=cur.result;if(c){out[c.key]=c.value;c.continue()}else res(out)};
    cur.onerror=()=>rej(cur.error);
   });
   const prevSeq=(all["__data_meta__"]&&all["__data_meta__"].seq)||0;
   const seq=Math.max(prevSeq+1,Date.now());
   const put=(k,v)=>new Promise((res,rej)=>{
    const tx=db.transaction("photos","readwrite");
    tx.objectStore("photos").put(v,k);
    tx.oncomplete=()=>res(true);tx.onerror=()=>rej(tx.error);
   });
   await put("__data__",text);
   await put("__data_meta__",{seq:seq,updatedAt:new Date().toISOString(),version:"shopping-memo "+APP_VERSION});
   return true;
  }finally{try{db.close()}catch(e){}}
 }catch(e){return false}
}
/* 計画をMY LIFEへ書く。戻り値: {ok} / {queued} / {error} */
async function writePlanToMyLife(plan){
 if(linkKey()){
  try{
   const cur=await ghGetJSON("link/queue.json");
   const list=Array.isArray(cur.data)?cur.data:[];
   if(list.some(x=>x&&x.batchId===plan.batchId))return{ok:true,already:true};
   list.push(Object.assign({},plan,{queuedAt:new Date().toISOString(),from:"shopping-memo"}));
   await ghPutJSON("link/queue.json",list,cur.sha,"買い物メモから送信 "+plan.batchId);
   return{ok:true,via:"github"};
  }catch(e){
   return{error:"GitHubへ送れませんでした。\n"+(e&&e.message?e.message:"通信を確認してね")+"\nもう一度送ってね"};
  }
 }
 const ml=readMyLife();
 if(ml.status!=="ok")return{queued:true,reason:ml.status};
 const d=ml.data;
 if(d.transactions.some(t=>t&&t.sourceId===plan.batchId))return{ok:true,already:true};
 const acc=d.accounts.find(a=>a&&a.id===plan.payment&&!a.archived);
 if(!acc)return{error:"MY LIFEに支払い口座「"+payLabel(plan.payment)+"」が見つかりません。送信を中止しました"};
 const catIds={};
 for(const rec of plan.recs){
  const cat=d.expenseCats.find(c=>c&&c.name===rec.catName&&!c.archived);
  if(!cat)return{error:"MY LIFEにカテゴリ「"+rec.catName+"」が見つかりません。送信を中止しました"};
  catIds[rec.catName]=cat.id;
 }
 /* MY LIFE本体と同じ残高不足チェック。勝手にマイナス記録しない */
 const bal=myLifeBalance(d,plan.payment);
 if(plan.total>bal)return{error:"残高が不足しています。\n口座："+payLabel(plan.payment)
  +"\n残高："+yen(bal)+"\n送る金額："+yen(plan.total)
  +"\n不足金額："+yen(plan.total-bal)
  +"\nMY LIFEでチャージや残高の確認をしてから、もう一度送ってね"};
 for(const rec of plan.recs){
  d.transactions.push({id:uid(),type:"expense",date:plan.date,amount:rec.amount,
   categoryId:catIds[rec.catName],accountId:plan.payment,toAccountId:"",
   memo:rec.memo,split:null,deletedAt:null,
   source:"shopping-memo",sourceId:plan.batchId});
 }
 const text=JSON.stringify(d);
 try{
  localStorage.setItem(MYLIFE_KEY,text);
  if(localStorage.getItem(MYLIFE_KEY)!==text)throw new Error("verify");
 }catch(e){
  return{error:"MY LIFEへ保存できませんでした。送信を中止しました"};
 }
 try{localStorage.setItem(MYLIFE_LAST_SAVED_KEY,new Date().toISOString())}catch(e){}
 await dualSaveMyLifeIDB(text);
 return{ok:true};
}
function queuePlan(plan){
 const q=readQueue();
 if(q.some(x=>x&&x.batchId===plan.batchId))return true;
 q.push(Object.assign({},plan,{queuedAt:new Date().toISOString()}));
 try{writeQueue(q);return true}catch(e){return false}
}
function cancelQueue(){
 const q=readQueue();if(!q.length)return;
 showDialog({main:"保留を取り消しますか？",sub:q.length+"件の保留が消えます。家計簿へは送られません。",
  cancel:"キャンセル",ok:"取り消す",danger:true,
  onOk:()=>{try{localStorage.removeItem(QUEUE_KEY)}catch(e){}
   commit(s=>{s.pendingBatch=null});centerPopup("保留を取り消しました")}});
}
async function retryQueue(){
 const q=readQueue();
 if(!q.length){centerPopup("保留中の送信はありません");return}
 if(readMyLife().status!=="ok"){centerPopup("MY LIFEのデータがまだ読めません\nMY LIFEと同じ場所で開いてね",true);return}
 let sent=0;const rest=[];
 for(const plan of q){
  const r=await writePlanToMyLife(plan);
  if(r.ok)sent++;else rest.push(plan);
 }
 try{writeQueue(rest)}catch(e){centerPopup("保留の更新に失敗しました",true);render();return}
 centerPopup(sent?("送りました\n保留していた"+sent+"件をMY LIFEへ"):"送れませんでした\n残高などを確認してね",!sent);
 render();
}

/* ---------- 表示 ---------- */
function totalLineHTML(){
 const t=totals();
 if(!state.items.length)return"";
 return "カート合計 <b>"+yen(t.checked)+"</b><br>全部 <b>"+yen(t.all)+"</b>";
}
function linkToggleHTML(){
 return '<span class="linktoggle">'
  +'<span class="linklabel">MY LIFE統合</span>'
  +'<button type="button" class="switch'+(state.mylifeLink?" on":"")+'" role="switch" aria-checked="'+state.mylifeLink+'" aria-label="MY LIFE統合" onclick="toggleMylifeLink()"></button></span>';
}
function toggleMylifeLink(){
 commit(s=>{s.mylifeLink=!s.mylifeLink});
 toast(state.mylifeLink?"MY LIFE統合 ON":"MY LIFE統合 OFF（家計簿に連動しません）");
}
function balancesHTML(){
 const bv=balancesView();
 let h='<div class="balances" aria-label="残高">';
 for(const p of PAYMENTS){
  const v=bv.values[p.id];
  h+='<div class="bal'+(state.payment===p.id?" sel":"")+(v.amount==null?" empty":"")+'"><span class="bn">'+esc(p.label)+'</span>'
   +'<span class="bv">'+(v.amount==null?"—":yen(v.amount))+"</span></div>";
 }
 h+="</div>";
 if(bv.status==="off")h+='<div class="linknote">MY LIFE統合OFF（設定の控えを表示）</div>';
 else if(bv.status==="ok"||bv.status==="github")h+='<div class="linknote">残高はMY LIFEと連動中</div>';
 else if(bv.status==="absent")h+='<div class="linknote">MY LIFEの残高は読めていません（設定の控えを表示）</div>';
 else h+='<div class="linknote">MY LIFEのデータを読み取れませんでした（設定の控えを表示）</div>';
 return h;
}
function budgetHTML(){
 if(!(state.budgetFood>0))return"";
 const used=foodBudgetUsed(),rest=state.budgetFood-used;
 return '<div class="budgetline">'
  +'<span><span class="blab">食品予算</span><b>'+yen(state.budgetFood)+"</b></span>"
  +'<span><span class="blab">今月使った</span><b>'+yen(used)+"</b></span>"
  +'<span><span class="blab">残高</span><b'+(rest<0?' class="over"':"")+">"+yen(rest)+"</b></span>"
  +(rest<0?'<span class="budgetover">予算を'+yen(-rest)+"超えています</span>":"")
  +"</div>";
}
function rowHTML(i){
 const editing=ui.editingId===i.id;
 const swipeKey="item:"+i.id;
 let h='<div class="swipe-wrap"><div class="swipe-actions"><button type="button" class="swipe-act gray" aria-label="詳細を開く" onclick="ui.swipeOpenKey=null;openDetail(\''+i.id+'\')">詳細</button><button type="button" class="swipe-act red" aria-label="削除する" onclick="ui.swipeOpenKey=null;deleteItem(\''+i.id+'\')">削除</button></div>'
 +'<div class="row swipe-front'+(ui.swipeOpenKey===swipeKey?" swipe-open":"")+(i.checked?" checked":"")+'" data-row-id="'+esc(i.id)+'" ontouchstart="swipeStart(event)" ontouchmove="swipeMove(event)" ontouchend="swipeEnd(event,\''+swipeKey+'\')" ontouchcancel="swipeCancel()">';
 h+='<button type="button" class="checkbox" aria-label="'+esc(i.name||"項目")+'をチェック" aria-pressed="'+(!!i.checked)+'" onclick="toggleCheck(\''+i.id+'\')">'+(i.checked?"✓":"")+"</button>";
 if(editing){
  h+='<div class="namewrap"><input class="nameinput" id="name-'+i.id+'" type="text" value="'+esc(i.name)
   +'" placeholder="商品名" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" enterkeyhint="next"'
   +' oninput="onNameInput(\''+i.id+'\',this)" onblur="onNameBlur(\''+i.id+'\')"'
   +' onkeydown="onNameKey(event,\''+i.id+'\')"></div>';
 }else{
  h+='<button type="button" class="namewrap" onclick="openDetail(\''+i.id+'\')" aria-label="'+esc(i.name)+'の詳細">'
   +'<span class="nametext">'+esc(i.name)
   +(i.qty>1?'<span class="qtybadge">×'+i.qty+"</span>":"")+"</span>"
   +(i.qty>1&&i.price!=null?'<span class="subtext">単価'+yen(i.price)+" × "+i.qty+" ＝ "+yen(itemAmount(i))+"</span>":"")
   +((i.sentHist||i.sentLedger)?'<span class="subtext">'+(i.sentHist?"履歴済 ":"")+(i.sentLedger?"家計簿済":"")+"</span>":"")
   +"</button>";
 }
 h+='<span class="pricewrap"><input class="priceinput" id="price-'+i.id+'" type="text" inputmode="numeric" pattern="[0-9]*" enterkeyhint="done"'
   +' aria-label="'+esc(i.name||"品")+'の単価" value="'+(i.price==null?"":fmt(i.price))+'"'
   +' onfocus="onPriceFocus(this)" oninput="onPriceInput(\''+i.id+'\',this)" onchange="onPriceChange(\''+i.id+'\',this)">'
   +'<span class="yen">円</span></span>';
 h+='<button type="button" class="draghandle" aria-label="並び替え" data-drag-id="'+i.id+'">☰</button>';
 h+='<button type="button" class="minusbtn" aria-label="'+esc(i.name||"項目")+'を削除" onclick="deleteItem(\''+i.id+'\')">−</button>';
 return h+"</div></div>";
}
function listHTML(){
 const items=state.items.filter(i=>i.cat===ui.cat);
 const anyItems=state.items.length>0;
 const t=totals();
 let h='<header class="top"><div class="headinner">'
  +'<div class="verrow"><div class="headtitle"><span class="vertext">買い物メモ</span><span class="headsub">'+esc(shortVersion())+"</span></div>"
  +'<span class="headbtns">'
  +'<button type="button" class="updatebtn" onclick="updateApp(this)">更新</button>'
  +'<button type="button" class="pillbtn" aria-label="設定とバックアップ" onclick="goView(\'settings\')">設定</button>'
  +'<button type="button" class="pillbtn" onclick="goView(\'audit\')">監査</button></span></div>'
  +'<div class="headrow">'
  +'<div class="headside grow">'+linkToggleHTML()
  +'</div><div class="headmid">'
  +'<div class="totalline" id="totalline">'+totalLineHTML()+"</div></div>"
  +'<div class="headside"></div></div>'
  +'<div class="tabs" role="tablist" aria-label="カテゴリ">';
 for(const c of CATS){
  const n=state.items.filter(i=>i.cat===c.id&&i.checked).length;
  h+='<button type="button" class="tab" role="tab" aria-selected="'+(ui.cat===c.id)+'" onclick="selectCat(\''+c.id+'\')">'
   +esc(c.label)+(n?'<span class="badge">'+n+"</span>":"")+"</button>";
 }
 h+="</div></div></header>"+balancesHTML()+budgetHTML();
 h+='<div class="buybar">'
  +'<label><span class="lab">支払い方法</span><select id="sel-payment" onchange="onPaymentChange(this)">'
  +PAYMENTS.map(p=>'<option value="'+p.id+'"'+(state.payment===p.id?" selected":"")+">"+esc(p.label)+"</option>").join("")
  +"</select></label>"
  +'<label><span class="lab">買う場所</span><select id="sel-store" onchange="onStoreChange(this)">'
  +allStores().map(s=>'<option value="'+esc(s)+'"'+(state.store===s?" selected":"")+">"+esc(s)+"</option>").join("")
  +"</select></label>"
  +'<label style="flex:1.25 1 30%"><span class="lab">購入日</span>'+dateButtonHTML()+"</label>" 
  +"</div>";
 h+='<main id="listmain" onclick="onBlankTap(event)">';
 if(items.length){
  h+='<div class="listcard" id="listcard">'+items.map(rowHTML).join("")+"</div>";
 }else{
  h+='<div class="emptyhint">空白をタップして追加</div>';
 }
 h+='<div class="emptyarea" aria-hidden="true"></div></main>';
 h+='<div class="bottombar"><div class="bottominner">'
  +'<button type="button" class="pillbtn historybtn" onclick="goView(\'history\')">購入履歴</button>';
 const sendable=state.items.filter(i=>i.checked&&i.name.trim()&&!(i.sentHist&&i.sentLedger));
 if(sendable.length&&!ui.editMode){
  const sum=a=>a.reduce((x,i)=>x+itemAmount(i),0);
  h+='<button type="button" class="sendbtn" id="sendbtn" '+(ui.sending?"disabled ":"")
   +'onclick="openReceipt()">送る<br><span class="sendsub">'+sendable.length+"品・"+yen(sum(sendable))+"</span></button>";
 }
 h+="</div></div>";
 return h;
}
function syncHeaderHeight(){
 const hd=document.querySelector("header.top");
 if(hd&&hd.offsetHeight>0)
  document.documentElement.style.setProperty("--headh",hd.offsetHeight+"px");
}
function focusNoScroll(el){
 if(!el)return;
 try{el.focus({preventScroll:true})}catch(e){try{el.focus()}catch(e2){}}
}
function render(){
 const app=$("app");if(!app)return;
 if(!__auditRunning){
  const trial=trialLockState();
  if(trial.locked){app.setAttribute("data-view","locked");app.innerHTML=trialLockHTML(trial);return}
 }
 app.setAttribute("data-view",ui.view);
 if(ui.view==="history")app.innerHTML=historyHTML();
 else if(ui.view==="settings")app.innerHTML=settingsHTML();
 else if(ui.view==="send")app.innerHTML=sendPageHTML();
 else if(ui.view==="audit")app.innerHTML=auditHTML();
 else app.innerHTML=listHTML();
 syncHeaderHeight();
 bindDragHandles();
 if(ui.editingId&&ui.view==="list"){
  const el=$("name-"+ui.editingId);
  if(el&&document.activeElement!==el)focusNoScroll(el);
 }
}
window.addEventListener("resize",syncHeaderHeight);
function updateTotalsOnly(){
 const el=$("totalline");if(el)el.innerHTML=totalLineHTML();
}
/* ---------- 画面遷移・タブ ---------- */
function goView(v){ui.view=v;ui.editMode=false;ui.editingId=null;render();try{window.scrollTo(0,0)}catch(e){}}
function selectCat(id){
 if(ui.cat===id)return;
 commitEmptyEditing();
 ui.cat=id;ui.editMode=false;ui.editingId=null;render();
}
function toggleEditMode(){
 commitEmptyEditing();
 ui.editMode=!ui.editMode;ui.editingId=null;render();
}
/* ---------- 項目の追加・編集 ---------- */
function createItem(cat,name){
 return{id:uid(),cat:cat,name:name||"",price:null,qty:1,checked:false,sentHist:false,sentLedger:false};
}
function addItemRow(){
 if(ui.editMode)return;
 commitEmptyEditing();
 const item=createItem(ui.cat,"");
 const ok=commit(s=>{s.items.push(item)},{render:false});
 if(!ok)return;
 ui.editingId=item.id;render();
 focusNoScroll($("name-"+item.id));
}
function commitEmptyEditing(){
 /* 空行は全部消す（増えたまま残らないように） */
 if(state.items.some(x=>!x.name.trim()))
  commit(s=>{s.items=s.items.filter(x=>x.name.trim())},{render:false});
 ui.editingId=null;
}
function onBlankTap(ev){
 if(ui.editMode||ui.view!=="list")return;
 const t=ev.target;
 if(t.closest&&t.closest("button,input,select,textarea,a,label,.listcard"))return;
 if(Date.now()<ui.suppressBlankUntil)return;
 /* blurが先に来ない環境でも、編集中の行を先に確定させる。
    空行なら消えて終わり、品名があれば次の空行を出す */
 if(state.items.some(x=>!x.name.trim())&&!(ui.editingId&&state.items.find(x=>x.id===ui.editingId&&x.name.trim()))){
  ui.editingId=null;
  commit(s=>{s.items=s.items.filter(x=>x.name.trim())});
  return;
 }
 if(ui.editingId){
  const i=state.items.find(x=>x.id===ui.editingId);
  if(i&&!i.name.trim()){
   const id=i.id;ui.editingId=null;
   commit(s=>{s.items=s.items.filter(x=>x.id!==id)});
   return;
  }
  if(i)i.name=i.name.trim();
  ui.editingId=null;
  if(!persist()){persistOrRollback(lastPersistedText||snapshotState());return}
 }
 addItemRow();
}
function onNameInput(id,el){
 const i=state.items.find(x=>x.id===id);if(!i)return;
 i.name=el.value;
}
function onNameBlur(id){
 const i=state.items.find(x=>x.id===id);
 if(!i){if(ui.editingId===id)ui.editingId=null;return}
 if(!i.name.trim()){
  /* 空行のまま離れたら消える。同じタップで空白追加が重ならないよう抑止 */
  ui.suppressBlankUntil=Date.now()+350;
  if(ui.editingId===id)ui.editingId=null;
  commit(s=>{s.items=s.items.filter(x=>x.id!==id)});
  return;
 }
 i.name=i.name.trim();
 if(ui.editingId===id)ui.editingId=null;
 const backup=lastPersistedText||snapshotState();
 if(persist())render();
 else{persistOrRollback(backup)}
}
function onNameKey(ev,id){
 if(ev.key!=="Enter")return;
 ev.preventDefault();
 const i=state.items.find(x=>x.id===id);if(!i)return;
 if(!i.name.trim()){toast("商品名を入れてね",true);return}
 i.name=i.name.trim();ui.editingId=null;
 if(!persist()){persistOrRollback(lastPersistedText||snapshotState());return}
 addItemRow();
}
function toggleCheck(id){
 commit(s=>{const i=s.items.find(x=>x.id===id);if(i)i.checked=!i.checked});
}
let priceBackup=null;
function onPriceFocus(el){priceBackup=snapshotState()}
function onPriceInput(id,el){
 const v=fmtPriceInput(el);
 const i=state.items.find(x=>x.id===id);if(!i)return;
 i.price=(v!=null&&v>0)?v:null;
 updateTotalsOnly();
}
function onPriceChange(id,el){
 const i=state.items.find(x=>x.id===id);if(!i)return;
 const v=parsePrice(el.value);
 if(Number.isNaN(v)){toast("値段は数字で入れてね",true);render();return}
 i.price=(v!=null&&v>0)?v:null;
 persistOrRollback(priceBackup||snapshotState());
 render();
}
function onPaymentChange(el){
 commit(s=>{s.payment=el.value});
}
function onStoreChange(el){
 commit(s=>{
  s.store=el.value;
  /* 店と支払いの自然な組み合わせへ寄せる（あとから変更できる） */
  if(el.value==="業務スーパー")s.payment="gyomu";
  else if(el.value==="エコス")s.payment="ecos";
  else if((el.value==="コンビニ"||el.value==="Amazon")&&(s.payment==="gyomu"||s.payment==="ecos"))s.payment="cash";
 });
}
function onDateChange(el){
 if(!isValidDate(el.value)){toast("購入日が正しくありません",true);render();return}
 commit(s=>{s.date=el.value});
}
let swipeStartPos=null;
function swipeStart(ev){const t=ev.touches&&ev.touches[0];if(t)swipeStartPos={x:t.clientX,y:t.clientY,at:Date.now(),el:ev.currentTarget,base:ev.currentTarget&&ev.currentTarget.classList.contains("swipe-open")?-SWIPE_W:0}}
function swipeMove(ev){const st=swipeStartPos,t=ev.touches&&ev.touches[0];if(!st||!t||!st.el)return;const dx=t.clientX-st.x,dy=t.clientY-st.y;if(Math.abs(dx)>4&&Math.abs(dx)>Math.abs(dy)){st.el.style.transition="none";const raw=(st.base||0)+dx;const r=raw<-SWIPE_W?-SWIPE_W+(raw+SWIPE_W)*.35:raw>0?0:raw;st.el.style.transform="translateX("+r+"px)"}}
function swipeEnd(ev,key){const st=swipeStartPos;swipeStartPos=null;const t=ev.changedTouches&&ev.changedTouches[0];if(!st||!t)return;const dx=t.clientX-st.x,vel=dx/Math.max(1,Date.now()-(st.at||Date.now()));const willOpen=dx<0&&(Math.abs(dx)>=40||vel<-.35)&&Math.abs(t.clientY-st.y)<60;if(st.el){st.el.style.transition="";st.el.style.transform=willOpen?"translateX(-SWIPE_Wpx)":""}if(willOpen){ui.swipeOpenKey=key;setTimeout(render,300)}else{ui.swipeOpenKey=null;if(st.el)setTimeout(()=>{if(st.el.isConnected)render()},300)}}
function swipeCancel(){const st=swipeStartPos;swipeStartPos=null;if(st&&st.el){st.el.style.transition="";st.el.style.transform=""}}
function deleteItem(id){
 const i=state.items.find(x=>x.id===id);if(!i)return;
 showDialog({
  main:"「"+(i.name||"商品名なし")+"」を削除しますか？",
  sub:"この項目だけ消えます。",
  cancel:"キャンセル",ok:"削除",danger:true,
  onOk:()=>{commit(s=>{s.items=s.items.filter(x=>x.id!==id)})}
 });
}
function deleteAllInTab(){
 const items=state.items.filter(i=>i.cat===ui.cat);
 if(!items.length)return;
 showDialog({
  main:"すべての項目を削除してもよろしいですか？",
  sub:catOf(ui.cat).label+"タブの"+items.length+"品が消えます。\n他のタブと購入履歴は残ります。",
  cancel:"キャンセル",ok:"削除",danger:true,
  onOk:()=>{ui.editingId=null;commit(s=>{s.items=s.items.filter(x=>x.cat!==ui.cat)})}
 });
}
/* ---------- 並び替え（ドラッグ） ---------- */
function bindDragHandles(){
 if(ui.view!=="list")return;
 document.querySelectorAll("[data-drag-id]").forEach(h=>{
  h.addEventListener("pointerdown",ev=>startDrag(ev,h.getAttribute("data-drag-id")));
 });
}
function startDrag(ev,id){
 ev.preventDefault();
 const move=e=>{
  const rows=[...document.querySelectorAll("[data-row-id]")];
  const cur=rows.findIndex(r=>r.getAttribute("data-row-id")===id);
  if(cur<0)return;
  let target=cur;
  rows.forEach((r,idx)=>{
   const rect=r.getBoundingClientRect();
   if(e.clientY>rect.top+rect.height/2)target=idx;
  });
  if(target===cur)return;
  const catItems=state.items.filter(i=>i.cat===ui.cat);
  const from=catItems.findIndex(i=>i.id===id);
  const toId=rows[target].getAttribute("data-row-id");
  const to=catItems.findIndex(i=>i.id===toId);
  if(from<0||to<0||from===to)return;
  const backup=snapshotState();
  const others=state.items.filter(i=>i.cat!==ui.cat);
  const[moved]=catItems.splice(from,1);
  catItems.splice(to,0,moved);
  /* 他タブの並びは保ち、このタブだけ差し替える */
  const firstIdx=state.items.findIndex(i=>i.cat===ui.cat);
  state.items=state.items.filter(i=>i.cat!==ui.cat);
  state.items.splice(Math.min(firstIdx,state.items.length),0,...catItems);
  if(!persist()){persistOrRollback(backup);return}
  render();
 };
 const up=()=>{
  document.removeEventListener("pointermove",move);
  document.removeEventListener("pointerup",up);
  document.removeEventListener("pointercancel",up);
 };
 document.addEventListener("pointermove",move);
 document.addEventListener("pointerup",up);
 document.addEventListener("pointercancel",up);
}

/* ---------- ダイアログ・シート ---------- */
let dialogOnOk=null;
function showDialog(o){
 dialogOnOk=o.onOk||null;lockBodyScroll(true);
 $("overlay").innerHTML='<div class="dialogwrap" role="dialog" aria-modal="true"><div class="dialog">'
  +'<p class="mainmsg'+(o.titleBlue?" blue":"")+'">'+esc(o.main)+"</p>"
  +(o.html||(o.sub?'<p class="submsg">'+esc(o.sub)+"</p>":""))
  +'<div class="btnrow"><button type="button" class="btn" onclick="closeOverlay()">'+esc(o.cancel||"キャンセル")+"</button>"
  +'<button type="button" class="btn '+(o.danger?"danger":"primary")+'" onclick="dialogOk()">'+esc(o.ok||"OK")+"</button></div>"
  +"</div></div>";
}
function dialogOk(){
 const fn=dialogOnOk;dialogOnOk=null;closeOverlay();
 if(fn)fn();
}
function lockBodyScroll(on){
 try{document.body.style.overflow=on?"hidden":""}catch(e){}
}
function closeOverlay(){$("overlay").innerHTML="";ui.detailId=null;lockBodyScroll(false)}
/* ---------- 詳細シート ---------- */
let detailDraft=null;
function openDetail(id){
 const i=state.items.find(x=>x.id===id);if(!i)return;
 ui.detailId=id;
 detailDraft={id:i.id,name:i.name,qty:i.qty,price:i.price,cat:i.cat};
 renderDetail();
}
function renderDetail(){
 const d=detailDraft;if(!d)return;lockBodyScroll(true);
 const amount=(d.price==null?0:d.price)*d.qty;
 const count=purchaseCount(d.cat,d.name.trim());
 $("overlay").innerHTML='<div class="sheetwrap" onclick="if(event.target===this)closeOverlay()">'
  +'<div class="sheet" role="dialog" aria-modal="true"><button type="button" class="sheetclose" onclick="closeOverlay()">閉じる</button><h2>品の詳細</h2>'
  +'<div class="field"><span class="lab">商品名</span>'
  +'<input type="text" id="d-name" value="'+esc(d.name)+'" placeholder="商品名" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" oninput="detailDraft.name=this.value;updateDetailAmount()"></div>'
  +'<div class="field"><span class="lab">個数</span><div class="qtyrow">'
  +'<button type="button" class="qtybtn" aria-label="個数を減らす" onclick="detailQty(-1)">−</button>'
  +'<span class="qtynum" id="d-qty">'+d.qty+"</span>"
  +'<button type="button" class="qtybtn" aria-label="個数を増やす" onclick="detailQty(1)">＋</button>'
  +"</div></div>"
  +'<div class="field"><span class="lab">単価（1個の値段）</span>'
  +'<input type="text" id="d-price" inputmode="numeric" pattern="[0-9]*" enterkeyhint="done" placeholder="例：200" value="'+(d.price==null?"":fmt(d.price))+'" oninput="onDetailPrice(this)">'
  +'<div class="amountline" id="d-amount">'+detailAmountText()+'</div></div>'
  +'<div class="field"><span class="lab">カテゴリ</span><select id="d-cat" onchange="detailDraft.cat=this.value">'
  +CATS.map(c=>'<option value="'+c.id+'"'+(d.cat===c.id?" selected":"")+">"+esc(c.label)+"</option>").join("")
  +"</select></div>"
  +(count?'<p class="muted">これまでに'+count+"回買っています</p>":"")
  +'<div class="btnrow"><button type="button" class="btn" onclick="closeOverlay()">閉じる</button>'
  +'<button type="button" class="btn primary" onclick="saveDetail()">保存</button></div>'
  +'<div class="btnrow" style="margin-top:28px"><button type="button" class="btn danger-soft" onclick="deleteFromDetail()">この品を削除</button></div>'
  +"</div></div>";
}
function detailAmountText(){
 const d=detailDraft;
 if(d.price==null)return"値段はまだ入っていません";
 return "単価"+yen(d.price)+" × "+d.qty+" ＝ <b>"+yen(d.price*d.qty)+"</b>";
}
function updateDetailAmount(){
 const el=$("d-amount");if(el)el.innerHTML=detailAmountText();
}
function detailQty(delta){
 detailDraft.qty=Math.min(99,Math.max(1,detailDraft.qty+delta));
 const el=$("d-qty");if(el)el.textContent=detailDraft.qty;
 updateDetailAmount();
}
function onDetailPrice(el){
 const v=fmtPriceInput(el);
 detailDraft.price=(v!=null&&v>0)?v:null;
 updateDetailAmount();
}
function saveDetail(){
 const d=detailDraft;if(!d)return;
 const name=d.name.trim();
 if(!name){toast("商品名を入れてね",true);const el=$("d-name");if(el)el.focus();return}
 const priceEl=$("d-price");
 if(priceEl&&priceEl.value.trim()!==""&&!(parsePrice(priceEl.value)>0)){
  toast("単価は1円以上の数字で入れてね。空欄でも大丈夫です",true);priceEl.focus();return;
 }
 const ok=commit(s=>{
  const i=s.items.find(x=>x.id===d.id);if(!i)return;
  i.name=name;i.qty=d.qty;i.price=d.price;i.cat=d.cat;
 },{render:false});
 if(!ok)return;
 closeOverlay();
 if(d.cat!==ui.cat)ui.cat=d.cat;
 render();toast("保存しました");
}
function deleteFromDetail(){
 const d=detailDraft;if(!d)return;
 closeOverlay();
 deleteItem(d.id);
}
/* ---------- 家計簿へ送る ---------- */
function deductManual(s,items,payment){
 for(const it of items){
  const x=s.items.find(y=>y.id===it.id);
  /* plan側はコピーなので、実データ側のbalDeductedも必ず見る（二重引き落とし防止） */
  if(it.balDeducted||(x&&x.balDeducted))continue;
  const cur=parsePrice(s.manualBalances[payment]);
  const amt=(it.amount!=null?it.amount:itemAmount(it));
  if(cur!=null&&!Number.isNaN(cur))s.manualBalances[payment]=String(cur-amt);
  if(x)x.balDeducted=true;
 }
}
/* ---------- 送る専用レシート画面 ---------- */
let receipt=null;
function receiptCandidates(){
 return state.items.filter(i=>i.checked&&i.name.trim()&&!(i.sentHist&&i.sentLedger)
  &&(!receipt||receipt.ids.includes(i.id)));
}
function openReceipt(){
 receipt=null;
 const items=receiptCandidates();
 if(!items.length){toast("チェックした品がありません",true);return}
 receipt={ids:items.map(i=>i.id),on:{},individual:false};
 for(const i of items)receipt.on[i.id]=true;
 goView("send");
}
function openHistoryOnlyConfirm(){openReceipt()}
function openSendConfirm(){openReceipt()}
function receiptOnItems(){return receiptCandidates().filter(i=>receipt.on[i.id])}
function receiptTotal(){return receiptOnItems().reduce((a,i)=>a+itemAmount(i),0)}
function renderReceipt(){render()}
function sendPageHTML(){
 const head='<div class="pagehead"><span><button type="button" class="pillbtn" onclick="closeReceipt()">‹ 戻る</button></span>'
  +'<h1>送る</h1><span class="headend">'+linkToggleHTML()+"</span></div>";
 if(!receipt)return '<div class="sendpage"><div class="sendinner">'+head
  +'<p class="muted" style="margin-top:16px">送る品がありません。リストでチェックしてね。</p></div></div>';
 const items=receiptCandidates();
 const onItems=receiptOnItems();
 const ledLeft=onItems.filter(i=>!i.sentLedger);
 const histLeft=onItems.filter(i=>!i.sentHist);
 const progress=!state.mylifeLink?"MY LIFE統合OFF（家計簿に連動しません）"
  :!onItems.length?"送る品をONにしてね"
  :ledLeft.length&&histLeft.length?"MY LIFEと購入履歴、両方これから"
  :ledLeft.length?"あとMY LIFEだけ"
  :histLeft.length?"あと購入履歴だけ":"ONの品は両方済み";
 const destBtn=(dest,label,doneLabel,left)=>{
  const done=onItems.length&&!left.length;
  const linkOff=dest==="ledger"&&!state.mylifeLink;
  return '<button type="button" class="destbtn'+(dest==="ledger"&&state.mylifeLink?" primary":"")+'" '
   +(left.length&&!ui.sending&&!linkOff?"":"disabled ")
   +'onclick="sendReceipt(\''+dest+'\')">'
   +(done?"✓ "+doneLabel:label)
   +"<small>"+(linkOff?"統合OFF":done?"送り終わっています":left.length+"品・"+yen(left.reduce((a,i)=>a+itemAmount(i),0)))+"</small></button>";
 };
 let h='<div class="sendpage"><div class="sendinner">'+head
  +balancesHTML()
  +'<p class="muted" style="margin:10px 2px 0">'+esc(state.date)+" ・ "+esc(state.store)+" ・ "+esc(payLabel(state.payment))+"</p>"
  +'<p class="muted small" style="margin:2px 2px 0">'+esc(progress)
  +(readMyLife().status==="ok"?"":"（MY LIFEが読めないときは保留になります）")+"</p>"
  +'<div class="receiptlist"><div class="sendlist">';
 for(const i of items){
  const on=!!receipt.on[i.id];
  const badges=(i.sentLedger?"MY LIFE済 ":"")+(i.sentHist?"履歴済":"");
  h+='<div class="receiptrow'+(on?"":" off")+'">'
   +'<button type="button" class="switch'+(on?" on":"")+'" role="switch" aria-checked="'+on+'" aria-label="'+esc(i.name)+'を今回送る" onclick="toggleReceipt(\''+i.id+'\')"></button>'
   +'<span class="histmain"><span class="histname">'+esc(i.name)+(i.qty>1?" ×"+i.qty:"")+"</span>"
   +'<span class="histsub">'+esc(catOf(i.cat).label)+' ・ 小計 <span id="rc-sub-'+i.id+'">'+yen(itemAmount(i))+"</span>"
   +(badges?' ・ <b>'+esc(badges.trim())+"</b>":"")+"</span></span>"
   +'<span class="pricewrap"><input class="priceinput" id="rc-price-'+i.id+'" type="text" inputmode="numeric" pattern="[0-9]*" enterkeyhint="done"'
   +' aria-label="'+esc(i.name)+'の単価" value="'+(i.price==null?"":fmt(i.price))+'"'
   +' oninput="onReceiptPrice(\''+i.id+'\',this)"><span class="yen">円</span></span></div>';
 }
 h+="</div></div>"
  +'<div style="flex:none;padding-top:8px">'
  +'<div style="display:flex;justify-content:space-between;align-items:baseline;padding:4px 2px 8px">'
  +'<span class="muted">送る合計（<span id="rc-count">'+onItems.length+"</span>品）</span>"
  +'<b style="font-size:22px" id="rc-total">'+yen(receiptTotal())+"</b></div>"
  +'<div style="display:flex;gap:8px">'+destBtn("ledger","MY LIFEへ","MY LIFE済み",ledLeft)
  +destBtn("history","購入履歴へ","履歴済み",histLeft)+"</div>"
  +'<div style="display:flex;align-items:center;gap:10px;padding:12px 2px 2px">'
  +'<button type="button" class="switch'+(receipt.individual?" on":"")+'" role="switch" aria-checked="'+receipt.individual+'" aria-label="1品ずつ分けて送る" onclick="toggleReceiptIndividual()"></button>'
  +'<span>1品ずつ分けて送る</span></div>'
  +"</div></div></div>";
 return h;
}
function closeReceipt(){receipt=null;goView("list")}
function toggleReceipt(id){
 if(!receipt)return;
 receipt.on[id]=!receipt.on[id];
 renderReceipt();
}
function toggleReceiptIndividual(){
 if(!receipt)return;
 receipt.individual=!receipt.individual;
 renderReceipt();
}
function onReceiptPrice(id,el){
 const v=fmtPriceInput(el);
 const i=state.items.find(x=>x.id===id);if(!i)return;
 i.price=(v!=null&&v>0)?v:null;
 if(!persist())toast("保存できませんでした",true);
 const sub=$("rc-sub-"+id);if(sub)sub.textContent=yen(itemAmount(i));
 const tot=$("rc-total");if(tot)tot.textContent=yen(receiptTotal());
}
function sendHistoryItems(items,individual){
 const groups=individual?items.map(i=>[i]):[items];
 for(const group of groups){
  const ids=new Set(group.map(i=>i.id));
  const batchId="sm-"+uid();
  const ok=commit(s=>{
   for(const it of group)
    s.history.push({id:uid(),batchId:batchId,cat:it.cat,name:it.name,qty:it.qty,
     unitPrice:it.price||0,amount:itemAmount(it),
     date:state.date,store:state.store,payment:state.payment});
   if(state.mylifeLink)deductManual(s,group,state.payment);
   for(const x of s.items)if(ids.has(x.id))x.sentHist=true;
   s.items=s.items.filter(x=>!(x.sentHist&&x.sentLedger));
  },{render:false});
  if(!ok)return false;
 }
 return true;
}
function afterReceiptSend(label,count,amount){
 if(receipt&&receiptCandidates().length){
  render();
  toast(label+"へ送りました（"+count+"品・"+yen(amount)+"）");
 }else{
  receipt=null;goView("list");
  centerPopup(label+"へ送りました\n"+count+"品・"+yen(amount));
 }
}
async function sendReceipt(dest,confirmed){
 if(!receipt||ui.sending)return;
 if(dest==="ledger"&&!state.mylifeLink){toast("MY LIFE統合がOFFです",true);return}
 const individual=receipt.individual;
 const items=receiptOnItems().filter(i=>dest==="history"?!i.sentHist:!i.sentLedger);
 if(!items.length){toast("送る品がありません",true);return}
 const amount=items.reduce((a,i)=>a+itemAmount(i),0);
 if(!confirmed){
  if(dest==="ledger"){
   const v=validateSend(items);
   if(v.error){toast(v.error,true);return}
  }
  const label=dest==="history"?"購入履歴":"MY LIFE";
  showDialog({main:label+"へ送りますか？",titleBlue:dest==="history",
   html:'<p class="submsg">'+esc(state.date+" ・ "+state.store+" ・ "+payLabel(state.payment))+"</p>"
    +'<ul class="confirmList">'
    +items.map(i=>"<li><span>・"+esc(i.name+(i.qty>1?" ×"+i.qty:""))+"</span><span>"+yen(itemAmount(i))+"</span></li>").join("")
    +"</ul>"
    +'<p class="confirmTotal">合計：'+yen(amount)+"</p>"
    +(individual?'<p class="submsg">1品ずつ分けて送ります</p>':"")
    +(dest==="ledger"&&!linkKey()&&readMyLife().status!=="ok"?'<p class="submsg">MY LIFEが読めないため保留になります</p>':""),
   cancel:"キャンセル",ok:"本当に送る",
   onOk:()=>{sendReceipt(dest,true)}});
  return;
 }
 if(dest==="history"){
  const ok=sendHistoryItems(items,individual);
  if(ok)afterReceiptSend("購入履歴",items.length,amount);
  else toast("保存できませんでした",true);
  return;
 }
 const v=validateSend(items);
 if(v.error){toast(v.error,true);return}
 ui.sending=true;renderReceipt();
 let sent=0,queued=false,error=null;
 try{
  const groups=individual?items.map(i=>[i]):[items];
  for(const group of groups){
   const r=await sendCheckedGroup(group);
   if(r.error){error=r.error;break}
   sent+=group.length;
   if(r.queued)queued=true;
  }
 }finally{
  ui.sending=false;
 }
 if(error){
  render();
  if(receipt&&receiptCandidates().length)renderReceipt();
  toast((sent?sent+"品は送れました。":"")+error,true);
 }else if(queued){
  render();
  if(receipt&&receiptCandidates().length)renderReceipt();
  toast("MY LIFEへは保留中です（設定から送れます）");
 }else{
  afterReceiptSend("MY LIFE",sent,amount);
 }
}
async function sendCheckedGroup(items){
 const v=validateSend(items);
 if(v.error)return{error:v.error};
 const itemIds=v.items.map(i=>i.id);
 let batchId=null;
 if(state.pendingBatch&&JSON.stringify(state.pendingBatch.itemIds)===JSON.stringify(itemIds))
  batchId=state.pendingBatch.batchId;
 else{
  batchId="sm-"+uid();
  const ok=commit(s=>{s.pendingBatch={batchId:batchId,itemIds:itemIds}},{render:false});
  if(!ok)return{error:"保存できませんでした。送信を中止しました"};
 }
 const plan=buildPlan(v.items,batchId);
 const r=await writePlanToMyLife(plan);
 if(r.error)return{error:r.error};
 let queued=false;
 if(r.queued){
  if(!queuePlan(plan))return{error:"保留の保存に失敗しました。送信を中止しました"};
  queued=true;
 }
 const ok=commit(s=>{
  const sentIds=new Set(plan.items.map(x=>x.id));
  deductManual(s,plan.items,state.payment);
  for(const x of s.items)if(sentIds.has(x.id))x.sentLedger=true;
  s.items=s.items.filter(x=>!(x.sentHist&&x.sentLedger));
  s.pendingBatch=null;
 },{render:false});
 if(!ok)return{error:"家計簿への送信は済んでいますが、リストの更新に失敗しました。もう一度送ると、二重送信せずに続きが完了します"};
 return{ok:true,queued:queued,already:!!r.already};
}
/* ---------- 共有 ---------- */
function shareText(){
 const items=state.items.filter(i=>i.cat===ui.cat&&i.name.trim());
 if(!items.length)return"";
 return items.map(i=>(i.checked?"☑ ":"□ ")+i.name
  +(i.qty>1?" ×"+i.qty:"")
  +(i.price!=null?" "+yen(itemAmount(i)):"")).join("\n");
}
async function copyText(text){
 try{
  if(navigator.clipboard&&navigator.clipboard.writeText){
   await navigator.clipboard.writeText(text);return true;
  }
 }catch(e){}
 try{
  const ta=document.createElement("textarea");
  ta.value=text;ta.style.position="fixed";ta.style.opacity="0";
  document.body.appendChild(ta);ta.select();
  const ok=document.execCommand&&document.execCommand("copy");
  ta.remove();return !!ok;
 }catch(e){return false}
}
async function shareList(){
 const text=shareText();
 if(!text){toast("共有する品がありません",true);return}
 if(navigator.share){
  try{await navigator.share({title:"買い物メモ",text:text});return}
  catch(e){if(e&&e.name==="AbortError")return}
 }
 const ok=await copyText(text);
 toast(ok?"リストをコピーしました":"コピーできませんでした",!ok);
}
function updateApp(btn){
 if(typeof __reloadStub!=="undefined"&&__reloadStub){__reloadCount+=1;snapshotDraft();return}
 if(btn){btn.disabled=true;btn.textContent="更新中…"}
 __updateReloading=true;
 try{persist()}catch(e){}
 snapshotDraft();
 centerPopup("アップデート中です");
 try{sessionStorage.setItem("shopping-memo-updated","1")}catch(e){}
 setTimeout(()=>{
  try{
   const u=new URL(location.href);
   u.searchParams.set("v",String(Date.now()));
   location.replace(u.toString());
  }catch(e){location.reload()}
 },700);
}
/* 自動更新：新しい版を見つけたら、準備できたら可能な限り早く自動で読み込み直す。
   入力中・シート表示中・監査中・確認中・送信中・画面非表示では止め、終わったら1秒ごとの再判定ですぐ更新。
   更新ボタンは据え置き。下書きは更新前に保存して復元する（連携の鍵は下書きに残さない）。 */
let autoUpdateChecking=false,__verSig="",__verHeadSig=null;
function versionNum(v){return String(v||"").replace(/^v/,"").split(".").map(n=>parseInt(n,10)||0)}
function isNewerVersion(v){
 const a=versionNum(v),b=versionNum(APP_VERSION);
 for(let i=0;i<3;i++){if((a[i]||0)>(b[i]||0))return true;if((a[i]||0)<(b[i]||0))return false}
 return false;
}
function verSigOf(r){try{const h=r&&r.headers;if(!h||!h.get)return "";return [h.get("etag")||"",h.get("last-modified")||"",h.get("content-length")||""].join("|")}catch(e){return ""}}
async function checkAutoUpdate(){
 if(typeof __newVer!=="undefined"&&__newVer){maybeAutoUpdate();return}
 if(autoUpdateChecking||document.hidden)return;
 autoUpdateChecking=true;
 try{
  const fetchBody=async()=>{
   const u=new URL(location.href);u.searchParams.set("check",String(Date.now()));
   const res=await fetch(u.toString(),{cache:"no-store"});
   const sig=verSigOf(res);if(sig)__verSig=sig;
   if(!res.ok)return;
   const text=await res.text();
   const m=text.match(/APP_VERSION\s*=\s*"(v[0-9.]+)"/);
   if(m&&isNewerVersion(m[1]))onNewVersionFound(m[1]);
  };
  if(!__verSig){await fetchBody();return}
  const head=await fetch(location.pathname,{method:"HEAD",cache:"no-store"});
  const sig=verSigOf(head);
  if(!sig){await fetchBody();return}
  const prev=__verHeadSig;__verHeadSig=sig;
  if(prev===null){if(sig!==__verSig)await fetchBody();return}
  if(sig!==prev)await fetchBody();
 }catch(e){}finally{autoUpdateChecking=false}
}


/* ---------- 日本の祝日・購入日カレンダー ---------- */
const holidayCache={};
function nthMonday(y,m,n){
 const first=new Date(y,m-1,1);
 const diff=(8-first.getDay())%7;
 return 1+diff+(n-1)*7;
}
function jpHolidays(year){
 if(holidayCache[year])return holidayCache[year];
 const map={};
 const put=(m,d,name)=>{map[year+"-"+String(m).padStart(2,"0")+"-"+String(d).padStart(2,"0")]=name};
 put(1,1,"元日");put(2,11,"建国記念の日");put(2,23,"天皇誕生日");
 put(4,29,"昭和の日");put(5,3,"憲法記念日");put(5,4,"みどりの日");put(5,5,"こどもの日");
 put(8,11,"山の日");put(11,3,"文化の日");put(11,23,"勤労感謝の日");
 put(1,nthMonday(year,1,2),"成人の日");
 put(7,nthMonday(year,7,3),"海の日");
 put(9,nthMonday(year,9,3),"敬老の日");
 put(10,nthMonday(year,10,2),"スポーツの日");
 const yy=year-1980;
 put(3,Math.floor(20.8431+0.242194*yy-Math.floor(yy/4)),"春分の日");
 put(9,Math.floor(23.2488+0.242194*yy-Math.floor(yy/4)),"秋分の日");
 /* 国民の休日: 前後が祝日に挟まれた平日（日曜を除く） */
 const base=Object.assign({},map);
 const shift=(ds,n)=>{const[y,m,d]=ds.split("-").map(Number);const dt=new Date(y,m-1,d+n);return dstr(dt)};
 const inBase=ds=>!!base[ds]||!!(jpHolidaysBaseOnly(ds));
 function jpHolidaysBaseOnly(ds){
  const y=Number(ds.slice(0,4));
  if(y===year)return false;
  /* 年またぎ判定用に隣の年の基本祝日だけを見る（再帰は基本分のみ） */
  if(!holidayCache["base"+y]){
   const keep=holidayCache[y];
   const full=jpHolidays(y);
   holidayCache["base"+y]=full;
   if(!keep)delete holidayCache[y];
  }
  return !!holidayCache["base"+y][ds];
 }
 for(let m=1;m<=12;m++){
  const last=new Date(year,m,0).getDate();
  for(let d=1;d<=last;d++){
   const ds=year+"-"+String(m).padStart(2,"0")+"-"+String(d).padStart(2,"0");
   if(map[ds])continue;
   const dow=new Date(year,m-1,d).getDay();
   if(dow===0)continue;
   if(inBase(shift(ds,-1))&&inBase(shift(ds,1)))map[ds]="国民の休日";
  }
 }
 /* 振替休日: 祝日が日曜なら、次の祝日でない日 */
 for(const ds of Object.keys(base)){
  const[y,m,d]=ds.split("-").map(Number);
  if(new Date(y,m-1,d).getDay()!==0)continue;
  let cur=shift(ds,1);
  while(map[cur]||inBase(cur))cur=shift(cur,1);
  if(cur.slice(0,4)===String(year))map[cur]="振替休日";
 }
 holidayCache[year]=map;
 return map;
}
function holidayName(ds){
 if(!isValidDate(ds))return"";
 return jpHolidays(Number(ds.slice(0,4)))[ds]||"";
}
const DOW=["日","月","火","水","木","金","土"];
function dateLabel(ds){
 const[y,m,d]=ds.split("-").map(Number);
 return y+"年"+m+"月"+d+"日（"+DOW[new Date(y,m-1,d).getDay()]+"）";
}
function dateButtonHTML(){
 const hol=holidayName(state.date);
 const isToday=state.date===todayStr();
 const[y2,m2,d2]=state.date.split("-").map(Number);
 const short=(y2===new Date().getFullYear()?m2+"/"+d2+"（"+DOW[new Date(y2,m2-1,d2).getDay()]+"）":y2+"/"+m2+"/"+d2+"（"+DOW[new Date(y2,m2-1,d2).getDay()]+"）");
 return '<button type="button" class="datebtn" id="inp-date" onclick="openCalendar()" aria-label="購入日を選ぶ。現在は'+esc(dateLabel(state.date))+(hol?"、"+esc(hol):"")+'">'
  +esc(short)
  +'<span class="dsub'+(hol?" hol":(isToday?" today":""))+'">'
  +(hol?esc(hol):"")
  +"</span></button>";
}
let calYM=null;
function openCalendar(){
 const[y,m]=state.date.split("-").map(Number);
 calYM={y:y,m:m};
 lockBodyScroll(true);
 renderCalendar();
}
function calMove(delta){
 let{y,m}=calYM;m+=delta;
 if(m<1){m=12;y--}if(m>12){m=1;y++}
 calYM={y:y,m:m};renderCalendar();
}
function calGoToday(){
 const now=new Date();
 calYM={y:now.getFullYear(),m:now.getMonth()+1};
 renderCalendar();
}
function pickDate(ds){
 if(!isValidDate(ds))return;
 closeOverlay();
 commit(s=>{s.date=ds});
}
function renderCalendar(){
 const{y,m}=calYM;
 const today=todayStr();
 const first=new Date(y,m-1,1);
 const startDow=first.getDay();
 const lastDay=new Date(y,m,0).getDate();
 const prevLast=new Date(y,m-1,0).getDate();
 let cells="";
 for(let i=0;i<42;i++){
  let cy=y,cm=m,cd=i-startDow+1,other=false;
  if(cd<1){cm=m-1;if(cm<1){cm=12;cy=y-1}cd=prevLast+cd;other=true}
  else if(cd>lastDay){cm=m+1;if(cm>12){cm=1;cy=y+1}cd=cd-lastDay;other=true}
  const ds=cy+"-"+String(cm).padStart(2,"0")+"-"+String(cd).padStart(2,"0");
  const hol=holidayName(ds);
  const dow=new Date(cy,cm-1,cd).getDay();
  const cls="calday"+(other?" other":"")+((hol||dow===0)?" holiday":"")
   +(ds===today?" today":"")+(ds===state.date?" selected":"");
  cells+='<button type="button" class="'+cls+'" onclick="pickDate(\''+ds+'\')" aria-label="'
   +esc(dateLabel(ds))+(hol?"、"+esc(hol):"")+(ds===today?"、今日":"")+'">'
   +'<span class="dnum">'+cd+"</span>"
   +(ds===today?'<span class="todaymark">今日</span>':"")
   +(hol?'<span class="hname">'+esc(hol)+"</span>":"")
   +"</button>";
  if(i>=startDow+lastDay-1&&(i+1)%7===0)break;
 }
 const selHol=holidayName(state.date);
 $("overlay").innerHTML='<div class="sheetwrap" onclick="if(event.target===this)closeOverlay()">'
  +'<div class="sheet" role="dialog" aria-modal="true" aria-label="購入日カレンダー"><button type="button" class="sheetclose" onclick="closeOverlay()">閉じる</button>'
  +'<div class="calhead"><button type="button" class="calnav" aria-label="前の月" onclick="calMove(-1)">‹</button>'
  +"<h2>"+y+"年"+m+"月</h2>"
  +'<button type="button" class="calnav" aria-label="次の月" onclick="calMove(1)">›</button></div>'
  +'<div class="calgrid">'
  +DOW.map((d,i)=>'<div class="caldow'+(i===0?" sun":"")+'">'+d+"</div>").join("")
  +cells+"</div>"
  +'<p class="calinfo">選択中：<b>'+esc(dateLabel(state.date))+"</b>"
  +(state.date===today?"（今日）":"")
  +(selHol?'　<span class="hol">'+esc(selHol)+"</span>":"")
  +'</p>'
  +'<div class="btnrow"><button type="button" class="btn" onclick="calGoToday()">今日の月へ</button>'
  +'<button type="button" class="btn" onclick="closeOverlay()">閉じる</button></div>'
  +"</div></div>";
}

/* ---------- 購入履歴 ---------- */
function periodRange(period){
 const now=new Date();const t=todayStr();
 const monday=(()=>{const d=new Date(now.getFullYear(),now.getMonth(),now.getDate());
  const diff=(d.getDay()+6)%7;d.setDate(d.getDate()-diff);return d})();
 const add=(d,n)=>{const x=new Date(d);x.setDate(x.getDate()+n);return dstr(x)};
 if(period==="week")return{from:dstr(monday),to:add(monday,6)};
 if(period==="lastweek")return{from:add(monday,-7),to:add(monday,-1)};
 if(period==="month")return{from:t.slice(0,7)+"-01",to:t.slice(0,7)+"-31"};
 if(period==="lastmonth"){
  const d=new Date(now.getFullYear(),now.getMonth()-1,1);
  return{from:dstr(d).slice(0,7)+"-01",to:dstr(d).slice(0,7)+"-31"};
 }
 return{from:"0000-01-01",to:"9999-12-31"};
}
function filteredHistory(){
 const r=periodRange(ui.histPeriod);
 const q=ui.histQ.trim();
 return state.history
  .filter(h=>h.date>=r.from&&h.date<=r.to)
  .filter(h=>!ui.histStore||h.store===ui.histStore)
  .filter(h=>!q||h.name.includes(q))
  .slice().sort((a,b)=>b.date.localeCompare(a.date));
}
function historyHTML(){
 const rawList=filteredHistory();
 const total=rawList.reduce((s,h)=>s+h.amount,0);
 const palette=ui.histSort==="freq";
 let list;
 if(palette){
  /* 定番品パレット：商品ごとに1行。価格は直近の目安だけ出す */
  const seen=new Map();
  for(const hst of rawList){
   const key=hst.cat+"|"+hst.name;
   if(!seen.has(key))seen.set(key,{...hst});
  }
  list=[...seen.values()].sort((a,b)=>purchaseCount(b.cat,b.name)-purchaseCount(a.cat,a.name)
   ||b.date.localeCompare(a.date)||a.name.localeCompare(b.name,"ja"));
 }else{
  /* 同じ品（商品名・個数・金額）は店・支払い方法が違っても1件にまとめて表示する */
  const seen=new Map();
  for(const hst of rawList){
   const key=[hst.cat,hst.name,hst.qty,hst.unitPrice,hst.amount].join("|");
   if(seen.has(key))seen.get(key).dupCount++;
   else seen.set(key,{...hst,dupCount:1});
  }
  list=[...seen.values()];
 }
 const periods=[["all","全部"],["week","今週"],["lastweek","先週"],["month","今月"],["lastmonth","先月"]];
 let h='<div class="pagehead"><span><button type="button" class="pillbtn" onclick="goView(\'list\')">‹ 戻る</button></span>'
  +'<h1>購入履歴</h1>'
  +'<span></span></div>'
  +'<div class="field" style="margin:10px 0 0"><input type="search" id="hist-q" placeholder="商品名で検索" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" value="'+esc(ui.histQ)+'" oninput="onHistSearch(this)"></div>'
  +'<div class="chips" role="group" aria-label="並び替えと期間">'
  +'<button type="button" class="chip" aria-pressed="'+(ui.histSort==="date")+'" onclick="setHistSort(\'date\')">新しい順</button>'
  +'<button type="button" class="chip" aria-pressed="'+(ui.histSort==="freq")+'" onclick="setHistSort(\'freq\')">よく買う順</button>'
  +'<span class="chipdiv" aria-hidden="true"></span>'
  +periods.map(([id,label])=>'<button type="button" class="chip" aria-pressed="'+(ui.histPeriod===id)+'" onclick="setHistPeriod(\''+id+'\')">'+label+"</button>").join("")
  +"</div>"
  +'<div class="field" style="margin:8px 0 0"><span class="lab">買った店</span>'
  +'<select id="hist-store" onchange="onHistStore(this)"><option value="">全部の店</option>'
  +allStores().map(s=>'<option value="'+esc(s)+'"'+(ui.histStore===s?" selected":"")+">"+esc(s)+"</option>").join("")
  +"</select></div>"
  +'<p class="muted" style="margin:8px 2px 0">'
  +(palette?list.length+"品":list.length+"件・"+yen(total))
  +(list.length?"（タップで再追加）":"")+"</p>";
 const rowHTML=item=>{
  const count=purchaseCount(item.cat,item.name);
  const inList=state.items.some(i=>i.cat===item.cat&&i.name===item.name);
  const sub=palette
   ?esc([...new Set([catOf(item.cat).label,item.store].filter(Boolean))].join(" ・ "))
   :esc([...new Set([catOf(item.cat).label,item.store,payLabel(item.payment)].filter(Boolean))].join(" ・ "))
    +(item.qty>1?" ・ 単価"+yen(item.unitPrice):"");
  const amt=palette
   ?'<span style="color:var(--muted);font-size:16px;font-weight:600">直近 </span>'+yen(item.unitPrice)
   :yen(item.amount);
  const swipeKey="hist:"+item.id;
  return '<div class="swipe-wrap"><div class="swipe-actions"><button type="button" class="swipe-act gray" aria-label="リストへ入れる" onclick="ui.swipeOpenKey=null;reAddHistory(\''+item.id+'\')">再追加</button><button type="button" class="swipe-act red" aria-label="履歴から削除" onclick="ui.swipeOpenKey=null;deleteHistoryItem(\''+item.id+'\')">削除</button></div>'
   +'<div class="card histcard swipe-front'+(ui.swipeOpenKey===swipeKey?" swipe-open":"")+(inList?" inlist":"")+'" ontouchstart="swipeStart(event)" ontouchmove="swipeMove(event)" ontouchend="swipeEnd(event,\''+swipeKey+'\')" ontouchcancel="swipeCancel()">'
   +'<button type="button" class="checkbox'+(ui.histChecked[item.id]?" on":"")+'" aria-label="'+esc(item.name)+'を選ぶ" aria-pressed="'+!!ui.histChecked[item.id]+'" onclick="toggleHistCheck(\''+item.id+'\')">'+(ui.histChecked[item.id]?"✓":"")+"</button>"
   +'<button type="button" class="histrow" style="flex:1" onclick="reAddHistory(\''+item.id+'\')" aria-label="'+esc(item.name)+(inList?"はリストに入っています":"をリストへ入れる")+'">'
   +'<span class="histmain"><span class="histname">'+esc(item.name)
   +(!palette&&item.qty>1?" ×"+item.qty:"")
   +(inList?'<span class="inlistbadge">✓ リストに入ってる</span>':"")
   +(count>1?'<span class="countbadge">'+count+"回買った</span>":"")+"</span>"
   +'<span class="histsub">'+sub+"</span></span>"
   +'<span class="histamt">'+amt+"</span></button>"
   +'<button type="button" class="minusbtn" aria-label="'+esc(item.name)+'を履歴から削除" onclick="deleteHistoryItem(\''+item.id+'\')">−</button></div></div>';
 };
 if(!list.length){
  h+='<div class="card"><p class="muted">この条件の購入履歴はありません。</p></div>';
 }else if(palette){
  h+=list.map(rowHTML).join("");
 }else{
  /* 新しい順：直近3日分だけ開いて、古い日付は折りたたむ */
  const groups=[];
  for(const item of list){
   const g=groups[groups.length-1];
   if(g&&g.date===item.date)g.items.push(item);
   else groups.push({date:item.date,items:[item]});
  }
  groups.forEach((g,idx)=>{
   const rows=g.items.map(rowHTML).join("");
   if(idx<3){
    h+='<div class="datehead">'+esc(g.date)+"</div>"+rows;
   }else{
    const n=g.items.reduce((s,i)=>s+(i.dupCount||1),0);
    const sum=g.items.reduce((s,i)=>s+i.amount*(i.dupCount||1),0);
    h+='<details class="histfold"><summary>'+esc(g.date)+"　"+n+"件・"+yen(sum)+"</summary>"+rows+"</details>";
   }
  });
 }
 const checkedIds=Object.keys(ui.histChecked).filter(id=>ui.histChecked[id]);
 if(checkedIds.length)
  h+='<div class="bottombar"><div class="bottominner">'
   +'<button type="button" class="sendbtn" style="background:var(--red-fill);color:#fff" onclick="deleteCheckedHistory()">選んだ'+checkedIds.length+'件を削除</button>'
   +"</div></div>";
 return h;
}
function toggleHistCheck(id){ui.histChecked[id]=!ui.histChecked[id];if(!ui.histChecked[id])delete ui.histChecked[id];render()}
function deleteCheckedHistory(){
 const ids=Object.keys(ui.histChecked).filter(id=>ui.histChecked[id]);
 if(!ids.length)return;
 const keys=new Set(ids.map(id=>{const hst=state.history.find(x=>x.id===id);return hst?histGroupKey(hst):null}).filter(Boolean));
 const n=state.history.filter(x=>keys.has(histGroupKey(x))).length;
 showDialog({main:"選んだ履歴を削除しますか？",
  sub:n+"件が消えます。リストは残ります。",
  cancel:"キャンセル",ok:"削除",danger:true,
  onOk:()=>{ui.histChecked={};commit(s=>{s.history=s.history.filter(x=>!keys.has(histGroupKey(x)))})}});
}
function toggleHistEdit(){ui.histEdit=!ui.histEdit;render()}
function histGroupKey(hst){return ui.histSort==="freq"?hst.cat+"|"+hst.name:[hst.cat,hst.name,hst.qty,hst.unitPrice,hst.amount].join("|")}
function deleteHistoryItem(id){
 const hst=state.history.find(x=>x.id===id);if(!hst)return;
 const key=histGroupKey(hst);
 const n=state.history.filter(x=>histGroupKey(x)===key).length;
 showDialog({main:"「"+hst.name+"」を購入履歴から削除しますか？",
  sub:ui.histSort==="freq"?"この商品の履歴"+n+"件が全部消えて、定番品パレットから外れます。":(n>1?"同じもの"+n+"件がまとめて消えます。":"この履歴だけ消えます。"),
  cancel:"キャンセル",ok:"削除",danger:true,
  onOk:()=>{commit(s=>{s.history=s.history.filter(x=>histGroupKey(x)!==key)})}});
}
function deleteAllHistory(){
 if(!state.history.length)return;
 showDialog({main:"購入履歴をすべて削除してもよろしいですか？",
  sub:state.history.length+"件が消えます。リストは残ります。",
  cancel:"キャンセル",ok:"削除",danger:true,
  onOk:()=>{ui.histEdit=false;commit(s=>{s.history=[]})}});
}
let histDraft=null;
function openHistEdit(id){
 const found=id?state.history.find(x=>x.id===id):null;
 if(id&&!found)return;
 const hst=found||{id:null,cat:ui.cat,name:"",qty:1,unitPrice:0,store:state.store,payment:state.payment,date:todayStr()};
 histDraft={...hst};lockBodyScroll(true);
 $("overlay").innerHTML='<div class="sheetwrap" onclick="if(event.target===this)closeOverlay()">'
  +'<div class="sheet" role="dialog" aria-modal="true"><button type="button" class="sheetclose" onclick="closeOverlay()">閉じる</button><h2>'+(hst.id?"履歴の編集":"履歴の追加")+"</h2>" 
  +'<div class="field"><span class="lab">商品名</span><input type="text" id="h-name" value="'+esc(hst.name)+'" placeholder="商品名" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false"></div>'
  +'<div class="field"><span class="lab">カテゴリ</span><select id="h-cat">'
  +CATS.map(c=>'<option value="'+c.id+'"'+(hst.cat===c.id?" selected":"")+">"+esc(c.label)+"</option>").join("")+"</select></div>"
  +'<div class="field"><span class="lab">個数</span><div class="qtyrow">'
  +'<button type="button" class="qtybtn" aria-label="個数を減らす" onclick="histQty(-1)">−</button>'
  +'<span class="qtynum" id="h-qty">'+hst.qty+"</span>"
  +'<button type="button" class="qtybtn" aria-label="個数を増やす" onclick="histQty(1)">＋</button></div></div>'
  +'<div class="field"><span class="lab">単価（1個の値段）</span>'
  +'<input type="text" id="h-price" inputmode="numeric" pattern="[0-9]*" enterkeyhint="done" value="'+fmt(hst.unitPrice)+'" oninput="fmtPriceInput(this);updateHistAmount()">'
  +'<div class="amountline" id="h-amount"></div></div>'
  +'<div class="field"><span class="lab">買った店</span><select id="h-store">'
  +STORES.map(x=>'<option value="'+esc(x)+'"'+(hst.store===x?" selected":"")+">"+esc(x)+"</option>").join("")+"</select></div>"
  +'<div class="field"><span class="lab">支払い方法</span><select id="h-pay">'
  +PAYMENTS.map(x=>'<option value="'+x.id+'"'+(hst.payment===x.id?" selected":"")+">"+esc(x.label)+"</option>").join("")+"</select></div>"
  +'<div class="field"><span class="lab">買った日</span><input type="date" id="h-date" value="'+esc(hst.date)+'"></div>'
  +'<div class="btnrow"><button type="button" class="btn" onclick="closeOverlay()">閉じる</button>'
  +'<button type="button" class="btn primary" onclick="saveHistEdit()">保存</button></div>'
  +"</div></div>";
 updateHistAmount();
}
function histQty(d){histDraft.qty=Math.min(99,Math.max(1,histDraft.qty+d));$("h-qty").textContent=histDraft.qty;updateHistAmount()}
function updateHistAmount(){
 const v=parsePrice($("h-price").value)||0;
 $("h-amount").innerHTML="単価"+yen(v)+" × "+histDraft.qty+" ＝ <b>"+yen(v*histDraft.qty)+"</b>";
}
function saveHistEdit(){
 const name=$("h-name").value.trim();
 if(!name){toast("商品名を入れてね",true);return}
 const price=parsePrice($("h-price").value);
 if(!(price>0)){toast("単価は1円以上の数字で入れてね",true);return}
 const date=$("h-date").value;
 if(!isValidDate(date)){toast("買った日を確認してね",true);return}
 const ok=commit(s=>{
  let hst=histDraft.id?s.history.find(x=>x.id===histDraft.id):null;
  if(!hst){hst={id:uid()};s.history.unshift(hst)}
  hst.cat=$("h-cat").value;
  hst.name=name;hst.qty=histDraft.qty;hst.unitPrice=price;hst.amount=price*histDraft.qty;
  hst.store=$("h-store").value;hst.payment=$("h-pay").value;hst.date=date;
 },{render:false});
 if(!ok)return;
 closeOverlay();render();centerPopup("保存しました\n購入履歴");
}
function onHistSearch(el){
 ui.histQ=el.value;
 const pos=el.selectionStart;
 render();
 const next=$("hist-q");
 if(next){focusNoScroll(next);try{next.setSelectionRange(pos,pos)}catch(e){}}
}
function setHistPeriod(p){ui.histPeriod=p;render()}
function setHistSort(v){ui.histSort=(v==="freq")?"freq":"date";render()}
function onHistStore(el){ui.histStore=el.value;render()}
function reAddHistory(histId){
 const hst=state.history.find(x=>x.id===histId);if(!hst)return;
 const dup=state.items.some(i=>i.cat===hst.cat&&i.name===hst.name&&!i.checked);
 if(dup){toast("「"+hst.name+"」はもうリストに入っています");return}
 const item=createItem(hst.cat,hst.name);
 item.price=hst.unitPrice>0?hst.unitPrice:null;
 const ok=commit(s=>{s.items.push(item)},{render:false});
 if(!ok)return;
 toast("「"+hst.name+"」を"+catOf(hst.cat).label+"タブへ入れました");
 render();
}
/* ---------- バックアップ ---------- */
function countsOf(s){
 const c={items:{},history:{},itemsTotal:0,historyTotal:0};
 for(const cat of CATS){c.items[cat.id]=0;c.history[cat.id]=0}
 for(const i of s.items){if(c.items[i.cat]!=null)c.items[i.cat]++;c.itemsTotal++}
 for(const h of s.history){if(c.history[h.cat]!=null)c.history[h.cat]++;c.historyTotal++}
 return c;
}
function countsText(c){
 return CATS.map(cat=>cat.label+" リスト"+c.items[cat.id]+"件・履歴"+c.history[cat.id]+"件").join("\n")
  +"\n合計 リスト"+c.itemsTotal+"件・履歴"+c.historyTotal+"件";
}
function makeBackup(){
 return JSON.stringify({
  app:"shopping-memo",version:1,exportedAt:new Date().toISOString(),
  state:{items:state.items,history:state.history,payment:state.payment,store:state.store,
   budgetFood:state.budgetFood,manualBalances:state.manualBalances}
 },null,1);
}
function validateBackup(text){
 let d=null;
 try{d=JSON.parse(text)}catch(e){return{error:"これは買い物メモのファイルではありません\n（ファイルが壊れているか、別のアプリのファイルです）"}}
 /* SMOKE・MY LIFEなど別アプリのバックアップは、ここで止める */
 if(!d||typeof d!=="object"||Array.isArray(d)||d.app!=="shopping-memo"||!d.state||typeof d.state!=="object")
  return{error:"これは買い物メモのファイルではありません\n別のアプリのファイルのようです"};
 const s=d.state;
 if(!Array.isArray(s.items)||!Array.isArray(s.history))
  return{error:"リストか購入履歴の形が正しくありません"};
 for(const i of s.items){
  if(!i||typeof i!=="object"||!CATS.some(c=>c.id===i.cat)||typeof i.name!=="string"
    ||!(i.price===null||i.price===undefined||(Number.isFinite(Number(i.price))&&Number(i.price)>=0))
    ||!(Math.round(Number(i.qty))>=1&&Math.round(Number(i.qty))<=99))
   return{error:"リストの項目に不正なものがあります"};
 }
 for(const h of s.history){
  if(!h||typeof h!=="object"||!CATS.some(c=>c.id===h.cat)||typeof h.name!=="string"
    ||!isValidDate(h.date)||!(Number(h.amount)>=0)||!(Number(h.unitPrice)>=0)
    ||!(Math.round(Number(h.qty))>=1&&Math.round(Number(h.qty))<=99))
   return{error:"購入履歴に不正なものがあります"};
  if(Math.round(Number(h.amount))!==Math.round(Number(h.unitPrice))*Math.round(Number(h.qty)))
   return{error:"購入履歴の金額が単価×個数と合いません"};
 }
 return{state:normalizeState(Object.assign({},s,{date:todayStr(),pendingBatch:null}))};
}
function backupFileName(){
 const now=new Date();
 const hm=String(now.getHours()).padStart(2,"0")+String(now.getMinutes()).padStart(2,"0");
 return "shopping-memo-backup-"+todayStr()+"-"+hm+".json";
}
async function exportBackupFile(){
 const name=backupFileName();
 const text=makeBackup();
 /* iOSでは共有シートから「ファイルに保存」が確実。使えなければダウンロード */
 try{
  const file=new File([text],name,{type:"application/json"});
  if(navigator.canShare&&navigator.canShare({files:[file]})&&navigator.share){
   await navigator.share({files:[file],title:"買い物メモ バックアップ"});
   centerPopup("バックアップしました\n"+name);
   render();return;
  }
 }catch(e){
  if(e&&e.name==="AbortError"){centerPopup("バックアップをやめました");return}
 }
 try{
  const blob=new Blob([text],{type:"application/json"});
  const a=document.createElement("a");
  a.href=URL.createObjectURL(blob);
  a.download=name;
  document.body.appendChild(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(a.href),4000);
  centerPopup("バックアップしました\n"+name);
  render();
 }catch(e){centerPopup("ファイルに保存できませんでした\nコピーを使ってね",true)}
}
async function exportBackupCopy(){
 const text=makeBackup();
 const ok=await copyText(text);
 centerPopup(ok?"バックアップをコピーしました":"コピーできませんでした\nファイルに保存を使ってね",!ok);
 if(ok)render();
}
function exportBackupDownload(){exportBackupFile()}
function onBackupFileChosen(el){
 const file=el&&el.files&&el.files[0];
 if(el)el.value="";
 if(!file)return;
 const done=text=>restoreFromText(text);
 const fail=()=>centerPopup("ファイルを読めませんでした\n今のデータはそのままです",true);
 try{
  if(file.text){file.text().then(done,fail);return}
 }catch(e){}
 try{
  const r=new FileReader();
  r.onload=()=>done(String(r.result||""));
  r.onerror=fail;
  r.readAsText(file);
 }catch(e){fail()}
}
function restoreFromText(text){
 if(!text||!String(text).trim()){centerPopup("バックアップが空です\n今のデータはそのままです",true);return}
 const v=validateBackup(String(text).trim());
 if(v.error){centerPopup("復元できません\n"+v.error+"\n今のデータはそのままです",true);return}
 const before=countsOf(state),after=countsOf(v.state);
 showDialog({
  main:"バックアップを復元しますか？",
  sub:"今のデータ\n"+countsText(before)+"\n\n復元後\n"+countsText(after)
   +"\n\n今のリストと購入履歴は置き換わります。",
  cancel:"キャンセル",ok:"復元する",
  onOk:()=>{
   const ok=commit(s=>{
    s.items=v.state.items;s.history=v.state.history;
    s.payment=v.state.payment;s.store=v.state.store;
    s.budgetFood=v.state.budgetFood;s.manualBalances=v.state.manualBalances;
    s.pendingBatch=null;
   },{render:false,quiet:true});
   if(!ok){centerPopup("復元できませんでした\n保存に失敗しました",true);return}
   const now=countsOf(state);
   const diffs=[];
   for(const cat of CATS){
    if(now.items[cat.id]!==after.items[cat.id])diffs.push(cat.label+"のリスト");
    if(now.history[cat.id]!==after.history[cat.id])diffs.push(cat.label+"の履歴");
   }
   render();
   centerPopup(diffs.length?("復元しましたが、件数が合わないものがあります\n"+diffs.join("、"))
    :"復元しました\n件数も合っています",!!diffs.length);
  }
 });
}
function importBackup(){
 const el=$("import-text");
 const text=el?el.value.trim():"";
 if(!text){centerPopup("バックアップの文字を貼り付けてね",true);return}
 restoreFromText(text);
}
/* ---------- 設定 ---------- */
function addCustomStore(){
 const el=$("set-newstore");const name=(el?el.value:"").trim();
 if(!name){centerPopup("場所の名前を入れてね",true);return}
 if(allStores().includes(name)){centerPopup("もうあります\n"+name,true);return}
 if(commit(s=>{s.customStores=[...(s.customStores||[]),name]}))centerPopup("追加しました\n"+name);
}
function removeCustomStore(name){
 showDialog({main:"「"+name+"」を買う場所から消しますか？",sub:"購入履歴はそのまま残ります。",
  cancel:"キャンセル",ok:"消す",danger:true,
  onOk:()=>{commit(s=>{s.customStores=(s.customStores||[]).filter(x=>x!==name);if(s.store===name)s.store="コンビニ"})}});
}
function settingsHTML(){
 const bv=balancesView();
 const queue=readQueue();
 const c=countsOf(state);
 let h='<div class="pagehead"><span><button type="button" class="pillbtn" onclick="goView(\'list\')">‹ 戻る</button></span>'
  +'<h1>設定</h1><span></span></div>';
 h+='<div class="card"><details class="histfold" style="margin-top:0"><summary style="font-size:16px;color:var(--text);padding:2px">カテゴリの説明</summary><ul class="deflist">'
  +CATS.map(cat=>"<li><b>"+esc(cat.label)+"</b><span>"+esc(cat.desc)+"</span></li>").join("")
  +'</ul><p class="muted small">家計簿へ送るときは、食品は食費、日用品と雑貨は雑費、タバコはタバコになります。</p></details></div>';
 h+='<div class="card"><h2>買う場所</h2>'
  +'<p class="muted small">今の場所：'+esc(allStores().join("／"))+"</p>"
  +'<div class="field" style="margin:0"><span class="lab">場所を追加</span>'
  +'<div class="inrow"><input type="text" id="set-newstore" placeholder="例：セリア" autocomplete="off">'
  +'<button type="button" class="btn primary" onclick="addCustomStore()">追加</button></div></div>'
  +(state.customStores.length?'<div class="btnrow">'+state.customStores.map(x=>'<button type="button" class="btn small danger" onclick="removeCustomStore(\''+esc(x)+'\')">'+esc(x)+'を消す</button>').join("")+"</div>":"")
  +"</div>";
 h+='<div class="card"><h2>食品の予算</h2>'
  +'<div class="field" style="margin:0"><span class="lab">1か月の食品予算（円、空欄でなし）</span>'
  +'<div class="inrow"><input type="text" id="set-budget" inputmode="numeric" pattern="[0-9]*" enterkeyhint="done" placeholder="例：30,000" value="'
  +(state.budgetFood?fmt(state.budgetFood):"")+'" oninput="fmtPriceInput(this)">'
  +'<button type="button" class="btn primary" onclick="saveBudget()">保存</button></div></div>'
  +'<p class="muted small">表示はリストの上に出ます。今月使った額は購入履歴の食品から計算します。</p></div>';
 h+='<div class="card"><h2>残高の控え</h2>'
  +(bv.status==="ok"
    ?'<p class="muted">MY LIFEの残高を読めています。リストの残高はMY LIFEの実残高です。</p>'
    :'<p class="muted">MY LIFEの残高が読めないときだけ、ここに入れた控えを表示します。MY LIFEの残高は書き換えません。</p>')
  +'<div class="balgrid">'
  +PAYMENTS.map(p=>'<div class="field"><span class="lab">'+esc(p.label)+'（円）</span>'
    +'<input type="text" id="set-bal-'+p.id+'" inputmode="numeric" pattern="[0-9]*" enterkeyhint="done" placeholder="例：3,000" value="'
    +esc(state.manualBalances[p.id]?fmt(parsePrice(state.manualBalances[p.id])||0):"")+'" oninput="fmtPriceInput(this)"></div>').join("")
  +"</div>"
  +'<button type="button" class="btn primary" style="width:100%" onclick="saveManualBalances()">控えを保存</button></div>';
 h+='<div class="card"><h2>MY LIFE連携の鍵</h2>'
  +'<p class="muted small">GitHubの非公開データ（my-data）へ送るための鍵。iPhoneの中だけに保存され、バックアップには入りません。</p>'
  +'<div class="field" style="margin:0"><span class="lab">連携の鍵</span>'
  +'<input type="password" id="set-linkkey" autocomplete="off" placeholder="鍵を貼り付け" value="'+esc(linkKey())+'"></div>'
  +'<div style="display:flex;gap:8px;margin-top:10px"><button type="button" class="btn primary" style="flex:1" onclick="saveLinkKey()">鍵を保存</button>'
  +'<button type="button" class="btn" style="flex:1" onclick="testLink()">接続テスト</button></div>'
  +(linkKey()?'<p class="muted small">鍵は入っています。「MY LIFEへ」はGitHub経由で送ります。</p>':'<p class="muted small">鍵が入っていない間は、今まで通り保留になります。</p>')
  +"</div>";
 h+='<div class="card"><h2>MY LIFEへの送信</h2>'
  +(queue.length
    ?'<p>保留中が'+queue.length+'件あります。</p>'
     +'<p class="muted small">MY LIFEと同じ場所（同じサイト）で開くと送れます。</p>'
     +'<div style="display:flex;gap:8px"><button type="button" class="btn primary" style="flex:1" onclick="retryQueue()">保留を送る</button>'
     +'<button type="button" class="btn danger" style="flex:1" onclick="cancelQueue()">保留を取り消す</button></div>'
    :'<p class="muted">保留中の送信はありません。</p>')
  +"</div>";
 h+='<div class="card"><h2>バックアップ</h2>'
  +'<p class="muted">合計 リスト'+c.itemsTotal+'件・履歴'+c.historyTotal+'件<br>'
  +'<span class="small">'+CATS.map(cat=>esc(cat.label)+" "+c.items[cat.id]+"/"+c.history[cat.id]).join("　")+"</span></p>"
  +'<input type="file" id="import-file" accept=".json,application/json,text/plain" style="display:none" onchange="onBackupFileChosen(this)">'
  +'<div style="display:flex;gap:8px"><button type="button" class="btn primary" style="flex:1" onclick="exportBackupFile()">ファイルに保存</button>'
  +'<button type="button" class="btn primary" style="flex:1" onclick="document.getElementById(\'import-file\').click()">ファイルで復元</button></div>'
  +'<p class="muted small">保存先を選ぶ画面が出たら、「ファイルに保存」を選んでね。ファイル名は日付入りです。</p>'
  +'<details class="histfold"><summary>文字でコピー・復元（普段は使わない）</summary>'
  +'<div class="btnrow"><button type="button" class="btn small" onclick="exportBackupCopy()">文字でコピー</button></div>'
  +'<div class="field" style="margin-top:14px"><span class="lab">文字で復元する場合は貼り付け</span>'
  +'<textarea id="import-text" placeholder="バックアップの文字を貼り付け"></textarea></div>'
  +'<button type="button" class="btn" style="width:100%" onclick="importBackup()">貼り付けた文字で復元</button></details>'
  +'<p class="muted small">壊れたバックアップは、今のデータを触らずに拒否します。</p></div>';
 h+='<div class="card"><h2>初期化</h2>'
  +'<p class="muted small">リスト・購入履歴・予算・残高の控えを全部消して、最初に戻します。</p>'
  +'<button type="button" class="btn danger" style="width:100%" onclick="resetAll()">初期化する</button></div>';
 h+='<div class="card"><h2>アプリ</h2>'
  +'<p class="muted">買い物メモ '+APP_VERSION+"</p>"
  +'<button type="button" class="btn fullbtn" onclick="updateApp(this)">更新</button></div>';
 return h;
}
function resetAll(){
 showDialog({main:"初期化しますか？",
  sub:"リスト・購入履歴・予算・残高の控えが全部消えます。戻せません。",
  cancel:"キャンセル",ok:"初期化する",
  onOk:()=>{
   try{localStorage.removeItem(KEY);localStorage.removeItem(QUEUE_KEY)}catch(e){}
   state=seedState();persist();ui.view="list";render();
   centerPopup("初期化しました");
  }});
}
function saveBudget(){
 const el=$("set-budget");
 const v=el?parsePrice(el.value):null;
 if(Number.isNaN(v)){centerPopup("予算は数字で入れてね",true);return}
 if(commit(s=>{s.budgetFood=v||0},{render:false,quiet:true})){render();centerPopup("保存しました\n食品の予算 "+(v?yen(v):"なし"))}
 else centerPopup("保存できませんでした",true);
}
function saveManualBalances(){
 const vals={};
 for(const p of PAYMENTS){
  const el=$("set-bal-"+p.id);
  const v=el?parsePrice(el.value):null;
  if(Number.isNaN(v)){centerPopup(p.label+"の控えは数字で入れてね",true);return}
  vals[p.id]=v==null?"":String(v);
 }
 if(commit(s=>{s.manualBalances=vals},{render:false,quiet:true})){render();centerPopup("保存しました\n残高の控え")}
 else centerPopup("保存できませんでした",true);
}

/* ===== v1.9.3 監査室＋自動更新（MY LIFE v10.40.352と共通基準） =====
   基準指紋はMY LIFEのAUDIT_CRITERIAをそのまま埋め込み、想定指紋と照合する。
   件数・Lint基準はアプリ固有のため買い物メモ側で別に持つ（共通部分 contrast/tap/font/cardGap は同一値）。 */
const AUDIT_CRITERIA=Object.freeze({contrastText:4.5,contrastLarge:3,contrastIcon:3,tapMin:44,fontMin:16,cardGapMin:7.5,cardGapMax:32,lint:Object.freeze({cssColor:98,important:54,inline:34,zIndex:47,fixedAbsolute:49}),counts:Object.freeze({money:10,real:53,mechScreens:114,tutorial:21,realPatterns:264})});
const AUDIT_CRITERIA_FINGERPRINT_EXPECTED="fe0b4eb8-277"; /* MY LIFE現行指紋へ追随（旧73c62b80-278）。埋め込み基準はMY LIFE現行値（Lint98/54/34/47/49・機械114画面・現実264件）で、緩める変更ではない。件数・Lint基準はアプリ固有のまま */
function auditCriteriaFingerprint(c){const t=JSON.stringify(c||AUDIT_CRITERIA);let h=0x811c9dc5;for(let i=0;i<t.length;i++){h^=t.charCodeAt(i);h=Math.imul(h,0x01000193)>>>0}return h.toString(16).padStart(8,"0")+"-"+t.length}
const SHO_AUDIT_LINT=Object.freeze({important:1,inline:35,cssColor:33});
const SHO_AUDIT_COUNTS=Object.freeze({real:53,mechScreens:12,static:35}); /* v1.9.18: 利用期間の判定追加で実動作44→53・静的31→35。基準を緩める変更ではない */
function auditHTML(){
 const last=__auditLastText||(()=>{try{return localStorage.getItem(KEY+"-audit-last-text")||""}catch(e){return""}})();
 return '<div class="pagehead"><span><button type="button" class="pillbtn" onclick="goView(\'list\')">‹ 戻る</button></span>'
  +'<h1>監査室</h1><span></span></div>'
  +'<div class="card"><p class="muted">MY LIFEと同じ基準（コントラスト・タップ・文字・出口・太さ・iPhoneっぽさ1〜6）で、このアプリを点検します。連動（残高・鍵・初期化しても連携保持）も確認します。</p>'
  +'<p><b>基準指紋 '+auditCriteriaFingerprint()+'（想定 '+AUDIT_CRITERIA_FINGERPRINT_EXPECTED+'・MY LIFE共通）</b></p>'
  +'<button type="button" class="btn primary fullbtn" id="auditRunButton" onclick="runShoAudit()">自動監査フル開始</button>'
  +'<button type="button" class="btn fullbtn-gap" id="auditCopyButton" onclick="auditCopyResult()">結果コピー</button>'
  +'<p class="muted" id="auditStatus" role="status"></p>'
  +'<pre class="audit-result" id="auditResult" tabindex="0">'+esc(last)+'</pre></div>';
}
/* ---- 自動更新の共通部（updateApp/checkAutoUpdate本体は既存関数を差し替え済み） ---- */
let __newVer="",__updateReloading=false,__updateRetryTimer=null,__reloadCount=0,__reloadStub=false;
const DRAFT_KEY=KEY+"-draft-before-update";
function snapshotDraft(){
 try{
  const fields={};
  document.querySelectorAll("input[id],textarea[id],select[id]").forEach(el=>{
   if(el.type==="file"||el.id==="set-linkkey")return; /* 連携の鍵は下書きに残さない */
   fields[el.id]={v:el.value,c:!!el.checked};
  });
  sessionStorage.setItem(DRAFT_KEY,JSON.stringify({fields,view:ui.view,cat:ui.cat,receipt:receipt,scrollY:window.scrollY||0,at:Date.now()}));
  sessionStorage.setItem("shopping-memo-restore",JSON.stringify({view:ui.view==="audit"?"settings":ui.view,cat:ui.cat}));
  return true;
 }catch(e){return false}
}
function restoreDraft(){
 try{
  const raw=sessionStorage.getItem(DRAFT_KEY);if(!raw)return false;
  sessionStorage.removeItem(DRAFT_KEY);
  const d=JSON.parse(raw);if(!d||Date.now()-(d.at||0)>30*60000)return false;
  if(d.view&&["list","history","settings","send","audit"].includes(d.view)){ui.view=d.view;if(d.cat)ui.cat=d.cat;if(d.receipt)receipt=d.receipt;render()}
  Object.entries(d.fields||{}).forEach(([id,f])=>{const el=document.getElementById(id);if(!el||el.type==="file"||id==="set-linkkey")return;if(el.type==="checkbox"||el.type==="radio")el.checked=!!f.c;else el.value=f.v});
  if(d.scrollY)window.scrollTo(0,d.scrollY);
  return true;
 }catch(e){return false}
}
function updateInputFocused(){try{const a=document.activeElement;return !!(a&&(a.isContentEditable||/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName||"")))}catch(e){return false}}
function updateReloadBlockedReason(){
 if(__auditRunning)return "監査中";
 if(__updateReloading)return "更新中";
 if(ui.sending)return "送信中";
 try{if(document.hidden)return "画面非表示"}catch(e){}
 if(updateInputFocused())return "入力中";
 const ov=document.getElementById("overlay");
 if(ov&&ov.children.length)return ov.querySelector(".dialogwrap")?"確認表示中":"シート表示中";
 return "";
}
function showUpdatePending(){
 document.querySelectorAll(".updatebtn").forEach(b=>{if(__newVer)b.textContent="更新あり"});
}
function scheduleAutoUpdateRetry(){
 if(__updateRetryTimer)return;
 __updateRetryTimer=setTimeout(()=>{__updateRetryTimer=null;maybeAutoUpdate()},1000);
}
function maybeAutoUpdate(){
 if(!__newVer||__updateReloading)return false;
 showUpdatePending();
 if(updateReloadBlockedReason()){scheduleAutoUpdateRetry();return false}
 if(__updateRetryTimer){clearTimeout(__updateRetryTimer);__updateRetryTimer=null}
 updateApp();return true;
}
function onNewVersionFound(v){
 if(!v||!isNewerVersion(v))return false;
 __newVer=v;showUpdatePending();maybeAutoUpdate();return true;
}
document.addEventListener("focusout",()=>{if(__newVer)setTimeout(maybeAutoUpdate,0)});

/* ---- 監査 ---- */
function auditHash(text){let h=0x811c9dc5;for(let i=0;i<text.length;i++){h^=text.charCodeAt(i);h=Math.imul(h,0x01000193)>>>0}return h.toString(16).padStart(8,"0")+"-"+text.length}
function auditParseColor(c){const m=String(c||"").match(/rgba?\(([^)]+)\)/);if(!m)return null;const p=m[1].split(",").map(x=>parseFloat(x));return{r:p[0],g:p[1],b:p[2],a:p.length>3?p[3]:1}}
function auditLuminance(c){const f=v=>{v/=255;return v<=0.03928?v/12.92:Math.pow((v+0.055)/1.055,2.4)};return 0.2126*f(c.r)+0.7152*f(c.g)+0.0722*f(c.b)}
function auditContrast(fg,bg){const l1=auditLuminance(fg),l2=auditLuminance(bg);return(Math.max(l1,l2)+0.05)/(Math.min(l1,l2)+0.05)}
function auditEffectiveBg(el){
 let node=el,acc=null;
 while(node&&node!==document.documentElement){
  const c=auditParseColor(getComputedStyle(node).backgroundColor);
  if(c&&c.a>0){
   if(!acc)acc={...c};
   else acc={r:c.r*(1-acc.a)+acc.r*acc.a,g:c.g*(1-acc.a)+acc.g*acc.a,b:c.b*(1-acc.a)+acc.b*acc.a,a:acc.a+c.a*(1-acc.a)};
   if(acc.a>=0.99)return acc;
  }
  node=node.parentElement;
 }
 const base={r:242,g:242,b:247,a:1};
 if(!acc)return base;
 return{r:base.r*(1-acc.a)+acc.r*acc.a,g:base.g*(1-acc.a)+acc.g*acc.a,b:base.b*(1-acc.a)+acc.b*acc.a,a:1};
}
function auditVisible(el){
 let node=el;
 while(node&&node!==document.documentElement){
  if(node.hidden)return false;
  const cs=getComputedStyle(node);
  if(cs.display==="none"||cs.visibility==="hidden")return false;
  node=node.parentElement;
 }
 return true;
}
function auditLabel(el){
 const t=(el.textContent||"").trim().replace(/\s+/g," ").slice(0,24);
 return(el.tagName.toLowerCase()+(el.id?"#"+el.id:"")+(el.className&&typeof el.className==="string"?"."+el.className.trim().split(/\s+/).join("."):"")+"「"+t+"」").slice(0,90);
}
function auditCheckScreen(name,results){
 const fails=[];
 const textEls=[...document.body.querySelectorAll("h1,h2,h3,p,span,small,b,strong,label,li,button,a,summary,div,pre")].filter(el=>{
  if(!auditVisible(el))return false;
  return[...el.childNodes].some(n=>n.nodeType===3&&n.textContent.trim());
 });
 let contrastChecked=0;
 for(const el of textEls){
  const cs=getComputedStyle(el);
  const size=parseFloat(cs.fontSize)||0;
  const weight=parseInt(cs.fontWeight,10)||400;
  if(size<AUDIT_CRITERIA.fontMin)fails.push("文字"+size+"px "+auditLabel(el));
  if(![400,600,700].includes(weight))fails.push("太さ"+weight+" "+auditLabel(el));
  const text=(el.textContent||"").trim();
  if(/[0-9A-Za-z\u3040-\u30ff\u3400-\u9fff]/.test(text)&&!el.disabled){
   const fg=auditParseColor(cs.color);
   if(fg){
    const ratio=auditContrast(fg,auditEffectiveBg(el));
    const large=size>=24||(size>=18.66&&weight>=700);
    const need=large?AUDIT_CRITERIA.contrastLarge:AUDIT_CRITERIA.contrastText;
    contrastChecked++;
    if(ratio<need)fails.push("コントラスト"+ratio.toFixed(2)+"<"+need+" "+auditLabel(el));
   }
  }
 }
 const tapEls=[...document.body.querySelectorAll("button,a,input,select,textarea,summary,[role='button']")].filter(el=>auditVisible(el));
 let tapChecked=0;
 for(const el of tapEls){
  if(el.type==="file"||el.type==="hidden")continue;
  const cs=getComputedStyle(el);
  const rect=el.getBoundingClientRect?el.getBoundingClientRect():{width:0,height:0};
  const h=rect.height>0?rect.height:(parseFloat(cs.minHeight)||parseFloat(cs.height)||0);
  const w=rect.width>0?rect.width:(parseFloat(cs.minWidth)||parseFloat(cs.width)||0);
  tapChecked++;
  if(h<AUDIT_CRITERIA.tapMin)fails.push("タップ高さ"+Math.round(h)+"px "+auditLabel(el));
  if(w>0&&w<AUDIT_CRITERIA.tapMin)fails.push("タップ幅"+Math.round(w)+"px "+auditLabel(el));
 }
 const vw=window.innerWidth||0;
 if(vw>0){
  for(const el of tapEls){
   const rect=el.getBoundingClientRect?el.getBoundingClientRect():{width:0,height:0,left:0,right:0};
   if(rect.width>0&&(rect.left<-1||rect.right>vw+1))fails.push("横はみ出し "+auditLabel(el));
   const t=(el.textContent||"").trim();
   if(el.tagName==="BUTTON"&&!el.classList.contains("swipe-act")&&t.length>0&&t.length<=4&&rect.height>60)fails.push("短いボタンの縦折れ疑い 高さ"+Math.round(rect.height)+"px "+auditLabel(el));
  }
  const hd=document.querySelector("header.top");
  if(hd){
   const hr=hd.getBoundingClientRect();
   if(hr.height>260)fails.push("ヘッダー縦伸び "+Math.round(hr.height)+"px");
   const hb=[...hd.querySelectorAll("button")].map(el=>({el,r:el.getBoundingClientRect()})).filter(x=>x.r.width>0);
   const vt=hd.querySelector(".vertext"),hs=hd.querySelector(".headsub");
   if(vt&&vt.scrollWidth>vt.clientWidth+1)fails.push("ヘッダータイトル切れ "+vt.scrollWidth+">"+vt.clientWidth);
   if(hs&&!/^v[0-9]+\.[0-9]+$/.test((hs.textContent||"").trim()))fails.push("ヘッダー版が短い形でない「"+(hs.textContent||"").trim()+"」");
   for(const el of [vt,hs]){if(!el)continue;const r=el.getBoundingClientRect();if(r.width<=0)continue;
    for(const x of hb){const ox=Math.min(r.right,x.r.right)-Math.max(r.left,x.r.left);
     const oy=Math.min(r.bottom,x.r.bottom)-Math.max(r.top,x.r.top);
     if(ox>4&&oy>4)fails.push("ヘッダー文字がボタンに隠れる "+auditLabel(el)+" / "+auditLabel(x.el))}}
   const cap=hd.querySelector(".headbtns");
   if(cap){const cs=getComputedStyle(cap);
    if(cs.columnGap!=="8px")fails.push("ヘッダーボタン分離gapが8pxでない "+cs.columnGap);
    for(const x of hb.filter(x=>cap.contains(x.el))){const bs=getComputedStyle(x.el);const rad=parseFloat(bs.borderTopLeftRadius)||0;
     if(rad<22)fails.push("ヘッダーボタン角丸が小さい "+auditLabel(x.el)+" "+rad+"px");
     if(bs.backgroundColor==="transparent"||bs.backgroundColor==="rgba(0, 0, 0, 0)")fails.push("ヘッダーボタン背景なし "+auditLabel(x.el))}}
   for(let i=0;i<hb.length;i++)for(let j=i+1;j<hb.length;j++){
    const a=hb[i].r,b=hb[j].r;
    const ox=Math.min(a.right,b.right)-Math.max(a.left,b.left);
    const oy=Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top);
    if(ox>4&&oy>4)fails.push("ヘッダーボタン重なり "+auditLabel(hb[i].el)+" / "+auditLabel(hb[j].el));
   }
  }
  const bb=document.querySelector(".bottombar");
  if(bb){const br=bb.getBoundingClientRect();if(br.height>120)fails.push("下バーが高すぎて被る "+Math.round(br.height)+"px")}
 }
 results.push({name,ok:fails.length===0,detail:"文字"+textEls.length+"件・コントラスト"+contrastChecked+"件・タップ"+tapChecked+"件"+(fails.length?" / "+fails.slice(0,12).join(" ; "):"")});
}
function auditProgressSet(done,total,label){
 const bar=document.getElementById("auditProgress");if(!bar)return;
 const pct=total>0?Math.min(100,Math.round(done/total*100)):0;
 bar.classList.add("on");bar.setAttribute("aria-valuenow",String(pct));
 const fill=document.getElementById("auditProgressFill");if(fill)fill.style.width=pct+"%";
 const lab=document.getElementById("auditProgressLabel");
 if(lab)lab.textContent="監査中… "+label+" "+done+"/"+total+"（"+pct+"%）";
}
function auditProgressHide(){const bar=document.getElementById("auditProgress");if(bar)bar.classList.remove("on")}
async function runShoAudit(){
 if(__auditRunning)return __auditLastText;
 __auditRunning=true;__auditSuppressed=0;
 auditProgressSet(0,14,"静的検査");
 const status=document.getElementById("auditStatus");
 const runBtn=document.getElementById("auditRunButton");
 if(runBtn)runBtn.disabled=true;
 if(status)status.textContent="監査中…";
 const sections=[];const warns=[];
 const realState=state;
 const saved={};
 [KEY,QUEUE_KEY,MYLIFE_KEY,MYLIFE_LAST_SAVED_KEY,LINK_KEY,LINK_BAL_KEY,TRIAL_LOCK_KEY,LINK_VERIFIED_KEY].forEach(k=>{try{saved[k]=localStorage.getItem(k)}catch(e){saved[k]=null}});
 const realHash=auditHash(JSON.stringify(realState));
 const prevUi={...ui},prevReceipt=receipt,prevFetch=window.fetch;
 try{
  const stat=[];const sadd=(name,ok,detail)=>stat.push({name,ok:!!ok,detail:detail||""});
  let source="",sourceNote="";
  try{const parts=[];for(const u of [location.pathname,"css/base.css","js/app.js"]){const r=await fetch(u+"?audit="+Date.now(),{cache:"no-store"});parts.push(await r.text())}source=parts.join("\n");window.__shoCss=parts[1]||"";sourceNote="取得版から検査（index+css+js）"}
  catch(e){sourceNote="取得失敗: "+(e&&e.message||e)}
  sadd("公開ファイル取得",source.length>10000,sourceNote+" "+source.length+"文字");
  const styleText=window.__shoCss||"";
  const smallFonts=[...source.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)].filter(m=>parseFloat(m[1])<AUDIT_CRITERIA.fontMin);
  sadd("静的 文字16px未満なし",smallFonts.length===0,smallFonts.length+"件");
  const heavy=[...source.matchAll(/font-weight:\s*(\d+)/g)].filter(m=>![400,600,700].includes(parseInt(m[1],10)));
  sadd("静的 太さ400/600/700のみ",heavy.length===0,heavy.length+"件");
  const important=(source.match(/!important/g)||[]).length;
  const inline=(source.match(/\sstyle="/g)||[]).length;
  const cssColor=(styleText.match(/#[0-9a-fA-F]{3,8}\b/g)||[]).length;
  sadd("静的 Lint上限（買い物メモ基準）",important<=SHO_AUDIT_LINT.important&&inline<=SHO_AUDIT_LINT.inline&&cssColor<=SHO_AUDIT_LINT.cssColor,
   "important "+important+"/"+SHO_AUDIT_LINT.important+" inline "+inline+"/"+SHO_AUDIT_LINT.inline+" 直書きカラー "+cssColor+"/"+SHO_AUDIT_LINT.cssColor);
  sadd("基準指紋がMY LIFE想定と一致",auditCriteriaFingerprint()===AUDIT_CRITERIA_FINGERPRINT_EXPECTED,auditCriteriaFingerprint()+"（想定 "+AUDIT_CRITERIA_FINGERPRINT_EXPECTED+"）");
  const broken=JSON.parse(JSON.stringify(AUDIT_CRITERIA));broken.contrastText=3;broken.tapMin=32;broken.fontMin=12;
  sadd("緩めた基準を指紋で検出",auditCriteriaFingerprint(broken)!==AUDIT_CRITERIA_FINGERPRINT_EXPECTED,auditCriteriaFingerprint(broken));
  sadd("iPhone1 文字階層",styleText.includes("h1,h2,h3,strong,b{font-weight:700}"),"見出し700・本文400");
  sadd("iPhone2 余白リズム",styleText.includes("margin-top:12px"),"カード間隔12px（基準"+AUDIT_CRITERIA.cardGapMin+"〜"+AUDIT_CRITERIA.cardGapMax+"）");
  sadd("iPhone3 区切り線",/border-top:1px solid var\(--line\)/.test(styleText),"行に1px区切り線");
  sadd("iPhone4 押した感触",(styleText.match(/:active/g)||[]).length>=3,(styleText.match(/:active/g)||[]).length+"件の:active");
  sadd("iPhone5 セーフエリア",(source.match(/safe-area-inset/g)||[]).length>=5&&source.includes("viewport-fit=cover"),(source.match(/safe-area-inset/g)||[]).length+"件・viewport-fitあり");
  sadd("iPhone6 ダークモード",styleText.includes("prefers-color-scheme:dark")&&styleText.includes("color-scheme:light dark"),"prefers-color-scheme対応");
  const hex=c=>({r:parseInt(c.slice(1,3),16),g:parseInt(c.slice(3,5),16),b:parseInt(c.slice(5,7),16),a:1});
  const darkPairs=[["#ffffff","#000000"],["#ffffff","#1c1c1e"],["#aeaeb2","#1c1c1e"],["#409cff","#1c1c1e"],["#409cff","#2c2c2e"],["#ff6961","#1c1c1e"],["#ffffff","#d70015"],["#ffffff","#0062cc"]];
  const darkMin=Math.min(...darkPairs.map(([f,b])=>auditContrast(hex(f),hex(b))));
  sadd("ダーク配色コントラスト",darkMin>=AUDIT_CRITERIA.contrastText,"最小"+darkMin.toFixed(2));
  sadd("出口文言（‹ 戻る/閉じる/キャンセル）",source.includes("‹ 戻る")&&source.includes("sheetclose")&&!source.includes("← "+"リスト")&&!source.includes('cancel:"'+'やめる"'),"左上シート閉じる含む");
  sadd("更新ボタン残置",source.includes("updatebtn")&&source.includes("updateApp(this)"),"更新ボタンあり");
  const mbStart=source.indexOf("function makeBackup()"),mbEnd=source.indexOf("function validateBackup");
  sadd("連携の鍵はバックアップ対象外（静的）",mbStart>=0&&mbEnd>mbStart&&!source.slice(mbStart,mbEnd).includes("LINK"),"makeBackupに鍵なし");
  sadd("ヘッダー監査ボタンは1つだけ",(source.match(/>監査<\/button>/g)||[]).length===1&&source.includes('class="headbtns"'),"入口"+(source.match(/>監査<\/button>/g)||[]).length+"件");
  sadd("枠線なし・青は文字色",styleText.includes(".pillbtn{min-height:44px;border:0")&&styleText.includes(".btn.primary{background:var(--soft);color:var(--blue)"),"ピル枠線なし・主ボタン薄グレー＋青文字");
  sadd("緑はトグルのみ",!styleText.includes("green-fill")&&(styleText.match(/background:var\(--green\)/g)||[]).length===2,"緑塗りはスイッチだけ");
  sadd("ヘッダーボタン折り返し防止",styleText.includes(".headbtns button{white-space:nowrap;height:44px;min-height:44px;min-width:44px")&&styleText.includes(".vertext{display:block;font-size:28px"),"タイトル28px・ボタン横書き固定44px");
  sadd("共通 配色（背景/カード/文字/青/赤/緑・昼夜）",
   ["--bg:#f2f2f7","--card:#ffffff","--text:#000000","--bg:#000000","--card:#1c1c1e","--text:#ffffff",
    "--blue:#0062cc","--blue:#409cff","--red:#d70015","--red:#ff6961","--green:#34c759","--green:#30d158"]
    .every(t=>styleText.includes(t)),"共通基準の色値が昼夜とも揃う");
  sadd("共通 カード角丸16・シート角丸20＋掴みバー",
   styleText.includes(".card{background:var(--card);border-radius:16px")
   &&styleText.includes(".listcard{background:var(--card);border-radius:16px")
   &&styleText.includes("border-radius:20px 20px 0 0")
   &&styleText.includes(".sheet::before")&&styleText.includes("width:36px;height:5px"),"カード16px・シート20px・掴みバーあり");
  sadd("共通 ヘッダー縦伸び防止・ボタン44px/16px",
   styleText.includes(".verrow{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:nowrap}")
   &&styleText.includes(".headbtns button{white-space:nowrap;height:44px;min-height:44px;min-width:44px;font-size:16px")
   &&styleText.includes(".vertext{display:block;font-size:28px;font-weight:700")
   &&!styleText.includes(".vertext{font-size:24px}"),"タイトル28px太字・ボタン横書き固定44px");
  sadd("共通 チェック丸・選択チップ・カレンダー選択日は青塗り",
   styleText.includes(".checkbox.on{background:var(--blue-fill)")
   &&styleText.includes('.chip[aria-pressed="true"]{background:var(--blue-fill)')
   &&styleText.includes(".calday.selected .dnum{background:var(--blue-fill)"),"青塗りは選択状態のみ");
  sadd("共通 主ボタン・送るボタンは薄グレー/白＋青文字",
   styleText.includes(".btn.primary{background:var(--soft);color:var(--blue)")
   &&styleText.includes(".sendbtn{pointer-events:auto;flex:1;min-height:52px;border:0;border-radius:999px;background:var(--card);color:var(--blue)"),"大きな青塗りなし");
  sadd("共通 更新表示文言（開始/完了＋版）",
   source.includes("アップデート"+"中です")&&source.includes("更新"+"完了")&&source.includes("買い物メモ \"+APP_VERSION"),"開始と完了の文言が共通形");
  sadd("共通 トースト黒ピル・完了1秒/取り消し3秒",
   styleText.includes(".toastmsg{background:var(--text);color:var(--bg);border-radius:999px")
   &&source.includes("isErr?30"+"00:1000"),"黒ピル（夜は白ピル）・1秒/3秒");
  sadd("共通 監査室の進み具合バー・主副ボタン",
   !!document.getElementById("auditProgress")&&styleText.includes(".audit-progress-fill")
   &&source.includes("自動監査フル開始")&&source.includes("結果コピー"),"バー実体＋開始/コピーボタンあり");
  sadd("共通 ヘッダーは日付なし・版は短く・スリムなカプセル",
   styleText.includes(".headbtns{display:flex;gap:8px;align-items:center;margin-left:auto;flex:none;background:transparent;border-radius:0;padding:0}")
   &&!styleText.includes(".headbtns button+button::before")
   &&source.includes("class=\"headsub\">'+esc(shortVersion())+\"")
   &&!source.includes("headsub\">'+esc(dateLabel")
   &&/^v[0-9]+\.[0-9]+$/.test(shortVersion()),"日付なし・"+shortVersion()+"・区切り線付きカプセル");
  sadd("共通 シェブロン統一28px青太字",styleText.includes('.histfold summary::after{content:" ›";color:var(--blue);font-size:28px;font-weight:700')&&styleText.includes(".calnav{width:44px;height:44px;border:0;border-radius:999px;background:var(--soft);color:var(--blue);font-size:28px;font-weight:700;line-height:1"),"MY LIFE・smokeと共通");
  sadd("共通 左スワイプ操作（灰色/赤ボタン）",styleText.includes(".swipe-act.red{background:var(--red-fill)}")&&styleText.includes(".swipe-act.gray{background:var(--muted)}")&&source.includes("swipeOpenKey"),"MY LIFE・smokeと共通、削除は確認付き");
  sadd("利用期間 7日・専用キー",source.includes("TRIAL_LOCK_DAYS=7")&&source.includes("TRIAL_LOCK_KEY=KEY+\"-trial-lock\""),"7日・端末内だけ");
  sadd("利用期間 例外は確認済みの鍵だけ",source.includes("function trialOwnerDevice()")&&source.includes("rec.digest===linkKeyDigest(key)")&&source.includes("locked:!owner&&effective>=expires"),"適当な文字列では開かない");
  sadd("利用期間 接続確認は対象リポジトリ一致",source.includes("j.full_name!==LINK_REPO")&&source.includes("markLinkKeyVerified()"),"404や別対象では確認扱いにしない");
  sadd("利用期間 終了画面とデータ保持",source.includes("利用期限が終了しました")&&source.includes("記録データは削除していません")&&source.includes("trialLockHTML(trial)"),"画面だけ止め、データは消さない");
  sections.push({title:"静的検査",rows:stat});

  /* テスト用データへ差し替え（本物は最後に復元） */
  const today=todayStr();
  state=normalizeState({
   items:[
    {id:"t1",cat:"food",name:"牛乳",price:200,qty:2,checked:true},
    {id:"t2",cat:"food",name:"パン",price:150,qty:1,checked:false},
    {id:"t3",cat:"daily",name:"洗剤",price:500,qty:1,checked:true},
    {id:"t4",cat:"zakka",name:"収納",price:1000,qty:1,checked:false},
    {id:"t5",cat:"tobacco",name:"タバコ",price:600,qty:1,checked:false}
   ],
   history:[
    {id:"h1",batchId:"b0",cat:"food",name:"牛乳",qty:1,unitPrice:200,amount:200,date:today,store:"コンビニ",payment:"cash"},
    {id:"h2",batchId:"b0",cat:"daily",name:"洗剤",qty:1,unitPrice:500,amount:500,date:today,store:"ドラッグストア",payment:"paypay"}
   ],
   payment:"cash",store:"コンビニ",date:today,budgetFood:30000,
   manualBalances:{cash:"5000",paypay:"3000",gyomu:"",ecos:""},customStores:["テスト店"],mylifeLink:true
  });
  persist();
  try{localStorage.removeItem(LINK_KEY);localStorage.removeItem(LINK_BAL_KEY);localStorage.removeItem(MYLIFE_KEY);localStorage.removeItem(QUEUE_KEY);
   localStorage.setItem(TRIAL_LOCK_KEY,JSON.stringify({schema:1,firstSeenAt:Date.now(),lastSeenAt:Date.now()}));
   localStorage.removeItem(LINK_VERIFIED_KEY)}catch(e){}

  const mech=[];
  const screens=[
   ["リスト 食品",()=>{closeOverlay();ui.view="list";ui.cat="food";render()}],
   ["リスト 日用品",()=>{ui.cat="daily";render()}],
   ["リスト 雑貨",()=>{ui.cat="zakka";render()}],
   ["リスト タバコ",()=>{ui.cat="tobacco";render()}],
   ["購入履歴",()=>{ui.view="history";render()}],
   ["設定",()=>{ui.view="settings";render()}],
   ["監査室",()=>{ui.view="audit";render()}],
   ["送る（レシート）",()=>{openReceipt()}],
   ["シート 品の詳細",()=>{ui.view="list";ui.cat="food";render();openDetail("t1")}],
   ["シート カレンダー",()=>{closeOverlay();openCalendar()}],
   ["シート 履歴の追加",()=>{closeOverlay();openHistEdit(null)}],
   ["ダイアログ 確認",()=>{closeOverlay();showDialog({main:"確認しますか？",sub:"テスト",cancel:"キャンセル",ok:"OK",onOk:()=>{}})}]
  ];
  let screenNo=0;
  for(const [name,setup] of screens){
   screenNo++;auditProgressSet(screenNo,screens.length+2,"機械チェック "+name);
   await new Promise(r=>setTimeout(r,0));
   try{setup();auditCheckScreen(name,mech)}
   catch(e){mech.push({name,ok:false,detail:"実行エラー "+(e&&e.message||e)})}
   closeOverlay();
  }
  receipt=null;
  sections.push({title:"機械チェック（全画面＋シート）",rows:mech});

  const real=[];const add=(name,ok,detail)=>real.push({name,ok:!!ok,detail:detail||""});
  ui.view="list";ui.cat="food";render();
  add("合計 チェック済み/全部",totals().checked===900&&totals().all===2650,"checked="+totals().checked+" all="+totals().all);
  add("parsePrice 異常入力",parsePrice("1,200円")===1200&&parsePrice("")===null&&Number.isNaN(parsePrice("-5"))&&Number.isNaN(parsePrice("12.5"))&&Number.isNaN(parsePrice("abc")),"");
  add("日付妥当性",isValidDate("2024-02-29")&&!isValidDate("2026-02-29")&&!isValidDate("2026-13-01")&&!isValidDate("x"),"うるう年含む");
  const norm=normalizeState({items:[{cat:"food",name:"x",price:-100,qty:0},{cat:"bad",name:"y"},{cat:"food",name:"  "},{cat:"food",name:"z",price:"300",qty:1000}],
   history:[{cat:"food",name:"a",date:"2026-02-30",amount:100,unitPrice:100,qty:1}],payment:"bad",store:"存在しない店",budgetFood:-500,mylifeLink:false});
  add("normalize 異常入力を丸める/除外",norm.items.length===2&&norm.items[0].price===0&&norm.items[0].qty===1&&norm.items[1].qty===99&&norm.history.length===0&&norm.payment==="cash"&&norm.budgetFood===0&&norm.mylifeLink===false,"items="+norm.items.length);
  add("送信検証 チェックなし",!!validateSend([]).error,"");
  add("送信検証 値段なし",!!validateSend([{name:"x",price:null,qty:1,cat:"food"}]).error,"");
  add("送信検証 名前なし",!!validateSend([{name:" ",price:100,qty:1,cat:"food"}]).error,"");
  const plan=buildPlan(checkedItems(),"audit-batch-1");
  add("送信計画 集計とグループ",plan.total===900&&plan.recs.length===2&&plan.recs.find(r=>r.catName==="食費").amount===400&&plan.recs.find(r=>r.catName==="雑費").amount===500,"total="+plan.total);
  const mlData={accounts:[{id:"cash",initial:10000},{id:"paypay",initial:2000}],
   expenseCats:[{id:"c-food",name:"食費"},{id:"c-zakka",name:"雑費"}],
   transactions:[
    {id:"x1",type:"income",accountId:"cash",amount:5000},
    {id:"x2",type:"expense",accountId:"cash",amount:1000},
    {id:"x3",type:"transfer",accountId:"cash",toAccountId:"paypay",amount:2000},
    {id:"x4",type:"expense",accountId:"cash",amount:9999,deletedAt:"2026-01-01"}
   ]};
  add("残高計算 収入/支出/振替/削除済み",myLifeBalance(mlData,"cash")===12000&&myLifeBalance(mlData,"paypay")===4000,
   "cash="+myLifeBalance(mlData,"cash")+" paypay="+myLifeBalance(mlData,"paypay"));
  /* 同一オリジン連携 */
  try{localStorage.setItem(MYLIFE_KEY,JSON.stringify(mlData))}catch(e){}
  const bvManual=balancesView();
  add("残高表示 控えが入っていれば控え優先",bvManual.values.cash.amount===5000&&bvManual.values.cash.source==="manual","cash="+bvManual.values.cash.amount);
  const savedManual=state.manualBalances.cash;state.manualBalances.cash="";
  const bv1=balancesView();
  add("残高表示 MY LIFE実残高",bv1.status==="ok"&&bv1.values.cash.amount===12000&&bv1.values.cash.source==="mylife","cash="+bv1.values.cash.amount);
  state.manualBalances.cash=savedManual;
  const w1=await writePlanToMyLife(plan);
  const after1=JSON.parse(localStorage.getItem(MYLIFE_KEY));
  add("連携送信 家計簿へ記録",w1.ok===true&&after1.transactions.filter(t=>t.sourceId==="audit-batch-1").length===2&&myLifeBalance(after1,"cash")===11100,
   "残高="+myLifeBalance(after1,"cash"));
  const w2=await writePlanToMyLife(plan);
  const after2=JSON.parse(localStorage.getItem(MYLIFE_KEY));
  add("連携送信 同じbatchIdは二重送信しない",w2.ok===true&&w2.already===true&&after2.transactions.length===after1.transactions.length,"tx="+after2.transactions.length);
  const bigPlan=buildPlan([{id:"big",cat:"food",name:"高額",price:99999,qty:1,checked:true}],"audit-batch-big");
  const w3=await writePlanToMyLife(bigPlan);
  add("連携送信 残高不足は止める",!!w3.error&&JSON.parse(localStorage.getItem(MYLIFE_KEY)).transactions.length===after1.transactions.length,"");
  const noCatPlan={batchId:"audit-batch-nocat",date:today,store:"コンビニ",payment:"cash",total:100,recs:[{catName:"無いカテゴリ",amount:100,memo:"x"}],items:[]};
  add("連携送信 カテゴリ無しは止める",!!(await writePlanToMyLife(noCatPlan)).error,"");
  const noAccPlan={batchId:"audit-batch-noacc",date:today,store:"コンビニ",payment:"gyomu",total:100,recs:[{catName:"食費",amount:100,memo:"x"}],items:[]};
  add("連携送信 口座無しは止める",!!(await writePlanToMyLife(noAccPlan)).error,"");
  /* 保留キュー */
  add("保留キュー 追加と重複防止",queuePlan(plan)===true&&queuePlan(plan)===true&&readQueue().filter(x=>x.batchId==="audit-batch-1").length===1,"queue="+readQueue().length);
  /* GitHub連携（fetchを差し替えて確認。鍵の値は結果に出さない） */
  try{localStorage.setItem(LINK_KEY,"audit-dummy-key")}catch(e){}
  let putCount=0,putBody=null,authSeen=false;
  window.fetch=async(url,opt)=>{
   if(opt&&opt.headers&&opt.headers.Authorization)authSeen=true;
   if(opt&&opt.method==="PUT"){putCount++;putBody=JSON.parse(opt.body);return{ok:true,status:200,json:async()=>({})}}
   return{ok:false,status:404,json:async()=>({})};
  };
  const ghPlan=buildPlan(checkedItems(),"audit-batch-gh");
  const gw=await writePlanToMyLife(ghPlan);
  const putDecoded=putBody?b64dec(putBody.content):"";
  add("GitHub連携 キューへ送信",gw.ok===true&&gw.via==="github"&&putCount===1&&putDecoded.includes("audit-batch-gh")&&authSeen,"PUT="+putCount);
  window.fetch=async(url,opt)=>{
   if(opt&&opt.method==="PUT"){putCount++;return{ok:true,status:200,json:async()=>({})}}
   return{ok:true,status:200,json:async()=>({content:b64enc(JSON.stringify([{batchId:"audit-batch-gh"}])),sha:"s1"})};
  };
  const gw2=await writePlanToMyLife(ghPlan);
  add("GitHub連携 同じbatchIdは再送しない",gw2.ok===true&&gw2.already===true&&putCount===1,"PUT="+putCount);
  window.fetch=async()=>{throw new Error("offline")};
  const gw3=await writePlanToMyLife(buildPlan(checkedItems(),"audit-batch-gh2"));
  add("GitHub連携 通信失敗はエラーで止める",!!gw3.error,"");
  window.fetch=prevFetch;
  /* 残高の優先順位 */
  try{localStorage.setItem(LINK_BAL_KEY,JSON.stringify({balances:{cash:7777,paypay:8888}}))}catch(e){}
  const bv2=balancesView();
  add("残高表示 GitHub連携が最優先",bv2.status==="github"&&bv2.values.cash.amount===7777&&bv2.values.cash.source==="github","cash="+bv2.values.cash.amount);
  try{localStorage.removeItem(LINK_KEY);localStorage.removeItem(LINK_BAL_KEY);localStorage.removeItem(MYLIFE_KEY)}catch(e){}
  const bv3=balancesView();
  add("残高表示 読めない時は控え",bv3.values.cash.amount===5000&&bv3.values.cash.source==="manual","cash="+bv3.values.cash.amount);
  state.mylifeLink=false;
  add("残高表示 統合OFFは控え",balancesView().status==="off"&&balancesView().values.cash.amount===5000,"");
  state.mylifeLink=true;
  /* バックアップ */
  try{localStorage.setItem(LINK_KEY,"audit-dummy-key")}catch(e){}
  const backupText=makeBackup();
  add("バックアップに連携の鍵が入らない",!backupText.includes("audit-dummy-key")&&JSON.parse(backupText).app==="shopping-memo","");
  add("復元 別アプリは拒否",!!validateBackup(JSON.stringify({app:"smoke-ticket",state:{items:[],history:[]}})).error&&!!validateBackup(JSON.stringify({app:"my-life",state:{items:[],history:[]}})).error,"");
  add("復元 壊れたJSONは拒否",!!validateBackup("{broken").error,"");
  add("復元 金額不一致は拒否",!!validateBackup(JSON.stringify({app:"shopping-memo",state:{items:[],history:[{cat:"food",name:"x",date:today,qty:2,unitPrice:100,amount:999}]}})).error,"");
  const restoreText=JSON.stringify({app:"shopping-memo",version:1,state:{items:[{id:"r1",cat:"food",name:"復元品",price:300,qty:1,checked:false}],history:[],payment:"paypay",store:"エコス",budgetFood:10000,manualBalances:{cash:"1000",paypay:"",gyomu:"",ecos:""}}});
  restoreFromText(restoreText);
  const dialogShown=!!document.querySelector(".dialogwrap");
  dialogOk();
  add("復元 正常バックアップ反映・鍵と追加店は保持",dialogShown&&state.items.length===1&&state.items[0].name==="復元品"&&linkKey()==="audit-dummy-key"&&state.customStores.includes("テスト店"),
   "items="+state.items.length+" 店="+state.customStores.join(","));
  /* 初期化しても連携保持 */
  resetAll();
  dialogOk();
  add("初期化しても連携の鍵が残る",state.items.length===0&&linkKey()==="audit-dummy-key"&&readQueue().length===0,
   "items="+state.items.length+" queue="+readQueue().length);
  /* 鍵の保存・削除 */
  ui.view="settings";render();
  window.fetch=async()=>({ok:true,status:200,json:async()=>({full_name:LINK_REPO})});
  const keyInput=document.getElementById("set-linkkey");
  if(keyInput)keyInput.value="audit-dummy-key-2";
  await saveLinkKey();
  add("鍵の保存",linkKey()==="audit-dummy-key-2","値は結果に出さない");
  ui.view="settings";render();
  const keyInput2=document.getElementById("set-linkkey");
  if(keyInput2)keyInput2.value="";
  await saveLinkKey();
  add("鍵の削除",linkKey()==="","");
  window.fetch=prevFetch;
  closeCenterPopup();
  /* 祝日・履歴フィルタ・予算 */
  add("祝日 元日と振替休日",holidayName("2026-01-01")==="元日"&&holidayName("2026-05-06")==="振替休日",
   "2026-05-06="+holidayName("2026-05-06"));
  state=normalizeState({items:[],history:[
   {id:"f1",cat:"food",name:"牛乳",qty:1,unitPrice:200,amount:200,date:today,store:"コンビニ",payment:"cash"},
   {id:"f2",cat:"food",name:"パン",qty:1,unitPrice:150,amount:150,date:today,store:"エコス",payment:"cash"}
  ],budgetFood:30000});
  persist();
  ui.histPeriod="all";ui.histQ="牛";ui.histStore="";
  add("履歴検索",filteredHistory().length===1&&filteredHistory()[0].name==="牛乳","");
  ui.histQ="";ui.histStore="エコス";
  add("履歴 店フィルタ",filteredHistory().length===1&&filteredHistory()[0].name==="パン","");
  ui.histStore="";
  add("食品予算 今月使用額",foodBudgetUsed()===350,"used="+foodBudgetUsed());
  /* 利用期間（期限ロック） */
  const DAY=24*60*60*1000,now0=Date.now();
  const setTrial=(first,last)=>{try{localStorage.setItem(TRIAL_LOCK_KEY,JSON.stringify({schema:1,firstSeenAt:first,lastSeenAt:last}))}catch(e){}};
  try{localStorage.removeItem(LINK_KEY);localStorage.removeItem(LINK_VERIFIED_KEY)}catch(e){}
  setTrial(now0,now0);
  add("利用期間 初回は開ける",trialLockState(now0).locked===false&&trialLockState(now0+6*DAY).locked===false,"6日目まで開ける");
  setTrial(now0-8*DAY,now0-8*DAY);
  add("利用期間 7日を過ぎると止まる",trialLockState(now0).locked===true,"8日目は停止");
  setTrial(now0-8*DAY,now0);
  add("利用期間 時計を戻しても止まったまま",trialLockState(now0-30*DAY).locked===true,"最終確認時刻より前には戻らない");
  const dataBeforeTrial=localStorage.getItem(KEY);
  __auditRunning=false;ui.view="list";render();
  const lockShown=document.getElementById("app").innerHTML.includes("利用期限が終了しました")
   &&document.getElementById("app").innerHTML.includes("記録データは削除していません")
   &&!!document.getElementById("trial-linkkey");
  __auditRunning=true;
  add("利用期間 停止画面が出てデータ不変",lockShown&&localStorage.getItem(KEY)===dataBeforeTrial&&state.items.length>=0,"画面だけ停止");
  try{localStorage.setItem(LINK_KEY,"audit-random-string")}catch(e){}
  add("利用期間 適当な文字列では例外にならない",trialOwnerDevice()===false&&trialLockState(now0).locked===true,"未確認の鍵は例外にしない");
  window.fetch=async()=>({ok:false,status:404,json:async()=>({})});
  add("利用期間 接続できない鍵は確認扱いにしない",(await verifyLinkKeyConnection())===false&&trialOwnerDevice()===false&&trialLockState(now0).locked===true,"404では開かない");
  window.fetch=async()=>({ok:true,status:200,json:async()=>({full_name:"someone/else"})});
  add("利用期間 別対象では確認扱いにしない",(await verifyLinkKeyConnection())===false&&trialOwnerDevice()===false,"対象一致が必要");
  window.fetch=async()=>({ok:true,status:200,json:async()=>({full_name:LINK_REPO})});
  add("利用期間 確認できた鍵は期限後も開ける",(await verifyLinkKeyConnection())===true&&trialOwnerDevice()===true&&trialLockState(now0).locked===false,"確認済みだけ例外");
  try{localStorage.setItem(LINK_KEY,"audit-random-string-2")}catch(e){}
  add("利用期間 鍵を変えると例外は外れる",trialOwnerDevice()===false&&trialLockState(now0).locked===true,"前の確認を引き継がない");
  window.fetch=prevFetch;
  try{localStorage.removeItem(LINK_KEY);localStorage.removeItem(LINK_VERIFIED_KEY)}catch(e){}
  setTrial(now0,now0);
  /* 自動更新 */
  const savedNewVer=__newVer,savedStub=__reloadStub,savedCount=__reloadCount;
  __reloadStub=true;__reloadCount=0;__newVer="v9.9.9";
  closeOverlay();ui.view="list";render();
  if(document.activeElement&&document.activeElement.blur)document.activeElement.blur();
  add("自動更新 監査中はしない",maybeAutoUpdate()===false&&__reloadCount===0,updateReloadBlockedReason());
  __auditRunning=false;
  showDialog({main:"確認",cancel:"キャンセル",ok:"OK",onOk:()=>{}});
  add("自動更新 確認中はしない",maybeAutoUpdate()===false&&__reloadCount===0,updateReloadBlockedReason());
  closeOverlay();
  openCalendar();
  add("自動更新 シート表示中はしない",maybeAutoUpdate()===false&&__reloadCount===0,updateReloadBlockedReason());
  closeOverlay();
  ui.view="settings";render();
  const budgetEl=document.getElementById("set-budget");
  if(budgetEl)budgetEl.focus();
  add("自動更新 入力中はしない",maybeAutoUpdate()===false&&__reloadCount===0,updateReloadBlockedReason());
  if(budgetEl)budgetEl.blur();
  try{Object.defineProperty(document,"hidden",{configurable:true,get:()=>true})}catch(e){}
  add("自動更新 画面非表示ではしない",maybeAutoUpdate()===false&&__reloadCount===0,updateReloadBlockedReason());
  try{delete document.hidden}catch(e){}
  add("自動更新 安全になったらすぐ更新",maybeAutoUpdate()===true&&__reloadCount===1,"reload="+__reloadCount);
  add("自動更新 同じ版では更新しない",onNewVersionFound(APP_VERSION)===false,"");
  /* 下書き保持（鍵は残さない） */
  ui.view="settings";render();
  const storeEl=document.getElementById("set-newstore");
  const keyEl=document.getElementById("set-linkkey");
  if(storeEl)storeEl.value="下書きの店";
  if(keyEl)keyEl.value="audit-dummy-key-3";
  const snapOk=snapshotDraft();
  if(storeEl)storeEl.value="";
  if(keyEl)keyEl.value="";
  const restoreOk=restoreDraft();
  const storeAfter=document.getElementById("set-newstore");
  const keyAfter=document.getElementById("set-linkkey");
  add("下書き 入力途中が残り鍵は残らない",snapOk&&restoreOk&&storeAfter&&storeAfter.value==="下書きの店"&&keyAfter&&keyAfter.value==="",
   "店="+(storeAfter?storeAfter.value:"なし"));
  __newVer=savedNewVer;__reloadStub=savedStub;__reloadCount=savedCount;
  __auditRunning=true;
  auditProgressSet(14,14,"仕上げ");
  sections.push({title:"実動作チェック",rows:real});
 }catch(e){
  sections.push({title:"実行エラー",rows:[{name:"監査実行",ok:false,detail:String(e&&e.message||e)}]});
 }finally{
  window.fetch=prevFetch;
  state=realState;
  Object.entries(saved).forEach(([k,v])=>{try{if(v===null)localStorage.removeItem(k);else localStorage.setItem(k,v)}catch(e){}});
  Object.assign(ui,prevUi);receipt=prevReceipt;
  closeOverlay();closeCenterPopup();
  const toastEl=document.getElementById("toast");if(toastEl)toastEl.innerHTML="";
  try{render()}catch(e){}
  __auditRunning=false;auditProgressHide();
  const rb=document.getElementById("auditRunButton");if(rb)rb.disabled=false;
 }
 const hashAfter=auditHash(JSON.stringify(state));
 const keyRestored=(()=>{try{return localStorage.getItem(LINK_KEY)===saved[LINK_KEY]}catch(e){return false}})();
 const dataRow={name:"本物データ不変・鍵も復元",ok:hashAfter===realHash&&state===realState&&keyRestored,detail:"hash "+realHash+" -> "+hashAfter};
 const realSection=sections.find(s=>s.title==="実動作チェック");
 if(realSection)realSection.rows.push(dataRow);else sections.push({title:"実動作チェック",rows:[dataRow]});
 const toastLeft=(document.getElementById("toast")||{}).innerHTML||"";
 const popLeft=(document.getElementById("centerpop")||{}).innerHTML||"";
 sections.push({title:"ダイアログ残存",rows:[{name:"監査中に止めた通知・終了後に残存なし",ok:!toastLeft&&!popLeft,detail:"止めた件数"+__auditSuppressed+"件"}]});
 const mechCount=(sections.find(s=>s.title.startsWith("機械"))||{rows:[]}).rows.length;
 const realCount=realSection?realSection.rows.length:0;
 const staticCount=(sections.find(s=>s.title==="静的検査")||{rows:[]}).rows.length;
 sections.push({title:"件数",rows:[{name:"件数基準（買い物メモ固有）",
  ok:mechCount>=SHO_AUDIT_COUNTS.mechScreens&&realCount>=SHO_AUDIT_COUNTS.real&&staticCount>=SHO_AUDIT_COUNTS.static,
  detail:"機械"+mechCount+"/"+SHO_AUDIT_COUNTS.mechScreens+"画面 実動作"+realCount+"/"+SHO_AUDIT_COUNTS.real+" 静的"+staticCount+"/"+SHO_AUDIT_COUNTS.static}]});
 let pass=0,fail=0;const failLines=[];
 for(const s of sections)for(const r of s.rows){if(r.ok)pass++;else{fail++;failLines.push("["+s.title+"] "+r.name+" "+r.detail)}}
 const prevFp=(()=>{try{return localStorage.getItem(KEY+"-audit-criteria-fingerprint")}catch(e){return null}})();
 const fpNow=auditCriteriaFingerprint();
 try{localStorage.setItem(KEY+"-audit-criteria-fingerprint",fpNow)}catch(e){}
 const lines=[
  "自動監査結果（買い物メモ）",
  "検査日時："+new Date().toLocaleString("ja-JP"),
  "バージョン："+APP_VERSION,
  "監査基準指紋："+fpNow+"（想定 "+AUDIT_CRITERIA_FINGERPRINT_EXPECTED+"）"+(prevFp&&prevFp!==fpNow?" ※基準が変わった（前回 "+prevFp+" → 今回 "+fpNow+"）":""),
  "監査基準：コントラスト"+AUDIT_CRITERIA.contrastText+"/"+AUDIT_CRITERIA.contrastLarge+"・タップ"+AUDIT_CRITERIA.tapMin+"px・文字"+AUDIT_CRITERIA.fontMin+"px・カード間隔"+AUDIT_CRITERIA.cardGapMin+"〜"+AUDIT_CRITERIA.cardGapMax+"px（MY LIFE共通）",
  "件数・Lint基準は買い物メモ固有に別持ち（MY LIFEの件数は他アプリの機能件数のため）",
  "結果：合格"+pass+"件 / FAIL"+fail+"件 / WARN"+warns.length+"件",
  ...(failLines.length?["","FAIL一覧",...failLines]:[])
 ];
 for(const s of sections){
  lines.push("","【"+s.title+"】");
  for(const r of s.rows)lines.push((r.ok?"OK ":"FAIL ")+r.name+(r.detail?" — "+r.detail:""));
 }
 __auditLastText=lines.join("\n");
 try{localStorage.setItem(KEY+"-audit-last-text",__auditLastText)}catch(e){}
 if(ui.view==="audit")render();
 const st=document.getElementById("auditStatus");
 if(st)st.textContent="合格"+pass+"件 / FAIL"+fail+"件";
 if(__newVer)setTimeout(maybeAutoUpdate,0);
 return __auditLastText;
}
function auditCopyResult(){
 const text=__auditLastText||(()=>{try{return localStorage.getItem(KEY+"-audit-last-text")||""}catch(e){return""}})();
 const status=document.getElementById("auditStatus");
 if(!text){if(status)status.textContent="先に自動監査フル開始を押してください";return false}
 const done=()=>{if(status)status.textContent="結果をコピーしました"};
 if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(text).then(done,()=>fallbackCopy())}
 else fallbackCopy();
 function fallbackCopy(){
  const ta=document.createElement("textarea");ta.value=text;document.body.appendChild(ta);ta.select();
  try{document.execCommand("copy");done()}catch(e){if(status)status.textContent="コピーできませんでした。結果を長押しで選んでください"}
  ta.remove();
 }
 return true;
}
window.ShoAudit={runShoAudit,auditCriteriaFingerprint,maybeAutoUpdate,onNewVersionFound,updateReloadBlockedReason,snapshotDraft,restoreDraft,APP_VERSION};

/* ---------- 起動 ---------- */
document.addEventListener("visibilitychange",()=>{
 if(!document.hidden&&ui.view==="list"&&!ui.editingId)render();
 if(!document.hidden){checkAutoUpdate();fetchLinkBalances()}
});
window.addEventListener("focus",()=>checkAutoUpdate());
setInterval(()=>checkAutoUpdate(),15000);
window.addEventListener("storage",e=>{
 if(e.key===MYLIFE_KEY&&ui.view==="list"&&!ui.editingId)render();
});
try{
 const rs=sessionStorage.getItem("shopping-memo-restore");
 if(rs){sessionStorage.removeItem("shopping-memo-restore");
  const r=JSON.parse(rs);
  if(r&&CATS.some(c=>c.id===r.cat))ui.cat=r.cat;
  if(r&&["list","history","settings","audit"].includes(r.view))ui.view=r.view;
 }
}catch(e){}
render();
maybeVerifyOwnerKey();
restoreDraft();
setTimeout(()=>checkAutoUpdate(),1500);
setTimeout(()=>fetchLinkBalances(),1500);
try{
 if(sessionStorage.getItem("shopping-memo-updated")){
  sessionStorage.removeItem("shopping-memo-updated");
  centerPopup("更新完了\n買い物メモ "+APP_VERSION);
 }
}catch(e){}
/* テスト用に主要な関数を公開する */
window.ShoppingMemo={APP_VERSION,KEY,QUEUE_KEY,MYLIFE_KEY,CATS,PAYMENTS,STORES,
 getState:()=>state,getUi:()=>ui,totals,validateSend,buildPlan,readMyLife,
 myLifeBalance,balancesView,writePlanToMyLife,queuePlan,readQueue,linkKey,b64enc,b64dec,
 makeBackup,validateBackup,countsOf,filteredHistory,periodRange,foodBudgetUsed,
 sendReceipt,openReceipt,render,commit,jpHolidays,holidayName,openCalendar,pickDate,
 trialLockState,trialOwnerDevice,verifyLinkKeyConnection,TRIAL_LOCK_KEY,LINK_VERIFIED_KEY,
 centerPopup,backupFileName,restoreFromText};
