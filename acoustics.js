import {avg,clamp,maxBy,pct} from './signal.js';
import {weak,filler} from './text.js';
const names='AA AE AH AO AW AY B CH D DH EH ER EY F G HH IH IY JH K L M N NG OW OY P R S SH T TH UH UW V W Y Z ZH'.split(' ');
const ipaMap=Object.fromEntries('ɑ æ ʌ ɔ aʊ aɪ b tʃ d ð ɛ ɝ eɪ f ɡ h ɪ iː dʒ k l m n ŋ oʊ ɔɪ p ɹ s ʃ t θ ʊ uː v w j z ʒ'.split(' ').map((s,i)=>[names[i],s]));
export const base=p=>p.replace(/\d/g,'');
export const ipa=p=>({'AH0':'ə','ER0':'ɚ'}[p]||ipaMap[base(p)]||'');
const vowels=new Set('AA AE AH AO AW AY EH ER EY IH IY OW OY UH UW'.split(' '));
export const vowel=p=>vowels.has(base(p));
const stops=new Set(['B','D','G','P','T','K']);
const vowelVariants=new Set(['AA AO','AO AA','IH IY','IY IH','AH IH','IH AH','UW UH','UH UW','AA AH','AH AA','ER AH','AH ER']);
export function acceptable(expected,observed,alts=[],index=0){
  if(!observed)return false;
  if(base(expected)===observed||alts.some(a=>a[index]&&base(a[index])===observed))return true;
  return vowel(expected)&&expected.endsWith('0')&&vowelVariants.has(base(expected)+' '+observed);
}
function stressInfo(phones,raw){
  const vs=phones.filter(a=>vowel(a.expected));
  const stress=vs.findIndex(a=>a.expected.endsWith('1'));
  if(stress===-1||vs.length<2)return null;
  const data={target:stress+1,count:vs.length,heard:null};
  if(!raw.pitch||!raw.energy||!vs.every(a=>a.event&&a.hit&&a.event.c>=.49))return data;
  const measures=vs.map(a=>{
    const k=Math.round(a.event.t*100);
    const e=Array.from(raw.energy.slice(Math.max(0,k-7),k+4));
    const f=Array.from(raw.pitch.slice(Math.max(0,Math.floor(k/2)-3),Math.floor(k/2)+2)).filter(x=>x);
    return {rms:pct(e,.8),f:pct(f,.5)};
  });
  if(measures.some(m=>!m.f||m.rms<.001))return data;
  const choice=maxBy(measures,m=>Math.log(m.rms)+.65*Math.log(m.f));
  // Stress is a listening cue, not a grade. Only surface pronounced differences on two axes.
  const idx=measures.indexOf(choice),other=measures[stress];
  if(idx!==stress&&choice.rms>other.rms*1.9&&choice.f>other.f*1.1&&choice.f<other.f*1.7)data.heard=idx+1;
  return data;
}
function matchPhoneEvents(sequence,events){
  const n=sequence.length,m=events.length;
  if(!m||!n)return;
  const stride=m+1;
  let prev=Float32Array.from({length:stride},(_,i)=>i);
  const back=new Uint8Array((n+1)*stride);
  for(let i=1;i<=n;i++){
    const item=sequence[i-1],row=new Float32Array(stride);
    row[0]=i;back[i*stride]=1;
    for(let j=1;j<=m;j++){
      const obs=events[j-1];
      const hit=obs.p===item.code||item.accepted.includes(obs.p);
      const dist=Math.max(0,item.start-obs.t,obs.t-item.end);
      const cost=(hit?0:(vowels.has(obs.p)===item.vowel?1.04:1.55))+Math.max(0,dist-.05)*11;
      const replace=prev[j-1]+cost,drop=prev[j]+1,add=row[j-1]+1;
      const best=Math.min(replace,drop,add);
      row[j]=best;
      back[i*stride+j]=best===replace?0:best===drop?1:2;
    }
    prev=row;
  }
  for(let i=n,j=m;i&&j;){
    const op=back[i*stride+j];
    if(op===0){
      const item=sequence[--i],obs=events[--j];
      item.event=obs;
      item.hit=obs.p===item.code||item.accepted.includes(obs.p);
    }else if(op===1)i--;
    else{
      // Backtracking used to discard every extra emission. Attach it to
      // the next expected sound, never to a word boundary or to the score.
      if(sequence[i])(sequence[i].before??=[]).unshift(events[j-1]);
      j--;
    }
  }
}
function outline(w,next,raw){
  const key=w.target||w.word;
  const variants=w.inserted||!Object.hasOwn(raw.dict,key)?[]:raw.dict[key].map(s=>s.split(' '));
  const seq=variants[0]||[];
  const alts=variants.slice(1).filter(a=>a.length===seq.length);
  const start=Math.max(raw.quality.start-.13,w.at-.15);
  const end=Math.max(start+.05,Math.min(next?.at??raw.quality.end,Math.max(w.last+.39,w.at+.15+seq.length*.13))+.15);
  return seq.map((expected,i)=>({
    expected,code:base(expected),vowel:vowel(expected),symbol:ipa(expected),
    accepted:names.filter(a=>a!==base(expected)&&acceptable(expected,a,alts,i)),
    start:w.index===0?0:start,end:w.index===0?Math.max(end,raw.quality.start+.24):end,event:null,hit:false
  }));
}
// A single consonant after a weak vowel can be attached to the preceding
// word by the global alignment. Don't diagnose a substitution if the next
// word is missing that very onset. Use it only to bound the playback cut.
function guardBoundaries(words){
  for(let i=0;i+1<words.length;i++){
    const w=words[i],next=words[i+1],end=w.phones.at(-1),onset=next.phones;
    if(w.inserted||next.inserted||w.manual||next.manual||!end?.event||end.hit||end.vowel||
       vowel(end.event.p)||!aligned(w.phones.at(-2))||!onset.length)continue;
    const first=onset[0].vowel&&onset[0].expected.endsWith('0')?1:0;
    const consonant=onset[first],e=end.event;
    if(consonant?.code!==e.p||aligned(consonant)||e.t<next.at-.10||e.t>next.at+.24||
       e.t-w.phones.at(-2).event.t>.21||onset.slice(0,first+1).some(p=>p.event?.p===e.p))continue;
    w.uncertainEnd=e.t;
    end.event=null;
  }
}
function status(w,raw){
  const list=w.phones;
  w.score=null;w.reason='可比信号不足';w.cues=[];
  w.short=weak(w.word)||filler(w.word)||list.length<3;
  if(w.inserted){w.reason='校对补录，缺少时间位置';return}
  if(raw.acousticError){w.reason='发音模型未能加载';return}
  if(!list.length){w.reason='词典暂未收录';return}
  const first=list[0],last=list.at(-1);
  const seen=list.filter(x=>x.event&&x.event.c>=.37);
  const target=last.vowel?'元音':'词尾';
  w.stress=stressInfo(list,raw);
  w.detected=seen.length;
  if(raw.quality.noisy||raw.quality.clipped){w.reason='录音质量影响判断';return}
  if(w.short){w.reason='放入短语一起听';return}
  if(w.uncertainEnd!=null){w.reason='词尾和下一词的声音难以分开';return}
  if(w.formChoices){w.reason='词尾待核对，暂不评发音';return}
  if(w.disputed){w.reason='两次识别有分歧，暂不评发音';return}
  if(w.manual&&!w.target){w.reason='已手动校对，建议重录验证';return}
  if(w.approximate||(!w.confirmed&&w.conf!=null&&w.conf<.46&&!w.target)){w.reason='转写不够确定，暂不评发音';return}
  if(seen.length/list.length<.7||!seen.some(x=>x.vowel&&x.hit)||!first.event||first.event.c<.31){
    w.reason='可对比的声音偏少';return;
  }
  if(!last.event||last.event.c<.39){
    w.reason=target+'定位不稳，先听整词';
    w.check='词尾';return;
  }
  const diffs=seen.filter(x=>!x.hit);
  const matches=seen.filter(x=>x.hit).length;
  if(matches<2||matches/list.length<.5||w.conf!=null&&w.conf<.18||w.target&&matches/list.length<.64){w.reason='词形或读音需核对';return}
  for(const item of diffs){
    if(item.event.c<.72)continue;
    const i=list.indexOf(item);
    const possibleVariant=vowelVariants.has(item.code+' '+item.event.p);
    if(possibleVariant||item.code==='T'&&item.event.p==='D'||item.code==='D'&&item.event.p==='T')continue;
    const tag=item.vowel?'元音':i===list.length-1?'词尾':'辅音';
    w.cues.push({tag,index:i,expected:item.symbol,heard:ipa(item.event.p),code:item.code});
  }
  if(!last.hit&&last.event.c<.72){w.reason='词尾读音需核对';return}
  if(!last.hit&&stops.has(last.code)&&!w.cues.some(c=>c.index===list.length-1)){
    w.reason='收尾处可能有连读，建议对听';return;
  }
  if(w.target&&!last.hit){w.reason='转写与目标有差异，先对听词尾';return}
  if(seen.length<list.length){
    // A single unlocated interior sound in a long, independently confirmed
    // word can support utterance coverage, never a perfect word score.
    w.anchored=!!(!diffs.length&&w.confirmed&&!w.target&&list.length>=5&&seen.length===list.length-1&&
      first.event?.c>=.6&&last.event?.c>=.6&&first.hit&&last.hit);
    w.reason='部分音尚未定位';return;
  }
  const weight=seen.map(x=>x.hit?1:vowelVariants.has(x.code+' '+x.event.p)?.7:x.event.c<.72?.52:0);
  w.score=Math.round(100*avg(weight));
  w.reason=w.cues.length?'建议对听':w.score>=90?'清晰':'听听区别';
  if(w.stress?.heard)w.cues.push({tag:'重音',index:-1,stress:w.stress});
}

