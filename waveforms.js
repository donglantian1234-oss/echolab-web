import {esc,icon,button,wave,$,$$} from './ui.js';
import {snippet,demoAudio} from './media.js';
import {clamp,wavePeaks} from './signal.js';

let nextId=0;
const cache=new WeakMap();
let observer;

// Two independent clocks. The widths show real duration on a common scale;
// the amplitude envelope of each recording is normalized for display only.
export function wavePair(t,controls='',options={}){
  const uid='pair-'+(++nextId);
  const data=' data-id="'+uid+'" data-kind="lane"';
  const attrs=' data-text="'+esc(t.text)+'" data-start="'+t.start+'" data-end="'+t.end+'"'+
    (t.gap?' data-a="'+t.gap.a+'" data-b="'+t.gap.b+'"':'')+
    (options.take?' data-take="'+esc(options.take)+'"':'');
  const row=(act,label)=>'<button type="button" class="lane '+act+'" data-act="'+act+'"'+data+' aria-label="播放'+label+'">'+
    '<span class="laneName"><span class="soundIcon">'+icon('Play',14)+icon('Pause',14)+'</span>'+label+'</span>'+
    '<span class="laneTrack"><span class="envelope"></span><span class="needle"></span></span>'+
    '<small class="laneTime">—</small></button>';
  return '<div class="soundPair"'+attrs+'><div class="laneGroup">'+row('demo','示范')+row('mine',options.take?'本次跟读':'我的录音')+
    '</div><div class="waveStatus" role="status">准备对听波形…</div>'+
    '<div class="pairFooter">'+button('ab','连续对听','Headphones','sub',data+' title="示范、我的录音、示范，均按原速播放"')+controls+'</div></div>';
}

export async function samples(blob){
  const bytes=await blob.arrayBuffer(),data=new DataView(bytes);
  // All clips originate in toWav: signed 16-bit mono, 16 kHz or 24 kHz.
  if(data.byteLength<46||data.getUint16(20,true)!==1||data.getUint16(22,true)!==1||
    data.getUint16(34,true)!==16||data.getUint32(36,true)!==0x61746164)throw Error('无法读取该片段');
  const rate=data.getUint32(24,true);
  const x=Float32Array.from(new Int16Array(bytes,44),s=>s/32768);
  return {x,duration:x.length/rate};
}

export function pairItems(box,s){
  const {start,end,text,take}=box.dataset;
  const mine=take?s.report.takes.find(r=>r.id===take)?.wav:null;
  const original=mine?{blob:mine,label:'本次跟读'}:{
    blob:snippet(s.clip.x,+start,+end),offset:+start,origin:true,label:'我的录音'};
  return [{text,voice:s.voice,label:'示范朗读'},original];
}

function draw(box,source,model){
  const scale=Math.max(source?.duration||0,model?.duration||0,.001);
  box.dataset.scale=scale;
  for(const [name,v] of [['mine',source],['demo',model]]){
    const lane=$('.'+name,box);
    if(!v)continue;
    const fraction=v.duration/scale;
    const env=$('.envelope',lane);
    env.style.width=fraction*100+'%';
    env.innerHTML=wave(wavePeaks(v.x,Math.max(10,Math.round(fraction*190))),54);
    $('.laneTime',lane).textContent=v.duration.toFixed(2)+' s';
    if(name==='mine'&&box.dataset.a&&!box.dataset.take){
      const a=clamp((+box.dataset.a-box.dataset.start)/v.duration,0,1);
      const b=clamp((+box.dataset.b-box.dataset.start)/v.duration,a,1);
      const marker=document.createElement('span');
      marker.className='quietZone';marker.title='录音中的低能量间隔';
      marker.style.left=100*a+'%';marker.style.width=100*(b-a)+'%';
      env.append(marker);
    }
  }
}

async function populate(box,s){
  if(!box.isConnected||!box.getClientRects().length)return;
  const voice=s.voice;
  const previous=cache.get(box);
  if(previous?.voice===voice)return;
  const token={voice};
  cache.set(box,token);
  const live=()=>box.isConnected&&cache.get(box)===token;
  const status=$('.waveStatus',box);
  status.textContent='准备常速示范…';
  box.dataset.ready='loading';
  $('.demo .envelope',box).replaceChildren();
  $('.demo .laneTime',box).textContent='—';
  try{
    const [demo,mine]=pairItems(box,s);
    const original=await samples(mine.blob);
    if(!live())return;
    draw(box,original,null);
    const blob=await demoAudio(demo.text,voice,p=>{
      if(live())status.textContent=p.phase+' '+Math.round(100*p.fraction)+'%';
    });
    const model=await samples(blob);
    if(!live())return;
    draw(box,original,model);
    box.dataset.ready='yes';
    status.textContent=box.dataset.a?'色带标出我的停顿位置 · 同一时间刻度':'同一时间刻度 · 音量已分别归一化';
  }catch(e){
    if(!live())return;
    cache.delete(box);
    box.dataset.ready='error';
    status.innerHTML='示范波形暂未生成 '+button('reloadWave','重试','RefreshCw','flat');
  }
}

export function showWaves(s){
  observer?.disconnect();
  if(s.page!=='report')return;
  const boxes=$$('.soundPair');
  if(!('IntersectionObserver' in window)){
    for(const box of boxes)populate(box,s);
    return;
  }
  observer=new IntersectionObserver(entries=>{
    for(const entry of entries){
      if(entry.isIntersecting&&entry.target.isConnected)populate(entry.target,s);
    }
  },{rootMargin:'140px 0px'});
  for(const box of boxes)observer.observe(box);
}

export function waveTick(box,item,t){
  if(!box?.isConnected||!box.dataset.scale)return;
  const lane=$(item.text?'.lane.demo':'.lane.mine',box);
  const active=$('.lane.listening',box);
  if(active!==lane){
    active?.classList.remove('listening');
    lane.classList.add('listening');
  }
  lane.style.setProperty('--play',100*clamp((t-(item.offset||0))/box.dataset.scale,0,1)+'%');
}
