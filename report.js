import {esc,icon,button,only,voicePicker,scriptBox,stamp,date,val,player,timeLine,duration} from './ui.js';
import {exercise} from './analysis.js';
import {ipa,cueText} from './acoustics.js';
import {weak,filler} from './text.js';
const tabs=[['script','文稿对听','FileText'],['pron','发音细节','AudioLines'],['flow','流利度','Activity'],['diff','原文对照','SpellCheck'],['train','跟读练习','Mic']];
const fmt=n=>Math.round(n*1000)+' ms';
const badge=(text,style='')=>'<span class="badge '+style+'">'+text+'</span>';
const phonetic=w=>w.phones.length?'/'+w.phones.map(p=>p.symbol).join(' ')+'/':'';
const warning=(s,theme='')=>'<div class="notice '+theme+'">'+icon('Info',17)+'<span>'+s+'</span></div>';
const asPct=({hit,total})=>total?hit+' / '+total:'—';
const empty=text=>'<div class="no-data">'+text+'</div>';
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
  return items.map(t=>warning(t,'warn')).join('');
}
export function report(s){
  const a=s.a,r=s.report;
  return '<div class="reportHead"><div class="grow"><div class="eyebrow">'+button('history','练习记录','History','flat')+'<span> / </span> 口语分析</div>'+
    '<h1 title="'+esc(r.title)+'">'+esc(r.title)+'</h1><p>'+date(r.time)+'　·　'+duration(a.quality.duration)+'　·　'+a.words.length+' 词 '+(a.quality.cleaned?'　·　已轻度降噪':'')+(s.temporary?'':'　·　已保存在本机')+'</p></div>'+
    '<div class="actions">'+button('export','导出','Download','sub')+button('home','新建分析','Plus','primary')+'</div></div>'+
    '<div class="card audioBar">'+player(s.clip.peaks,s.clip.duration,s.rate)+'</div>'+cautions(s)+
    '<div class="grades">'+gradeCard('pron','AudioLines','发音',a.pron.available+' 个词有可比读音',a.pron.grade)+
    gradeCard('flow','Activity','流利度',a.flow.rate+' 词/分钟 · '+a.flow.breaks.length+' 处较长间隔',a.flow.grade)+
    gradeCard('diff','SpellCheck','原文准确度',a.diff?'按顺序匹配 '+a.diff.counts.same+' / '+a.diff.total+' 词':'添加参考稿后逐词比对',a.diff?.accuracy,'%')+'</div>'+
    '<div class="caveat">'+icon('Info',15)+'<span>发音与流利度为参照 PTE 量表的练习估分，非官方成绩。原文准确度仅反映文字匹配。</span>'+button('guide','评分说明','','flat')+'</div>'+
    '<section class="card reportBody"><div class="tablist" role="group" aria-label="分析项目">'+tabs.map(([id,label,ic])=>'<button data-act="tab" data-tab="'+id+'" aria-pressed="'+(s.tab===id)+'" class="'+(s.tab===id?'selected':'')+'">'+icon(ic,17)+label+(id==='train'&&r.takes.length?' <span class="number">'+r.takes.length+'</span>':'')+'</button>').join('')+'</div>'+
    '<div class="tabPane" id="pane">'+pane(s)+'</div></section>';
}
export function pane(s){
  return ({script:scriptView,pron:pronView,flow:flowView,diff:diffView,train:practiceView})[s.tab](s);
}
function hear(kind,i,withDrill=true){
  const args=rangeArgs(kind,i);
  return '<div class="listenActions">'+button('mine','原录音','Play','sub',args)+button('demo','示范','Volume2','sub',args)+
    button('ab','对听','Headphones','sub',args)+(withDrill?practiceBtn(kind,i):'')+'</div>';
}
function scriptView(s){
  const a=s.a;
  const uncertain=new Set(a.suspect.map(w=>w.index));
  return '<div class="between wrap">'+head('英文文稿','点词听原录音。橙色下划线表示转写需要核对。')+
    '<div class="actions">'+button('editText','校对','PenLine','sub')+button('copyText','复制','Copy','sub')+button('demoAll','示范朗读','Volume2','primary')+'</div></div>'+
    '<div class="twoCol scriptGrid"><div class="sentences">'+a.groups.map((g,i)=>
      '<div class="sentence '+(i===s.group?'focus':'')+'" data-group="'+i+'">'+
      '<button class="timecode" data-act="mine" '+rangeArgs('phrase',g.lo)+'>'+icon('Play',13)+stamp(g.start)+'</button>'+
      '<div class="grow"><div class="spoken" lang="en">'+a.words.slice(g.lo,g.hi+1).map(w=>{
        const previous=a.words[w.index-1];
        let spelling=w.display||w.word;
        if(!w.index||/^i($|')/.test(w.word)||/[.!?]/.test(previous?.mark||''))spelling=spelling[0].toUpperCase()+spelling.slice(1);
        return '<button data-act="word" data-word="'+w.index+'" '+dIndex(w.index)+' class="'+(uncertain.has(w.index)?'low ':'')+(w.index===s.focus?'chosen':'')+'">'+esc(spelling+w.mark)+'</button>';
      }).join(' ')+'</div><div class="miniActions">'+button('ab','对听','Headphones','flat',rangeArgs('phrase',g.lo))+
       button('practice','练这段','Mic','flat',rangeArgs('phrase',g.lo))+'</div></div></div>').join('')+
      '<div class="scriptEnd"><span>'+a.groups.length+' 个片段 · '+(a.manual?'已校对':'自动断句')+'</span><span>'+a.suspect.length+' 处待核对</span></div></div>'+
      '<aside class="side"><div id="focusView">'+focusView(s)+'</div>'+voicePicker(s.voice)+
      '<p class="hint">示范朗读使用当前文稿。若识别有误，请先校对，或在原文对照中听参考稿。</p>'+
      (a.suspect.length?'<div class="pending"><h4>先核对这些词</h4><div>'+a.suspect.map(w=>button('word',esc(w.word),'','sub',dIndex(w.index))).join('')+'</div></div>':'')+
      '<div class="nextSteps"><h4>练习建议</h4>'+firstTasks(a)+'</div></aside></div>';
}
function firstTasks(a){
  if(!a.tasks.length)return '<p>这一段较短，建议换一段完整的英语录音。</p>';
  return a.tasks.slice(0,3).map((t,i)=>'<button class="taskLink" data-act="task" '+dIndex(i)+'>'+badge(t.tag)+'<span>'+esc(t.text)+'</span>'+icon('Mic',16)+'</button>').join('');
}
function soundTable(w){
  if(!w.phones.length)return '';
  return '<div class="scroll phoneTable"><div class="phones" style="--n:'+w.phones.length+'"><b>参考</b>'+
    w.phones.map(p=>'<span>'+p.symbol+'</span>').join('')+'<b>录音</b>'+
    w.phones.map(p=>'<span class="'+(p.event?.c>=.37?p.hit?'match':'check':'')+'">'+(p.event?.c>=.37?ipa(p.event.p):'–')+'</span>').join('')+'</div></div>';
}
function wordDetails(w){
  const actual=w.target||w.word;
  return '<div class="wordDetail"><div class="between"><h3 lang="en">'+esc(actual)+'</h3>'+badge(val(w.score,' / 100','待核对'),w.score==null?'neutral':w.score>=90?'good':'amber')+'</div>'+
    (w.target?'<p class="warningText">转写为 “'+esc(w.word)+'”。仅尝试按原词比较声音，请先对听。</p>':'')+
    '<div class="ipa">'+phonetic(w)+(w.stress?' <span>第 '+w.stress.target+' 音节重读</span>':'')+'</div>'+
    soundTable(w)+
    (w.cues.length?w.cues.map(c=>'<p class="cue">'+esc(cueText(c))+'</p>').join(''):'<p>'+w.reason+(w.score>=90?'，目前没有明确需要纠正的声音。':'。')+'</p>')+
    '<small>'+timeLine(w.start,w.end)+' · 词界为估计</small></div>';
}
export function focusView(s){
  const w=s.a.words[s.focus],g=s.a.groups[s.group]||s.a.groups[0];
  if(w&&!w.short&&!w.inserted){
    return '<div class="focusBox">'+wordDetails(w)+hear('word',w.index)+'<button class="mutedLine" data-act="phraseFocus">回到所在短语</button></div>';
  }
  return '<div class="focusBox"><div class="between"><h4>'+(w?.short?'连起来听':'片段对听')+'</h4>'+badge(val(g.score,' / 100','短语'),g.score==null?'neutral':'good')+'</div>'+
    '<div class="focusPhrase" lang="en">'+esc(g.text)+'</div>'+
    '<p>'+(w?.short?'短词放在语流中对听，留意前后如何衔接。':'先听示范，再听自己，最后再听一次示范。')+'</p>'+hear('phrase',g.lo)+'</div>';
}
const metric=(label,number,caption)=>'<div class="metric"><span>'+label+'</span><b>'+number+'</b><small>'+caption+'</small></div>';
function pronView(s){
  const a=s.a,p=a.pron;
  const scored=a.words.filter(w=>!w.short&&!w.inserted);
  const stress=scored.filter(w=>w.stress);
  const flags=scored.filter(w=>w.cues.length);
  const tails=scored.filter(w=>w.check);
  const focus=flags[0]||tails[0]||scored.find(w=>w.score!=null)||scored[0];
  const grouping={all:scored,cue:flags,stress:stress,unsure:scored.filter(w=>w.score==null)};
  const rows=grouping[s.pronFilter||'all'];
  return head('哪些声音值得对听','以下数字表示在可比较的声音中，与参考读音对上的数量。')+
    '<div class="metricGrid">'+metric('元音',asPct(p.vowels),'听元音的区别')+metric('辅音',asPct(p.consonants),'听清辅音与辅音组合')+
    metric('词尾辅音',asPct(p.tails),'收尾是否清楚')+metric('单词重音',stress.filter(w=>w.stress?.heard).length+' 处','值得回听的重音差异')+'</div>'+
    (p.grade==null?warning('当前录音缺少足够的可比声音，暂不估计发音分档。仍可逐段对听和练习。'):'')+
    (flags.length?warning('建议先听 '+flags.slice(0,4).map(w=>'“'+esc(w.target||w.word)+'”').join('、')+'。先听区别，确认后再练习。','warn'):
    p.available?warning('已比较 '+p.available+' 个词，暂未发现明确的发音偏差。可选择一个多音节词，对听重音位置。','good'):'')+
    '<div class="between wrap rowHeader"><h3>逐词对听</h3><div class="filters">'+[['all','全部'],['cue','建议对听'],['stress','多音节'],['unsure','待核对']].map(([id,label])=>
      button('pronFilter',label+' '+grouping[id].length,'','filterBtn '+((s.pronFilter||'all')===id?'active':''),'data-filter="'+id+'"')).join('')+'</div></div>'+
    '<p class="hint">只列出有独立练习价值的词。短词放在短语里练。横线表示声音定位不稳，不能据此认定吞音。词分为 0–100 的练习指标。</p>'+
    (rows.length?'<div class="detailList">'+rows.map((w,i)=>'<details '+(w.index===focus?.index||s.pronFilter!=='all'&&i===0?'open':'')+'><summary><span class="when">'+stamp(w.start)+'</span>'+
      '<b lang="en">'+esc(w.target||w.word)+'</b><span class="shortHint">'+esc(w.cues.length?[...new Set(w.cues.map(c=>c.tag))].join(' · '):w.reason)+'</span>'+badge(val(w.score,' 分','待核对'),w.cues.length?'amber':w.score!=null?'good':'neutral')+icon('ChevronDown',16)+'</summary>'+
      '<div class="wordRow">'+wordDetails(w)+'<div>'+hear('word',w.index)+button('ab','放回短语对听','Headphones','flat',rangeArgs('phrase',w.index))+'</div></div></details>').join('')+'</div>':empty('这一组暂无需要单独对听的词。'))+
    '<div class="rowHeader"><h3>短语节奏与重音</h3><p class="hint">先听哪里突出、哪里带过。语调是你自己的相对走向，无需模仿示范的绝对音高。</p></div>'+
    a.groups.map(g=>'<div class="detailRow"><div class="grow"><h4 lang="en">'+esc(g.text)+'</h4><p>'+timeLine(g.start,g.end)+' · '+val(g.score,' 分','可比声音不足')+' · '+(g.tone?.trend||'音高线索不足')+'</p></div>'+hear('phrase',g.lo)+'</div>').join('');
}
function flowView(s){
  const f=s.a.flow,ws=s.a.words;
  const timingRows=f.pairs.filter(p=>p.usable&&p.len>=.07);
  const extras=f.reps.map(r=>({i:r.index,start:ws[r.index].start,end:ws[r.end].end,tag:'可能重复',text:r.phrase})).concat(
    f.fillers.map(w=>({i:w.index,start:w.start,end:w.end,tag:'可能的填充音',text:w.word})));
  const notes={boundary:'接近句子或语义分界，停一下换气通常很自然。',check:'听听是否在短语中间重新起音。试着在开头准备好，一次读完。',listen:'听听是自然换气还是中途犹豫。',short:'短暂低能量间隙，也可能来自辅音闭塞。',smooth:'没有明显的低能量间隔。',unknown:'无法可靠定位。'};
  return head('说话的节奏','从第一次开口算到最后一次收尾，开头等待和尾部留白不计入语速。')+
    '<div class="metricGrid">'+metric('整体语速',f.rate+' <em>词/分钟</em>',duration(f.span)+' · '+f.n+' 词')+
    metric('发声段语速',f.activeRate+' <em>词/分钟</em>','扣除较长间隔后估算')+metric('较长间隔',f.breaks.length+' <em>处</em>','合计 '+f.silence.toFixed(2)+' 秒 · 占 '+Math.round(100*f.ratio)+'%')+
    metric('平均连贯长度',f.perRun+' <em>词</em>','每段平均连续说出的词数')+'</div>'+
    (f.grade==null?warning('语段过短或定位不稳，暂不估计流利度分档。'):warning(f.rhythmRisk.length?'优先听 '+f.rhythmRisk.length+' 处较长衔接，把停顿放在意思说完的位置。':f.stops?'先听下面标出的重复或填充音，重录时用一次顺畅的开头。':'当前未定位到明显的短语内部中断。自然换气无需刻意消除。',f.stops?'warn':'good'))+
    '<div class="rowHeader">'+head('停在哪里','用录音能量寻找间隔，约 250 毫秒及以上列为较长间隔。朗读示范是独立合成，时长不作为标准。')+'</div>'+
    (f.visible.map(p=>'<div class="detailRow"><div class="grow"><div class="inline">'+badge(p.tag,p.type==='check'?'amber':'')+'<b>'+esc(p.label)+'</b> <span class="when">'+fmt(p.len)+'</span></div>'+
      '<p>'+timeLine(p.gap.a,p.gap.b)+' · '+(p.located?notes[p.type]:'相邻词位置为估计，请先对听。')+'</p></div>'+hear('link',p.i)+'</div>').join('')+
    f.unknown.map((g,i)=>'<div class="detailRow"><div class="grow"><b>未定位到词界 · '+fmt(g.len)+'</b><p>'+timeLine(g.a,g.b)+' · 先听上下文，不判定卡顿。</p></div>'+button('gap','听原片段','Play','sub',dIndex(i))+'</div>').join('')||empty('未检测到超过阈值的内部间隔。'))+
    '<details class="allPairs"><summary>相邻词衔接与短间隔 · '+f.pairs.length+' 组 '+icon('ChevronDown',16)+'</summary>'+
    '<p class="hint">短间隔与较长间隔分开统计。起音间隔包含发音本身的时长，未见间隔不代表静音精确为零。</p>'+
    '<div class="scroll"><table><thead><tr><th>相邻词</th><th>我的起音间隔</th><th>我的低能量间隔</th><th>听辨</th></tr></thead><tbody>'+
    f.pairs.map(p=>'<tr><td>'+esc(p.label)+(p.link?' '+badge('可连读'):'')+'</td><td>'+(p.located?fmt(ws[p.i+1].first-ws[p.i].first):'待核对')+'</td><td>'+(p.usable?p.len?fmt(p.len):'未检出':'待核对')+'</td><td>'+button('ab','对听','Headphones','flat',rangeArgs('link',p.i))+'</td></tr>').join('')+'</tbody></table></div></details>'+
    '<div class="rowHeader">'+head('重复与填充音','转写中发现 '+f.reps.length+' 处相邻重复、'+f.fillers.length+' 个填充音。转写可能自动省略部分口头停顿。')+'</div>'+
    extras.map(e=>'<div class="detailRow"><div class="grow">'+badge(e.tag,'amber')+' <b>'+esc(e.text)+'</b><p>'+timeLine(e.start,e.end)+' · 先想好下一小段，再连起来读。</p></div>'+button('mine','听上下文','Play','sub',rangeArgs('phrase',e.i))+'</div>').join('')+
    '<div class="rowHeader">'+head('分段语速','对听每一段的语速和轻重变化，保持容易听懂的速度。')+'</div>'+
    s.a.groups.map(g=>'<div class="detailRow"><div class="grow"><h4>'+esc(g.text)+'</h4><p>'+timeLine(g.start,g.end)+' · '+val(g.rate,' 词/分钟','时间待核对')+'</p></div>'+hear('phrase',g.lo)+'</div>').join('');
}

function diffView(s){
  const d=s.a.diff,a=s.a;
  if(!d||s.editRef)return '<div class="referenceForm">'+head('核对朗读原文','如果你在朗读或复述一段指定内容，添加英文原文后就能核对具体的词。自由表达无需添加原文。')+
    scriptBox(s.reference,'refUpdate')+'<div class="actions">'+(d?button('removeRef','移除原文','Trash2','flat')+button('cancelRef','取消','','sub'):'')+button('saveRef','核对原文','SpellCheck','primary')+'</div></div>';
  const terms={same:'匹配',lost:'未匹配',changed:'替换',added:'多读'};
  const errors=d.rows.filter(r=>r.kind!=='same');
  return '<div class="between wrap">'+head('原文与录音','按顺序对齐，录音一行使用'+(a.manual?'校对文稿':'自动转写')+'。先回听再判断。')+
    '<div class="actions">'+button('editRef','修改原文','PencilLine','sub')+button('demoRef','原文朗读','Volume2','primary')+'</div></div>'+
    '<div class="metricGrid">'+metric('匹配',d.counts.same+' / '+d.total,'原文词数')+metric('未匹配',d.counts.lost,'转写中未找到')+metric('替换',d.counts.changed,'同一位置用词不同')+metric('多读',d.counts.added,'转写里多出的词')+'</div>'+
    (a.manual?warning('当前按校对后的文稿计算为 '+d.accuracy+'%，原始转写为 '+a.originalDiff.accuracy+'%。声音分析仍来自录音。'):'')+
    '<div class="alignRows">'+d.rows.map((r,i)=>'<button class="alignWord '+r.kind+'" data-act="compareRow" '+dIndex(i)+' title="对听此处"><span>'+esc(r.want||'—')+'</span><span>'+esc(r.read||'—')+'</span></button>').join('')+'</div>'+
    '<div class="alignLegend"><b>上行是原文，下行是录音</b>'+badge('未匹配','red')+badge('替换','amber')+badge('多读','violet')+'</div>'+
    '<div class="between wrap rowHeader">'+head('待核对的片段','单词识别差异也可能来自连读、词形或模型偏差，不直接判为发音错误。')+button('editText','校对转写','PenLine','sub')+'</div>'+
    (errors.length?d.rows.map((r,i)=>r.kind==='same'?'':'<div class="detailRow"><div class="grow">'+badge(terms[r.kind],r.kind==='changed'?'amber':'neutral')+
      ' <b>原文　'+esc(r.want||'—')+'</b>　<span>转写　'+esc(r.read||'—')+'</span><p>'+(r.kind==='lost'?'未找到对应词音，回听相邻片段。':timeLine(a.words[r.wi].start,a.words[r.wi].end))+'</p></div>'+
      button('compareRow','对听上下文','Headphones','sub',dIndex(i))+'</div>').join(''):empty('按当前文稿，原文里的词均已匹配。'))+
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
  const a=s.a,items=taskList(s);
  const t=s.task||items[0];
  if(!t)return head('跟读练习','这段录音没有足够的英文语料。建议换一段包含完整短语的录音。')+button('home','新建分析','Plus','primary');
  const rows=takesFor(s,t),r=rows.at(-1),prev=rows.at(-2);
  const delta=prev?.score!=null&&r?.score!=null?r.score-prev.score:null;
  const status=delta==null?'':delta===0?'与上次持平':(delta>0?'比上次提高 ':'比上次低 ')+Math.abs(delta)+' 分';
  const isWord=t.type==='word';
  return '<div class="twoCol trainGrid"><div class="queue">'+head('练习片段','可在发音和流利度页选择更多内容。')+
    items.map((v,i)=>'<button class="pick '+(v.key===t.key&&v.text===t.text?'on':'')+'" data-act="task" '+dIndex(i)+'>'+
       '<span class="between">'+badge(v.tag)+'<small>'+takesFor(s,v).length+' 次</small></span><b lang="en">'+esc(v.text)+'</b></button>').join('')+'</div>'+
    '<div class="tryPane"><div class="drillBox"><div class="between">'+badge(({phrase:'短语跟读',link:'连读练习',word:'单词跟读'})[t.type])+
    '<label class="loop"><input id="loop" type="checkbox" '+(s.loop?'checked':'')+'>'+icon('Repeat2',15)+'循环对听</label></div>'+
    '<h3 lang="en">'+esc(t.text)+'</h3><p>'+esc(t.action)+'</p>'+
    '<div class="actions">'+button('demoTask','听示范','Volume2','sub')+button('origTask','原录音','Play','sub')+
    button('abTask',r?'对听本次':'连续对听','Headphones','sub')+'</div>'+
    '<div class="actions recordRow">'+button('retake',r?'再录一次':'开始跟读','Mic','primary lg')+button('takeFile','上传练习','Upload','flat')+'</div></div>'+
    (r?'<div class="takeResult"><div class="between wrap"><div><h3>第 '+rows.length+' 次跟读</h3><p>'+status+'</p></div><div class="takeScore">'+(r.score!=null?r.score+' <small>/ 100</small>':'暂不评分')+'</div></div>'+
      '<p>'+esc(r.feedback)+'</p><p>识别文稿　<span lang="en">'+esc(r.spoken)+'</span></p>'+
      (r.compare?'<div class="takePhones">'+soundTable(r.compare)+'</div>':'')+
      (!isWord?'<div class="inline">'+badge('声音匹配 '+val(r.phone,' 分','待核对'))+badge('衔接 '+val(r.pause,' 分','待核对'),'good')+'</div>':'')+
      '<div class="actions">'+button('takePlay','听本次','Play','sub','data-id="'+r.id+'"')+
        (prev?button('compareLast','上次 / 本次','Headphones','sub'):'')+'</div></div>':'')+
    '<p class="hint practiceNote">'+(isWord?'单词分根据本次可定位的声音计算。':t.type==='link'?'连读分参考声音匹配 40% 和衔接 60%。':'短语分参考声音匹配 70% 和衔接 30%。')+' 单词有差异或声音证据不足时，先对听再重录。练习分不等于考试分数。</p>'+
    (rows.length?'<div class="rowHeader"><h3>本片段练习记录</h3></div>'+rows.toReversed().map((v,i)=>'<div class="takeHistory"><span>第 '+(rows.length-i)+' 次</span><small>'+date(v.time)+'</small><b>'+val(v.score,' 分','待核对')+'</b>'+only('takePlay','回放第 '+(rows.length-i)+' 次','Play','data-id="'+v.id+'"','sub')+only('removeTake','删除这次跟读','Trash2','data-id="'+v.id+'"','trash')+'</div>').join(''):'')+
    '</div></div>';
}
export function editDialog(s){
  return '<div class="field"><label for="edited">校对识别文稿</label><textarea id="edited" rows="8" maxlength="16000" spellcheck="true" lang="en">'+esc(s.a.transcript)+'</textarea>'+
   '<p class="hint">只修改确实听错的转写。改动后的词会标明可比范围，原始录音和首次转写始终保留。</p></div>'+
   '<div class="actions">'+button('revert','恢复自动转写','Undo2','flat')+button('saveEdit','保存并重新核对','Check','primary')+'</div>';
}
export function exportOptions(){
  return '<div class="exportList">'+[['transcript','英文文稿 TXT','FileText'],['srt','分段字幕 SRT','ListMusic'],['analysis','完整分析 TXT','ChartColumn'],['print','打印或保存为 PDF','Printer'],['wav','录音副本 WAV','FileAudio']].map(([type,label,ic])=>button('exportFile',label,ic,'sub','data-type="'+type+'"')).join('')+'</div>';
}
