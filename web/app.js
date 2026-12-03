import {demo,demoAnchors} from '../projection/demo.js';
import {createPlan} from '../projection/plan.js';
import {project} from '../projection/project.js';
import {describe} from '../projection/describe.js';
import {exportPlan} from '../projection/export-plan.js';
import {importImage} from './import.js';
import {sourceView} from './source-view.js';
import {overlay} from './overlay.js';
import {values} from './controls.js';
import {fraction} from './pointer.js';
import {draw} from './output.js';
import {deliver} from './download.js';
import {calibration} from './calibration.js';
import {portraitApp} from './portrait.js';
const $=id=>document.getElementById(id);
let source,mark,plan,load=0;
function refresh(){overlay($('overlay'),mark.points,mark.up);}
function dirty(){ $('png').disabled=$('record').disabled=true; $('probe').textContent=''; }
function render(){
  dirty();
  try{
    plan=createPlan(values($('settings')),mark.up?mark.points:null,$('sampling').value);
    draw($('output'),project(source,plan));
    $('png').disabled=$('record').disabled=false;
    $('status').textContent=mark.up?'已校平并生成切图':mark.points.length?'仅有一个标记，当前按原朝向取景':'按原朝向取景';
  }catch(e){$('status').textContent=e.message;}
}
function replace(image,points){
  source=image;mark=calibration(points);sourceView($('source'),source);
  $('overlay').width=$('source').width;$('overlay').height=$('source').height;refresh();render();
}
$('overlay').onclick=e=>{
  try{mark.add(fraction($('overlay'),e));refresh();render();}catch(error){$('status').textContent=error.message;}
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
$('record').onclick=()=>deliver(new Blob([exportPlan(plan,source)],{type:'application/json'}),'horizon-view.json');
replace(demo(),demoAnchors);
portraitApp({$});
