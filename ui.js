export const $=(q,el=document)=>el.querySelector(q);
export const $$=(q,el=document)=>[...el.querySelectorAll(q)];
export const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const icon=(name,size=18)=>'<svg class="ico" width="'+size+'" height="'+size+'" aria-hidden="true" focusable="false"><use href="./icons.svg#'+name+'"/></svg>';
export const button=(act,label,ic='',cls='',args='')=>'<button type="button" data-act="'+act+'" class="btn '+cls+'" '+args+'>'+(ic?icon(ic):'')+label+'</button>';
export const only=(act,label,ic,args='',cls='')=>button(act,'',ic,'only '+cls,'aria-label="'+label+'" title="'+label+'" '+args);
export const val=(n,suffix='',na='—')=>n==null?na:n+suffix;
export const stamp=(t=0)=>Math.floor(t/60).toString().padStart(2,'0')+':'+Math.floor(t%60).toString().padStart(2,'0');
export const timeLine=(a,b)=>a.toFixed(2)+' – '+b.toFixed(2)+' 秒';
export const duration=s=>s<60?s.toFixed(1)+' 秒':Math.floor(s/60)+' 分 '+Math.floor(s%60)+' 秒';
export const date=t=>new Intl.DateTimeFormat('zh-CN',{month:'2-digit',day:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}).format(t);
export function steps(index){
  return '<ol class="steps" aria-label="分析进度">'+['导入音频','查看分析','跟读练习'].map((s,i)=>
    '<li class="'+(index===i?'current':index>i?'done':'')+'" '+(index===i?'aria-current="step"':'')+'><b>'+(index>i?icon('Check',14):i+1)+'</b>'+s+'</li>').join('')+'</ol>';
}
export function voicePicker(voice){
  return '<div class="voice"><label class="select">'+icon('Volume2')+'<select aria-label="示范声音" id="voice"><option value="bella" '+(voice==='bella'?'selected':'')+'>Bella · 美式女声</option><option value="jasper" '+(voice==='jasper'?'selected':'')+'>Jasper · 美式男声</option></select>'+icon('ChevronDown',15)+'</label>'+
    button('preview','试听','Play','sub')+'</div>';
}
export function scriptBox(value='',id='reference'){
  return '<div class="field"><div class="between"><label for="'+id+'">参考原文 <span class="muted">选填</span></label>'+button('txt','导入 TXT','FileUp','flat','data-input="'+id+'"')+'</div>'+
    '<textarea id="'+id+'" maxlength="16000" spellcheck="false" autocorrect="off" autocapitalize="none" placeholder="粘贴要朗读的英文原文">'+esc(value)+'</textarea>'+
    '<p class="hint">有原文可核对漏读、替换和多读。自由发言可留空。</p></div>';
}
export function wave(peaks,position=0,height=60){
  const n=peaks.length;
  const shape=peaks.map((v,i)=>{
    const l=Math.max(2,Math.round(v*(height-5)));
    return 'M'+(i*4+2)+' '+(height-l)/2+'v'+l;
  }).join('');
  return '<svg class="wav" aria-hidden="true" preserveAspectRatio="none" viewBox="0 0 '+4*n+' '+height+'"><path d="'+shape+'" fill="none" stroke-width="2.4" stroke="currentColor" stroke-linecap="round"/></svg>';
}
export function player(peaks,total,rate=1){
  const shape=wave(peaks);
  return '<div class="player">'+only('play','播放原录音','Play','','round primary')+'<div class="timeline">'+
  '<div class="track">'+shape+'<div class="wavePlayed">'+shape+'</div><input aria-label="播放位置" id="seek" type="range" min="0" max="'+total+'" value="0" step="0.01"></div>'+
  '<div class="playtime"><span id="now">00:00</span> / '+stamp(Math.ceil(total))+'</div></div>'+
  '<label class="select speed" title="仅调整整段原录音"><select aria-label="原录音播放速度" id="rate">'+[.65,.8,1,1.2,1.5].map(n=>'<option value="'+n+'" '+(rate===n?'selected':'')+'>'+n+'×</option>').join('')+'</select>'+icon('ChevronDown',14)+'</label></div>';
}
let timer;
export function toast(message,error=false){
  const t=$('#live');
  t.hidden=false;t.classList.toggle('error',error);t.textContent=message;
  clearTimeout(timer);timer=setTimeout(()=>t.hidden=true,error?6500:3500);
}
export function modal(title,html,kind=''){
  const d=$('#modal');
  d.className=kind;
  d.innerHTML='<div class="modalTop"><h2 id="dialog-title">'+esc(title)+'</h2>'+only('close','关闭','X','','flat')+'</div><div class="modalBody">'+html+'</div>';
  if(!d.open)d.showModal();
  d.scrollTop=0;
  return d;
}
export const close=()=>$('#modal').close();
export function download(name,blob){
  const a=document.createElement('a');
  a.href=URL.createObjectURL(blob);a.download=name.replace(/[\\/:*?"<>|]/g,'-');a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),15000);
}
export const textBlob=text=>new Blob(['\ufeff'+text],{type:'text/plain;charset=utf-8'});
