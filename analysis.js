import {avg,clamp,maxBy,pct} from './signal.js';
import {compare,corrected,tokens,weak,filler,sentence} from './text.js';
import {sounds,scorePhones,base,ipa} from './acoustics.js';

const splitAfter=new Set(['and','or','but','because','before','however','while','although','when','where','which','that','so','if','unless','as','then','until','yet']);
const boundToNext=new Set("a an the of to for by at and or is be are was were will would have has had in on from that as with your our their my his its this any some can could should do does i we you she he they it".split(' '));
function pitchStats(start,end,trace){
  const points=Array.from(trace?.slice(Math.ceil(start*50),Math.floor(end*50))||[]).filter(Boolean);
  if(points.length<9)return null;
  const n=Math.max(3,Math.round(points.length*.25));
  const semitones=12*Math.log2(pct(points.slice(-n),.5)/pct(points.slice(0,n),.5));
  return {trend:semitones<-2?'句尾略降':semitones>2?'句尾略升':'起伏较小',span:Math.round(12*Math.log2(pct(points,.9)/pct(points,.1)))};
}
const grounded=w=>!w.inserted&&!w.manual&&!w.disputed&&!w.approximate&&
  (w.confirmed||w.conf>=.46||w.timed&&w.conf==null);
function repeated(words){
  const marks=[];
  for(let i=1;i<words.length;i++){
    for(let k=Math.min(5,i,words.length-i);k>0;k--){
      const group=words.slice(i,i+k);
      if(k===1&&['had','that','very','really','so','quite'].includes(group[0].word))continue;
      if(group.every((w,j)=>w.word===words[i-k+j].word&&grounded(w)&&grounded(words[i-k+j])&&!filler(w.word))&&!words[i-1].explicitEnd){
        marks.push({index:i-k,end:i+k-1,phrase:group.map(w=>w.word).join(' ')});
        i+=k-1;break;
      }
    }
  }
  return marks;
}
function flow(ws,raw){
  const q=raw.quality;
  const span=Math.max(.1,q.end-q.start);
  const pairs=[];
  for(let i=0;i<ws.length-1;i++){
    const w=ws[i],n=ws[i+1];
    const located=!!(w.phones.at(-1)?.event?.c>=.36&&n.phones[0]?.event?.c>=.36&&w.final<n.first);
    const from=w.final??Math.max(w.at,w.last),to=n.first??n.at+.13;
    const gaps=raw.gaps.filter(g=>g.a>=from-.075&&g.b<=to+.085&&g.a<w.end+.11&&g.b>n.start-.11);
    const gap=maxBy(gaps,g=>g.len);
    const len=gap?.len||0;
    // Automatic ASR punctuation may be a consequence of a hesitation.
    // A supplied boundary always takes precedence.
    const fixed=!!w.referenceEnd||!!w.mark&&(w.editedBoundary||!boundToNext.has(w.word));
    const likelyEnd=!!fixed||(!boundToNext.has(w.word)&&splitAfter.has(n.word));
    const internal=!fixed&&!splitAfter.has(n.word)&&boundToNext.has(w.word);
    const usable=!w.inserted&&!n.inserted&&w.end>w.start&&n.end>n.start;
    const tag=!usable?'时间待核对':fixed?'文稿分界':likelyEnd?'可能是换气处':internal?'短语内':'相邻词';
    const type=!usable?'unknown':len<.07?'smooth':len<.25?'short':likelyEnd?'boundary':internal||len>=.65?'check':'listen';
    const link=!!(w.phones.length&&n.phones.length&&!w.phones.at(-1).vowel&&n.phones[0].vowel);
    pairs.push({i,tag,type,link,gap,len,located,usable,start:w.start,end:n.end,label:w.word+' '+n.word});
  }
  const visible=pairs.filter(p=>p.usable&&p.len>=.25);
  const breaks=raw.gaps.filter(g=>g.len>=.25&&g.a>=q.start&&g.b<=q.end);
  const silence=breaks.reduce((s,g)=>s+g.len,0);
  const runs=breaks.length+1;
  const counted=ws.filter(w=>!w.inserted);
  const usableVoice=!q.noisy&&!q.clipped;
  const n=counted.length,reps=usableVoice?repeated(ws):[],fillers=usableVoice?ws.filter(w=>grounded(w)&&filler(w.word)):[];
  const articulation=Math.max(.1,span-silence);
  const rate=Math.round(n*60/span);
  const rhythmRisk=visible.filter(p=>usableVoice&&p.type==='check'&&p.located&&
    grounded(ws[p.i])&&grounded(ws[p.i+1])&&!filler(ws[p.i].word)&&!filler(ws[p.i+1].word)&&
    !reps.some(r=>r.index<=p.i&&r.end>=p.i));
  const linked=new Set(visible.map(p=>p.gap));
  const unknown=breaks.filter(g=>!linked.has(g));
  const stops=rhythmRisk.length+fillers.length+reps.length;
  const stopRate=stops*15/Math.max(10,n);
  const ratio=silence/span;
  const longest=breaks.length?Math.max(...breaks.map(g=>g.len)):0;
  let grade=null;
  if(n>=4&&span>=1.1&&!q.noisy&&!q.clipped){
    const irregular=ratio>.32||unknown.some(g=>g.len>=1.3)||longest>2;
    grade=stops===0&&!irregular&&ratio<.2?5:
      stops<=1&&!irregular?4:stopRate<=2.5&&ratio<.33?3:stopRate<=4&&ratio<.43?2:
      ratio<.58&&n/runs>=1.65?1:0;
    if(n/runs<1.5&&runs>=4)grade=Math.min(1,grade);
    else if(n/runs<2.5&&runs>=3)grade=Math.min(3,grade);
    if(longest>2.5)grade=Math.min(3,grade);
    if(raw.acousticError||!ws.some(w=>w.phones.some(p=>p.hit))){
      if(breaks.length&&grade>3)grade=null;
    }
  }
  return {span,articulation,n,rate,activeRate:Math.round(n*60/articulation),silence,breaks,visible,unknown,pairs,grade,
    reps,fillers,runs,perRun:+(n/runs).toFixed(1),longest,ratio,rhythmRisk,stops};
}
function phrasing(ws,pairs,raw,manual){
  const result=[];
  let start=0;
  for(let i=0;i<ws.length;i++){
    const w=ws[i],n=ws[i+1];
    const p=pairs[i];
    const size=i-start+1;
    const boundary=w.explicitEnd;
    const left=ws.length-i-1;
    const linked=n&&(/^(up|out|off|away|down|of|over|into|in|about)$/.test(n.word)||weak(w.word)||boundToNext.has(w.word));
    const stop=!n||boundary||size>=3&&left>=2&&(
      p.len>=.25&&!boundToNext.has(w.word)||
      size>=5&&!linked&&/^(and|but|or|the|who|which|as|when|would|could|should|will|that|if|yet)$/.test(n.word)||
      size>=8&&!linked||size>=12);
    if(!stop)continue;
    if(!manual&&!raw.providerText&&!w.mark)w.mark=w.referenceEnd||(!n||p.len>=.72?'.':p.len>=.38?',':'');
    const group=ws.slice(start,i+1);
    const a=group[0].start,b=w.end;
    const words=group.map(t=>t.word).join(' ');
    const dur=Math.max(.1,b-a);
    const hs=scorePhones(group,raw.quality);
    const pauses=pairs.slice(start,i).filter(p=>p.len>=.25);
    const count=group.filter(w=>!w.inserted).length;
    result.push({lo:start,hi:i,start:a,end:b,text:words,score:hs.wordScore,rate:count?Math.round(count*60/dur):null,
      pauses,stress:hs.flags.map(w=>w.word),tone:pitchStats(a,b,raw.pitch),clear:hs.available,eligible:hs.eligible});
    for(const v of group)v.group=result.length-1;
    start=i+1;
  }
  return result;
}
function target(type,lo,hi,ws,tag,action,custom=''){
  const list=ws.slice(lo,hi+1);
  return {key:type+'-'+lo+'-'+hi,type,lo,hi,start:list[0].start,end:list.at(-1).end,
    text:custom||list.map(w=>w.target||w.word).join(' '),tag,action};
}
// Only look up related noun forms for an existing acoustic concern.
// A spelling rule alone cannot create an issue or a demonstration.
function possibleForms(word){
  if(word.length<5)return [];
  const pairs=[['a','on'],['a','um'],['is','es'],['us','i']];
  return pairs.flatMap(([x,y])=>word.endsWith(x)?[word.slice(0,-x.length)+y]:
    word.endsWith(y)?[word.slice(0,-y.length)+x]:[]);
}
export function missingForms(a,dict){
  return [...new Set(a.pron.checks.filter(w=>w.review.ending).flatMap(w=>possibleForms(w.word)))]
    .filter(key=>!Object.hasOwn(dict,key));
}
export function extendForms(a,dict){
  for(const task of a.tasks){
    if(task.review)task.forms=reviewExercise(a,a.words[task.lo],dict).forms;
  }
}
function reviewExercise(a,w,dict){
  const {extra,ending}=w.review;
  const options=[w.word,w.referenceForm,w.target,w.originalForm,w.alternative,...(ending?possibleForms(w.word):[])];
  const forms=[];
  for(const text of new Set(options)){
    if(!text||!Object.hasOwn(dict,text))continue;
    const phones=dict[text][0].split(' ');
    if(text!==w.word&&text!==w.referenceForm&&text!==w.target&&text!==w.originalForm){
      const shared=Math.max(3,Math.min(phones.length,w.phones.length)-2);
      if(!phones.slice(0,shared).every((p,i)=>base(p)===w.phones[i]?.code))continue;
      if(base(phones.at(-1))===w.phones.at(-1).code)continue;
    }
    forms.push({text,tail:ipa(phones.at(-1))});
  }
  const next=a.words[w.index+1];
  const follow=ending&&next&&!next.inserted&&!next.manual&&next.word.length<=8&&!w.explicitEnd&&
    a.flow.pairs[w.index].len<.25&&next.end>w.end?next.word:'';
  const hint=extra?'在 /'+w.phones[extra.after].symbol+'/ 和 /'+w.phones[extra.after+1].symbol+
    '/ 之间，录音里像是多了一声 /'+ipa(extra.p)+'/。':
    '这个词的收尾没能单独定位。'+(follow?'连着后面的 “'+follow+'” 一起听。':'对听最后一个音节。');
  const lead=extra?.p==='M'&&w.phones[extra.after+1].code==='N'?
    '先把双唇稍微分开，舌尖抵住上齿龈发 /n/。听一遍开头，再跟读整词。':'';
  const task=target('word',w.index,w.index,a.words,extra?'词中待核对':'词尾待核对','');
  return selectForm({...task,review:true,forms,follow,hint,lead,marker:extra?.t},w.referenceForm||w.target||w.word);
}
export function selectForm(task,text){
  const chosen=task.forms.find(f=>f.text===text);
  if(!chosen)return task;
  const action=task.lead||(task.marker!=null?'听清词中两个音怎样过渡，跟读时直接接到下一拍。':
    '先听最后一个音节，跟着示范用 /'+chosen.tail+'/ 收尾，再独立读一遍。');
  return {...task,text,action};
}
export function exercise(a,kind,index){
  const ws=a.words,w=ws[index];
  if(!w)return null;
  if(kind==='word'&&!w.short&&!w.inserted&&w.end-w.start>=.085){
    const tag=w.cues[0]?.tag||w.check||'单词';
    const action=w.cues[0]?.expected?'留意 /'+w.cues[0].expected+'/，跟示范读一遍，再自己读。':
      w.stress?'对听第 '+w.stress.target+' 个音节，先跟读，再独立读。':'对听开头和收尾，连起来读一遍。';
    return target('word',index,index,ws,tag,action);
  }
  if(kind==='link'&&ws[index+1]){
    let i=index,j=index+1;
    if(weak(ws[j].word)&&ws[j+1]&&!ws[j].explicitEnd)j++;
    else if(weak(ws[i].word)&&weak(ws[j].word)){
      if(ws[j+1])j++;
      else if(i)i--;
    }
    return target('link',i,j,ws,'衔接',a.flow.pairs[index]?.type==='boundary'?'听清停顿位置，换气后自然接上下一拍。':'听两个词如何衔接，用一次呼气把它们读完。');
  }
  const g=a.groups[w.group];
  let lo=g.lo,hi=g.hi;
  if(lo===hi&&ws.length>1){if(ws[hi+1])hi++;else lo--}
  return target('phrase',lo,hi,ws,'短语','先听重音和换气位置，跟读一遍，再脱离示范复述。');
}
// Every automatic exercise must map back to an actionable point in the
// recording. Ordinary words and phrases stay available in the transcript.
function priorities(a,dict){
  const ws=a.words,f=a.flow,items=[];
  function add(task,category,focus,extra={}){
    if(!task?.text||task.end-task.start<.085||task.lo===task.hi&&weak(ws[task.lo].word))return;
    items.push({...task,category,focus,...extra});
  }
  const flagged=[...a.pron.flags].sort((x,y)=>x.score-y.score||x.index-y.index);
  for(const w of flagged)add(exercise(a,'word',w.index),'pron',[w.index],{cue:w.cues[0],initialScore:w.score});
  for(const w of a.pron.checks)add(reviewExercise(a,w,dict),'pron',[w.index]);
  for(const p of [...f.rhythmRisk].sort((x,y)=>y.len-x.len)){
    const t=exercise(a,'link',p.i);
    add(t,'flow',[p.i,p.i+1],{tag:'词间停顿',gap:p.gap,label:p.label,
      action:'先听停在哪里，再把这几个词一口气连起来。'});
  }
  for(const rep of f.reps){
    const i=rep.index,lo=Math.max(0,i-2),hi=Math.min(ws.length-1,rep.end+2);
    const cut=i+(rep.end-i+1)/2;
    const clean=ws.slice(lo,hi+1).filter(w=>w.index<i||w.index>=cut);
    if(clean.length)add(target('phrase',lo,hi,ws,'重复起句','想好开头，跟着示范一遍说完。',clean.map(w=>w.word).join(' ')),
      'flow',ws.slice(i,rep.end+1).map(w=>w.index),{label:rep.phrase,
        interruption:{a:ws[i].start,b:ws[cut-1].end,kind:'重复'}});
  }
  for(const w of f.fillers){
    const lo=Math.max(0,w.index-2),hi=Math.min(ws.length-1,w.index+3);
    const clean=ws.slice(lo,hi+1).filter(t=>!filler(t.word)).map(t=>t.word);
    if(clean.length)add(target('phrase',lo,hi,ws,'填充音','先想好下一小段，再连起来说。',clean.join(' ')),'flow',[w.index],
      {label:w.word,interruption:{a:w.start,b:w.end,kind:'填充音'}});
  }
  return items;
}

