// Compare readings only against sounds in the recorded word. No reference
// text, language probabilities or preceding sentence are inputs to this pass.
import {weak,filler} from './text.js';

const variants=(dict,s)=>Object.hasOwn(dict,s)?dict[s].map(v=>v.replace(/\d/g,'').split(' ')):[];
const ending=/^(S|Z|T|D|IH Z|AH Z|IH D|AH D|IH NG)$/;
const fricative=p=>p==='S'||p==='Z';
const like=(p,q)=>p===q||fricative(p)&&fricative(q);
const vowel=p=>/^[AEIOU]/.test(p);

// Spelling only enumerates hypotheses. Require a dictionary entry and a
// matching pronunciation prefix, including silent e and doubled consonants.
function roots(s){
  const options=[s];
  if(s.endsWith("'s"))options.push(s.slice(0,-2));
  else if(s.endsWith('s')){
    options.push(s.slice(0,-1));
    if(s.endsWith('es'))options.push(s.slice(0,-2));
    if(s.endsWith('ies'))options.push(s.slice(0,-3)+'y');
  }else if(/(ed|ing)$/.test(s)){
    const r=s.replace(/(ed|ing)$/,'');
    options.push(r,r+'e');
    if(/(.)\1$/.test(r))options.push(r.slice(0,-1));
    if(s.endsWith('ied'))options.push(s.slice(0,-3)+'y');
  }
  return [...new Set(options)].filter(t=>t.length>=2);
}
function family(w,dict){
  const names=[...new Set([w.word,w.candidate].filter(Boolean))];
  for(const root of roots(w.word)){
    if(!names.every(s=>roots(s).includes(root))||names.every(s=>s===root))continue;
    if(weak(root)&&!names.includes(root+"'s"))continue;
    for(const stem of variants(dict,root)){
      if(stem.length<2)continue;
      const tails=new Map([[root,[]]]);
      for(const name of names){
        for(const full of variants(dict,name)){
          if(!stem.every((p,i)=>p===full[i]))continue;
          const suffix=full.slice(stem.length);
          if(ending.test(suffix.join(' ')))tails.set(name,suffix);
        }
      }
      if(names.every(n=>tails.has(n)))return {stem,root,tails};
    }
  }
}

// Reserve the next onset before testing any suffix. A single /s/ in
// "book sale" cannot count both for a plural and for the next word.
function interval(words,i,dict,events){
  const w=words[i],next=words[i+1],prev=words[i-1];
  const start=prev?Math.max(prev.last+.005,w.at-.075):0;
  const list=events.filter(e=>e.t>=start&&e.c>=.28&&e.t<=(next?next.at+.23:w.last+.43));
  if(!next)return {list};
  const onsets=variants(dict,next.word).map(v=>v[0]);
  if(!onsets.length&&next.candidate)onsets.push(...variants(dict,next.candidate).map(v=>v[0]));
  const right=list.filter(e=>e.c>=.42&&e.t>=Math.max(w.last+.01,next.at-.085)&&onsets.includes(e.p))
    .sort((a,b)=>Math.abs(a.t-next.at-.035)-Math.abs(b.t-next.at-.035))[0];
  return {list:list.filter(e=>e.t<(right?.t??next.at)),right};
}

// The first and last sound of the shared part must be located in order.
// Allow one internal phone to be indistinct (e.g. an unstressed vowel).
function locateStem(stem,list,w){
  const matches=[];
  for(let i=0;i<list.length;i++){
    const e=list[i];
    if(e.p!==stem[0]||e.c<.45||e.t>w.at+.24)continue;
    let j=i,miss=0;
    for(let k=1;k<stem.length;k++){
      if(list[j+1]?.p===stem[k])j++;
      else if(k===stem.length-1||++miss>1){j=-1;break}
    }
    if(j<0||j-i+1<Math.ceil(stem.length*.7)||list[j].c<.4||
       list[j].t<w.last-.24||list[j].t>w.last+.28)continue;
    const core=list.slice(i,j+1);
    if(core.some((o,k)=>k&&o.t-core[k-1].t>.32)||!core.some(o=>vowel(o.p)&&o.c>=.58))continue;
    matches.push(j);
  }
  return matches.length===1?matches[0]:-1;
}
function evidence(group,w,span,anchor){
  const {list,right}=span,{stem,root,tails}=group;
  const j=locateStem(stem,list,w);
  if(j<0)return;
  const last=list[j],rest=list.slice(j+1);
  const close=right&&right.t>last.t&&right.t-last.t<=.19;
  // A stop followed immediately by another stop may not be released.
  // A single onset cannot establish that the previous word was bare.
  const shared=right&&[...tails.values()].some(tail=>like(tail.at(-1),right.p)||
    /^[DT]$/.test(tail.at(-1))&&/^[PTKBDG]$/.test(right.p));
  if(!rest.length){
    if(shared&&close)return {ambiguous:true};
    if(!close)return;
    // The end of a short crop can weaken the next phone. Accept a
    // quieter onset only when the full window places that exact phone
    // at the same boundary (within two frames). Keep the stem checks.
    const stable=anchor?.p===right.p&&anchor.c>=.85&&Math.abs(right.t-anchor.t)<=.04;
    if(right.c<.5&&!stable)return;
    return {name:root,base:true,strong:last.c>=.75&&(right.c>=.7||stable)};
  }
  if(rest[0].t-last.t>.2||rest.length>2)return;
  for(const [name,tail] of tails){
    if(!tail.length||tail.length!==rest.length||!tail.every((p,k)=>like(p,rest[k].p)))continue;
    if(!right&&rest.at(-1).t>w.last+.16)return;
    const strong=rest.every(e=>e.c>=.72);
    // A very brief stop-like event immediately after the stem is
    // inconclusive. Never suppress a fricative because its peak is weak.
    if(!strong&&close&&!shared&&last.c>=.85&&tail.length===1&&
       /^[DT]$/.test(tail[0])&&Math.round((rest[0].t-last.t)*1000)<=60)
      return {name:root,base:true,weakTail:true};
    return {name,strong};
  }
}

