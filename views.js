import {esc,icon,button,only,steps,voicePicker,scriptBox,stamp,date,val,player} from './ui.js';
const guideURL='https://www.pearsonpte.com/content/dam/ELL/pte/pearsonpte/pdfs/pte-academic-pdfs/PTE-Academic-Test-Taker-Score-Guide.pdf#page=45';
const kinds={general:'通用口语',RA:'RA · 朗读',RS:'RS · 复述句子',RL:'RL · 复述讲座',DI:'DI · 描述图片',SGD:'SGD · 总结讨论',RTS:'RTS · 情景回应'};
export const usesText=kind=>!kind||['general','RA','RS'].includes(kind);
export function referenceField(s){
  return usesText(s.kind)?scriptBox(s.reference):'<p class="kindNote">本题分析发音与流利度。仅凭回答录音，无法判断内容是否切题。</p>';
}
export function speechSettings(){
  return '<div class="field"><label for="bridge">专属转写服务地址</label><input type="url" autocomplete="off" id="bridge" placeholder="https://…" required>'+
    '<label for="access">工作台访问码</label><input type="password" autocomplete="off" id="access" placeholder="仅本页有效">'+
    '<p class="hint">仅连接你信任的 EchoLab 服务。请勿填写豆包密钥。连接时不发送录音。</p></div>'+
    '<div class="actions">'+button('close','取消','','sub')+button('connect','连接豆包','Check','primary')+'</div>';
}
function mode(s){
  const active=!!s.cloud;
  return '<div class="speechMode"><div class="between"><b>'+icon('AudioLines',18)+(active?'豆包 · 英文转写':'本机英文转写')+'</b>'+
    (location.protocol==='file:'?'':button('switchAsr',active?'改用本机':s.remote?'使用豆包':'连接豆包','','flat'))+
    '</div><p class="hint">'+(active?'开始分析和跟读时会把本段音频发送给豆包。保留重复与口误，不做语法润色。':'录音在浏览器中处理，不会发送到云端。')+'</p></div>';
}
export function historyList(rows,recent=false){
  if(!rows.length)return '<div class="empty"><span class="empty-icon">'+icon('History',25)+'</span><div><b>'+(recent?'还没有分析记录':'暂无符合条件的记录')+'</b><p>'+(recent?'完成分析后，可以在这里回听录音、查看报告或继续练习。':'尝试其他关键词，或上传一段新录音。')+'</p></div></div>';
  return '<div class="historyList">'+rows.map(r=>'<article class="history-row"><button class="rowOpen" data-act="open" data-id="'+esc(r.id)+'">'+
    '<span class="fileicon">'+icon('FileAudio',23)+'</span><span class="grow"><b>'+esc(r.title)+'</b><small>'+date(r.time)+'　·　'+stamp(Math.ceil(r.duration))+'　·　'+r.words+' 词'+(r.temporary?'　·　仅本次可用':'')+'</small></span>'+
    '<span class="historyStats"><span>发音 <b>'+(r.stale?'打开更新':val(r.pron,'/5',r.checks?'待核对':'—'))+'</b></span><span>流利度 <b>'+val(r.flow,'/5')+'</b></span><span>准确度 <b>'+val(r.accuracy,'%')+'</b></span></span>'+
    '<span class="count">'+(r.takes?'练习 '+r.takes+' 次':'查看分析')+'</span></button>'+only('remove','删除这份分析','Trash2','data-id="'+esc(r.id)+'"','flat trash')+'</article>').join('')+'</div>';
}
export function home(s){
  const c=s.clip;
  return '<div class="heading"><div><h1>PTE 口语工作台</h1><p>上传一段回答，先听最值得改进的地方，再跟读复练。</p></div>'+steps(0)+'</div>'+
  '<div class="setup"><section class="card source"><div class="titleRow"><h2>'+icon('AudioLines',21)+'英语录音</h2><span class="soft privacy">'+icon('ShieldCheck',16)+'记录保存在本机</span></div>'+
  (c?'<div class="loaded" id="drop"><div class="fileicon">'+icon('FileAudio',32)+'</div><h3>'+esc(c.name)+'</h3><p>'+c.duration.toFixed(1)+' 秒 · 已就绪</p>'+player(c.peaks,c.duration,s.rate)+
    '<div class="actions">'+button('choose','更换音频','RefreshCw','sub')+button('clear','移除','Trash2','sub')+'</div></div>':
   '<div class="drop" id="drop"><img width="530" height="183" src="./recording.svg" alt="" draggable="false"><h3>拖放音频文件到这里</h3><p>支持 MP3、WAV、M4A、FLAC 等格式</p>'+
    '<div class="actions">'+button('choose','选择音频','Upload','primary lg')+button('record','直接录音','Mic','sub lg')+'</div><small>单个文件不超过 80 MB，最长 5 分钟</small></div>')+
   mode(s)+'<div id="sourceError" class="inlineError" role="alert" hidden></div></section>'+
   '<aside class="card setupOptions"><h2>'+icon('SlidersHorizontal',21)+'分析设置</h2>'+
   '<div class="field"><label for="taskKind">练习题型</label><label class="select kindSelect">'+icon('FileText')+'<select id="taskKind">'+
    Object.entries(kinds).map(([k,title])=>'<option value="'+k+'" '+(s.kind===k?'selected':'')+'>'+title+'</option>').join('')+'</select>'+icon('ChevronDown',16)+'</label></div>'+
   '<div id="refField">'+referenceField(s)+'</div>'+
   '<div class="field"><div class="fieldLabel">示范声音</div>'+voicePicker(s.voice)+'</div>'+
   button('analyze',s.cloud?'发送到豆包并分析':'开始分析','Sparkles','primary lg full',c?'':'disabled')+
   '<p class="loadnote">'+icon('Info',14)+'首次使用按需下载语音模型，之后可复用。</p></aside></div>'+
   '<section class="recent"><div class="between"><h2>'+icon('History',21)+'最近分析</h2>'+(s.rows.length?button('history','全部记录','','flat'):'')+'</div>'+
   historyList(s.rows.slice(0,3),true)+'</section>';
}
export function archive(s){
  return '<div class="heading"><div><h1>练习记录</h1><p>录音和分析保存在当前浏览器，清除网站数据后将无法恢复。</p></div>'+
    button('home','新建分析','Plus','primary lg')+'</div><section class="card archive"><div class="between"><h2>全部分析 <span class="number">'+s.rows.length+'</span></h2>'+
    '<label class="filter">'+icon('Search')+'<input type="search" placeholder="搜索文件名或文稿" aria-label="搜索记录" id="search"></label></div>'+
    '<div id="histories">'+historyList(s.rows,true)+'</div></section>';
}
export function progressView(title,sub){
  return '<div class="progressWrap"><div class="pulse">'+icon('AudioLines',40)+'</div><h3 id="jobName">'+title+'</h3><p>'+esc(sub)+'</p><div class="progressTrack"><i id="progressBar"></i></div>'+
    '<div class="between"><span id="jobHint">请保持页面打开</span><b id="progressNum">0%</b></div>'+button('cancel','取消分析','','sub')+'</div>';
}
export function micView(name,limit){
  return '<div class="micView"><p>'+esc(name)+'</p><div class="micro" id="micBars">'+Array.from({length:56},()=>'<i></i>').join('')+'</div>'+
    '<strong id="recTime">00:00</strong><span> / '+stamp(limit)+'</span><p id="recStatus" role="status">正在请求麦克风权限…</p>'+
    '<div class="actions">'+button('close','取消','','sub')+button('finishMic','结束录音','Square','primary','disabled')+'</div></div>';
}
const bands=[
 ['5','整体易懂，音节和句子重音自然','节奏平稳，未见明显犹豫、重复或重启'],
 ['4','少量细节有偏差，基本不影响理解','节奏可接受，偶有犹豫或重复'],
 ['3','多数音清楚，个别词需要仔细听','有几处中断，大部分能连贯说出'],
 ['2','多处发音或重音影响理解','停顿较多，说话节奏不均匀'],
 ['1','多处词音难辨，听者理解费力','断续明显，能连续说出的短语较少'],
 ['0','多数话语很难听懂','只能说出零散单词或极短片段']
];
export function guide(){
  return '<div class="prose"><p>本工具参照 Pearson PTE Academic 公开量表，单独估计发音和口语流利度。不同题型的内容要求不同，通用录音无法推出考试总分或口语 10–90 分。</p>'+
    '<div class="scroll"><table><thead><tr><th>分档</th><th>发音</th><th>流利度</th></tr></thead><tbody>'+bands.map(row=>'<tr>'+row.map(v=>'<td>'+v+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>'+
    '<h3>我们如何估计</h3><p><b>发音</b>　把录音中检测到的声音与美式词典对齐，观察元音、辅音、词尾和重音线索。词分反映能对上的声音比例，重音提示参考同一说话者的相对音高和能量。口音、连读和词界估计都会影响结果。词典收录范围有限，未检出不代表漏读。</p>'+
    '<p><b>流利度</b>　从实际开口到结束统计语速、连续低能量间隔、转写中的重复和填充音。参考标点和停顿位置，区分自然换气和短语中的中断。转写模型可能会省略口头填充音。</p>'+
    '<p><b>原文准确度</b>　有原文时，按顺序核对说出的词。用 1 减去漏读、替换和多读合计占原文词数的比例，最低为 0%。忽略标点、大小写，并归并部分英美拼写和常见数字形式。它只表示文字匹配程度。</p>'+
    '<p><b>转写与对听</b>　先定位单词，再用录音里的声音核对候选词和词尾。参考稿不参与转写。自动识别仍可能听错，词形有分歧时暂不评发音。示范按当前文本以常速合成，波形使用相同时间刻度，振幅分别归一化。形状和时长差异本身不计分。</p>'+
    '<p><b>待核对</b>　词中疑似多了一个音，或同一词的收尾多次难以区分时，提供常速对听。橙点只标在有声音依据的一侧。可切换相近词形，示范与跟读会一起更新，文稿和原文准确度保持不变。关键音无法定位时不打词分，剩余词达到最高档但仍有待核对片段时，暂不分档。</p>'+
    '<p><b>何时留空</b>　发音分档至少需 4 个词、3 个可评分实词和 10 个音。可定位实词需占 55%，可评分实词至少占一半。长词中间有一个音不确定时，经两次识别确认且首尾清楚，只计入定位覆盖。流利度分档至少需 4 个词和 1.1 秒有效语段。明显噪声、削波或证据不足时会保留文稿和回放。</p>'+
    '<p>0–100 的词分和跟读分、250 毫秒的停顿阈值均为本工具的练习指标。自动分析无法完整判断听者理解程度、所有重音和语义边界。分档尚未用教师标注录音校准。</p>'+
    '<a href="'+guideURL+'" target="_blank" rel="noopener noreferrer">查看 Pearson 官方评分指南第 45–46 页</a></div>';
}
export function privacy(){
  return '<div class="prose"><h3>录音处理方式</h3><p>本机模式仅在浏览器内分析。使用豆包时，开始分析、重新转写或提交跟读会将当前录音经专属服务发送至火山引擎。专属服务不保存音频，第三方处理适用其服务条款。参考稿、文件名、历史和报告均不随录音发送。浏览记录和对听不触发上传。</p>'+
    '<h3>记录保存在哪里</h3><p>分析完成后，音频副本、文稿和练习结果保存在当前网站的浏览器数据库中。同一台设备换浏览器、清除网站数据、无痕窗口关闭或浏览器回收空间都可能导致记录不可用。请及时导出需要保留的内容。</p>'+
    '<p>在练习记录中删除报告会一并删除该次跟读。清除模型缓存仅释放模型空间，之后再次使用需要下载。</p>'+button('clearCache','清除模型缓存','Trash2','sub')+'</div>';
}
export function licenses(){
  return '<div class="prose"><h3>语音处理</h3><p>豆包流式语音识别 2.0 或本机 Zipformer 生成英文文稿。HuBERT Phoneme 比对音素，CMUdict 提供词典参考。KittenTTS Nano 0.8 搭配 phonemizer 合成常速美式英语示范。</p>'+
    '<h3>开源组件</h3><p>本工具使用 ONNX Runtime Web、Lucide，以及以下模型和数据。应用内的分数和建议由 EchoLab 生成。</p>'+
    [['credits','组件、版本和模型来源'],['apache-2.0','Apache 2.0'],['cmudict','CMUdict'],['onnxruntime','ONNX Runtime'],['ort-notices','第三方声明'],['lucide','Lucide']].map(([k,v])=>'<p><a href="./licenses/'+k+'.txt" target="_blank" rel="noopener">'+v+'</a></p>').join('')+'</div>';
}
