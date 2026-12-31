// Keep the machine transcript independent of the comparison script.
const spellings=new Map(Object.entries({
  colour:'color',colours:'colors',favourite:'favorite',favourites:'favorites',honour:'honor',
  honoured:'honored',dishonoured:'dishonored',organise:'organize',organisation:'organization',
  organisations:'organizations',centre:'center',centres:'centers',theatre:'theater',metre:'meter',
  defence:'defense',behaviour:'behavior',analyse:'analyze',analysed:'analyzed',labour:'labor',
  realise:'realize',recognise:'recognize',travelling:'traveling',travelled:'traveled',programme:'program',
  grey:'gray',practise:'practice',globalisation:'globalization',globalised:'globalized',
  learnt:'learnt',alright:'allright',okay:'ok'
}));
const joined=new Set('forever cannot anyone anybody everyone everybody everyday anything something someone somewhere nobody everything nowhere online website email already outside into sometimes tonight today'.split(' '));
const digitNames='zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const tens='- - twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
function number(n){
  if(n<20)return digitNames[n];
  if(n<100)return tens[Math.floor(n/10)]+(n%10?' '+digitNames[n%10]:'');
  if(n<1000)return digitNames[Math.floor(n/100)]+' hundred'+(n%100?' '+number(n%100):'');
  return digitNames[Math.floor(n/1000)]+' thousand'+(n%1000?' '+number(n%1000):'');
}
export function normalize(text){
  return text.replace(/[‘’]/g,"'").replace(/(\d),(?=\d{3}\b)/g,'$1')
    .replace(/\b\d+(?:\.\d+)?\b/g,value=>{
      const [n,d]=value.split('.');
      const whole=n.length<=4&&(n.length===1||!n.startsWith('0'))?number(+n):[...n].map(d=>digitNames[d]).join(' ');
      return whole+(d?' point '+[...d].map(x=>digitNames[x]).join(' '):'');
    }).replaceAll('%',' percent ').replaceAll('&',' and ');
}
export function tokens(text){
  return [...normalize(text).matchAll(/([a-zA-Z]+(?:'[a-zA-Z]+)*)([.,!?:;…]*)/g)].map(m=>({
    word:m[1].toLowerCase(),display:m[1],mark:m[2]
  }));
}
const key=w=>spellings.get(w)||w;
const same=(a,b)=>key(a.word)===key(b.word);
function joint(a,b,c){return !!a&&!!b&&!!c&&!a.mark&&joined.has(c.word)&&a.word+b.word===c.word}
// Minimum edit path. A repeated or extra word counts once, and missing words have no invented time.
export function compare(ref,said,loose=true){
  if(!ref.length)return null;
  const n=ref.length,m=said.length,stride=m+1;
  if(n>2600||m>2600)throw Error('文稿超过 2600 词，建议拆成两段。');
  const ops=new Uint8Array((n+1)*stride);
  let prev2=null,prev=Uint16Array.from({length:m+1},(_,i)=>i);
  for(let j=1;j<=m;j++)ops[j]=3;
  for(let i=1;i<=n;i++){
    const row=new Uint16Array(stride);
    row[0]=i;ops[i*stride]=2;
    for(let j=1;j<=m;j++){
      const a=ref[i-1],b=said[j-1];
      let op=(loose?same(a,b):a.word===b.word)?0:1,cost=prev[j-1]+op;
      if(loose&&i>=2&&joint(ref[i-2],a,b)&&prev2[j-1]<=cost){cost=prev2[j-1];op=4}
      if(loose&&j>=2&&joint(said[j-2],b,a)&&prev[j-2]<=cost){cost=prev[j-2];op=5}
      if(prev[j]+1<cost){cost=prev[j]+1;op=2}
      if(row[j-1]+1<cost){cost=row[j-1]+1;op=3}
      row[j]=cost;ops[i*stride+j]=op;
    }
    prev2=prev;prev=row;
  }
  const rows=[],counts={same:0,lost:0,changed:0,added:0};
  let i=n,j=m;
  while(i||j){
    const op=ops[i*stride+j],rspan=op===4?2:op===3?0:1,wspan=op===5?2:op===2?0:1;
    i-=rspan;j-=wspan;
    const kind=['same','changed','lost','added','same','same'][op];
    counts[kind]+=rspan||1;
    const want=ref.slice(i,i+rspan).map(w=>w.display||w.word).join(' ');
    const read=said.slice(j,j+wspan).map(w=>w.display||w.word).join(' ');
    rows.push({kind,want,read,ri:i,wi:j,rspan,wspan,mark:ref[i+rspan-1]?.mark||''});
  }
  const edits=prev[m];
  return {rows:rows.reverse(),counts,edits,total:n,accuracy:Math.max(0,Math.round(100*(1-edits/n)))};
}
export const weak=w=>weakSet.has(w);
const weakSet=new Set("the a an of to for by at and or are is was were be in on from that it as has have had i am would should can could do does did will with your our their you us he she me his her its them this there my i'm i'll i've we they who've it's if than but so some".split(' '));
export const filler=w=>/^(um+|uh+|erm+|hmm+|mm+|ah+|uhhuh)$/.test(w);
export function sentence(words){
  return words.map((w,i)=>{
    let s=w.display||w.word;
    if(!i||/[.!?]/.test(words[i-1].mark)||/^i($|')/.test(w.word))s=s[0].toUpperCase()+s.slice(1);
    return s+(w.mark||'');
  }).join(' ');
}
export function corrected(raw,text){
  if(!text)return raw.map((w,i)=>({...w,index:i,rawIndex:i,display:w.display||w.word,mark:w.mark||''}));
  const ts=tokens(text);
  if(!ts.length)throw Error('请在文稿中填写英文单词。');
  const rows=compare(raw,ts,false).rows;
  const result=[];
  for(const row of rows){
    if(!row.wspan)continue;
    const source=row.rspan?raw[row.ri]:null;
    const at=source?.at??raw[row.ri]?.at??raw.at(-1)?.last??0;
    result.push({...source,...ts[row.wi],index:row.wi,at,last:source?.last??at,conf:source?source.conf:0,
      rawIndex:source?row.ri:null,manual:row.kind!=='same',inserted:!source||!!source.inserted});
  }
  return result;
}
