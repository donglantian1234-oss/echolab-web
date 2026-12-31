import {tokens,compare} from './text.js';
import {prepare} from './signal.js';

// A private bridge may be connected for the current page only. Never store the
// access code, endpoint, original file metadata or reference script in a job.
export function connection(origin,access){
  const url=new URL(origin);
  if(url.protocol!=='https:'||url.username||url.password||url.pathname!=='/'||url.search||url.hash)
    throw Error('请填写专属服务的 HTTPS 域名。');
  if(!/^[!-~]{24,180}$/.test(access))throw Error('请填写工作台访问码。');
  return {origin:url.origin,access};
}
export async function speechRequest(remote,action,signal,pcm){
  const headers=remote.access?{Authorization:'Bearer '+remote.access}:{};
  if(pcm)headers['Content-Type']='application/octet-stream';
  let response;
  try{
    response=await fetch(remote.origin+'/api/speech/'+action,{method:'POST',headers,
      body:pcm,signal,redirect:'error',cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer'});
  }catch(e){
    if(signal.aborted)throw e;
    throw Error('豆包服务连接中断。请检查连接后重试，或选择本机转写。');
  }
  const value=await response.json().catch(()=>null);
  if(!response.ok||!value)throw Error(typeof value?.detail==='string'?value.detail:'豆包服务未返回有效结果。请检查连接后重试。');
  return value;
}

// Keep the final transcript authoritative, including duplicates and incomplete
// words. Missing timestamps are useful for reading only, never as audio proof.
export function timedTranscript(reply,duration){
  const text=String(reply.text||'').trim(),script=tokens(text),timed=[];
  if(!script.length||!/[a-z]/i.test(text))throw Error('豆包未返回英文，请听一下原录音。');
  for(const row of reply.words||[]){
    const start=row.start_time/1000,stop=Math.min(duration,row.end_time/1000);
    const parts=tokens(String(row.text||''));
    if(!parts.length||!Number.isFinite(start)||!(start>=0&&stop>start)||start<(timed.at(-1)?.at??0))continue;
    for(const [i,t] of parts.entries()){
      const step=(stop-start)/parts.length;
      timed.push({word:t.word,at:start+step*i,last:start+step*(i+1),approximate:parts.length>1,
        conf:typeof row.confidence==='number'&&row.confidence>0&&row.confidence<=1?row.confidence:null});
    }
  }
  const words=script.map(t=>({...t,inserted:true,checkText:true,conf:0}));
  for(const row of compare(script,timed,false)?.rows||[]){
    if(row.kind!=='same')continue;
    const w=timed[row.wi];
    Object.assign(words[row.ri],w,{inserted:false,timed:true,checkText:w.approximate||w.conf!=null&&w.conf<.46});
  }
  let anchor=duration;
  for(let i=words.length-1;i>=0;i--){
    if(words[i].inserted)Object.assign(words[i],{at:anchor,last:anchor});
    else anchor=words[i].at;
  }
  return {rawWords:words,provider:'doubao',providerText:text,review:'cloud'};
}

export async function transcribeClip(remote,clip,signal,onProgress){
  const {quality}=prepare(clip.x);
  const start=performance.now();
  const update=()=>onProgress({phase:'豆包正在转写英文',fraction:.04+.49*Math.min(1,(performance.now()-start)/(clip.duration*570+1200)),
    detail:'仅发送本段录音，保留重复和口误'});
  update();
  const timer=setInterval(update,400);
  try{
    const result=await speechRequest(remote,'transcribe',signal,clip.wav.slice(44));
    const cloud=timedTranscript(result,clip.duration);
    const last=cloud.rawWords.findLast(w=>w.timed);
    if(!last||quality.end-last.last>.6)cloud.tailFrom=last?.last??0;
    return cloud;
  }finally{clearInterval(timer)}
}
