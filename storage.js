// One origin-local database, never copied to a server. One transaction per save.
const local=new Map();
const summaries=new Map();
const scoringVersion=3;
let dbPromise;
const database=()=>dbPromise??=new Promise((resolve,reject)=>{
  const req=indexedDB.open('echolab-speech-studio',1);
  req.onupgradeneeded=()=>{
    const db=req.result;
    for(const name of ['reports','list'])db.createObjectStore(name,{keyPath:'id'});
  };
  req.onsuccess=()=>resolve(req.result);
  req.onerror=()=>reject(req.error);
  req.onblocked=()=>reject(Error('历史记录被其他标签页占用'));
});
async function read(store,key){
  const db=await database();
  return new Promise((res,rej)=>{
    const os=db.transaction(store,'readonly').objectStore(store);
    const r=key?os.get(key):os.getAll();
    r.onsuccess=()=>res(r.result);
    r.onerror=()=>rej(r.error);
  });
}
async function change(fn){
  const db=await database();
  return new Promise((res,rej)=>{
    const tx=db.transaction(['list','reports'],'readwrite');
    tx.oncomplete=res;tx.onabort=()=>rej(tx.error);
    fn(tx.objectStore('list'),tx.objectStore('reports'));
  });
}
export async function history(){
  let rows=[];
  try{rows=await read('list')}catch{}
  const seen=new Map(rows.map(r=>[r.id,r]));
  summaries.forEach((v,k)=>seen.set(k,v));
  return [...seen.values()].sort((a,b)=>b.updated-a.updated).map(r=>({...r,stale:r.scoringVersion!==scoringVersion}));
}
function pronunciation(a){
  return {scoringVersion,pron:a.pron.grade,checks:a.pron.checks.length};
}
// Upgrade just the index row after opening an old report. Never rewrite
// its audio, timestamps, learner edits or takes, or undo another tab's save.
export async function refreshGrade(row,a){
  if(!row?.stale||row.temporary)return;
  await change(list=>{
    const request=list.get(row.id);
    request.onsuccess=()=>{
      const current=request.result;
      if(current&&current.updated===row.updated&&(current.scoringVersion??0)<scoringVersion)
        list.put({...current,...pronunciation(a)});
    };
  });
}
export async function save(report,a){
  const info={id:report.id,title:report.title,time:report.time,updated:Date.now(),duration:a.quality.duration,
    ...pronunciation(a),flow:a.flow.grade,accuracy:a.diff?.accuracy,words:a.words.length,takes:report.takes.length,
    snippet:a.transcript.slice(0,190)};
  try{
    await change((list,reports)=>{list.put(info);reports.put(report)});
    local.delete(report.id);summaries.delete(report.id);
    return true;
  }catch{
    local.set(report.id,report);summaries.set(report.id,{...info,temporary:true});
    return false;
  }
}
export async function openReport(id){return local.get(id)||await read('reports',id)}
export async function remove(id){
  try{await change((list,reports)=>{list.delete(id);reports.delete(id)})}catch(e){if(!local.has(id))throw e}
  local.delete(id);summaries.delete(id);
}
export function uuid(){
  return crypto.randomUUID?.()||Array.from(crypto.getRandomValues(new Uint32Array(4)),x=>x.toString(16)).join('-');
}
