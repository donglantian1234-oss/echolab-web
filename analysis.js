import {avg,clamp,maxBy,pct} from './signal.js';
import {compare,corrected,tokens,weak,filler,sentence} from './text.js';
import {sounds,scorePhones,base} from './acoustics.js';

const splitAfter=new Set(['and','or','but','because','before','however','while','although','when','where','which','that','so','if','unless','as','then','until','yet']);
const boundToNext=new Set("a an the of to for by at and or is be are was were will would have has had in on from that as with your our their my his its this any some can could should do does".split(' '));
function pitchStats(start,end,trace){
  const points=Array.from(trace?.slice(Math.ceil(start*50),Math.floor(end*50))||[]).filter(Boolean);
  if(points.length<9)return null;
  const n=Math.max(3,Math.round(points.length*.25));
  const semitones=12*Math.log2(pct(points.slice(-n),.5)/pct(points.slice(0,n),.5));
  return {trend:semitones<-2?'句尾略降':semitones>2?'句尾略升':'起伏较小',span:Math.round(12*Math.log2(pct(points,.9)/pct(points,.1)))};
}
function repeated(words){
  const marks=[];
  for(let i=1;i<words.length;i++){
    for(let k=Math.min(5,i,words.length-i);k>0;k--){
      const group=words.slice(i,i+k);
      if(group.every((w,j)=>w.word===words[i-k+j].word&&!w.inserted&&!filler(w.word))&&!words[i-1].explicitEnd){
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
    const fixed=!!w.mark||!!w.referenceEnd;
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
  const n=counted.length,reps=repeated(ws),fillers=ws.filter(w=>filler(w.word));
  const articulation=Math.max(.1,span-silence);
  const rate=Math.round(n*60/span);
  const rhythmRisk=visible.filter(p=>p.type==='check'&&p.located);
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
    const boundary=w.mark||w.referenceEnd;
    const left=ws.length-i-1;
    const linked=n&&(/^(up|out|off|away|down|of|over|into|in|about)$/.test(n.word)||weak(w.word)||boundToNext.has(w.word));
    const stop=!n||boundary||size>=3&&left>=2&&(
      p.len>=.25&&!boundToNext.has(w.word)||
      size>=5&&!linked&&/^(and|but|or|the|who|which|as|when|would|could|should|will|that|if|yet)$/.test(n.word)||
      size>=8&&!linked||size>=12);
    if(!stop)continue;
    if(!manual&&!w.mark)w.mark=w.referenceEnd||(!n||p.len>=.72?'.':p.len>=.38?',':'');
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
export function exercise(a,kind,index){
  const ws=a.words,w=ws[index];
  if(!w)return null;
  if(kind==='word'&&(!weak(w.word)&&!filler(w.word))&&w.word.length>=3){
    const tag=w.cues[0]?.tag||w.check||'单词';
    const action=w.cues[0]?.expected?'听两次 /'+w.cues[0].expected+'/，先慢读，再自然读一遍。':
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
function tasks(a){
  const ws=a.words,f=a.flow,items=[];
  function add(t){
    if(!t||!t.text||t.end-t.start<.085||t.lo===t.hi&&weak(ws[t.lo].word)||items.some(x=>x.text===t.text))return;
    items.push(t);
  }
  const issues=[...a.pron.flags].sort((x,y)=>x.score-y.score);
  for(const item of issues.slice(0,3))add(exercise(a,'word',item.index));
  for(const p of f.rhythmRisk)if(!f.reps.some(r=>r.index<=p.i&&r.end>=p.i))add(exercise(a,'link',p.i));
  for(const rep of f.reps){
    const i=rep.index,lo=Math.max(0,i-2),hi=Math.min(ws.length-1,rep.end+2);
    const clean=ws.slice(lo,hi+1).filter(w=>w.index<i||w.index>=i+(rep.end-i+1)/2);
    if(clean.length>1)add(target('phrase',lo,hi,ws,'重复起句','先默想开头，听示范后把这段一次说完。',clean.map(w=>w.word).join(' ')));
  }
  for(const w of f.fillers){
    const lo=Math.max(0,w.index-2),hi=Math.min(ws.length-1,w.index+3);
    const clean=ws.slice(lo,hi+1).filter(w=>!filler(w.word)).map(w=>w.word);
    if(clean.length>1)add(target('phrase',lo,hi,ws,'填充音','停半拍想清楚，再平稳开口。',clean.join(' ')));
  }
  for(const g of a.groups){
    if(items.length>=4)break;
    if(f.reps.some(r=>r.index>=g.lo&&r.index<=g.hi)||f.fillers.some(w=>w.index>=g.lo&&w.index<=g.hi))continue;
    if(g.hi>g.lo)add(exercise(a,'phrase',g.lo));
  }
  for(const p of f.pairs.filter(p=>p.link&&p.usable&&p.type!=='boundary'&&p.len<.25)){
    if(items.length>=5)break;
    add(exercise(a,'link',p.i));
  }
  if(!items.length)add(exercise(a,'word',0));
  return items;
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
    if(row.kind==='changed'&&row.rspan===1&&row.wspan===1&&!w.manual){
      const t=script[row.ri].word;
      const short=words.length<=3,similar=nearSpelling(w.word,t);
      if(raw.dict[t]&&((!raw.dict[w.word]&&similar)||(short&&(similar||words.length===1))))w.target=t;
    }
  }
  for(const w of words)w.explicitEnd=w.mark||w.referenceEnd;
  sounds(words,raw);
  const pron=scorePhones(words,raw.quality);
  const timing=flow(words,raw);
  const groups=phrasing(words,timing.pairs,raw,manual);
  const transcript=sentence(words);
  const result={words,pron,flow:timing,groups,reference,manual,diff,originalDiff,transcript,quality:raw.quality,
    suspect:words.filter(w=>w.conf<.46||w.target||!w.phones.length&&!w.manual),acousticError:raw.acousticError};
  result.tasks=tasks(result);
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
  if(a.quality.noisy||a.quality.clipped||a.acousticError)return parts;
  if(t.type==='word'||needed===1){
    if(count===1&&a.diff&&(a.diff.accuracy===100||w.target)&&!w.manual)parts.score=w.score;
    return parts;
  }
  if(spoken.length!==needed||a.diff?.counts.lost||a.diff?.counts.added||a.diff?.counts.changed&&a.words.some((v,i)=>v.word!==tokens(t.text)[i]?.word&&!v.target))return parts;
  const gaps=a.flow.pairs.filter(p=>p.located&&p.usable);
  if(!gaps.length||gaps.length<.5*(needed-1))return parts;
  parts.pause=Math.max(0,100-gaps.reduce((s,p)=>s+(p.type==='boundary'&&p.len<.8?0:Math.min(50,Math.round(Math.max(0,p.len-.24)*80))),0));
  if(parts.phone!=null)parts.score=Math.round(parts.phone*(t.type==='link'?.4:.7)+parts.pause*(t.type==='link'?.6:.3));
  return parts;
}
