// English-only second pass. The decoder sees audio and its own prefix only.
// Keep first-pass audio positions and disfluencies until independently verified.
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

function unpack(parts,starts){
  const bytes=[],conf=[],owner=[];
  for(const [i,[piece,prob]] of parts.entries()){
    for(let j=0;j<piece.length;j++){
      bytes.push(piece.charCodeAt(j));conf.push(prob);owner.push(i);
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
    for(const t of tokens(term)){
      starts?.push(owner[offset]);
      words.push({...t,prob:+c.toFixed(3)});
    }
    offset+=len;
  }
  return words;
}

export async function secondPass(x,ort,encoder,decoder,lex,progress){
  const input_features=new ort.Tensor('float32',logMels(x),[1,80,3000]);
  const {last_hidden_state}=await encoder.run({input_features});
  const empty={encoder_hidden_states:last_hidden_state};
  for(const key of decoder.inputNames){
    if(key.startsWith('past_key_values.'))empty[key]=new ort.Tensor('float32',new Float32Array(0),[1,8,0,64]);
  }
  const eot=lex.eos_token_id;
  const initial=[lex.decoder_start_token_id,lex.no_timestamps_token_id];
  async function decode(ids,previous,width){
    const feed={...previous};
    feed.input_ids=new ort.Tensor('int64',BigInt64Array.from(ids,BigInt),[1,ids.length]);
    feed.use_cache_branch=new ort.Tensor('bool',Uint8Array.of(previous===empty?0:1),[1]);
    const result=await decoder.run(feed);
    const {data,dims}=result.logits;
    const start=data.length-dims[2];
    const values=data.subarray(start,start+eot+1);
    for(const id of lex.suppress_tokens)if(id<eot)values[id]=-Infinity;
    if(previous===empty&&ids.length===initial.length)for(const id of lex.begin_suppress_tokens)values[id]=-Infinity;
    let k=0;
    for(let i=1;i<=eot;i++)if(values[i]>values[k])k=i;
    let mass=0;
    for(const logit of values)mass+=Math.exp(logit-values[k]);
    if(!Number.isFinite(mass))return {options:[]};
    const options=[{id:k,prob:1/mass}];
    if(width>1){
      for(let id=0;id<=eot;id++){
        if(id===k||values[id]<values[k]-3.5)continue;
        options.push({id,prob:Math.exp(values[id]-values[k])/mass});
      }
      options.sort((a,b)=>b.prob-a.prob);
      options.splice(width);
    }
    for(const key of decoder.inputNames){
      if(key.startsWith('past_key_values.')&&(previous===empty||key.includes('.decoder.'))){
        feed[key]=result[key.replace('past_key_values.','present.')];
      }
    }
    return {feed,options};
  }
  const parts=[],starts=[];
  // Only on a suspected merge. Rank a few continuations through the next
  // word, reusing this encoder output. Never supply reference text or a hint
  // to the model. Bound both prefix logits and branch caches on phones.
  async function reconsider(index){
    const begin=starts[index];
    if(!Number.isInteger(begin)||begin>112||starts[index-1]===begin)return [];
    const prefix=initial.concat(parts.slice(0,begin).map(p=>p[2]));
    let paths=[{ids:prefix,feed:empty,score:0,parts:[]}];
    for(let step=0;step<7;step++){
      const next=[];
      for(const h of paths){
        if(h.done){next.push(h);continue}
        const {feed,options}=await decode(h.ids,h.feed,4);
        for(const {id,prob} of options){
          if(id!==eot&&!lex.pieces[id])continue;
          const done=id===eot;
          next.push({ids:[id],feed,score:h.score+Math.log(prob),done,
            parts:done?h.parts:[...h.parts,[lex.pieces[id],prob]]});
        }
      }
      paths=next.sort((a,b)=>b.score-a.score).slice(0,4);
      if(!paths.length)return [];
      const best=unpack(paths[0].parts);
      // Require a complete third word, never a partial subword suffix.
      if(paths[0].done||best.length>=4||best[2]?.mark){
        const candidates=[];
        for(const [rank,path] of paths.entries()){
          if(path.score<paths[0].score-.7)break;
          const reading=rank?unpack(path.parts):best;
          if(reading.length<3||!path.done&&reading.length<4&&!reading[2].mark)continue;
          candidates.push({rank,reading:reading.slice(0,3)});
        }
        return candidates;
      }
    }
    return [];
  }
  let ids=initial,cache=empty;
  const limit=Math.min(300,Math.ceil(9*x.length/16000)+16);
  for(let step=0;step<limit;step++){
    const {feed,options}=await decode(ids,cache,1);
    const choice=options[0];
    if(!choice)break;
    const k=choice.id;
    if(k===eot)return {words:unpack(parts,starts),reconsider};
    if(!lex.pieces[k])break;
    parts.push([lex.pieces[k],choice.prob,k]);
    ids=[k];cache=feed;
    if(!(step%6))progress?.(Math.min(.96,.25+step/limit*1.5));
  }
  return {words:[]}; // Incomplete or looping decode, never merge generated tails.
}

function inspectDisagreements(first,context,rows,dict){
  const out=[],unaligned=new Set();
  for(let i=0;i<rows.length;i++){
    if(rows[i].kind==='same'||i&&rows[i-1].kind!=='same')continue;
    let end=i+1;
    while(end<rows.length&&rows[end].kind!=='same')end++;
    // A missing/extra word can shift every substitution in the run.
    // Never mix one-to-one edits with an unverified change in word count.
    if(rows.slice(i,end).some(r=>!r.rspan||!r.wspan)){
      for(let k=i;k<end;k++)unaligned.add(k);
    }
    // Only short disagreements bounded by shared words can be resegmented.
    if(!i||end===rows.length||end-i<2)continue;
    const {ri,wi}=rows[i],span=rows[end]?.ri-ri;
    if(![1,2,3].includes(span))continue;
    const w=first[ri],prev=first[ri-1],next=first[ri+span];
    const group=context.slice(wi,rows[end].wi);
    if(prev.conf<.48||next.conf<.48||next.at-w.at<.3||next.at-w.at>1.8||
       context[wi-1].mark||group.some((v,k)=>k<group.length-1&&v.mark||filler(v.word)||v.word===group[k-1]?.word))continue;
    // A short function word can be a spurious boundary inside a content
    // word. Require a separate, stricter acoustic comparison before use.
    if(group.length===span-1&&span>=2){
      const source=first.slice(ri,ri+span),short=source[span-2];
      if(weak(short.word)&&short.word.length<=3&&short.conf<.9&&
         source.map(t=>t.word).join('')!==group.map(t=>t.word).join('')&&
         group.every(t=>t.prob>=.9&&t.word.length>=4&&!weak(t.word)&&Object.hasOwn(dict,t.word))&&
         source.every((t,k)=>Object.hasOwn(dict,t.word)&&!filler(t.word)&&!t.mark&&
           t.word!==first[ri+k-1].word&&t.word!==first[ri+k+1].word)&&
         group.every(t=>t.word!==prev.word&&t.word!==next.word)&&context[rows[end].wi].prob>=.6){
        out.push({ri,wi,span,regroup:true});
        continue;
      }
    }
    if(span===3||group.at(-1)?.mark)continue;
    if(span===2&&group.length===1){
      const tail=first[ri+1],single=group[0];
      if(single.prob>=.7&&single.word.length>=6&&Object.hasOwn(dict,single.word)&&
         w.word+tail.word===single.word&&w.word!==tail.word&&!filler(w.word)&&!filler(tail.word)&&
         prev.word!==w.word&&next.word!==tail.word&&tail.at-w.last<.38&&Math.min(w.conf,tail.conf)<.8)
        out.push({ri,wi,span,join:true});
      continue;
    }
    if(![2,3].includes(group.length))continue;
    if(span===2){
      const tail=first[ri+1].word;
      if(Object.hasOwn(dict,w.word)||!Object.hasOwn(dict,tail)||weak(tail)||filler(tail)||
         tail===w.word||tail===next.word||tail===prev.word)continue;
    }
    if(w.word.length<5||w.word.includes("'")||filler(w.word)||weak(w.word)||
       w.conf>=(Object.hasOwn(dict,w.word)?.52:.85)||w.word===prev.word||w.word===next.word||
       w.last-w.at<.16||Math.max(...group.map(v=>v.prob))<.45)continue;
    out.push({ri,wi,span});
  }
  // Only the uncertain splits need a second decoding run. Reuse existing
  // context outputs for direct joins without consuming that search budget.
  let searches=0;
  return {segments:out.filter(s=>s.join||s.regroup||++searches<=2),unaligned};
}

// Keep the timed sequence intact here. Changes to word count are deferred
// until the independent phone pass, even when the text sounds plausible.
export function reconcile(first,context,dict={}){
  const rejected=()=>({words:first,accepted:false});
  if(first.length<3||!context.length||context.length>first.length*1.6)return rejected();
  const {rows,counts}=compare(first,context,false);
  if(counts.same<Math.max(2,Math.ceil(.45*first.length)))return rejected();
  const words=first.map(w=>({...w}));
  const {segments,unaligned}=inspectDisagreements(first,context,rows,dict);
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
    if(unaligned.has(i)||segments.some(s=>s.ri<=r.ri&&r.ri<s.ri+s.span))continue;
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
    // Inside a run of disagreements the two transcripts can be shifted
    // by one word. A distant anchor cannot displace a strong timed word.
    const adjacent=rows[i-1]?.kind==='same'||rows[i+1]?.kind==='same';
    if(!oov&&!supported||w.conf>=.94&&(v.prob<.93||!adjacent))continue;
    if(related)w.alternative=w.word;
    w.word=v.word;
    w.mark=v.mark;
    w.refined=true;
  }
  return {accepted:true,words,segments};
}

