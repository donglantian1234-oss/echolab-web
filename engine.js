import * as ort from './runtime/ort.js';
import {RATE, clamp, prepare, windows, fbank, toWav, pitchTrace, sibilantEnd} from './signal.js';
import {verifyWords} from './verbatim.js';
import {secondPass,reconcile,reviewRanges,resolveSegments} from './review.js';

ort.env.wasm.numThreads=1;
ort.env.wasm.proxy=false;
ort.env.wasm.wasmPaths={wasm:new URL('./runtime/ort-wasm-simd-threaded.wasm',import.meta.url).href};
ort.env.logLevel='error';
const sessions={},voices={};
const cacheName='echolab-models-v1';
let config,lexicon,tokenizer,reviewVocab;
let current=0;
function report(phase,fraction,detail=''){
  postMessage({id:current,phase,fraction:clamp(fraction,0,1),detail});
}
async function jsonFile(path) {
  const r=await fetch(new URL(path,import.meta.url));
  if(!r.ok)throw Error('模型清单加载失败，请检查网络后重试。');
  return r.json();
}
async function readPiece(name,cache,refresh){
  const url=new URL('./weights/'+name,import.meta.url).href;
  let cached;
  try{if(!refresh)cached=await cache?.match(url)}catch{}
  if(cached)return new Uint8Array(await cached.arrayBuffer());
  const res=await fetch(url,{cache:refresh?'reload':'default',signal:AbortSignal.timeout(100000)});
  if(!res.ok||res.headers.get('content-type')?.includes('text/html'))throw Error('模型文件下载失败，请检查网络连接或重新登录后再试。');
  const piece=new Uint8Array(await res.arrayBuffer());
  if(cache)try{await cache.put(url,new Response(piece))}catch{}
  return piece;
}
async function load(key,progress=()=>{},refresh=false){
  if(!('DecompressionStream' in self))throw Error('当前浏览器版本暂不支持语音模型。请更新 Chrome、Edge 或 Safari。');
  const meta=config.assets[key];
  let cache;
  try{cache=await caches.open(cacheName)}catch{}
  let pos=0,index=0;
  const pieces=[];
  const next=async()=>{
    while(index<meta.parts.length){
      const i=index++;
      const buf=await readPiece(meta.parts[i],cache,refresh);
      pieces[i]=buf;pos+=buf.length;
      progress(pos/meta.bytes);
    }
  };
  await Promise.all([next(),next(),next()]);
  const bytes=new Blob(pieces);
  pieces.length=0;
  let valid=bytes.size===meta.bytes;
  if(valid&&self.crypto?.subtle){
    const hash=await crypto.subtle.digest('SHA-256',await bytes.arrayBuffer());
    valid=Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')===meta.sha;
  }
  if(!valid){
    if(!refresh)return load(key,progress,true);
    throw Error('模型文件不完整，请检查网络后重试。');
  }
  const stream=bytes.stream().pipeThrough(new DecompressionStream('gzip'));
  const data=await new Response(stream).arrayBuffer();
  if(data.byteLength!==meta.size)throw Error('模型校验失败，请刷新后重试。');
  return data;
}
async function session(key,progress){
  if(!sessions[key]){
    const bytes=await load(key,progress);
    sessions[key]=await ort.InferenceSession.create(new Uint8Array(bytes),{executionProviders:['wasm'],graphOptimizationLevel:'all',logSeverityLevel:3});
  }
  return sessions[key];
}
const int=(a,dims)=>new ort.Tensor('int64',BigInt64Array.from(a,BigInt),dims);
const float=(a,dims)=>new ort.Tensor('float32',a,dims);
function best(x,start=0,count=x.length){
  let k=0,s=0;
  for(let i=1;i<count;i++)if(x[start+i]>x[start+k])k=i;
  for(let i=0;i<count;i++)s+=Math.exp(x[start+i]-x[start+k]);
  return [k,Math.round(1000/s)/1000];
}
const pad=Math.round(.24*RATE);
function padded(x){
  const a=new Float32Array(x.length+pad*2);
  a.set(x,pad);return a;
}
async function transcribe(data,offset){
  const x=fbank(padded(data)),n=x.length/80;
  const {encoder_out,encoder_out_lens}=await sessions.encoder.run({x:float(x,[1,n,80]),x_lens:int([n],[1])});
  const len=Number(encoder_out_lens.data[0]),dim=encoder_out.dims[2];
  const decode=async c=>(await sessions.decoder.run({y:int(c,[1,2])})).decoder_out;
  let ctx=[-1,0],dec=await decode(ctx);
  const words=[];
  for(let i=0;i<len;i++){
    const slice=encoder_out.data.subarray(i*dim,(i+1)*dim);
    const {logit}=await sessions.joiner.run({encoder_out:float(slice,[1,dim]),decoder_out:dec});
    const [id,c]=best(logit.data);
    if(id<3)continue;
    ctx=[ctx[1],id];
    dec=await decode(ctx);
    const t=offset+clamp(i*.04-pad/RATE,0,data.length/RATE);
    const piece=config.tokens[id].toLowerCase();
    if(!words.length||piece.startsWith('▁'))words.push({word:'',at:+t.toFixed(3),conf:c});
    const w=words.at(-1);
    w.word+=piece.replace(/▁/g,'');
    w.last=+t.toFixed(3);
    w.conf=Math.min(w.conf,c);
  }
  return words.filter(w=>w.word);
}
const symbols='AA AE AH AO AW AY B CH D DH EH ER EY F G HH IH IY JH K L M N NG OW OY P R S SH T TH UH UW V W Y Z ZH'.split(' ');
async function acoustic(data,offset){
  const x=padded(data);
  let sum=0,sq=0;
  for(const n of x){sum+=n;sq+=n*n}
  const mean=sum/x.length,scale=1/Math.max(.000001,Math.sqrt(Math.max(0,sq/x.length-mean*mean)));
  for(let i=0;i<x.length;i++)x[i]=(x[i]-mean)*scale;
  const {logits}=await sessions.phones.run({input_values:float(x,[1,x.length])});
  let prev=-1;
  const events=[];
  const [,steps,count]=logits.dims;
  for(let i=0;i<steps;i++){
    const [id,c]=best(logits.data,i*count,count);
    const t=.0125+i*.02-pad/RATE;
    if(t>=0&&t<=data.length/RATE&&symbols[id]&&id!==prev){
      const event={p:symbols[id],t:+(offset+t).toFixed(3),c};
      if(/^(S|Z|SH|ZH)$/.test(event.p)){
        const end=sibilantEnd(data,t);
        if(end!=null)event.release=+(offset+end).toFixed(3);
      }
      events.push(event);
    }
    prev=id;
  }
  return events;
}
async function dictionary(text){
  if(!lexicon)lexicon=JSON.parse(new TextDecoder().decode(await load('lexicon')));
  const words=new Set(text.toLowerCase().replace(/[’‘]/g,"'").match(/[a-z]+(?:'[a-z]+)*/g)||[]);
  return Object.fromEntries([...words].filter(w=>Object.hasOwn(lexicon,w)).map(w=>[w,lexicon[w]]));
}
async function review(x,blocks,first){
  const ranges=reviewRanges(blocks).map(([a,b])=>({
    a,b,words:first.filter(w=>w.at>=a&&(w.at<b||b===blocks.at(-1)[1]))
  }));
  if(!ranges.some(r=>r.words.length>=3))return {rawWords:first,review:'short'};
  const rawWords=[],proposals=[];
  let refined=0,attempted=0;
  try{
    report('准备分词模型',.33,'首次使用会下载约 46 MB');
    const encoder=await session('context',p=>report('准备分词模型',.33+.04*p));
    const decoder=await session('language',p=>report('准备分词模型',.37+.08*p));
    if(!reviewVocab)reviewVocab=JSON.parse(new TextDecoder().decode(await load('pieces')));
    for(const [i,{a,b,words}] of ranges.entries()){
      if(words.length<3){rawWords.push(...words);continue}
      attempted++;
      const detail='第 '+(i+1)+' / '+ranges.length+' 段';
      const update=n=>report('核对单词边界',.45+.15*(i+n)/ranges.length,detail);
      update(0);
      // Independent channel: unmodified PCM, without the first-pass noise gate.
      const {words:context,reconsider}=await secondPass(x.subarray(Math.round(a*RATE),Math.round(b*RATE)),ort,encoder,decoder,reviewVocab,update);
      const options=await dictionary([...words,...context].map(w=>w.word).join(' '));
      const merged=reconcile(words,context,options);
      if(merged.accepted)refined++;
      for(const {ri,wi,span,join,regroup} of merged.segments||[]){
        if(join||regroup){
          proposals.push({index:rawWords.length+ri,span,regroup,reading:context.slice(wi,wi+span-1)});
          continue;
        }
        try{
          for(const candidate of await reconsider(wi)){
            proposals.push({index:rawWords.length+ri,span,...candidate});
          }
        }catch{} // Optional local search must not discard the full transcript.
      }
      rawWords.push(...merged.words);
    }
    if(rawWords.length!==first.length||!refined)return {rawWords:first,review:'uncertain'};
    return {rawWords,firstWords:first,review:refined===attempted?'done':'partial',proposals};
  }catch(e){
    console.warn('Segmentation review unavailable',e.message);
    return {rawWords:first,review:'failed'};
  }finally{
    // Leave headroom for the phoneme and speech synthesis models on mobile.
    for(const key of ['context','language']){
      const model=sessions[key];
      delete sessions[key];
      if(model)try{await model.release()}catch{}
    }
  }
}
async function analyze(x,reference,cloud){
  report('检查录音',cloud ? .54 : .01);
  const {quality,data,energy,gaps}=prepare(x);
  const blocks=windows(data.length,gaps,energy).filter(([a,b])=>b>quality.start&&a<quality.end&&energy.slice(Math.floor(a*100),Math.floor(b*100)).some(e=>e>.0008));
  const slice=(a,b)=>data.subarray(Math.round(a*RATE),Math.round(b*RATE));
  const first=[],events=[],unfiltered=[];
  let transcription=cloud,proposals=[];
  if(!cloud){
    report('准备英语转写',.04);
    for(const name of ['encoder','decoder','joiner'])await session(name,n=>report('准备英语转写',name==='encoder'?.04+n*.18:.225,'首次使用会下载模型'));
    for(const [i,[a,b]] of blocks.entries()){
      report('定位英文单词',.24+.09*i/blocks.length,'第 '+(i+1)+' / '+blocks.length+' 段');
      first.push(...await transcribe(slice(a,b),a));
    }
    if(!first.length)throw Error('未识别到英文。请使用清晰的单人英语录音，检查音量后重试。');
    ({proposals=[],...transcription}=await review(x,blocks,first));
  }
  report('匹配词典读音',.6);
  const dict=await dictionary([...first,...transcription.rawWords,...proposals.flatMap(p=>p.reading)]
    .map(w=>w.word+' '+(w.candidate||'')).join(' ')+' '+reference);
  let acousticError=false;
  try{
    await session('phones',n=>report('加载发音分析模型',.61+n*.1,'首次使用会下载模型'));
    for(const [i,[a,b]] of blocks.entries()){
      report('定位元音、辅音与词尾',.71+.26*i/blocks.length,'第 '+(i+1)+' / '+blocks.length+' 段');
      const block=await acoustic(slice(a,b),a);
      events.push(...block);
      // Keep scoring on cleaned audio. Check competing readings before
      // suppression can attenuate a weak sound at a word boundary.
      if(quality.cleaned&&!quality.noisy&&!quality.low&&!quality.clipped&&
         transcription.rawWords.some(w=>w.candidate&&w.at>=a&&w.at<b)){
        try{unfiltered.push(...await acoustic(x.subarray(Math.round(a*RATE),Math.round(b*RATE)),a))}
        catch{unfiltered.push(...block)}
      }else unfiltered.push(...block);
    }
  }catch(error){
    console.warn('Phonetic analysis unavailable',error.message);
    events.length=0;unfiltered.length=0;acousticError=true;
  }
  report('按原声核对词尾',.97);
  const segmented=cloud?transcription.rawWords:resolveSegments(transcription.rawWords,proposals,dict,events,quality,gaps);
  const checked=await verifyWords(segmented,lexicon,unfiltered,quality,async(a,b)=>{
    try{return await acoustic(x.subarray(Math.round(a*RATE),Math.round(b*RATE)),a)}
    catch{return []}
  });
  // A disagreement may offer a listening choice, never replace a cloud token.
  const rawWords=cloud?checked.map((w,i)=>({...w,word:segmented[i].word,refined:false})):checked;
  if(rawWords.some(w=>w.formChoices)){
    Object.assign(dict,await dictionary(rawWords.flatMap(w=>w.formChoices||[]).join(' ')));
    if(!cloud)transcription.firstWords=first;
  }
  report('核对停顿和节奏',.98);
  return {...transcription,rawWords,asrVersion:4,events,quality,gaps,dict,acousticError,energy:Float32Array.from(energy),pitch:pitchTrace(data,energy)};
}
function sentences(text){
  const out=[];
  for(const s of text.split(/(?<=[.!?;])\s+|\n+/)){
    let buf='';
    for(const w of s.split(/\s+/)){
      if(buf.length+w.length>130&&buf){out.push(buf);buf=''}
      buf+=(buf?' ':'')+w;
    }
    if(buf)out.push(buf);
  }
  return out;
}
async function readAloud(text,voice){
  report('准备示范朗读',.01);
  const reader=await session('reader',n=>report('准备示范朗读',.04+.33*n));
  if(!voices[voice])voices[voice]=new Float32Array(await load(voice));
  const style=voices[voice];
  const {phonemize}=await import('./runtime/phonemizer.js');
  if(!tokenizer)tokenizer=new Map([...config.vocab].map((s,i)=>[s,i]));
  const sections=sentences(text),pieces=[];
  for(let i=0;i<sections.length;i++){
    report('生成示范朗读',.4+.59*i/sections.length,'第 '+(i+1)+' / '+sections.length+' 段');
    let s=sections[i].replace(/[‘’]/g,"'").replace(/[“”]/g,'"');
    if(!/[.?!,;]$/.test(s))s+='.';
    // The phonemizer returns bare clauses. Kitten needs the punctuation token
    // at the end even for a single word. Without it the decoder sometimes
    // swallows the initial consonant or invents an extra syllable at release.
    const clauses=await phonemize(s,'en-us');
    const end=s.at(-1);
    const internal=s.slice(0,-1).match(/[,;:](?=\s)/g)||[];
    const phones=clauses.map((segment,k)=>{
      const boundary=k===clauses.length-1?end:internal.length===clauses.length-1?internal[k]:'';
      return segment.trimEnd()+(boundary&&!/[.?!,;:]$/.test(segment.trimEnd())?' '+boundary:'');
    }).join(' ');
    const words=phones.match(/[\p{L}\p{N}_]+|[^\p{L}\p{N}_\s]/gu);
    if(!words)continue;
    const ids=[0,...[...words.join(' ')].map(ch=>tokenizer.get(ch)).filter(id=>id!=null),0];
    if(ids.length<4||ids.length>480)throw Error('请缩短朗读片段后再试。');
    const idx=Math.min(s.length,style.length/256-1)*256;
    const {waveform}=await reader.run({input_ids:int(ids,[1,ids.length]),style:float(style.slice(idx,idx+256),[1,256]),speed:float(Float32Array.of(1),[1])});
    const samples=waveform.data;
    // The model can append a spurious attack after the final word. Trim only
    // after a quiet release so short speech and /s/ endings remain audible.
    let a=0,b=samples.length;
    const rms=i=>{let v=0;for(let j=i;j<i+240;j++)v+=(samples[j]||0)**2;return Math.sqrt(v/240)};
    while(a+2400<b&&rms(a)<.009)a+=240;
    a=Math.max(0,a-1920);
    for(let k=b-6000;k<b-900;k+=240){
      if(k>a+2800&&rms(k)<.003&&rms(k+240)<.003&&rms(k+480)<.003&&rms(k+720)<.003)b=k+900;
    }
    // Preserve a short release after the final sound while removing long
    // generated silence only. Neither audio clock nor playback rate changes.
    let release=b;
    while(release>a+2640&&rms(release-240)<.0025)release-=240;
    b=Math.min(b,release+1440);
    const piece=samples.slice(a,b);
    for(let k=0;k<Math.min(240,piece.length);k++)piece[piece.length-1-k]*=k/240;
    pieces.push(piece);
    if(i+1<sections.length)pieces.push(new Float32Array(3600));
  }
  if(!pieces.length)throw Error('请先输入英文文稿。');
  const out=new Float32Array(pieces.reduce((n,a)=>n+a.length,0));
  let pos=0;
  for(const a of pieces){out.set(a,pos);pos+=a.length}
  return toWav(out,24000);
}
// Detect phones in the actual, separately synthesized word played in the
// upper lane. This never changes the learner's transcript or scores.
async function locateDemo(x){
  if(!(x instanceof Float32Array)||x.length<.12*RATE||x.length>4*RATE)return [];
  await session('phones');
  return acoustic(x,0);
}
async function job({id,type,x,text,voice,reference,cloud}){
  current=id;
  try{
    if(!config)config=await jsonFile('./runtime/config.json');
    const value=type==='analyze'?await analyze(x,reference||'',cloud):type==='dict'?await dictionary(text):
      type==='locateDemo'?await locateDemo(x):await readAloud(text,voice||'bella');
    postMessage({id,value});
  }catch(e){
    console.warn('Audio worker error',e.message);
    const message=/[\u4e00-\u9fa5]/.test(e.message)?e.message:
      /memory|allocat/i.test(e.message)?'设备可用内存不足，请关闭其他标签页，改用较短的录音。':
      '语音模型加载或运行失败，请检查网络并使用较新的 Chrome 或 Edge 浏览器。';
    postMessage({id,error:message});
  }
}
let queue=Promise.resolve();
self.onmessage=e=>{queue=queue.then(()=>job(e.data))};
