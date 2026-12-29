// English-only second pass. Decoding has no access to a prompt, reference
// text or dictionary. Keep first-pass audio positions and disfluencies.
import {compare,tokens,filler,weak} from './text.js';

const hann=Float64Array.from({length:400},(_,i)=>(1-Math.cos(Math.PI*i/200))*.5);
const weights=Array.from({length:80},(_,band)=>{
  const hz=i=>{
    const m=i*(15+27*Math.log(8)/Math.log(6.4))/81;
    return m<15?m*200/3:1000*Math.exp((m-15)*Math.log(6.4)/27);
  };
  const a=hz(band),b=hz(band+1),c=hz(band+2),row=[];
  for(let j=Math.ceil(a/40);j<=Math.min(200,c/40);j++){
    row.push([j,Math.min((40*j-a)/(b-a),(c-40*j)/(c-b))*2/(c-a)]);
  }
  return row;
});
// A 400-point DFT factored as 16 x 25. The earlier 512-point speech filter
// bank has different bins, a different analysis window and no centering.
function roots(n,m,step,fn){
  return Float64Array.from({length:n*m},(_,i)=>fn(-2*Math.PI*step*Math.floor(i/m)*(i%m)));
}
const rc=roots(16,16,1/16,Math.cos),rs=roots(16,16,1/16,Math.sin);
const tc=roots(201,25,1/400,Math.cos),ts=roots(201,25,1/400,Math.sin);
export function logMels(x){
  if(!x.length||x.length>480000)throw Error('转写片段时长超限。');
  const spec=new Float32Array(80*3000).fill(-10);
  const signal=new Float64Array(400),real=new Float64Array(400),imag=new Float64Array(400);
  const power=new Float64Array(201);
  let peak=-10;
  for(let frame=0;frame<Math.min(3000,Math.ceil((x.length+200)/160));frame++){
    let nonzero=false;
    for(let i=0;i<400;i++){
      const idx=Math.abs(160*frame+i-200);
      const value=x[idx>=480000?959998-idx:idx]||0;
      signal[i]=value*hann[i];
      if(value)nonzero=true;
    }
    if(!nonzero)continue;
    for(let f=0;f<16;f++){
      for(let j=0;j<25;j++){
        let a=0,b=0;
        for(let i=0;i<16;i++){
          const v=signal[j+25*i];
          a+=v*rc[f*16+i];b+=v*rs[f*16+i];
        }
        real[f*25+j]=a;imag[f*25+j]=b;
      }
    }
    for(let k=0;k<=200;k++){
      let a=0,b=0;
      const r=(k%16)*25;
      for(let j=0;j<25;j++){
        const cos=tc[k*25+j],sin=ts[k*25+j],re=real[r+j],im=imag[r+j];
        a+=re*cos-im*sin;b+=re*sin+im*cos;
      }
      power[k]=a*a+b*b;
    }
    for(let k=0;k<80;k++){
      let v=0;
      for(const [bin,scale] of weights[k])v+=power[bin]*scale;
      const z=Math.log10(Math.max(1e-10,v));
      peak=Math.max(peak,z);spec[k*3000+frame]=z;
    }
  }
  for(let i=0;i<spec.length;i++)spec[i]=(Math.max(spec[i],peak-8)+4)*.25;
  return spec;
}

function unpack(parts){
  const bytes=[],conf=[];
  for(const [piece,prob] of parts){
    for(let j=0;j<piece.length;j++){
      bytes.push(piece.charCodeAt(j));conf.push(prob);
    }
  }
  const text=new TextDecoder().decode(Uint8Array.from(bytes));
  const words=[];
  let offset=0;
  for(const match of text.matchAll(/\s*\S+/g)){
    const term=match[0],len=new TextEncoder().encode(term).length;
    const scores=conf.slice(offset,offset+len);
    // Punctuation at the end has its own probability and is not part of
    // the acoustic support for a word.
    const right=term.match(/[.,!?:;]+$/)?.[0].length||0;
    const c=Math.min(1,...scores.slice(0,len-right));
    for(const t of tokens(term))words.push({...t,prob:+c.toFixed(3)});
    offset+=len;
  }
  return words;
}

