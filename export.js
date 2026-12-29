import {date,val,download,textBlob,stamp,timeLine} from './ui.js';
import {cueText} from './acoustics.js';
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
  if(a.manual)out.push('','自动转写',r.raw.rawWords.map(w=>w.word).join(' '));
  if(d){
    out.push('','参考原文',r.reference,'匹配 '+d.counts.same+' / '+d.total+'，替换 '+d.counts.changed+'，未匹配 '+d.counts.lost+'，多读 '+d.counts.added,'自动转写匹配度 '+a.originalDiff.accuracy+'%');
    for(const v of d.rows.filter(row=>row.kind!=='same'))out.push('原文　'+(v.want||'—')+'　转写　'+(v.read||'—'));
  }
  for(const [category,label] of [['pron','发音细节'],['flow','节奏与流利度']]){
    const issues=a.tasks.filter(t=>t.category===category);
    out.push('',label);
    if(category==='pron')out.push('可评分 '+p.available+' / '+p.eligible+' 个实词'+
      (p.checks.length?'，'+p.checks.length+' 处待核对，不计分。':''));
    if(!issues.length)out.push((category==='pron'?p:f).grade==null?'判断依据不足。':'未发现需要单独练习的位置。');
    for(const t of issues){
      const w=a.words[t.lo];
      out.push(timeLine(t.start,t.end)+'　'+t.tag+'　'+t.text);
      if(t.review)out.push(t.hint,...(t.forms.length>1?['转写 “'+w.word+'”　可对听 '+t.forms.map(f=>f.text+' /'+f.tail+'/').join('、')]:[]));
      else if(category==='pron')out.push(...w.cues.map(cueText));
      else if(t.gap)out.push(t.label+' 之间约 '+t.gap.len.toFixed(2)+' 秒间隔');
      else out.push('对听 “'+t.label+'” 附近。');
      out.push(t.action);
    }
  }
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
