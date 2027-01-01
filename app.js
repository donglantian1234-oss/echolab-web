import {$,$$,button,icon,modal,close,toast,stamp,esc,download} from './ui.js';
import {history,save,remove,openReport,refreshGrade,uuid} from './storage.js';
import {stop,playing,playQueue,changeRate,jump,decode,execute,cancelJobs,startMic,snippet} from './media.js';
import {home,archive,historyList,guide,privacy,licenses,micView,progressView} from './views.js';
import {analyze,exercise,practiceScore,selectForm,missingForms,extendForms} from './analysis.js';
import {tokens} from './text.js';
import {cueText} from './acoustics.js';
import {report,pane,focusView,taskList,editDialog,exportOptions,formPicker} from './report.js';
import {exportFile} from './export.js';
import {pairItems,showWaves,waveTick} from './waveforms.js';
import {speechSettings,usesText,referenceField} from './views.js';
import {connection,speechRequest,transcribeClip} from './speech.js';
const desktop=document.documentElement.dataset.speech==='desktop';
const speechOrigin='https://speech-production-028b90e2.up.railway.app';
let upload;
const root=$('#workspace');
const dialog=$('#modal');
const s={page:'studio',clip:null,a:null,report:null,rows:[],voice:'bella',rate:1,reference:'',tab:'script',
  focus:-1,group:0,task:null,temporary:false,loop:false,editRef:false,kind:'general',point:0,
  remote:desktop?{origin:location.origin}:null,cloud:desktop};
