import {demo,demoAnchors} from '../projection/demo.js';
import {createPlan} from '../projection/plan.js';
import {project} from '../projection/project.js';
import {describe} from '../projection/describe.js';
import {exportPlan} from '../projection/export-plan.js';
import {footprint} from '../projection/footprint.js';
import {addMark,removeMark,resolve} from '../projection/landmarks.js';
import {locate} from '../projection/frame.js';
import {readPlan} from '../projection/read-plan.js';
import {importImage} from './import.js';
import {sourceView} from './source-view.js';
import {overlay} from './overlay.js';
import {values} from './controls.js';
import {fraction} from './pointer.js';
import {draw} from './output.js';
import {markView} from './mark-view.js';
import {deliver} from './download.js';
import {calibration} from './calibration.js';
const $=id=>document.getElementById(id);
let source,mark,plan,marks=[],shown=[],load=0;

// 源图上“下一个点”的用途：标定未满两点时点地平线，之后点地标。
const placing=()=>!mark.up&&mark.points.length<2?'calibrate':'landmark';

// 覆盖边线开销随源图变大，只在成片或取景变化后重算一次。
let cover=[];
function redrawSource(){
  if(source)cover=footprint(plan,source.width,source.height).segments;
  overlay($('overlay'),{points:mark.points,up:mark.up,segments:cover,marks:shown});
}
function refresh(){redrawSource();gate();}

function gate(){
  const list=$('gate');
  list.textContent='';
  for(const m of shown){
    const item=document.createElement('li');
    const state=m.state==='inside'
      ?`画内 (${m.x}, ${m.y})${m.border?' · 贴边':''}`
      :m.state==='behind'?'镜头背后':m.state==='outside'?'画外':'落点待定';
    item.textContent=`#${m.id} · 源 ${m.column},${m.row} · 经度 ${m.longitude}° · 纬度 ${m.latitude}° · ${state}`;
    if(m.state!=='inside')item.className='out';
    const remove=document.createElement('button');
    remove.type='button';remove.textContent='删除';remove.setAttribute('aria-label',`删除地标 #${m.id}`);
    remove.onclick=()=>{marks=removeMark(marks,m.id);recompute();};
    item.append(remove);
    list.append(item);
  }
}

function dirty(){ $('png').disabled=$('record').disabled=true; $('probe').textContent=''; }
function recompute(){
  if(!source)return;
  shown=resolve(marks,source,plan);
  if(plan)markView($('marks'),shown,plan.cam.settings.width,plan.cam.settings.height);
  gate();
}
function render(){
  dirty();
  try{
    plan=createPlan(values($('settings')),mark.up?mark.points:null,$('sampling').value);
    const image=project(source,plan);
    draw($('output'),image);
    shown=resolve(marks,source,plan);
    markView($('marks'),shown,image.width,image.height);
    refresh();
    $('png').disabled=$('record').disabled=false;
    $('status').textContent=mark.up?'已校平并生成切图':mark.points.length?'仅有一个标记，当前按原朝向取景':'按原朝向取景';
  }catch(e){$('status').textContent=e.message;}
}
function replace(image,points){
  source=image;mark=calibration(points);marks=[];shown=[];sourceView($('source'),source);
  $('overlay').width=$('source').width;$('overlay').height=$('source').height;
  $('marks').width=0;$('marks').height=0;
  render();
}
$('overlay').onclick=e=>{
  try{
    const [u,v]=fraction($('overlay'),e);
    if(placing()==='calibrate'){mark.add([u,v]);refresh();render();return;}
    // 只录入成片内的地标；边线本身算画内。镜头背后与画外都不收。
    if(plan){
      const where=locate(plan,source,u,v);
      if(where.state!=='inside'){
        $('status').textContent=where.state==='behind'
          ?'该方位在镜头背后，只收录成片内的地标。'
          :'该方位在画外，只收录成片内的地标。';
        return;
      }
    }
    const before=marks.length;
    marks=addMark(marks,u,v);
    recompute();
    $('status').textContent=`已录入地标 #${marks[before].id}。`;
  }catch(error){$('status').textContent=error.message;}
};
$('reset').onclick=()=>{mark=calibration();refresh();render();};
$('upload').onchange=async e=>{const id=++load;try{const image=await importImage(e.target.files[0]);if(id===load)replace(image,[]);}catch(error){if(id===load)$('status').textContent=error.message;}};
$('demo').onclick=()=>{++load;replace(demo(),demoAnchors);};
$('settings').onsubmit=e=>{e.preventDefault();render();};
$('settings').oninput=()=>{dirty();$('status').textContent='视角已修改，请更新切图。';};
$('output').onclick=e=>{
  if($('png').disabled)return;
  const [u,v]=fraction($('output'),e), canvas=$('output');
  const d=describe(plan,source,Math.min(canvas.width-1,Math.floor(u*canvas.width)),Math.min(canvas.height-1,Math.floor(v*canvas.height)));
  $('probe').textContent=`源列 ${d.column} · 源行 ${d.row} · 经度 ${d.longitude.toFixed(2)}° · 纬度 ${d.latitude.toFixed(2)}°`;
};
$('png').onclick=()=>$('output').toBlob(blob=>{if(blob)deliver(blob,'horizon-view.png');});
$('record').onclick=()=>deliver(new Blob([exportPlan(plan,source,marks)],{type:'application/json'}),'horizon-view.json');
$('record-file').onchange=async e=>{
  const file=e.target.files[0];
  if(!file)return;
  e.target.value='';
  let text,loaded;
  try{
    text=await file.text();
    loaded=readPlan(text,source);
  }catch(error){$('status').textContent=error.message;return;}
  if(loaded.conflicts){
    const ids=loaded.conflicts.map(c=>`#${c.id}`).join('、');
    $('status').textContent=`记录与取景矛盾，${ids}：${loaded.conflicts.map(c=>c.reason).join('；')}。已保留当前取景。`;
    return;
  }
  mark=calibration(loaded.anchors??[]);
  marks=loaded.marks;
  const form=$('settings');
  for(const [key,value] of Object.entries(loaded.view))form.elements.namedItem(key).value=value;
  $('sampling').value=loaded.sampling;
  // 记录没有校平标记时，沿用它保存的源图基准；有标记则以标记重新校平为准。
  mark.up=mark.up??(loaded.sourceUp??null);
  render();
  $('status').textContent=`已重开记录，画幅 ${loaded.view.width}×${loaded.view.height}，地标 ${marks.length} 个。`;
};
replace(demo(),demoAnchors);