// Each word must have a separate onset and enough ordered, observed phone
// events. Voicing pairs are allowed for locating a word, never as a grade.
function locateWord(events,phones,allowHiss=false){
  const similar=(a,b)=>a===b||a==='Z'&&b==='S'||a==='S'&&b==='Z';
  const spans=[];
  for(let i=0;i<events.length;i++){
    const start=events[i];
    // Only use a weak sibilant as a timing landmark if there is actual
    // sustained friction followed by voicing. This cannot certify a phone.
    const friction=allowHiss&&start.release>start.t&&start.c<.5;
    const hiss=friction&&
      ['SH S','S SH','ZH Z','Z ZH'].includes(phones[0]+' '+start.p);
    if((start.p!==phones[0]&&!hiss)||start.c<(friction?.25:.28))continue;
    let last=start,hits=1,strong=+(start.c>=.6),j=1;
    for(const e of events.slice(i+1)){
      if(e.c<.33||e.t-last.t>.34)continue;
      const k=phones.findIndex((p,n)=>n>=j&&similar(p,e.p));
      if(k<0)continue;
      last=e;j=k+1;hits++;strong+=+(e.c>=.6);
    }
    if(strong&&hits>=Math.max(2,Math.ceil(.5*phones.length))&&last.t-start.t>=.055)
      spans.push({at:start.t,last:last.t,hits,hiss,tailFriction:last.c>=.7&&
        ['S','Z'].includes(last.p)&&last.release>last.t});
  }
  return spans;
}

