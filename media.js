import {RATE,toWav,wavePeaks,clamp,pcm16} from './signal.js';
const cancelError=()=>new DOMException('已取消','AbortError');
let worker,seq=0;
const work=new Map();
export function cancelJobs(){
  worker?.terminate();worker=null;
  for(const item of work.values())item.reject(cancelError());
  work.clear();
}
export function execute(type,args,onProgress){
  if(!worker){
    worker=new Worker(new URL('./engine.js',import.meta.url),{type:'module'});
    worker.onmessage=({data:d})=>{
      const job=work.get(d.id);if(!job)return;
      if(d.phase){job.onProgress?.(d);return}
      work.delete(d.id);
      if(d.error)job.reject(Error(d.error));
      else job.resolve(d.value);
    };
    worker.onerror=()=>{
      for(const job of work.values())job.reject(Error('语音引擎暂不可用，请刷新页面后重试。'));
      cancelJobs();
    };
  }
  return new Promise((resolve,reject)=>{
    const id=++seq;
    work.set(id,{resolve,reject,onProgress});
    worker.postMessage({id,type,...args});
  });
}
export async function decode(file,limit=300){
  if(file.size>80*1024*1024)throw Error('文件超过 80 MB。请先截取要练习的一段。');
  if(!file.size)throw Error('这个音频文件是空的。');
  let audio;
  try{
    const data=await file.arrayBuffer();
    if(String.fromCharCode(...new Uint8Array(data,0,Math.min(4,data.byteLength)))==='RIFF'&&data.byteLength>=44){
      const view=new DataView(data);
      if(view.getUint16(20,true)===1&&view.getUint16(22,true)===1&&view.getUint16(34,true)===16&&view.getUint32(24,true)===RATE&&view.getUint32(36,true)===0x61746164&&view.getUint32(40,true)===data.byteLength-44){
        if((data.byteLength-44)/RATE/2>limit+.2)throw Error('limit');
        const samples=Float32Array.from(new Int16Array(data,44),x=>x/32768);
        return clip(samples,file.name);
      }
    }
    const ctx=new OfflineAudioContext(1,1,RATE);
    audio=await ctx.decodeAudioData(data);
  }catch(e){
    if(e.message==='limit')throw Error('录音超过 '+limit+' 秒，请截短后再试。');
    throw Error('无法解码这个文件。请检查文件是否损坏，或改用 MP3、WAV 格式。');
  }
  if(audio.duration>limit+.2)throw Error('录音超过 '+limit+' 秒，请截短后再试。');
  const x=new Float32Array(audio.length);
  for(let c=0;c<audio.numberOfChannels;c++){
    const channel=audio.getChannelData(c);
    for(let i=0;i<x.length;i++)x[i]+=channel[i]/audio.numberOfChannels;
  }
  // Analyze exactly what will be preserved in a report, also for MP3 and float WAV.
  for(let i=0;i<x.length;i++)x[i]=pcm16(x[i])/32768;
  return clip(x,file.name);
}
function clip(x,name){
  if(x.length<RATE*.28)throw Error('这段录音太短，请至少说一个完整的单词。');
  return {x,name,duration:x.length/RATE,peaks:wavePeaks(x,270),wav:toWav(x)};
}
export async function startMic(onLevel){
  if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder)throw Error('当前浏览器无法录音，请直接选择音频文件。');
  let stream,ctx,rec;
  const cleanup=()=>{stream?.getTracks().forEach(t=>t.stop());ctx?.close().catch(()=>{})};
  try{
    stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true,autoGainControl:false}});
    ctx=new AudioContext();
    const analyzer=ctx.createAnalyser();
    analyzer.fftSize=1024;
    ctx.createMediaStreamSource(stream).connect(analyzer);
    const data=new Float32Array(analyzer.fftSize),parts=[];
    rec=new MediaRecorder(stream);
    let raf;
    const finished=new Promise((res,rej)=>{
      rec.ondataavailable=e=>{if(e.data.size)parts.push(e.data)};
      rec.onstop=()=>{cancelAnimationFrame(raf);cleanup();res(new Blob(parts,{type:rec.mimeType||'audio/webm'}))};
      rec.onerror=()=>{cancelAnimationFrame(raf);cleanup();rej(Error('录音中断，请检查设备后重试。'))};
    });
    rec.start(250);
    const t0=performance.now();
    const tick=()=>{
      analyzer.getFloatTimeDomainData(data);
      let sum=0;for(const n of data)sum+=n*n;
      raf=requestAnimationFrame(tick);
      onLevel((performance.now()-t0)/1000,Math.sqrt(sum/data.length));
    };
    tick();
    return {finished,stop:()=>{if(rec.state!=='inactive')rec.stop()}};
  }catch(e){
    cleanup();
    throw Error(e.name==='NotAllowedError'?'麦克风权限未开启。请在浏览器中允许录音，也可以上传音频文件。':'无法开始录音，请检查麦克风是否可用。');
  }
}
let generation=0,active=null,sequenceId='';
let rate=1;
const synthetic=new Map();
export const currentRate=()=>rate;
export function changeRate(n){
  rate=clamp(n,.5,1.6);if(active?.item.main)active.audio.playbackRate=rate;
}
export function stop(){
  generation++;
  if(active)active.stop();
  sequenceId='';
  window.dispatchEvent(new CustomEvent('studiostop'));
}
export function jump(t){
  if(active?.item.main)active.audio.currentTime=t;
}
export function playing(){return sequenceId}
// Drawing and playback use the very same WAV. Multiple rapid clicks share
// one synthesis job, and a failed or cancelled job can always be retried.
export function demoAudio(text,voice='bella',onProgress){
  const key=voice+'|'+text;
  let entry=synthetic.get(key);
  if(!entry){
    const listeners=new Set();
    entry={listeners};
    entry.promise=execute('tts',{text,voice},p=>listeners.forEach(fn=>fn(p))).then(audio=>{
      entry.done=true;listeners.clear();
      for(const [name,v] of synthetic){
        if(synthetic.size<=16)break;
        if(v.done&&name!==key)synthetic.delete(name);
      }
      return audio;
    },e=>{
      if(synthetic.get(key)===entry)synthetic.delete(key);
      listeners.clear();throw e;
    });
    synthetic.set(key,entry);
  }
  if(onProgress&&!entry.done)entry.listeners.add(onProgress);
  return entry.promise;
}
function playOne(blob,item,onTick){
  return new Promise((res,rej)=>{
    const obj=URL.createObjectURL(blob);
    const audio=new Audio(obj);
    audio.preservesPitch=true;
    audio.defaultPlaybackRate=audio.playbackRate=item.main?rate:1;
    let frame,done=false;
    const finish=e=>{
      if(done)return;
      done=true;cancelAnimationFrame(frame);
      active=null;
      audio.pause();audio.removeAttribute('src');audio.load();
      URL.revokeObjectURL(obj);
      if(e)rej(e);else res();
    };
    const tick=()=>{
      if(done)return;
      onTick?.(item,(item.offset||0)+audio.currentTime,audio.duration);
      frame=requestAnimationFrame(tick);
    };
    active={audio,stop:()=>finish(cancelError()),item};
    if(item.skip)audio.currentTime=item.skip;
    audio.onended=()=>finish();
    audio.onerror=()=>finish(Error('无法播放音频，请检查浏览器的声音权限。'));
    audio.play().then(tick).catch(()=>finish(Error('播放被浏览器暂停，请再次点击播放。')));
  });
}
export async function playQueue(key,items,{onTick,onPart,onProgress,loop=false}={}){
  const same=sequenceId===key;
  stop();if(same)return;
  const id=generation;
  sequenceId=key;
  try{
    do{
      for(const item of items){
        if(id!==generation)throw cancelError();
        onPart?.(item);
        const audio=item.text?await demoAudio(item.text,item.voice,p=>{
          if(id===generation)onProgress?.(p);
        }):item.blob;
        if(id!==generation)throw cancelError();
        await playOne(audio,item,onTick);
        if(items.length>1||loop)await new Promise(r=>setTimeout(r,300));
      }
    }while(loop&&generation===id);
  }finally{
    if(generation===id)stop();
  }
}
// Cut PCM before playback. Stopping a complete recording on a timer leaks neighboring words.
export function snippet(x,a,b){
  const v=x.slice(Math.max(0,Math.round(a*RATE)),Math.min(x.length,Math.round(b*RATE)));
  if(v.length<480)throw Error('没有可靠的切片位置，请对听所在的完整短语。');
  const n=Math.min(Math.floor(v.length/3),64);
  for(let i=0;i<n;i++){v[i]*=i/n;v[v.length-1-i]*=i/n}
  return toWav(v);
}