export async function secondPass(x,ort,encoder,decoder,lex,progress){
  const input_features=new ort.Tensor('float32',logMels(x),[1,80,3000]);
  const {last_hidden_state}=await encoder.run({input_features});
  const feed={encoder_hidden_states:last_hidden_state};
  for(const key of decoder.inputNames){
    if(key.startsWith('past_key_values.'))feed[key]=new ort.Tensor('float32',new Float32Array(0),[1,8,0,64]);
  }
  const eot=lex.eos_token_id;
  let ids=[lex.decoder_start_token_id,lex.no_timestamps_token_id];
  const parts=[];
  const limit=Math.min(300,Math.ceil(9*x.length/16000)+16);
  for(let step=0;step<limit;step++){
    feed.input_ids=new ort.Tensor('int64',BigInt64Array.from(ids,BigInt),[1,ids.length]);
    feed.use_cache_branch=new ort.Tensor('bool',Uint8Array.of(step?1:0),[1]);
    const result=await decoder.run(feed);
    const {data,dims}=result.logits;
    const start=data.length-dims[2];
    const values=data.subarray(start,start+eot+1);
    for(const id of lex.suppress_tokens)if(id<eot)values[id]=-Infinity;
    if(!step)for(const id of lex.begin_suppress_tokens)values[id]=-Infinity;
    let k=0;
    for(let i=1;i<=eot;i++)if(values[i]>values[k])k=i;
    if(k===eot)return unpack(parts);
    let mass=0;
    for(const logit of values)mass+=Math.exp(logit-values[k]);
    if(!Number.isFinite(mass)||!lex.pieces[k])return [];
    parts.push([lex.pieces[k],1/mass]);
    ids=[k];
    for(const key of decoder.inputNames){
      if(key.startsWith('past_key_values.')&&(!step||key.includes('.decoder.'))){
        feed[key]=result[key.replace('past_key_values.','present.')];
      }
    }
    if(!(step%6))progress?.(Math.min(.96,.25+step/limit*1.5));
  }
  return []; // Incomplete or looping decode, never merge generated tails.
}

// Merge only well-anchored, one-to-one substitutions. Never invent word
// boundaries, erase repeated speech, insert text or force an expected answer.
export function reconcile(first,context,dict={}){
  const rejected=()=>({words:first,accepted:false});
  if(first.length<3||!context.length||context.length>first.length*1.6)return rejected();
  const {rows,counts}=compare(first,context,false);
  if(counts.same<Math.max(2,Math.ceil(.45*first.length)))return rejected();
  const words=first.map(w=>({...w}));
  const anchor=(idx,dir)=>{
    for(let n=1;n<=2;n++){
      const item=rows[idx+n*dir];
      if(!item||item.kind==='added'||item.kind==='lost')return false;
      if(item.kind==='same')return true;
    }
    return false;
  };
  for(let i=0;i<rows.length;i++){
    const r=rows[i];
    if(!r.rspan)continue;
    const w=words[r.ri],v=context[r.wi];
    if(r.kind==='same'){
      w.confirmed=true;
      if(v.mark&&v.prob>=.45)w.mark=v.mark;
      continue;
    }
    if(filler(w.word)||first[r.ri-1]?.word===w.word||first[r.ri+1]?.word===w.word)continue;
    w.disputed=true;
    if(r.kind!=='changed'||filler(v.word))continue;
    const left=anchor(i,-1),right=anchor(i,1);
    if(!left&&!right)continue;
    // Keep a plausible competing ending for listening. This is deliberately
    // weaker than the evidence required to change the transcript below.
    const stem=Math.max(w.word.length,v.word.length)-2;
    const related=v.prob>=.4&&Object.hasOwn(dict,v.word)&&Object.hasOwn(dict,w.word)&&
      Math.min(w.word.length,v.word.length)>=5&&Math.abs(w.word.length-v.word.length)<=2&&
      w.word.slice(0,stem)===v.word.slice(0,stem);
    if(related)w.alternative=v.word;
    // With two surrounding anchors, a known alternative for an unknown
    // spelling can be useful at lower confidence. Keep it marked for review.
    const oov=left&&right&&!Object.hasOwn(dict,w.word)&&Object.hasOwn(dict,v.word)&&
      w.word.length>=5&&w.word.slice(0,2)===v.word.slice(0,2)&&v.prob>=.4&&w.conf<.7;
    const functional=weak(w.word)&&weak(v.word);
    const supported=left&&right?v.prob>=(functional&&w.conf>=.75?.88:.65):v.prob>=.93;
    if(oov)w.checkText=true;
    if(!oov&&!supported||w.conf>=.94&&v.prob<.93)continue;
    if(related)w.alternative=w.word;
    w.word=v.word;
    w.mark=v.mark;
    w.refined=true;
  }
  return {accepted:true,words};
}

export function reviewRanges(blocks){
  const merged=[];
  for(const [a,b] of blocks){
    const prev=merged.at(-1);
    if(prev&&b-prev[0]<=29.8)prev[1]=b;
    else merged.push([a,b]);
  }
  return merged;
}