// Compare the two wordings against exactly the same high-confidence
// events. Retain a wording only if every observed sound has a place in
// sequence, the boundaries are unique, and the first wording fits worse.
function regroupWords(source,reading,dict,local){
  const obs=local.filter(e=>e.c>=.4);
  if(obs.length<5||obs.length>28||obs[0].t-source[0].at>.18||
     obs.at(-1).t<source.at(-1).last-.12||obs.some((e,i)=>i&&e.t-obs[i-1].t>.33))return;
  const variants=words=>words.reduce((paths,w)=>paths.flatMap(path=>
    dict[w.word].slice(0,3).map(v=>[...path,v.replace(/\d/g,'').split(' ')])),[[]]);
  const sequence=obs.map(e=>({word:e.p}));
  const prior=Math.min(...variants(source).map(path=>
    compare(path.flat().map(word=>({word})),sequence,false).edits));
  if(!prior)return;
  const fits=(part,phones)=>{
    if(part.length<2||part.length*2<phones.length||part[0].p!==phones[0]||
       part.at(-1).t-part[0].t<.055||!part.some(e=>e.c>=.7))return false;
    let cursor=0;
    for(const e of part){
      const j=phones.indexOf(e.p,cursor);
      if(j<0)return false;
      cursor=j+1;
    }
    return true;
  };
  const cuts=new Set();
  for(const path of variants(reading)){
    const n=path.flat().length,missing=n-obs.length;
    if(missing<0||missing>Math.min(2,n/4)||missing>=prior)continue;
    if(path.length===1){
      if(!missing&&fits(obs,path[0]))cuts.add(obs.length);
    }else if(prior-missing>=2){
      for(let k=2;k<=obs.length-2;k++){
        if(fits(obs.slice(0,k),path[0])&&fits(obs.slice(k),path[1]))cuts.add(k);
      }
    }
  }
  if(cuts.size!==1)return;
  const [cut]=cuts;
  return reading.map((v,i)=>({word:v.word,mark:v.mark||'',conf:v.prob,
    at:obs[i?cut:0].t,last:obs[i?obs.length-1:cut-1].t,
    regrouped:true,disputed:true,refined:true,checkText:true}));
}

