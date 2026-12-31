// DSP functions share the 16 kHz mono timeline. Times are in seconds, frame steps 10 ms.
export const RATE=16000;
export const clamp=(x,a,b)=>Math.max(a,Math.min(x,b));
export const avg=a=>a.length?a.reduce((s,n)=>s+n,0)/a.length:0;
export const pct=(a,q)=>a.length?[...a].sort((x,y)=>x-y)[Math.floor((a.length-1)*q)]:0;
export const maxBy=(a,fn)=>a.reduce((best,v)=>!best||fn(v)>fn(best)?v:best,null);
const db=x=>20*Math.log10(Math.max(1e-8,x));
const cos=Float64Array.from({length:256},(_,k)=>Math.cos(-Math.PI*k/256));
const sin=Float64Array.from({length:256},(_,k)=>Math.sin(-Math.PI*k/256));
const win=Float32Array.from({length:400},(_,i)=>(.5-.5*Math.cos(2*Math.PI*i/399))**.85);
const reverse=Int16Array.from({length:512},(_,i)=>parseInt(i.toString(2).padStart(9,'0').split('').reverse().join(''),2));
function fft(a,b,inverse=false){
  for(let i=0;i<512;i++){
    const j=reverse[i];
    if(j>i){const x=a[j],y=b[j];a[j]=a[i];b[j]=b[i];a[i]=x;b[i]=y}
  }
  for(let size=2;size<=512;size*=2){
    const half=size/2,step=512/size;
    for(let p=0;p<512;p+=size){
      for(let j=p,t=0;j<p+half;j++,t+=step){
        const k=j+half,c=cos[t],s=inverse?-sin[t]:sin[t];
        const x=a[k]*c-b[k]*s,y=b[k]*c+a[k]*s;
        a[k]=a[j]-x;b[k]=b[j]-y;a[j]+=x;b[j]+=y;
      }
    }
  }
}
const mel=f=>1127*Math.log(1+f/700);
const lo=mel(20),step=(mel(7600)-lo)/81;
const bins=Array.from({length:80},(_,m)=>{
  const weights=[];
  for(let j=1;j<256;j++){
    const weight=1-Math.abs((mel(RATE*j/512)-lo)/step-(m+1));
    if(weight>0)weights.push([j,weight]);
  }
  return weights;
});
// Kaldi-compatible, no dither, snip_edges=false, DC removal, pre-emphasis and Povey window.
export function fbank(data){
  const n=Math.floor((data.length+80)/160),res=new Float32Array(80*n);
  const a=new Float64Array(512),b=new Float64Array(512);
  for(let i=0;i<n;i++){
    const offset=i*160-120;
    a.fill(0);b.fill(0);
    let mean=0;
    for(let j=0;j<400;j++){
      const k=offset+j;
      mean+=a[j]=data[k<0?-k-1:k>=data.length?2*data.length-1-k:k]||0;
    }
    mean/=400;
    for(let j=399;j>=0;j--)a[j]=((a[j]-mean)-.97*(a[Math.max(j-1,0)]-mean))*win[j];
    fft(a,b);
    for(let j=0;j<256;j++)a[j]=a[j]*a[j]+b[j]*b[j];
    for(let m=0;m<80;m++){
      let energy=0;
      for(const [k,w] of bins[m])energy+=a[k]*w;
      res[80*i+m]=Math.log(Math.max(1.1920929e-7,energy));
    }
  }
  return res;
}
function rms(data){
  const out=[];
  for(let j=0;j<=data.length-160;j+=160){
    let total=0;
    for(let i=j;i<j+160;i++)total+=data[i]**2;
    out.push(Math.sqrt(total/160));
  }
  return out;
}
// A fricative peak may occur well before the end of the hiss. Look for
// a sustained change to lower-frequency voiced energy in 5 ms frames.
// Never use this measure to grade a sound or to label noise as speech.
export function sibilantEnd(x,t){
  const start=Math.round(t*200);
  let hiss=0,voiced=0;
  for(let k=start;k<=start+30;k++){
    const i=k*80;
    if(i<0||i+80>x.length)return;
    let e=0,d=0;
    for(let j=i+1;j<i+80;j++){e+=x[j]**2;d+=(x[j]-x[j-1])**2}
    if(e<.00008)return;
    const ratio=d/(4*e);
    if(ratio>.28){hiss++;voiced=0}
    else if(ratio<.13&&hiss>=3){
      if(++voiced===2)return (k-1)/200;
    }else{
      if(hiss<3)return;
      voiced=0;
    }
  }
}
function reduceNoise(x,quiet){
  // A modest spectral floor suppresses stationary sound without deleting soft endings.
  const window=Float32Array.from({length:320},(_,i)=>Math.sin(Math.PI*(i+.5)/320));
  const a=new Float64Array(512),b=new Float64Array(512),profile=new Float64Array(512);
  const read=start=>{
    a.fill(0);b.fill(0);
    for(let i=0;i<320;i++)a[i]=(x[start+i]||0)*window[i];
    fft(a,b);
  };
  const count=Math.min(140,quiet.length);
  for(let i=0;i<count;i++){
    read(160*quiet[Math.floor(i*quiet.length/count)]);
    for(let k=0;k<512;k++)profile[k]+=(a[k]**2+b[k]**2)/count;
  }
  const out=new Float32Array(x.length);
  for(let start=-160;start<x.length;start+=160){
    read(start);
    for(let k=0;k<512;k++){
      const e=a[k]**2+b[k]**2;
      const gain=Math.max(.42,e/(e+profile[k]*1.2+1e-16));
      a[k]*=gain;b[k]*=gain;
    }
    fft(a,b,true);
    for(let i=Math.max(0,-start);i<Math.min(320,x.length-start);i++)out[start+i]+=a[i]*window[i]/512;
  }
  return out;
}
export function prepare(x){
  if(x.length<RATE*.28)throw Error('录音太短，请选一段包含英语人声的音频。');
  let clipped=0,peak=0;
  for(const a of x){if(Math.abs(a)>=.998)clipped++;peak=Math.max(peak,Math.abs(a))}
  const levels=rms(x),floor=pct(levels,.12),speech=pct(levels,.98);
  if(peak<.002||speech<.0008)throw Error('没有检测到清晰的人声，请检查音量或换一段录音。');
  const quiet=[];
  let quietRun=0;
  levels.forEach((e,i)=>{
    quietRun=e<=floor*1.35?quietRun+1:0;
    if(quietRun>=9)quiet.push(i-2);
  });
  const cleaned=quiet.length>=6&&floor>=.0018&&floor>=speech*.032;
  const data=cleaned?reduceNoise(x,quiet):x;
  const energy=cleaned?rms(data):levels;
  const gate=Math.max(.00036,Math.min(pct(energy,.98)*.15,Math.max(pct(energy,.98)*.041,pct(energy,.14)*2.2)));
  const ranges=[];
  let start=-1;
  for(let i=0;i<=energy.length;i++){
    if(energy[i]>gate){if(start<0)start=i}
    else if(start>=0){if(i-start>=3)ranges.push([start/100,i/100]);start=-1}
  }
  if(!ranges.length||ranges.reduce((a,[s,e])=>a+e-s,0)<.115)throw Error('没有足够的语音，请检查麦克风后再试。');
  const gaps=[];
  for(let i=1;i<ranges.length;i++){
    const a=ranges[i-1][1],b=ranges[i][0];
    if(b-a>=.064)gaps.push({a,b,len:+(b-a).toFixed(2)});
  }
  const ratio=clipped/x.length;
  const quality={duration:x.length/RATE,start:ranges[0][0],end:ranges.at(-1)[1],cleaned,
    noisy:floor>speech*.36&&quiet.length>5,clipped:ratio>.012,low:speech<.008,
    peak:Math.round(db(peak)),range:Math.round(db(speech)-db(floor))};
  return {data,quality,gaps,energy,gate};
}
// Prefer a genuine quiet gap when splitting for limited-memory inference.
export function windows(n,gaps,energy){
  const end=n/RATE,blocks=[];
  let a=0;
  while(end-a>13.5){
    const choices=gaps.filter(g=>g.b>a+6&&g.a<a+12.6);
    const gap=maxBy(choices,g=>Math.min(.42,g.len)-Math.abs(Math.min(a+12.6,(g.a+g.b)/2)-a-11)*.033);
    let b;
    if(gap)b=clamp((gap.a+gap.b)/2,a+6,a+12.6);
    else{
      const j0=Math.round((a+8)*100);
      let best=Infinity;
      for(let j=j0;j<j0+420;j++){
        const e=energy[j-1]+energy[j]+energy[j+1];
        if(e<best){best=e;b=j/100}
      }
    }
    b=Math.round(b*100)/100;
    blocks.push([a,b]);a=b;
  }
  blocks.push([a,end]);
  return blocks;
}
export function wavePeaks(data,n=520){
  const values=[];
  for(let i=0;i<n;i++){
    let peak=0;
    for(let k=Math.floor(i*data.length/n);k<Math.floor((i+1)*data.length/n);k+=3)peak=Math.max(peak,Math.abs(data[k]));
    values.push(peak);
  }
  const top=Math.max(.001,pct(values,.985));
  return values.map(v=>Math.min(1,(v/top)**.72));
}
// Signed PCM16 is decoded as n / 32768. Make that conversion reversible
// for all 65,536 codes, including the endpoints.
export const pcm16=x=>Math.min(32767,Math.round(clamp(x,-1,1)*32768));
export function toWav(data,sr=RATE){
  const v=new DataView(new ArrayBuffer(data.length*2+44));
  const str=(offset,s)=>{for(let i=0;i<s.length;i++)v.setUint8(offset+i,s.charCodeAt(i))};
  str(0,'RIFF');v.setUint32(4,36+data.length*2,true);str(8,'WAVEfmt ');
  v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);
  v.setUint32(24,sr,true);v.setUint32(28,sr*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);
  str(36,'data');v.setUint32(40,data.length*2,true);
  data.forEach((x,i)=>v.setInt16(44+i*2,pcm16(x),true));
  return new Blob([v.buffer],{type:'audio/wav'});
}
// 20 ms pitch samples from a 40 ms window, normalized autocorrelation at 8 kHz.
// Unvoiced frames are absent. No pitch / timbre matching between speakers.
export function pitchTrace(x,energy){
  const threshold=Math.max(.001,pct(energy,.93)*.15);
  const f0=new Uint16Array(Math.ceil(energy.length/2));
  const buf=new Float32Array(320);
  for(let k=0;k<f0.length;k++){
    if(energy[k*2]<threshold)continue;
    let mean=0;
    for(let j=0;j<320;j++){
      const i=320*k-320+2*j;
      mean+=buf[j]=((x[i]||0)+(x[i+1]||0))/2;
    }
    for(let j=0;j<320;j++)buf[j]-=mean/320;
    let best=.62,lag=0,prev=0,prev2=0;
    for(let p=19;p<115;p++){
      let xy=0,xx=0,yy=0;
      for(let j=p;j<320;j++){
        const a=buf[j],b=buf[j-p];xy+=a*b;xx+=a*a;yy+=b*b;
      }
      const r=xy/Math.sqrt(xx*yy+1e-17);
      if(prev>best&&prev>prev2&&prev>=r){best=prev+.025;lag=p-1}
      prev2=prev;prev=r;
    }
    if(lag)f0[k]=Math.round(8000/lag);
  }
  return f0;
}
