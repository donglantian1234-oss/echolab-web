import {esc,icon,button,only,voicePicker,scriptBox,stamp,date,val,player,duration} from './ui.js';
import {exercise,differenceClip} from './analysis.js';
import {wavePair} from './waveforms.js';
import {ipa,cueText} from './acoustics.js';
import {weak} from './text.js';
import {usesText} from './views.js';
const tabs=[['today','今日重点','Sparkles'],['script','文稿对听','FileText'],['pron','发音','AudioLines'],['flow','流利度','Activity'],['diff','原文对照','SpellCheck'],['train','跟读练习','Mic']];
const badge=(text,style='')=>'<span class="badge '+style+'">'+text+'</span>';
const phonetic=w=>w.phones.length?'/'+w.phones.map(p=>p.symbol).join(' ')+'/':'';
const warning=(s,theme='')=>'<div class="notice '+theme+'">'+icon('Info',17)+'<span>'+s+'</span></div>';
const head=(title,txt='')=>'<div class="sectionHead"><h3>'+title+'</h3>'+(txt?'<p>'+txt+'</p>':'')+'</div>';
const dIndex=i=>'data-index="'+i+'"';
const practiceBtn=(kind,i,label='跟读')=>button('practice',label,'Mic','primary','data-kind="'+kind+'" '+dIndex(i));
const rangeArgs=(kind,i)=>'data-kind="'+kind+'" '+dIndex(i);
function gradeCard(tab,ic,label,note,grade,unit='/ 5'){
  return '<button class="gradeCard card '+tab+'" data-act="tab" data-tab="'+tab+'"><span class="gradeMeta">'+icon(ic,19)+label+'</span>'+
    '<span class="gradeNumber">'+(grade==null?'<span class="gradeNone">'+(tab==='diff'?'添加原文':'暂不分档')+'</span>':'<b>'+grade+'</b> <small>'+unit+'</small>')+'</span>'+
    '<span class="gradeNote">'+note+'</span></button>';
}
function cautions(s){
  const q=s.a.quality,items=[];
  if(s.temporary)items.push('浏览器空间不足或未允许保存。本次结果仅在当前页面有效，请及时导出。');
  if(s.a.acousticError)items.push('发音模型没有加载完成，已保留文稿和可用的节奏信息。'+button('retryModel','重新分析','RefreshCw','flat'));
  if(q.noisy)items.push('背景声较强，部分分数已暂停显示。建议靠近麦克风，换到更安静的环境。');
  if(q.clipped)items.push('录音中有明显削波。请稍微远离麦克风，降低输入音量后再录。');
  if(q.low)items.push('音量偏低，部分轻读音可能难以定位。');
  if(s.a.incomplete)items.push(s.report.raw.tailFrom!=null?
    '录音末尾还有声音，文稿可能不完整。已暂停整段估分。'+button('tail','听结尾','Play','flat'):
    '部分转写没有对应的时间位置，已暂停整段估分。');
  return items.map(t=>warning(t,'warn')).join('');
}
export function report(s){
  const a=s.a,r=s.report;
  const withText=usesText(r.kind);
  const engine=r.raw.provider==='doubao'?'豆包转写':'本机转写';
  const older=!(r.raw.asrVersion>=4)&&!['failed','partial'].includes(r.raw.review);
  const note=(category,grade)=>{
    const count=a.tasks.filter(t=>t.category===category).length;
    if(category==='pron'&&a.pron.checks.length===count&&count)return count+' 处待核对';
    return count?'建议对听 '+count+' 处':grade==null?'可比声音不足':'未发现明显问题';
  };
  return '<div class="reportHead"><div class="grow"><div class="eyebrow">'+button('history','练习记录','History','flat')+'<span> / </span> 口语分析</div>'+
    '<h1 title="'+esc(r.title)+'">'+esc(r.title)+'</h1><p>'+(r.kind&&r.kind!=='general'?esc(r.kind)+' · ':'')+engine+' · '+date(r.time)+' · '+duration(a.quality.duration)+' · '+a.words.length+' 词 '+(a.quality.cleaned?' · 已轻度降噪':'')+(s.temporary?'':' · 已保存在本机')+'</p></div>'+
    '<div class="actions">'+(older?button('retryModel','重新识别','RefreshCw','sub','title="按原声核对分词和词尾，保留原录音、校对和练习记录"'):'')+button('export','导出','Download','sub')+button('home','新建分析','Plus','primary')+'</div></div>'+
    '<div class="card audioBar">'+player(s.clip.peaks,s.clip.duration,s.rate)+'</div>'+cautions(s)+
    '<section class="card reportBody"><div class="tablist" role="group" aria-label="分析项目">'+tabs.filter(([id])=>id!=='diff'||withText).map(([id,label,ic])=>'<button data-act="tab" data-tab="'+id+'" aria-pressed="'+(s.tab===id)+'" class="'+(s.tab===id?'selected':'')+'">'+icon(ic,17)+label+(id==='train'&&r.takes.length?' <span class="number">'+r.takes.length+'</span>':'')+'</button>').join('')+'</div>'+
    '<div class="tabPane" id="pane">'+pane(s)+'</div></section>'+
    '<div class="grades'+(withText?'':' twoGrades')+'">'+gradeCard('pron','AudioLines','发音',note('pron',a.pron.grade),a.pron.grade)+
    gradeCard('flow','Activity','流利度',note('flow',a.flow.grade),a.flow.grade)+
    (withText?gradeCard('diff','SpellCheck','原文匹配度',a.diff?(a.diff.edits?a.diff.edits+' 处文字差异':'与原文一致'):'可选填参考稿',a.diff?.accuracy,'%'):'')+'</div>'+
    '<div class="caveat">'+icon('Info',15)+'<span>参照 PTE 量表的练习估分，非官方成绩。'+(withText?'原文匹配度只反映文字差异。':'仅凭回答录音不评内容。')+'</span>'+button('guide','评分说明','','flat')+'</div>';
}
export function pane(s){
  return ({today:todayView,script:scriptView,pron:pronView,flow:flowView,diff:diffView,train:practiceView})[s.tab](s);
}
function todayView(s){
  const a=s.a,plan=a.plan;
  const rest=a.tasks.map((t,i)=>i).filter(i=>!plan.includes(i));
  const index=plan.includes(s.point)?s.point:plan[0],task=a.tasks[index];
  const other=rest.length?'<details class="otherTasks"><summary>其他对听片段 · '+rest.length+' 处</summary>'+rest.map(i=>{
    const t=a.tasks[i];
    return '<button class="taskLink" data-act="task" '+dIndex(i)+'>'+badge(t.tag,t.review?'neutral':'')+'<span>'+esc(t.text)+'</span>'+icon('Headphones',16)+'</button>';
  }).join('')+'</details>':'';
  if(!task){
    const uncertain=a.incomplete||a.acousticError||a.pron.grade==null||a.flow.grade==null;
    return noPriority(uncertain?'先听原声，核对文稿':'这一遍没有明显需要纠正的地方',
      rest.length?'以下片段仅供对听，不据此判错。':uncertain?'目前没有足够把握推荐专项纠音。':'可以自选短语，听示范后再复述一遍。')+other;
  }
  const done=plan.filter(i=>takesFor(s,a.tasks[i]).length).length;
  const title=t=>t.gap?'衔接停了约 '+t.gap.len.toFixed(2)+' 秒':t.interruption?t.tag:
    t.tag==='重音'?'听重音落在哪一拍':t.tag+' · 对听 /'+esc(a.words[t.lo].cues[0]?.expected)+'/';
  const pick=plan.map((i,k)=>{
    const t=a.tasks[i],count=takesFor(s,t).length;
    return '<button class="focusPick" data-act="point" '+dIndex(i)+' aria-pressed="'+(i===index)+'">'+
      '<span class="ord">'+(k+1)+'</span><span><strong lang="en">'+esc(t.text)+'</strong><small>'+title(t)+'</small></span>'+
      '<small>'+(count?'已练 '+count+' 次':stamp(t.gap?.a??t.start))+'</small></button>';
  }).join('');
  const w=a.words[task.lo];
  return '<div class="planTop"><h2>今天先练这 '+plan.length+' 处</h2><span>已练 '+done+' / '+plan.length+'</span></div>'+
    '<div class="dayGrid"><div class="dayList">'+pick+'</div><section class="listenNow" aria-live="polite">'+
    '<div class="between">'+badge(task.category==='pron'?'发音 · '+task.tag:'流利度 · '+task.tag,task.category==='pron'?'':'good')+
    (task.category==='pron'&&w.score!=null&&!task.cue?.stress?'<small>音素匹配 '+w.score+' / 100</small>':'')+'</div>'+
    '<h3 lang="en">'+esc(task.text)+'</h3><p>'+esc(task.action)+'</p>'+
    wavePair(task,button('task','开始跟读','Mic','primary',dIndex(index)))+
    '<details class="soundNotes"><summary>为什么练这里？</summary><p>'+issueHint(task,a)+'</p>'+
    (task.category==='pron'?soundTable(w):'')+'</details></section></div>'+other;
}
function scriptView(s){
  const a=s.a,r=s.report;
  const highlights=new Set(a.tasks.flatMap(t=>t.focus));
  const uncertain=new Set(a.suspect.filter(w=>!weak(w.word)&&w.word.length>=3).map(w=>w.index));
  const state=r.raw.review;
  const upgrade=state==='failed'||state==='partial';
  const subtitle=highlights.size?'点词听原声，橙色标出建议对听的位置。':'点词听原声，选择想练的词或短语。';
  const status=a.manual?'已校对':r.raw.provider==='doubao'?'豆包转写 · 未润色':!(r.raw.asrVersion>=4)?'旧版转写':state==='done'&&!a.acousticError?'已按原声核对':state==='partial'?'部分已复核':'自动转写';
  return '<div class="between wrap">'+head('英文文稿',subtitle)+
    '<div class="actions">'+(s.cloud?button('retryModel','豆包重转','RefreshCw','sub'):upgrade?button('retryModel','重新识别','RefreshCw','sub','title="按原声重新识别，保留校对和练习记录"'):'')+
    button('editText','校对','PenLine','sub')+button('copyText','复制','Copy','sub')+button('demoAll','示范朗读','Volume2','primary')+'</div></div>'+
    (state==='failed'?warning('分词复核未完成，当前显示基础转写。可稍后重新识别。','warn'):'')+
    '<div class="twoCol scriptGrid"><div class="sentences">'+a.groups.map((g,i)=>
      '<div class="sentence '+(i===s.group?'focus':'')+'" data-group="'+i+'">'+
      '<button class="timecode" data-act="mine" '+rangeArgs('phrase',g.lo)+'>'+icon('Play',13)+stamp(g.start)+'</button>'+
      '<div class="grow"><div class="spoken" lang="en">'+a.words.slice(g.lo,g.hi+1).map(w=>{
        const previous=a.words[w.index-1];
        let spelling=w.display||w.word;
        if((a.manual||!r.raw.providerText)&&(!w.index||/^i($|')/.test(w.word)||/[.!?]/.test(previous?.mark||'')))spelling=spelling[0].toUpperCase()+spelling.slice(1);
        const flag=highlights.has(w.index),verify=uncertain.has(w.index);
        return '<button data-act="word" data-word="'+w.index+'" '+dIndex(w.index)+' class="'+(flag?'attention ':verify?'low ':'')+
          (w.index===s.focus?'chosen':'')+'"'+(flag?' title="建议对听"':verify?' title="转写待核对"':'')+'>'+esc(spelling+w.mark)+'</button>';
      }).join(' ')+'</div></div></div>').join('')+
      '<div class="scriptEnd"><span>'+status+'</span>'+(uncertain.size?'<span>虚线处请核对转写</span>':'')+'</div></div>'+
      '<aside class="side"><div id="focusView">'+focusView(s)+'</div>'+voicePicker(s.voice)+
      (a.tasks.length?'<div class="nextSteps"><h4>建议跟读</h4>'+firstTasks(a)+'</div>':'')+'</aside></div>';
}
function firstTasks(a){
  return a.tasks.slice(0,3).map((t,i)=>'<button class="taskLink" data-act="task" '+dIndex(i)+'>'+badge(t.tag)+'<span>'+esc(t.text)+'</span>'+icon('Mic',16)+'</button>').join('');
}
function soundTable(w){
  if(!w.phones.length)return '';
  return '<div class="scroll phoneTable"><div class="phones" style="--n:'+w.phones.length+'"><b>参考</b>'+
    w.phones.map(p=>'<span>'+p.symbol+'</span>').join('')+'<b>录音</b>'+
    w.phones.map(p=>'<span class="'+(p.event?.c>=.37?p.hit?'match':'check':'')+'">'+(p.event?.c>=.37?ipa(p.event.p):'–')+'</span>').join('')+'</div></div>';
}
function phonesDetail(w){
  if(!w.phones?.length||w.disputed||w.manual||w.score==null)return '';
  return '<details class="soundNotes"><summary>查看音标对照 '+icon('ChevronDown',14)+'</summary>'+
    '<div class="ipa">'+phonetic(w)+(w.stress?' <span>第 '+w.stress.target+' 音节重读</span>':'')+'</div>'+
    soundTable(w)+'</details>';
}
function issueHint(t,a){
  if(t.category==='pron'){
    if(t.review)return esc(t.hint);
    const w=a.words[t.lo];
    return w.cues.map(c=>esc(cueText(c))).join(' ');
  }
  if(t.gap)return '“'+esc(t.label)+'” 之间约有 '+t.gap.len.toFixed(2)+' 秒间隔。'+t.action;
  return '回听 “'+esc(t.label)+'” 附近。'+t.action;
}
export function formPicker(t){
  if(!t.review)return '';
  if(t.forms.length<2)return '<span hidden data-options="'+t.lo+'"></span>';
  return '<div class="formPicker" role="group" aria-label="选择示范和跟读目标">'+
    '<span>示范与跟读</span>'+t.forms.map(f=>
      '<button type="button" data-act="form" '+dIndex(t.lo)+' data-form="'+esc(f.text)+
      '" aria-pressed="'+(f.text===t.text)+'"><b lang="en">'+esc(f.text)+'</b><small>词尾 /'+esc(f.tail)+'/</small></button>'
      ).join('')+'</div>';
}
function contextButton(t){
  return t.follow?button('hearNext','连着 '+esc(t.follow)+' 听','Volume2','flat',dIndex(t.lo)):
    button('hearPhrase','听所在短语','Volume2','flat',dIndex(t.lo));
}
export function focusView(s){
  const a=s.a,w=a.words[s.focus],g=a.groups[s.group]||a.groups[0];
  const item=w&&a.tasks.find(t=>t.focus.includes(w.index));
  const direct=w&&!w.short&&!w.inserted&&w.end-w.start>=.085;
  const t=item||(direct?exercise(a,'word',w.index):{...g,type:'phrase'});
  const note=item?issueHint(item,a):w?.manual?'转写已校对，保留原录音。':
    w?.inserted?'补录的词没有独立录音，请听上下文。':
    w?.regrouped?'已根据原声重新分词。请对听确认，暂不评发音。':
    w?.joined?'这段原声可能是一个完整的词。已合并定位，暂不评发音。':
    w?.split?'这段原声可能包含两个词。已分开定位，暂不评发音。':
    w?.formChoices?'词尾待核对，暂不评发音。点「校对这个词」可选择听到的词形。':
    w?.uncertainEnd!=null?'词尾和下一词不易分开，建议听所在短语。':
    w?.disputed?'两次识别有分歧，请先对听核对。':
    w?.short?'短词放在短语里一起听。':'';
  const practice=item?button('task','跟读','Mic','primary',dIndex(a.tasks.indexOf(item))):practiceBtn(t.type,t.lo);
  const label=item?item.tag:direct?'单词对听':'短语对听';
  const available=t.end-t.start>=.085&&a.words.slice(t.lo,t.hi+1).some(v=>!v.inserted);
  return '<div class="focusBox"><div class="between">'+badge(label,item?'amber':'')+
    (w?button('editWord','校对这个词','PenLine','flat',dIndex(w.index)):'')+'</div>'+
    '<div class="focusPhrase" lang="en">'+esc(t.text)+'</div>'+
    (note?'<p>'+note+'</p>':'')+
    formPicker(t)+(available?wavePair(t,practice+(t.follow?contextButton(t):'')):'<p>这段没有足够的原声可对听。</p>')+
    (direct&&t.type==='word'?phonesDetail(w):'')+
    (w?'<button class="mutedLine" data-act="phraseFocus">听所在短语</button>':'')+'</div>';
}
function noPriority(title,explain){
  return '<div class="calm">'+icon('AudioLines',24)+'<div>'+head(title,explain)+'</div>'+
    button('tab','自选片段','Headphones','sub','data-tab="script"')+'</div>';
}
function issueView(s,kind){
  const a=s.a,pron=kind==='pron';
  const issues=a.tasks.filter(t=>t.category===kind);
  if(!issues.length){
    const insufficient=pron?a.pron.grade==null:a.flow.grade==null;
    if(insufficient)return noPriority('暂时没有足够的判断依据','可以回到文稿对听，或换一段更清晰的录音。');
    return noPriority(pron?'已分析的词里，暂未发现明显发音问题':'这段表达里，暂未发现明显卡顿',
      pron?'想再确认某个词，可以在文稿中点选。':'自然换气可以保留。想听具体衔接，可在文稿中选择短语。');
  }
  const rows=issues.map((t,i)=>{
    const w=a.words[t.lo];
    const how=pron&&!t.review?[...new Set(w.cues.map(c=>c.tag))].join(' · '):t.tag;
    const index=a.tasks.indexOf(t);
    const title=pron?w.word:a.words.slice(t.lo,t.hi+1).map(v=>v.word).join(' ');
    const score=pron?val(w.score,' / 100',''):t.gap?t.gap.len.toFixed(2)+' 秒':'';
    const extra=pron?contextButton(t):'';
    return '<details class="issue" name="issues" data-issue="'+index+'" '+(i?'':'open')+'><summary>'+
      '<span class="when">'+stamp(t.gap?.a??a.words[t.focus[0]].start)+'</span>'+
      '<b lang="en">'+esc(title)+'</b>'+badge(how,t.review?'neutral':'amber')+
      (score?'<span class="pointScore">'+score+'</span>':'')+icon('ChevronDown',16)+'</summary>'+
      '<div class="issueBody"><p class="microCue">'+issueHint(t,a)+'</p>'+formPicker(t)+
      wavePair(t,button('task','跟读','Mic','primary',dIndex(index))+extra)+
      (pron?phonesDetail(w):'')+'</div></details>';
  });
  const checked=pron?a.pron.checks.length:0;
  const note=pron?'可评分 '+a.pron.available+' / '+a.pron.eligible+' 个实词。'+
    (checked?'待核对的片段不计分。切换示范会保留原文稿。':''):'';
  const title=head((pron?'发音':'流利度')+' · 建议对听 '+issues.length+' 处',note||'点任一波形单独听，或按示范、原声、示范的顺序连续对听。');
  const compare=checked===2&&a.pron.checks[0].word===a.pron.checks[1].word?
    button('hearBoth','对比两次原声','Headphones','sub','title="按时间顺序播放两次原声"'):'';
  return (pron?'<div class="between wrap issueHeader">'+title+'<div class="inline">'+compare+voicePicker(s.voice)+'</div></div>':title)+
    '<div class="issues">'+rows.slice(0,3).join('')+
    (rows.length>3?'<details class="moreIssues"><summary>其余 '+(rows.length-3)+' 处'+icon('ChevronDown',16)+'</summary>'+rows.slice(3).join('')+'</details>':'')+'</div>';
}
const pronView=s=>issueView(s,'pron');
const flowView=s=>issueView(s,'flow');

function diffView(s){
  const d=s.a.diff,a=s.a;
  if(!d||s.editRef)return '<div class="referenceForm">'+head('核对朗读原文','朗读或复述指定内容时，可以添加英文原文。自由表达可留空。')+
    scriptBox(s.reference,'refUpdate')+'<div class="actions">'+(d?button('removeRef','移除原文','Trash2','flat')+button('cancelRef','取消','','sub'):'')+button('saveRef','核对原文','SpellCheck','primary')+'</div></div>';
  const terms={lost:'转写未匹配',changed:'用词不同',added:'转写多出'};
  const errors=d.rows.filter(r=>r.kind!=='same');
  return '<div class="between wrap">'+head('原文对照',errors.length?'只列转写差异。请先对听，确认是否为识别偏差。':'按当前文稿，原文中的词均已匹配。')+
    '<div class="actions">'+button('editRef','修改原文','PencilLine','sub')+(errors.length?button('editText','校对转写','PenLine','sub'):'')+button('demoRef','原文朗读','Volume2','primary')+'</div></div>'+
    (a.manual?warning('校对后匹配度 '+d.accuracy+'%，自动转写匹配度 '+a.originalDiff.accuracy+'%。'):'')+
    '<div class="differences">'+errors.map((r,i)=>{
      const t=differenceClip(a,r);
      const title=esc(r.want||'—')+' <span> / </span> '+esc(r.read||'—');
      return '<details class="issue" name="diff" '+(i?'':'open')+'><summary>'+
        '<b lang="en">'+title+'</b>'+badge(terms[r.kind],'amber')+icon('ChevronDown',16)+'</summary>'+
        '<div class="issueBody"><p class="microCue">原文 “'+esc(r.want||'—')+'”　转写 “'+esc(r.read||'—')+'”'+
        (t?.context?' · 对听包含相邻词':'')+'</p>'+(t?wavePair(t,button('editText','校对','PenLine','sub')):'缺少对应的录音片段。')+'</div></details>';
    }).join('')+'</div>'+
    '<details class="allPairs"><summary>完整参考原文 '+icon('ChevronDown',16)+'</summary><p class="readable">'+esc(a.reference)+'</p></details>';
}
function takesFor(s,t){
  return s.report.takes.filter(r=>r.task.key===t.key&&r.task.text===t.text);
}
export function taskList(s){
  const items=[...s.a.tasks];
  for(const t of [s.task,...s.report.takes.map(r=>r.task)]){
    if(t&&!items.some(i=>i.key===t.key&&i.text===t.text))items.push(t);
  }
  return items;
}
function practiceView(s){
  const items=taskList(s);
  const t=s.task||items[0];
  if(!t)return noPriority('暂时没有推荐练习','点选文稿中的一个词或短语，就可以开始跟读。');
  const rows=takesFor(s,t),r=rows.at(-1),prev=rows.at(-2);
  const delta=prev?.score!=null&&r?.score!=null?r.score-prev.score:null;
  const status=delta==null?'':delta===0?'与上次持平':(delta>0?'比上次提高 ':'比上次低 ')+Math.abs(delta)+' 分';
  const isWord=t.type==='word';
  const progress=r?.transition?esc(r.transition.label)+' · 停顿 '+r.transition.before.toFixed(2)+' 秒 → '+
    (r.transition.now?r.transition.now.toFixed(2)+' 秒':'未检出明显间隔'):
    isWord&&t.initialScore!=null&&r?.score!=null&&!t.cue?.stress?'音素匹配　原录音 '+t.initialScore+' → 本次 '+r.score:'';
  return '<div class="twoCol trainGrid"><div class="queue">'+head('练习片段','可在文稿中自选练习。')+
    items.map((v,i)=>'<button class="pick '+(v.key===t.key&&v.text===t.text?'on':'')+'" data-act="task" '+dIndex(i)+'>'+
       '<span class="between">'+badge(v.tag)+'<small>'+(v.review?stamp(v.start)+' · ':'')+takesFor(s,v).length+' 次</small></span><b lang="en">'+esc(v.text)+'</b></button>').join('')+'</div>'+
    '<div class="tryPane"><div class="drillBox"><div class="between">'+badge(({phrase:'短语跟读',link:'连读练习',word:'单词跟读'})[t.type])+
    '<label class="loop"><input id="loop" type="checkbox" '+(s.loop?'checked':'')+'>'+icon('Repeat2',15)+'循环对听</label></div>'+
    '<h3 lang="en">'+esc(t.text)+'</h3><p>'+esc(t.action)+'</p>'+formPicker(t)+
    wavePair(t,r?button('origTask','听初次录音','Play','flat'):'',{take:r?.id,takeGap:r?.gap})+
    '<div class="actions recordRow">'+button('retake',r?'再录一次':'开始跟读','Mic','primary lg')+button('takeFile','上传练习','Upload','flat')+'</div>'+
    '<p class="hint">'+(s.cloud?'跟读音频会发送给豆包转写。':'本次跟读使用本机转写。')+'</p></div>'+
    (r?'<div class="takeResult"><div class="between wrap"><div><h3>第 '+rows.length+' 次跟读</h3><p>'+status+'</p></div><div class="takeScore">'+(r.score!=null?r.score+' <small>/ 100</small>':'暂不评分')+'</div></div>'+
      (progress?'<p><b>'+progress+'</b></p>':'')+
      '<p>'+esc(r.feedback)+'</p><p>识别文稿　<span lang="en">'+esc(r.spoken)+'</span></p>'+
      (r.compare?'<details class="soundNotes"><summary>查看音标对照 '+icon('ChevronDown',14)+'</summary>'+soundTable(r.compare)+'</details>':'')+
      (!isWord?'<div class="inline">'+badge('声音匹配 '+val(r.phone,' 分','待核对'))+badge('衔接 '+val(r.pause,' 分','待核对'),'good')+'</div>':'')+
      '<div class="actions">'+button('takePlay','听本次','Play','sub','data-id="'+r.id+'"')+
        (prev?button('compareLast','上次 / 本次','Headphones','sub'):'')+
        (isWord&&s.a.words[t.lo]&&s.a.words.length>1?button('backToPhrase','放回短语练','Mic','primary',dIndex(t.lo)):'')+'</div></div>':'')+
    '<p class="hint practiceNote">'+(isWord?'单词分根据本次可定位的声音计算。':t.type==='link'?'连读分参考声音匹配 40% 和衔接 60%。':'短语分参考声音匹配 70% 和衔接 30%。')+' 单词有差异或声音证据不足时，先对听再重录。练习分不等于考试分数。</p>'+
    (rows.length?'<div class="rowHeader"><h3>本片段练习记录</h3></div>'+rows.toReversed().map((v,i)=>'<div class="takeHistory"><span>第 '+(rows.length-i)+' 次</span><small>'+date(v.time)+'</small><b>'+val(v.score,' 分','待核对')+'</b>'+only('takePlay','回放第 '+(rows.length-i)+' 次','Play','data-id="'+v.id+'"','sub')+only('removeTake','删除这次跟读','Trash2','data-id="'+v.id+'"','trash')+'</div>').join(''):'')+
    '</div></div>';
}
export function editDialog(s,index){
  const w=s.a.words[index];
  const original=s.report.initialWords||s.report.raw.firstWords;
  if(w)return '<div class="field"><label for="correctedWord">把 “'+esc(w.word)+'” 改为</label>'+
    '<input id="correctedWord" lang="en" spellcheck="false" autocorrect="off" autocapitalize="none" type="text" maxlength="120" value="'+esc(w.display)+'" autofocus>'+
    (w.formChoices?'<div class="actions wrap">'+w.formChoices.map(f=>button('chooseForm',esc(f),'','sub','data-form="'+esc(f)+'"')).join('')+'</div>':'')+
    '<p class="hint">只改文稿，保留原声。手动改过的词不计发音分。</p></div>'+
    '<div class="actions">'+button('editText','校对全文','','sub')+button('saveWord','保存','Check','primary',dIndex(index))+'</div>';
  return '<div class="field"><label for="edited">校对识别文稿</label><textarea id="edited" rows="8" maxlength="16000" spellcheck="false" autocorrect="off" autocapitalize="none" lang="en">'+esc(s.a.transcript)+'</textarea>'+
   '<p class="hint">只改文稿，保留原声和跟读。手动改过的词不计发音分。</p></div>'+
   (original?'<details class="soundNotes"><summary>查看初次转写 '+icon('ChevronDown',14)+'</summary><p lang="en" class="readable">'+esc(original.map(w=>w.word).join(' '))+'</p>'+
    button('useInitial','填入初次转写','Undo2','flat')+'</details>':'')+
   '<div class="actions">'+button('revert','恢复自动转写','Undo2','flat')+button('saveEdit','保存并重新核对','Check','primary')+'</div>';
}
export function exportOptions(){
  return '<div class="exportList">'+[['transcript','英文文稿 TXT','FileText'],['srt','分段字幕 SRT','ListMusic'],['analysis','重点分析 TXT','ChartColumn'],['print','打印或保存为 PDF','Printer'],['wav','录音副本 WAV','FileAudio']].map(([type,label,ic])=>button('exportFile',label,ic,'sub','data-type="'+type+'"')).join('')+'</div>';
}