let mic=null,micPending=false,job=false,filePurpose='studio',textTarget='reference',serial=0,recordSession=0,cursor=0;
let activityBtn;
const still=()=>{stop();cursor=0;s.loop=false};
function feedback(e){
  if(e.name==='AbortError')return;
  const msg=e.message||'操作没有完成，请再试一次。';
  const target=dialog.open?$('.modalBody'):null;
  if(target){
    let err=$('.inlineError',target);
    if(!err){err=document.createElement('div');err.className='inlineError';err.setAttribute('role','alert');target.append(err)}
    err.textContent=msg;err.scrollIntoView({block:'nearest'});
  }else if(s.page==='studio'&&$('#sourceError')){
    const err=$('#sourceError');err.textContent=msg;err.hidden=false;
  }else toast(msg,true);
}
function initialFocus(){
  s.point=s.a.plan[0]??-1;
  const target=s.a.tasks[s.point]||s.a.tasks[0];
  s.focus=target?.focus[0]??-1;
  s.group=s.a.words[s.focus]?.group??0;
}
// Older records saved only the dictionary entries used by the transcript.
// Enrich just the listening controls, without blocking playback or re-running ASR.
async function offerForms(a,raw){
  const keys=missingForms(a,raw.dict);
  if(!keys.length)return;
  try{
    const choices=await execute('dict',{text:keys.join(' ')});
    if(a!==s.a||!Object.keys(choices).length)return;
    extendForms(a,{...raw.dict,...choices});
    for(const el of $$('[data-options]')){
      const task=a.tasks.find(t=>t.review&&t.lo===+el.dataset.options);
      if(task?.forms.length>1)el.outerHTML=formPicker(task);
    }
  }catch{} // No dictionary available offline. Keep the original pair playable.
}
function switchForm(i,text){
  const k=s.a.tasks.findIndex(t=>t.review&&t.lo===i);
  if(k<0)return;
  const current=s.a.tasks[k];
  if(current.text===text&&s.tab!=='train')return;
  const next=selectForm(current,text);
  if(!next.forms.some(f=>f.text===text))return;
  s.a.tasks[k]=next;
  s.task=next;
  if(s.tab==='script'){
    $('#focusView').innerHTML=focusView(s);
    const link=$('.taskLink[data-index="'+k+'"] span:not(.badge)');
    if(link)link.textContent=text;
    showWaves(s);
  }else{
    tab(s.tab,false);
    if(s.tab==='pron'){
      const issue=$('[data-issue="'+k+'"]'),more=issue?.closest('.moreIssues');
      if(more)more.open=true;
      if(issue)issue.open=true;
    }
  }
  $('[data-act=form][data-index="'+i+'"][aria-pressed=true]')?.focus({preventScroll:true});
}
function refresh(){
  root.innerHTML=s.page==='studio'?home(s):s.page==='history'?archive(s):report(s);
  $$('nav button').forEach(b=>{
    const active=b.dataset.act===(s.page==='history'?'history':'home');
    b.classList.toggle('here',active);
    if(active)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');
  });
  document.title=(s.page==='studio'?'口语分析工作台':s.page==='history'?'练习记录':s.report.title)+' · EchoLab';
  if($('#seek'))showCursor(cursor);
  if(s.page==='report')syncSelection();
  showWaves(s);
}
async function route(hash=location.hash){
  const id=++serial;
  still();
  if(dialog.open)dismiss();
  s.rows=await history();
  if(id!==serial)return;
  const r=hash.match(/^#report\/([a-z0-9-]{1,90})(?:\/(today|script|flow|diff|pron|train))?$/);
  if(r){
    try{
      const entry=s.report?.id===r[1]?s.report:await openReport(r[1]);
      if(!entry)throw Error('这条记录不存在，可能已在其他标签页删除。');
      const c=entry===s.report&&s.clip?s.clip:await decode(entry.wav);
      if(id!==serial)return;
      c.name=entry.title;
      const changed=s.report?.id!==entry.id;
      if(changed)Object.assign(s,{focus:-1,group:0,task:entry.takes.at(-1)?.task||null,editRef:false});
      Object.assign(s,{page:'report',report:entry,clip:c,reference:entry.reference,a:analyze(entry.raw,entry.reference,entry.manual),tab:r[2]==='diff'&&!usesText(entry.kind)?'today':r[2]||'today',
        temporary:!!s.rows.find(row=>row.id===entry.id)?.temporary});
      if(changed)initialFocus();
      refreshGrade(s.rows.find(row=>row.id===entry.id),s.a).catch(()=>{});
    }catch(e){toast(e.message,true);s.page='history'}
  }else{
    const reset=s.report||s.page==='report';
    if(reset)Object.assign(s,{report:null,clip:null,a:null,task:null,reference:'',editRef:false,focus:-1,group:0});
    s.page=hash==='#history'?'history':'studio';
  }
  refresh();window.scrollTo(0,0);
  if(hash==='#doubao'&&!s.remote&&location.protocol==='https:')modal('连接豆包转写',speechSettings());
  if(s.page==='report')offerForms(s.a,s.report.raw);
}
function go(path){
  if(location.hash==='#'+path)return route();
  location.hash=path;
}
function syncSelection(){
  for(const q of ['.tablist .selected','.queue .pick.on']){
    const el=$(q);
    if(!el)continue;
    const bar=el.parentElement;
    if(bar.scrollWidth>bar.clientWidth)bar.scrollLeft+=el.getBoundingClientRect().left-bar.getBoundingClientRect().left-12;
    if(bar.scrollHeight>bar.clientHeight+12)bar.scrollTop+=el.getBoundingClientRect().top-bar.getBoundingClientRect().top-48;
  }
}
function tab(name,scroll=true){
  stop();
  s.tab=name;s.editRef=false;
  window.history.replaceState(null,'','#report/'+s.report.id+'/'+name);
  for(const el of $$('.tablist button')){
    const selected=el.dataset.tab===name;
    el.classList.toggle('selected',selected);
    el.setAttribute('aria-pressed',selected);

  }
  $('#pane').innerHTML=pane(s);
  syncSelection();
  showWaves(s);
  if(scroll&&($('.reportBody').getBoundingClientRect().top<0||innerHeight-$('.reportBody').getBoundingClientRect().top<320)){
    $('.reportBody').scrollIntoView({block:'start'});
  }
}
function dismiss(){
  recordSession++;
  mic?.stop();mic=null;micPending=false;
  if(job){upload?.abort();cancelJobs();serial++;job=false}
  close();
}
function checkText(v,allowEmpty=true){
  if(!v.trim()&&allowEmpty)return '';
  const n=tokens(v).length;
  if(!n||!/[a-zA-Z]/.test(v))throw Error('请使用英文文稿，或留空让系统自动转写。');
  if(n>2600||v.length>16000||/[a-zA-Z]{161}/.test(v))throw Error('文稿过长，请保留要练习的部分，最多 2600 词。');
  return v.trim();
}
async function loadClip(file,asTake){
  if(!file)return;
  const id=++serial;
  stop();cursor=0;
  if($('#sourceError'))$('#sourceError').hidden=true;
  const c=await decode(file,asTake?45:300);
  if(id!==serial)return;
  if(asTake)return evaluate(c,'take');
  s.clip=c;refresh();
}
function pick(asTake){
  filePurpose=asTake?'take':'studio';
  const el=$('#audio-file');el.value='';el.click();
}
async function record(asTake){
  if(mic||micPending||job)return;
  still();micPending=true;
  const id=++recordSession,limit=asTake?45:300;
  modal(asTake?'跟读录音':'录制英语口语',micView(asTake?activeTask().text:'准备好后，允许浏览器使用麦克风。',limit),'microDialog');
  const bars=$$('#micBars i');
  const levels=Array(bars.length).fill(0);
  let last=-1;
  try{
    const m=await startMic((time,energy)=>{
      if(id!==recordSession)return;
      if(time-last>.05){
        levels.push(Math.min(1,energy*7));levels.shift();
        bars.forEach((el,i)=>el.style.height=(5+levels[i]**.7*77)+'px');
        $('#recTime').textContent=stamp(time);last=time;
      }
      if(time>=limit-.08)mic?.stop();
    });
    if(id!==recordSession){m.stop();return}
    mic=m;micPending=false;
    $('#recStatus').textContent='正在录音 · 请自然说话';
    $('[data-act="finishMic"]').disabled=false;
    const blob=await m.finished;
    if(id!==recordSession)return;
    mic=null;close();
    const file=new File([blob],'口语录音 '+new Date().toLocaleTimeString('zh-CN',{hour12:false}),{type:blob.type});
    await loadClip(file,asTake);
  }catch(e){if(id===recordSession){micPending=false;mic=null;close();throw e}}
}
async function persist(){
  s.temporary=!(await save(s.report,s.a));
  if(s.temporary)toast('当前浏览器无法保存，请及时导出。',true);
}
function progress(d){
  if(!job||!$('#jobName'))return;
  const n=Math.round(d.fraction*100);
  $('#jobName').textContent=d.phase;$('#progressBar').style.width=n+'%';
  $('#progressNum').textContent=n+'%';$('#jobHint').textContent=d.detail||'请保持页面打开';
}
async function evaluate(c,purpose='new'){
  if(!c||job)return;
  const isTake=purpose==='take',retry=purpose==='retry';
  const t=isTake?activeTask():null;
  const reference=isTake?t.text:usesText(retry?s.report.kind:s.kind)?checkText(s.reference):'';
  const id=++serial;
  stop();cursor=0;job=true;
  modal(isTake?'分析本次跟读':'分析录音',progressView('准备音频',isTake?t.text:c.name),'working');
  try{
    upload=new AbortController();
    const cloud=s.cloud?await transcribeClip(s.remote,c,upload.signal,progress):null;
    if(id!==serial)return;
    const raw=await execute('analyze',{x:c.x,reference,cloud},progress);
    if(id!==serial)return;
    if(retry&&s.report.manual)Object.assign(raw.dict,await execute('dict',{text:s.report.manual}));
    const a=analyze(raw,reference,retry?s.report.manual:'');
    if(id!==serial)return;
    job=false;close();
    if(isTake){
      const score=practiceScore(a,t);
      const w=a.words[0];
      const flagged=a.pron.flags[0],cue=flagged?.cues[0];
      const advice=a.incomplete?'部分语音未能定位。请听本次录音，暂不评分。':a.quality.noisy||a.quality.clipped?'录音质量影响定位。换到安静处，贴近麦克风再试一次。':
        a.acousticError?'发音模型未加载，建议检查网络后重试。':
        score.hint?score.hint:
        score.score==null&&a.pron.checks.length?a.tasks.find(task=>task.review)?.hint||'这次请先对听。':
        score.score==null?a.diff?.edits?'识别文稿与目标有差异。先对听两段，避免把识别偏差当成发音错误。':'声音定位不够稳定。听一遍录音，确认完整收尾后再录。':
        score.gap?'“'+score.gap.label+'” 之间约停了 '+score.gap.len.toFixed(2)+' 秒。对听色带前后，跟着示范连读一次。':
        cue?(a.words.length>1?'“'+flagged.word+'” 的'+cueText(cue):cueText(cue)):
        score.score>=90?'可比声音与目标接近。把这一段放回整句话，用自然语速再读。':'对听示范和刚才的录音，选一处差别再跟读。';
      const take={id:uuid(),task:t,spoken:a.transcript,time:Date.now(),wav:c.wav,...score,
        feedback:advice,compare:t.type==='word'&&a.words.length===1&&(w.target||w.word===t.text)?{phones:w.phones}:null};
      s.report.takes.push(take);
      await persist();
      tab('train',false);
      $('.takeResult')?.scrollIntoView({block:'nearest'});
    }else{
      if(retry&&!cloud&&s.report.raw.review==='done'&&!s.report.raw.acousticError&&
         (raw.review!=='done'||raw.acousticError)){
        throw Error('新版复核未完成，已保留原来的分析。');
      }
      s.report=retry?{...s.report,raw,initialWords:s.report.initialWords||s.report.raw.firstWords||s.report.raw.rawWords}:{id:uuid(),title:c.name||'英语录音',time:Date.now(),raw,reference,manual:'',wav:c.wav,takes:[]};
      if(!retry)s.report.kind=s.kind;
      s.a=a;initialFocus();s.task=null;s.tab=retry?'script':'today';s.editRef=false;
      await persist();
      if(id!==serial)return;
      if(retry&&s.report.manual)toast('已更新自动转写，手动校对稿保留。可在“校对”里恢复自动转写。');
      await go('report/'+s.report.id+'/'+s.tab);
    }
  }catch(e){
    if(id===serial){job=false;close();throw e}
  }
}
async function updateWords(ref,manual){
  stop();
  const id=++serial;
  const r=s.report;
  const reference=checkText(ref),edit=manual?checkText(manual,false):'';
  const before=r.raw;
  if(!before.acousticError){
    const dict=await execute('dict',{text:reference+' '+edit});
    if(id!==serial)return;
    Object.assign(before.dict,dict);
  }
  const a=analyze(before,reference,edit);
  s.a=a;s.reference=reference;initialFocus();s.task=null;s.editRef=false;
  Object.assign(r,{manual:edit,reference});
  await persist();close();refresh();
  offerForms(a,before);
  toast('已更新，原始录音和初始转写均已保留');
}
function activeTask(){return s.task||taskList(s)[0]}
function selectTask(t){
  if(!t)return;
  s.task=t;s.loop=false;tab('train');
}

function showCursor(t){
  cursor=t;
  if(!s.clip)return;
  const pos=$('#seek');if(!pos)return;
  pos.value=t;
  $('.track').style.setProperty('--pos',Math.max(0,Math.min(100,t/s.clip.duration*100))+'%');
  $('#now').textContent=stamp(t);
  const prev=$('.spoken .sounding');
  const w=s.a?.words.find(v=>v.start<=t&&v.end>=t);
  if(prev&&String(w?.index)===prev.dataset.word)return;
  prev?.classList.remove('sounding');
  if(w)$('[data-word="'+w.index+'"]')?.classList.add('sounding');
}
function playStatus(msg){
  let line=$('#listenStatus');
  if(!line){
    line=document.createElement('div');line.id='listenStatus';
    line.innerHTML=icon('AudioLines',18)+'<span role="status"></span>'+button('stop','停止','Square','flat');
    document.body.append(line);
  }
  $('span',line).textContent=msg;
}
window.addEventListener('studiostop',()=>{
  $('#listenStatus')?.remove();
  if(activityBtn){
    activityBtn.classList.remove('isPlaying');
    if(activityBtn.dataset.old)activityBtn.innerHTML=activityBtn.dataset.old;
    activityBtn.removeAttribute('aria-pressed');activityBtn=null;
  }
  $('.spoken .sounding')?.classList.remove('sounding');
  $$('.lane.listening').forEach(v=>v.classList.remove('listening'));
});
const demo=text=>({text,voice:s.voice,label:'示范朗读'});
const clipAudio=(start,end)=>({blob:snippet(s.clip.x,start,end),offset:start,origin:true,label:'我的录音'});
const compareItems=(x,y)=>[y,x,y];
async function play(el,list,loop=false){
  const key=el.dataset.act+'-'+(el.dataset.index||el.dataset.id||'')+'-'+(el.dataset.kind||'');
  if(playing()===key){stop();return}
  stop();
  const box=el.closest('.soundPair');
  const swap=el.dataset.act!=='word'&&!el.classList.contains('lane');
  if(swap)el.dataset.old=el.innerHTML;
  const promise=playQueue(key,list,{
    onPart:item=>{if(!item.main)playStatus(item.label+(loop?' · 循环':''))},
    onTick:(item,t)=>{waveTick(box,item,t);if(item.main||item.origin)showCursor(t);if(item.text&&$('#listenStatus span')?.textContent.includes('%'))playStatus(item.label)},
    onProgress:p=>playStatus(p.phase+' '+Math.round(p.fraction*100)+'%'+(p.detail?' · '+p.detail:'')+' '),
    loop
  });
  activityBtn=el;
  el.setAttribute('aria-pressed','true');el.classList.add('isPlaying');
  if(swap)el.innerHTML=icon('Pause',17)+(el.classList.contains('only')?'':'停止');
  await promise;
  if(list[0]?.main)showCursor(0);
}
function mainAudio(el){
  if(playing().startsWith('play-')){stop();return}
  return play(el,[{blob:s.clip.wav,main:true,skip:cursor>=s.clip.duration-.04?0:cursor}]);
}
async function audioAction(el,act,i,kind){
  if(kind==='lane'){
    const box=el.closest('.soundPair');
    const [reference,original]=pairItems(box,s);
    const list=act==='ab'?compareItems(original,reference):[act==='demo'?reference:original];
    return play(el,list,s.tab==='train'&&s.loop);
  }
  if(act==='play')return mainAudio(el);
  if(act==='preview')return play(el,[demo('A little practice every day makes speaking feel more natural.')]);
  if(act==='demoAll'||act==='demoRef')return play(el,[demo(act==='demoAll'?s.a.transcript:s.reference)]);
  const phrasePlay=act==='mine'&&kind==='phrase';
  if(act==='word'||act==='phraseFocus'||phrasePlay){
    const w=s.a.words[i];
    s.focus=act==='word'?i:-1;
    if(w)s.group=w.group;
    $$('.sentence').forEach(v=>v.classList.toggle('focus',+v.dataset.group===s.group));
    $$('[data-word]').forEach(v=>v.classList.toggle('chosen',+v.dataset.word===s.focus));
    $('#focusView').innerHTML=focusView(s);
    showWaves(s);
    if(innerWidth<=820&&!phrasePlay)$('#focusView').scrollIntoView({block:'nearest'});
    if(act==='phraseFocus')return;
    const g=s.a.groups[w.group];
    if(phrasePlay)return play(el,[clipAudio(g.start,g.end)]);
    if(w.inserted&&g.lo===g.hi)return;
    if(w.short||w.inserted||w.end-w.start<.085)return play(el,[clipAudio(g.start,g.end)]);
    return play(el,[clipAudio(w.start,w.end)]);
  }
  if(act==='hearNext'){
    const task=s.a.tasks.find(t=>t.review&&t.lo===i);
    if(task?.follow)return play(el,compareItems(clipAudio(task.start,s.a.words[i+1].end),demo(task.text+' '+task.follow)));
    return;
  }
  if(act==='hearBoth'){
    const list=s.a.pron.checks.map((w,k)=>({...clipAudio(w.start,w.end),label:'第 '+(k+1)+' 次原声 · '+stamp(w.start)}));
    return play(el,list);
  }
  if(act==='hearPhrase'){
    const g=s.a.groups[s.a.words[i].group];
    const selected=s.a.tasks.find(t=>t.review&&t.lo===i);
    const text=selected?s.a.words.slice(g.lo,g.hi+1).map(w=>w.index===i?selected.text:w.word).join(' '):g.text;
    return play(el,compareItems(clipAudio(g.start,g.end),demo(text)));
  }
  if(act==='takePlay'){
    const r=s.report.takes.find(v=>v.id===el.dataset.id);
    return play(el,[{blob:r.wav,label:'我的跟读'}]);
  }
  if(act==='origTask'){
    const t=activeTask();
    return play(el,[clipAudio(t.start,t.end)],s.loop);
  }
  if(act==='compareLast'){
    const t=activeTask(),takes=s.report.takes.filter(r=>r.task.key===t.key&&r.task.text===t.text);
    return play(el,[{blob:takes.at(-2).wav,label:'上次跟读'},{blob:takes.at(-1).wav,label:'本次跟读'}],s.loop);
  }
}

function confirmRemove(id,take){
  stop();
  const r=s.rows.find(row=>row.id===id);
  modal(take?'删除本次跟读？':'删除分析记录？','<p>'+(take?'这一遍的录音和分数将一起删除。':'将删除“'+esc(r?.title)+'”的录音、文稿和全部跟读记录。')+'删除后无法恢复。</p><div class="actions">'+button('close','取消','','sub')+button(take?'deleteTake':'delete','确认删除','Trash2','danger','data-id="'+esc(id)+'"')+'</div>');
}
const audioActions=new Set(['preview','play','demoAll','demoRef','demo','mine','ab','hearPhrase','hearNext','hearBoth','origTask','takePlay','compareLast','word','phraseFocus']);
async function act(el){
  const {act:name,index,kind,id}=el.dataset;
  const i=Number(index);
  if(audioActions.has(name))return audioAction(el,name,i,kind);
  if(name==='tail')return play(el,[clipAudio(Math.max(0,s.report.raw.tailFrom-.35),s.clip.duration)]);
  if(!['finishMic','close','cancel','choose','txt','takeFile'].includes(name))stop();
  switch(name){
    case 'home':return go('studio');
    case 'history':return go('history');
    case 'open':return go('report/'+id+'/today');
    case 'switchAsr':
      if(!s.remote)return modal('连接豆包转写',speechSettings());
      s.cloud=!s.cloud;return refresh();
    case 'connect':{
      let remote;
      try{remote=connection(speechOrigin,$('#access').value.trim())}
      catch{throw Error('请输入完整的工作台访问码，至少 24 位。')}
      el.disabled=true;
      try{
        const check=await speechRequest(remote,'ready',AbortSignal.timeout(20000));
        if(!el.isConnected||!dialog.open)return;
        if(check.provider!=='doubao')throw Error('无法确认豆包服务。');
        s.remote=remote;s.cloud=true;close();refresh();
      }finally{el.disabled=false}
      return;
    }
    case 'point':s.point=i;tab('today',false);$('[data-act=point][data-index="'+i+'"]')?.focus({preventScroll:true});return;
    case 'backToPhrase':return selectTask(exercise(s.a,'phrase',i));
    case 'remove':return confirmRemove(id,false);
    case 'removeTake':return confirmRemove(id,true);
    case 'delete':await remove(id);close();await route();return toast('已删除分析记录');
    case 'deleteTake':
      s.report.takes=s.report.takes.filter(r=>r.id!==id);await persist();close();tab('train',false);return;
    case 'guide':return modal('评分说明',guide());
    case 'privacy':return modal('数据与隐私',privacy());
    case 'about':return modal('模型与许可',licenses());
    case 'clearCache':
      if(!window.caches)throw Error('此浏览器未提供缓存访问权限。');
      await caches.delete('echolab-models-v1');cancelJobs();close();return toast('已清除模型缓存');
    case 'close':case 'cancel':return dismiss();
    case 'choose':return pick(false);
    case 'takeFile':return pick(true);
    case 'record':return record(false);
    case 'retake':return record(true);
    case 'finishMic':return mic?.stop();
    case 'clear':s.clip=null;cursor=0;refresh();return;
    case 'txt':textTarget=el.dataset.input;$('#text-file').value='';$('#text-file').click();return;
    case 'analyze':return evaluate(s.clip);
    case 'retryModel':
      if(!s.cloud)return evaluate(s.clip,'retry');
      return modal('用豆包重新转写？','<p>将当前录音发送至豆包，重新生成自动文稿。保留初次转写、手动校对和跟读记录。</p><div class="actions">'+button('close','取消','','sub')+button('retryCloud','发送并转写','','primary')+'</div>');
    case 'retryCloud':close();return evaluate(s.clip,'retry');
    case 'tab':return tab(el.dataset.tab);
    case 'form':return switchForm(i,el.dataset.form);
    case 'practice':return selectTask(exercise(s.a,kind,i));
    case 'task':return selectTask(taskList(s)[i]);
    case 'reloadWave':return showWaves(s);
    case 'editWord':
      modal('校对单词',editDialog(s,i));$('#correctedWord').select();return;
    case 'chooseForm':$('#correctedWord').value=el.dataset.form;return;
    case 'saveWord':{
      const word=checkText($('#correctedWord').value,false);
      const ws=s.a.words;
      const updated=ws.map((w,k)=>(k===i?word.replace(/[.,!?:;…]+$/,''):w.display)+w.mark).join(' ');
      if(word===ws[i].display)return close();
      return updateWords(s.reference,updated);
    }
    case 'useInitial':
      $('#edited').value=(s.report.initialWords||s.report.raw.firstWords).map(w=>w.word).join(' ');
      return;
    case 'editText':return modal('文稿校对',editDialog(s));
    case 'saveEdit':return updateWords(s.reference,checkText($('#edited').value,false));
    case 'revert':return updateWords(s.reference,'');
    case 'editRef':case 'cancelRef':s.editRef=name==='editRef';$('#pane').innerHTML=pane(s);showWaves(s);return;
    case 'saveRef':return updateWords(checkText($('#refUpdate').value,false),s.report.manual);
    case 'removeRef':return updateWords('',s.report.manual);
    case 'copyText':
      try{await navigator.clipboard.writeText(s.a.transcript);return toast('文稿已复制')}
      catch{modal('复制文稿','<textarea rows="7" readonly id="copyText">'+esc(s.a.transcript)+'</textarea>');$('#copyText').select();return}
    case 'export':return modal('导出录音与报告',exportOptions());
    case 'exportFile':close();return exportFile(el.dataset.type,s);
    case 'stop':return;
  }
}
document.addEventListener('toggle',e=>{
  if(e.target.matches('details.issue')&&!e.target.open&&e.target.contains(activityBtn))stop();
},true);
document.addEventListener('click',e=>{
  const el=e.target.closest('[data-act]');
  if(el){e.preventDefault();act(el).catch(feedback)}
  else if(e.target.closest('.drop'))pick(false);
});
dialog.addEventListener('cancel',e=>{e.preventDefault();dismiss()});
dialog.addEventListener('keydown',e=>{
  if(e.key==='Enter'&&e.target.id==='access'&&!e.isComposing){
    e.preventDefault();$('[data-act=connect]',dialog)?.click();
  }
});
dialog.addEventListener('close',()=>{if(!dialog.open&&$('#access'))$('#access').value=''});
document.addEventListener('input',e=>{
  const el=e.target;
  if(el.id==='reference')s.reference=el.value;
  if(el.id==='seek'){
    if(playing()&&!playing().startsWith('play-'))stop();
    const t=+el.value;jump(t);showCursor(t);
  }
  if(el.id==='search'){
    const q=el.value.trim().toLowerCase();
    $('#histories').innerHTML=historyList(s.rows.filter(r=>(r.title+' '+r.snippet).toLowerCase().includes(q)),!q);
  }
});
async function change(el){
  if(el.id==='taskKind'){s.kind=el.value;$('#refField').innerHTML=referenceField(s)}
  if(el.id==='voice'){stop();s.voice=el.value;showWaves(s)}
  if(el.id==='rate'){s.rate=+el.value;changeRate(s.rate)}
  if(el.id==='loop'){s.loop=el.checked;if(!s.loop)stop()}
  if(el.id==='audio-file')return loadClip(el.files[0],filePurpose==='take');
  if(el.id==='text-file'&&el.files[0]){
    const f=el.files[0];
    if(f.size>100000)throw Error('原文文件过大，请截取对应部分。');
    const value=checkText(await f.text(),false);
    $('#'+textTarget).value=value;
    if(textTarget==='reference')s.reference=value;
  }
}
document.addEventListener('change',e=>change(e.target).catch(feedback));
for(const event of ['dragenter','dragover','dragleave','drop']){
  window.addEventListener(event,e=>{
    if(!e.dataTransfer?.types.includes('Files'))return;
    e.preventDefault();
    const zone=$('#drop');
    if(!zone||dialog.open)return;
    zone.classList.toggle('drag',event==='dragover'||event==='dragenter');
    if(event==='drop'){
      if(e.dataTransfer.files.length!==1){feedback(Error('每次请选择一个音频文件。'));return}
      loadClip(e.dataTransfer.files[0],false).catch(feedback);
    }
  });
}
window.addEventListener('hashchange',()=>route().catch(feedback));
window.addEventListener('pagehide',()=>{recordSession++;mic?.stop();upload?.abort();stop();cancelJobs()});
route().catch(feedback);