// Prefer a reproducible sound or an interruption over a transcription check.
// Avoid recommending two overlapping snippets or the same exercise twice.
export function todayPlan(a){
  if(a.quality.noisy||a.quality.clipped||a.acousticError)return [];
  const ranked=a.tasks.map((t,i)=>{
    const word=a.words[t.lo];
    const priority=t.review?0:t.gap?2+Math.min(1,t.gap.len):t.interruption?2:
      2+Math.max(0,(100-(word.score??100))/100)+(word.cues.some(c=>c.stress) ? .25 : 0);
    return {i,t,priority};
  }).filter(x=>x.priority>0&&!a.words.slice(x.t.lo,x.t.hi+1).some(w=>w.inserted||w.disputed||w.approximate||w.manual));
  const selected=[];
  for(const item of ranked.sort((a,b)=>b.priority-a.priority||a.t.start-b.t.start)){
    if(selected.some(({t})=>t.text===item.t.text||t.lo<=item.t.hi&&t.hi>=item.t.lo))continue;
    selected.push(item);
    if(selected.length===3)break;
  }
  return selected.map(item=>item.i);
}

// Text discrepancies are for listening and editing, never pronunciation flags.
// If no audio was aligned, use the adjacent context, never a made-up word clip.
export function differenceClip(a,row){
  const {words,reference}=a;
  const ref=tokens(reference);
  const context=!row.wspan||!row.rspan||words[row.wi]?.short||words[row.wi]?.inserted;
  const lo=Math.max(0,row.wi-(context?1:0));
  const hi=Math.min(words.length-1,row.wi+row.wspan-1+(context?1:0));
  const text=ref.slice(Math.max(0,row.ri-(context?1:0)),row.ri+row.rspan+(context?1:0)).map(t=>t.word).join(' ');
  if(!text||!words[lo]||!words[hi]||words[hi].end-words[lo].start<.085||
     !words.slice(lo,hi+1).some(w=>!w.inserted))return null;
  return {start:words[lo].start,end:words[hi].end,text,context};
}
export function analyze(raw,reference='',manual=''){
  const words=corrected(raw.rawWords,manual);
  if(!words.length)throw Error('没有可分析的英文单词。');
  const script=tokens(reference);
  if(reference.trim()&&!script.length)throw Error('参考原文需要使用英文。');
  const diff=compare(script,words);
  const originalDiff=manual&&diff?compare(script,raw.rawWords):diff;
  for(const row of diff?.rows||[]){
    const w=words[row.wi+row.wspan-1];
    if(!w||!row.wspan)continue;
    if(row.kind==='same'&&row.mark)w.referenceEnd=row.mark;
    // The text remains unchanged. For very close near-matches, compare the target
    // phone sequence independently. Never substitute target text into ASR results.
    if(row.kind==='changed'&&row.rspan===1&&row.wspan===1&&!w.manual&&!w.formChoices){
      const t=script[row.ri].word;
      const short=words.length<=3,similar=nearSpelling(w.word,t);
      if(Object.hasOwn(raw.dict,t)&&similar&&t.slice(0,3)===w.word.slice(0,3))w.referenceForm=t;
      if(raw.dict[t]&&((!raw.dict[w.word]&&similar)||(short&&(similar||words.length===1))))w.target=t;
    }
  }
  for(const w of words){
    // A learner can correct a closely related ending in the transcript.
    // Preserve the listening evidence only when it still lines up with
    // the same source word. Manual changes never earn a pronunciation score.
    if(w.manual&&!w.inserted){
      const original=raw.rawWords[w.rawIndex]?.word;
      if(original&&Object.hasOwn(raw.dict,original)&&
          (possibleForms(original).includes(w.word)||w.alternative===w.word))w.originalForm=original;
    }
    w.editedBoundary=!!manual&&w.mark!==raw.rawWords[w.rawIndex]?.mark;
    w.explicitEnd=w.referenceEnd||w.mark&&(w.editedBoundary||!boundToNext.has(w.word));
  }
  sounds(words,raw);
  const pron=scorePhones(words,raw.quality);
  const timing=flow(words,raw);
  const groups=phrasing(words,timing.pairs,raw,manual);
  const transcript=raw.providerText&&!manual?raw.providerText:sentence(words);
  const incomplete=raw.tailFrom!=null||raw.provider==='doubao'&&raw.rawWords.some(w=>w.inserted);
  if(incomplete){pron.grade=null;timing.grade=null}
  const result={words,pron,flow:timing,groups,reference,manual,diff,originalDiff,transcript,quality:raw.quality,
    incomplete,suspect:words.filter(w=>!w.manual&&!w.confirmed&&(w.checkText||w.disputed&&!w.refined||!w.refined&&w.conf!=null&&w.conf<.46||
      !w.phones.length||w.target)),acousticError:raw.acousticError};
  result.tasks=priorities(result,raw.dict);
  result.plan=todayPlan(result);
  return result;
}
function nearSpelling(a,b){
  if(Math.max(a.length,b.length)<4||Math.abs(a.length-b.length)>2||a[0]!==b[0])return false;
  const overlap=[...a].filter(t=>b.includes(t)).length;
  return overlap/Math.max(a.length,b.length)>=.6;
}
export function practiceScore(a,t){
  const count=a.words.length;
  const spoken=a.words.filter(w=>!filler(w.word));
  const needed=tokens(t.text).length;
  const w=a.words[0];
  const parts={phone:a.pron.wordScore,pause:null,score:null,coverage:a.diff?.accuracy??null};
  if(a.incomplete||a.quality.noisy||a.quality.clipped||a.acousticError)return {...parts,phone:null};
  if(t.type==='word'||needed===1){
    if(count===1&&a.diff&&(a.diff.accuracy===100||w.target)&&!w.manual){
      parts.score=w.score;
      const focus=t.cue&&w.phones[t.cue.index];
      if(t.cue?.stress){
        parts.hint=w.stress?.heard?'本次第 '+w.stress.heard+' 拍更突出。跟着示范把重音移到第 '+t.cue.stress.target+' 拍。':
          '对听第 '+t.cue.stress.target+' 拍。单词分只反映音素匹配，不能确认重音已经改善。';
      }else if(parts.score!=null&&focus?.symbol===t.cue?.expected&&focus?.event?.c>=.72){
        parts.hint=focus.hit?'第 '+(t.cue.index+1)+' 个音与示范 /'+focus.symbol+'/ 相符。再放回短语里练一次。':
          '第 '+(t.cue.index+1)+' 个音听起来更接近 /'+ipa(focus.event.p)+'/。单独对听 /'+focus.symbol+'/，再试一次。';
      }
      if(w.review?.extra)parts.hint=a.tasks.find(item=>item.review)?.hint;
      else if(w.check==='词尾'||w.review?.ending){
        const end=w.phones.at(-1).symbol;
        parts.hint='这次还不能确定词尾 /'+end+'/。先对听最后一个音节，再按正常语速读完整个词。';
      }
    }
    return parts;
  }
  if(spoken.length!==needed||a.diff?.counts.lost||a.diff?.counts.added||a.diff?.counts.changed&&a.words.some((v,i)=>v.word!==tokens(t.text)[i]?.word&&!v.target))return parts;
  // No full credit for the easy words around an unresolved practice target.
  if(spoken.some(v=>!v.short&&v.score==null))parts.phone=null;
  // Use the same evidence as the report. Do not turn a natural boundary
  // or a weakly localized interval into an instruction to speak faster.
  const gaps=a.flow.pairs.filter(p=>p.located&&p.usable&&grounded(a.words[p.i])&&grounded(a.words[p.i+1]));
  if(!gaps.length||gaps.length<.5*(needed-1)||
     a.flow.breaks.some(g=>g.len>=.65&&!gaps.some(p=>p.gap===g)))return parts;
  const risks=a.flow.rhythmRisk;
  const boundary=t.focus?.[0]-t.lo;
  const here=t.gap&&gaps.find(p=>p.i===boundary&&p.label===t.label);
  if(here)parts.transition={before:t.gap.len,now:here.len,label:here.label};
  parts.pause=Math.max(0,100-risks.reduce((s,p)=>s+Math.min(50,Math.round(Math.max(0,p.len-.24)*80)),0));
  const worst=maxBy(risks,p=>p.len);
  if(worst)parts.gap={a:worst.gap.a,b:worst.gap.b,len:worst.len,label:worst.label};
  if(parts.phone!=null)parts.score=Math.round(parts.phone*(t.type==='link'?.4:.7)+parts.pause*(t.type==='link'?.6:.3));
  return parts;
}