export function resolveSegments(words,proposals,dict,events,quality,gaps){
  if(!proposals.length||!events.length||quality.noisy||quality.clipped)return words;
  const result=[...words];
  // Work from right to left so indices stay valid. Try the best path first.
  for(const {index,reading,rank=0,span=1,regroup} of [...proposals].sort((a,b)=>b.index-a.index||(a.rank||0)-(b.rank||0))){
    const w=words[index],prev=words[index-1],next=words[index+span],tail=words[index+span-1];
    const [a,b,right]=reading;
    if(result[index]!==w||!prev?.confirmed||!next?.confirmed||!w.disputed)continue;
    const repeated=v=>words.some(other=>other.confirmed&&other.word===v.word);
    const local=events.filter(e=>e.t>=Math.max(prev.last+.03,w.at-.04)&&e.t<next.at+.055);
    const paused=min=>gaps.some(g=>g.len>=min&&g.a>=w.at&&g.b<=next.at);
    if(regroup){
      const source=words.slice(index,index+span);
      if(paused(.2)||!source.every(t=>t.disputed)||reading.length!==span-1||
         ![...source,...reading].every(t=>Object.hasOwn(dict,t.word)))continue;
      const match=regroupWords(source,reading,dict,local);
      if(match)result.splice(index,span,...match);
      continue;
    }
    // Joining two real words based on spelling alone is unsafe. Require
    // a second confirmed use of the single word and a continuous phone run.
    if(span===2&&reading.length===1){
      if(!tail.disputed||a.word!==w.word+tail.word||!repeated(a)||paused(.09)||
         !Object.hasOwn(dict,a.word))continue;
      const phones=dict[a.word][0].replace(/\d/g,'').split(' ');
      const matches=locateWord(local,phones).filter(x=>x.hits>=Math.max(4,.75*phones.length)&&
        x.at<tail.at&&x.at-w.at<.2&&x.last>=tail.at+.05&&x.last>=tail.last-.12);
      if(matches.length===1)result.splice(index,2,{word:a.word,at:w.at,last:tail.last,
        conf:a.prob,joined:true,disputed:true,refined:true,checkText:true});
      continue;
    }
    if(!right||right.word!==next.word||
       span===2&&(b.word!==tail.word||Object.hasOwn(dict,w.word))||
       right.prob<.4||a.mark||b.mark||a.word===b.word||
       [a,b].some(v=>!(v.prob>=.08)||v.word===prev.word||v.word===next.word||v.word===w.word||
         !Object.hasOwn(dict,v.word)||weak(v.word)||filler(v.word))||
       a.prob*b.prob<.08||paused(.2))continue;
    // An early token can be weak even in the best complete sequence.
    // Require independent corroboration elsewhere in the speaker's turn.
    if([a,b].some(v=>(rank||v.prob<.2)&&!repeated(v)))continue;
    const [p,q]=[a,b].map(v=>dict[v.word][0].replace(/\d/g,'').split(' '));
    // A second, distinctly voiced transition near the end of a strongly
    // predicted word can corroborate weak initial friction in a noisy clip.
    const checkFriction=repeated(a)&&(repeated(b)||!rank&&b.prob>=.8&&['S','Z'].includes(q.at(-1)));
    const left=locateWord(local,p),rightSpans=locateWord(local,q,checkFriction);
    const matches=[];
    for(const x of left)for(const y of rightSpans){
      if(y.hiss&&!repeated(b)&&!y.tailFriction||
         x.at>w.at+.26||x.last+.025>=y.at||y.at-x.last>.36||
         y.at>=next.at-.07||y.last>next.at+.05||Math.abs(y.last-tail.last)>.23||
         span===2&&Math.abs(y.at-tail.at)>.15)continue;
      // A known word needs more evidence to replace than an out-of-dictionary token.
      const minimum=Object.hasOwn(dict,w.word)?.75:.55;
      if((x.hits+y.hits)/(p.length+q.length)>=minimum)matches.push([x,y]);
    }
    if(matches.length!==1)continue;
    // Keep these words available for listening and manual correction.
    // A recovery hypothesis is not independent pronunciation evidence.
    result.splice(index,span,...[a,b].map((v,i)=>({
      word:v.word,at:matches[0][i].at,last:matches[0][i].last,conf:v.prob,
      split:true,disputed:true,refined:true,checkText:true
    })));
  }
  return result;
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