// Different lexical candidates (e.g. two similar vowels) need positive
// evidence distinguishing the alternative. Homophones retain the timed word.
function lexicalMatch(w,dict,list){
  if(!w.candidate||weak(w.word)||weak(w.candidate)||w.candidate.includes("'"))return false;
  const prior=variants(dict,w.word),other=variants(dict,w.candidate);
  if(!other.length||!prior.length&&w.conf>.8)return false;
  const fit=phones=>{
    let hits=0,k=0,distinct=0,first=false;
    for(const e of list){
      if(e.c<.35)continue;
      const index=phones.indexOf(e.p,k);
      if(index<0)continue;
      if(!hits)first=index===0&&e.t<=w.at+.22;
      if(!prior.some(v=>v.includes(e.p)))distinct++;
      k=index+1;hits++;
    }
    return {hits,distinct,first};
  };
  const best=Math.max(0,...prior.map(v=>fit(v).hits));
  return other.some(v=>{
    const {hits,distinct,first}=fit(v);
    return first&&distinct>0&&hits>=Math.max(3,Math.ceil(v.length*2/3))&&
      hits>=best+2&&(!prior.length?hits>=4&&hits>=v.length-2:true);
  });
}

export async function verifyWords(words,dict,events,quality,listen){
  const result=[];
  let budget=Math.min(20,Math.ceil((quality.duration||0)/12)+3);
  for(const [i,item] of words.entries()){
    const w={...item},next=words[i+1];
    result.push(w);
    if(w.split||w.joined||w.regrouped||filler(w.word)||w.word===next?.word||w.word===words[i-1]?.word)continue;
    const group=family(w,dict);
    if(!group&&!w.candidate)continue;
    if(group&&!w.candidate&&(w.word.endsWith('ing')||w.word.endsWith("'s")))continue;
    const usable=events.length&&!quality.noisy&&!quality.clipped&&!quality.low;
    const span=usable&&interval(words,i,dict,events);
    if(!group){
      if(span&&lexicalMatch(w,dict,span.list)){
        w.word=w.candidate;w.refined=true;w.disputed=true;w.checkText=true;
      }
      continue;
    }
    const obs=span&&evidence(group,w,span);
    if(obs?.strong&&obs.name===w.word&&!w.disputed)continue;
    let choice=w.word;
    if(obs?.strong&&!obs.base&&(!next||span.right))choice=obs.name;
    if(obs?.base&&w.word!==group.root&&next){
      // A missing peak alone does not disprove a stop. Check the actual
      // transition again in a tighter window of the unfiltered recording.
      if(obs.strong&&w.candidate===group.root)choice=group.root;
      else if(listen&&budget>0&&next.at-w.at<1.6&&
              (w.disputed||obs.weakTail||group.stem.length>=4)){
        const recheck=async(before,after)=>{
          budget--;
          const retry=await listen(Math.max(0,w.at-before),next.at+after);
          return evidence(group,w,interval(words,i,dict,retry),span.right);
        };
        const again=await recheck(.142,.22);
        if(again?.base&&!again.weakTail){
          if(obs.weakTail){
            // If the first window contained a possible stop, require two
            // clear transitions under different amounts of surrounding audio.
            if(again.strong&&budget>0){
              // Shift the crop as well as extending the right edge, so
              // the 20 ms frame grid need not repeat the same boundary.
              const wider=await recheck(.115,.31);
              if(wider?.base&&wider.strong)choice=group.root;
            }
          }else if(w.disputed||obs.strong||again.strong)choice=group.root;
        }
      }
    }
    if(choice===w.word&&!w.disputed&&!obs?.base&&!obs?.ambiguous)continue;
    w.formChoices=[...group.tails.keys()];
    w.checkText=true;w.confirmed=false;w.disputed=true;
    if(choice!==w.word){w.word=choice;w.refined=true}
    // These are transcription options, not evidence of a pronunciation fault.
    delete w.alternative;
  }
  for(const w of result)delete w.candidate;
  return result;
}
