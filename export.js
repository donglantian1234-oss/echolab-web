import {date,val,download,textBlob,stamp,timeLine} from './ui.js';
import {cueText,ipa} from './acoustics.js';
const subTime=n=>{
  const t=Math.round(n*1000);
  return '00:'+stamp(t/1000)+','+String(t%1000).padStart(3,'0');
};
export function subtitles(a){
  return a.groups.filter(g=>g.end>g.start).map((g,i)=>[
    i+1,subTime(g.start)+' --> '+subTime(g.end),a.words.slice(g.lo,g.hi+1).map(w=>w.display+w.mark).join(' ')
  ].join('\r\n')).join('\r\n\r\n')+'\r\n';
}
export function fullText(r,a){
  const f=a.flow,p=a.pron,d=a.diff,q=a.quality;
  const out=['EchoLab 口语分析',r.title,date(r.time)+' · '+q.duration.toFixed(1)+' 秒',
    '参照 PTE 公开量表的练习估分，未作官方或教师校准。','','分析概览',
    '发音 '+val(p.grade,'/5','证据不足')+'　流利度 '+val(f.grade,'/5','证据不足')+'　原文准确度 '+val(d?.accuracy,'%','无参考原文'),
    '录音检查　'+[q.cleaned?'已轻度降噪':'保持原始语音',q.clipped?'削波':'',q.noisy?'背景声较强':'',a.acousticError?'发音模型未加载':''].filter(Boolean).join(' · '),
    '',a.manual?'校对文稿':'自动文稿',a.transcript];
  if(a.manual)out.push('','最初识别',r.raw.rawWords.map(w=>w.word).join(' '));
  if(d){
    out.push('','参考原文',r.reference,'匹配 '+d.counts.same+' / '+d.total+'，替换 '+d.counts.changed+'，未匹配 '+d.counts.lost+'，多读 '+d.counts.added,'初始转写匹配度 '+a.originalDiff.accuracy+'%');
    for(const v of d.rows.filter(row=>row.kind!=='same'))out.push('原文　'+(v.want||'—')+'　转写　'+(v.read||'—'));
  }
  out.push('','发音细节','可比词 '+p.available+' / '+p.eligible+'。横线表示读音证据不足。词分用于跟读参考。');
  for(const w of a.words.filter(w=>!w.short)){
    out.push(timeLine(w.start,w.end)+'　'+w.word+(w.target?'　参考词 '+w.target:'')+'　'+val(w.score,'/100','—')+'　'+w.reason,
      '词典　'+w.phones.map(t=>t.symbol).join(' ')+'　录音　'+w.phones.map(t=>t.event?.c>=.37?ipa(t.event.p):'–').join(' '),
      ...w.cues.map(cueText));
  }
  out.push('','节奏与流利度','整体语速 '+f.rate+' 词/分钟，扣除较长间隔后 '+f.activeRate+' 词/分钟，平均连续 '+f.perRun+' 词。',
    '较长间隔 '+f.breaks.length+' 处，共 '+f.silence.toFixed(2)+' 秒。相邻重复 '+f.reps.length+' 处，转写中填充音 '+f.fillers.length+' 处。');
  for(const g of f.breaks){
    const pair=f.visible.find(p=>p.gap===g);
    out.push(timeLine(g.a,g.b)+'　'+g.len+' 秒　'+(pair?pair.label+' · '+pair.tag:'词界不确定'));
  }
  for(const rep of f.reps)out.push('可能重复　'+rep.phrase+'　'+stamp(a.words[rep.index].start));
  for(const w of f.fillers)out.push('填充音　'+w.word+'　'+stamp(w.start));
  out.push('','短语与练习');
  for(const g of a.groups)out.push(timeLine(g.start,g.end)+'　'+g.text+'　'+val(g.score,'/100','—')+'　'+(g.tone?.trend||''));
  for(const t of a.tasks)out.push(t.text+'　'+t.action);
  if(r.takes.length)out.push('','跟读历史',...r.takes.map(v=>date(v.time)+'　'+v.task.text+'　'+val(v.score,'/100','—')+'　'+v.feedback));
  return out.join('\r\n');
}
export function exportFile(type,s){
  const r=s.report,a=s.a,base=r.title.replace(/\.[a-z\d]{2,5}$/i,'')+' - ';
  switch(type){
    case 'wav':return download(base+'录音.wav',r.wav);
    case 'srt':return download(base+'字幕.srt',new Blob([subtitles(a)],{type:'text/plain;charset=utf-8'}));
    case 'transcript':return download(base+'文稿.txt',textBlob(a.transcript));
    case 'analysis':return download(base+'分析.txt',textBlob(fullText(r,a)));
    case 'print':{
      const text=document.createElement('pre');
      text.id='printView';text.textContent=fullText(r,a);
      document.body.append(text);
      window.addEventListener('afterprint',()=>text.remove(),{once:true});
      window.print();
    }
  }
}