// A CTC peak is a clue for listening, not proof of a mistake. Ignore glides,
// releases, repeats and word boundaries. Require the same word on BOTH
// sides of an extra sound, with no intervening alignment gaps.
const internalSounds=new Set(['M','N','NG','F','V','S','Z','SH','TH','DH']);
const located=p=>p?.event?.c>=.37;
const aligned=p=>p?.hit&&located(p);
function interiorExtra(list,variants){
  for(let i=1;i<list.length;i++){
    const left=list[i-1],right=list[i];
    if(!aligned(left)||!aligned(right)||right.before?.length!==1)continue;
    const e=right.before[0];
    if(e.c<.9||!internalSounds.has(e.p)||left.event.p===e.p||right.event.p===e.p)continue;
    if(Math.max(left.event.c,right.event.c)<.8||e.t-left.event.t<.018||right.event.t-e.t<.018||
        e.t-left.event.t>.2||right.event.t-e.t>.2)continue;
    if(variants.some(v=>v.split(' ').some((p,j)=>Math.abs(i-j)<=1&&base(p)===e.p)))continue;
    return {p:e.p,t:e.t,after:i-1};
  }
}
function listeningChecks(words,raw){
  if(raw.acousticError||raw.quality.noisy||raw.quality.clipped)return;
  const candidates=[],corroborated=new Set();
  for(const w of words){
    const list=w.phones;
    if(w.formChoices||w.short||w.inserted||w.split||w.joined||w.regrouped||w.uncertainEnd!=null||(w.manual&&!w.originalForm)||w.end-w.start<.15||list.length<4||
       w.approximate||(!w.confirmed&&!w.target&&w.conf!=null&&w.conf<.46)||!aligned(list[0])||
       !list.some(p=>p.vowel&&aligned(p))||
       list.filter(aligned).length<Math.max(3,Math.ceil(list.length*.55)))continue;
    const variants=raw.dict[w.target||w.word]||[];
    const extra=interiorExtra(list,variants.slice(1));
    const last=list.at(-1);
    // When a word ends C-V-C with the same consonant, a single emission
    // can align to either C. Do not assume that the last C was pronounced.
    const ambiguous=!last.vowel&&list.length>=6&&last.code===list.at(-3).code&&
      list.at(-2).vowel&&aligned(last)&&!located(list.at(-2))&&!located(list.at(-3))&&
      !variants.slice(1).some(v=>v.split(' ').length<list.length);
    const ending=!located(last)||ambiguous;
    const key=w.target||w.word;
    // A final /r/ can be absent across accents. Stops can also be
    // unreleased. An ASR disagreement doesn't resolve either case.
    const contrast=w.target&&w.target!==w.word?w.word:w.originalForm||w.referenceForm||w.alternative;
    const distinctive=contrast&&!['R','ER'].includes(last.code)&&!stops.has(last.code)&&
      raw.dict[contrast]?.some(v=>base(v.split(' ').at(-1))!==last.code);
    const supported=!!(extra||ambiguous||ending&&distinctive);
    if(supported&&ending)corroborated.add(key);
    candidates.push({w,extra,ending,key,supported});
  }
  for(const {w,extra,ending,key,supported} of candidates){
    if(!supported&&!(ending&&corroborated.has(key)))continue;
    w.review={kind:extra?'inside':'ending',extra,ending};
    w.reason='建议对听，暂不评分';
    w.score=null;w.anchored=false;w.cues=[];
  }
}
// Estimate adjacent cuts from independent acoustic events. Long quiet intervals
// are removed from single-word clips, but preserved in sentence and pair clips.
function cuts(words,raw){
  const {quality:q,energy}=raw;
  if(!words.length)return;
  const anchors=words.map(w=>w.phones.filter(p=>p.event&&p.event.c>=.36).map(p=>p.event.t));
  let previous=clamp(Math.min(q.start,anchors[0]?.[0]??q.start)-.045,0,q.duration);
  for(let i=0;i<words.length;i++){
    const w=words[i],next=words[i+1],a=anchors[i],b=anchors[i+1];
    w.start=+previous.toFixed(3);
    w.first=a[0];w.final=a.at(-1);
    if(!next){
      w.end=clamp(Math.max(q.end,(w.final??q.end)+.04)+.045,w.start,q.duration);
      break;
    }
    const u=w.final??Math.max(w.start,Math.min(next.at-.03,w.last));
    const v=w.uncertainEnd??b[0]??Math.max(next.at,u+.015);
    let cut=(u+v)/2;
    if(!a.length||!b.length||v<u)cut=clamp(next.at+.018,Math.min(u,v),Math.max(u,v));
    const gap=maxBy(raw.gaps.filter(g=>g.b>u-.012&&g.a<v+.012&&g.a>=u-.065&&g.b<=v+.06&&g.a>=w.start),g=>g.len);
    // Weak fricatives are frequently below an RMS gate. Keep the valley close to the midpoint.
    if(v-u>.055&&!gap){
      let best=Infinity;
      for(let k=Math.ceil((u+.012)*100);k<Math.floor((v-.01)*100);k++){
        const level=energy[k]??0;
        const cost=Math.log(.003+level)+Math.abs(k/100-(u+v)/2)*13;
        if(cost<best){best=cost;cut=k/100}
      }
    }
    const tail=w.phones.at(-1),release=tail?.event?.release;
    if(!gap&&release>cut&&release<v&&release-cut<=.075&&
       (tail.hit||w.split&&['S','Z'].includes(tail.code))&&
       next.phones[0]?.vowel&&aligned(next.phones[0]))cut=release;
    if(gap&&gap.len>=.09){
      w.end=clamp(gap.a+.015,previous,q.duration);
      previous=clamp(gap.b-.025,w.end,q.duration);
    }else{
      previous=clamp(cut,previous,q.duration);
      w.end=previous;
    }
    w.end=+w.end.toFixed(3);
  }
}
export function sounds(words,raw){
  for(const w of words)w.phones=outline(w,words[w.index+1],raw);
  matchPhoneEvents(words.flatMap(w=>w.phones),raw.events);
  guardBoundaries(words);
  for(const w of words)status(w,raw);
  cuts(words,raw);
  listeningChecks(words,raw);
}
const moves={
  N:'舌尖抵上齿龈，让气流从鼻腔出来，收尾不要再加元音。',
  NG:'舌后部抬起，让气流从鼻腔出来，收尾不加 /ɡ/。',M:'双唇轻合，气流从鼻腔出来。',
  L:'舌尖轻触上齿龈，让气流沿两侧通过。',R:'舌尖略抬，避免碰到上齿龈，嘴唇略收。',
  TH:'舌尖略露在上下齿间，轻轻送气。',DH:'舌尖轻放在齿间，送气时带一点振动。',
  V:'上齿轻碰下唇，送气时让声带振动。',F:'上齿轻抵下唇，轻轻吹气，避免双唇闭拢。',
  Z:'保留摩擦声，并让声带轻微振动。',S:'舌尖接近齿龈，留一条窄缝送气。',
  IH:'嘴角放松，短促带过。',IY:'舌前部抬高，嘴角略展，声音保持稳定。',
  AE:'下颌打开一些，舌前部放低，嘴角轻展。',EH:'嘴角略展开，下颌放松，避免拖长。',
  UW:'嘴唇轻收圆，舌后部抬高。',AH:'下颌放松，听清这一拍是重读还是轻轻带过。',
  EY:'从较开的口形滑向较闭的口形。',OW:'从放松的口形滑向收圆的口形。'
};
export function cueText(c){
  if(c.stress)return '词典主重音在第 '+c.stress.target+' 拍，这段的第 '+c.stress.heard+' 拍更突出。对听后试着换一次重心。';
  return '第 '+(c.index+1)+' 个音，参考 /'+c.expected+'/，录音更像 /'+c.heard+'/。'+
    (moves[c.code]||(stops.has(c.code)?'短暂挡住气流，再自然接下一个音，避免多加元音。':'跟着示范，模仿这个音前后的过渡。'));
}
export function scorePhones(words,q){
  const eligible=words.filter(w=>!weak(w.word)&&!filler(w.word)&&!w.inserted);
  const used=eligible.filter(w=>w.score!=null);
  const sample=used.flatMap(w=>w.phones.filter(p=>p.event?.c>=.37));
  const category=ps=>({total:ps.length,hit:ps.filter(p=>p.hit).length});
  const summary={available:used.length,eligible:eligible.length,vowels:category(sample.filter(p=>p.vowel)),
    consonants:category(sample.filter(p=>!p.vowel)),tails:category(used.filter(w=>!w.phones.at(-1).vowel).map(w=>w.phones.at(-1))),
    wordScore:null,grade:null,checks:eligible.filter(w=>w.review),
    flags:used.filter(w=>w.cues.length&&!w.target&&!w.manual&&!w.disputed&&w.end-w.start>=.085)};
  if(!used.length||q.noisy||q.clipped)return summary;
  // Practice scores and grade values still use only fully scored words.
  // Partial words contribute neither successes nor corrections.
  if(!summary.checks.length&&used.length>=eligible.length*.55)summary.wordScore=Math.round(avg(used.map(w=>w.score)));
  const located=used.length+eligible.filter(w=>w.anchored).length;
  if(located<eligible.length*.55||used.length<eligible.length*.5)return summary;
  if(used.length<3||sample.length<10||words.length<4)return summary;
  const ratio=avg(used.map(w=>w.score))/100;
  const cueRate=summary.flags.length/used.length;
  const value=.8*ratio+.2*(1-cueRate);
  // A suspected issue must neither be scored as a failure nor silently
  // disappear behind a top grade computed from the remaining easy words.
  if(summary.checks.length&&value>=.955)return summary;
  // Approximation for practice only. Do not infer unintelligibility from missing evidence.
  summary.grade=value>=.955?5:value>=.86?4:value>=.75?3:value>=.64?2:value>=.51?1:0;
  return summary;
}
