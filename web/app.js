import {demo,demoAnchors} from '../projection/demo.js';
import {createPlan} from '../projection/plan.js';
import {project} from '../projection/project.js';
import {describe} from '../projection/describe.js';
import {exportPlan} from '../projection/export-plan.js';
import {FACES,FACE_LABEL,EDGES,EDGE_LABEL} from '../projection/cube-faces.js';
import {solveOrientations} from '../projection/cube-orient.js';
import {cubeRaster} from '../projection/cube-raster.js';
import {cubeDemo} from '../projection/cube-demo.js';
import {importImage} from './import.js';
import {importFace} from './cube-import.js';
import {cubeNet} from './cube-net.js';
import {sourceView} from './source-view.js';
import {overlay} from './overlay.js';
import {values} from './controls.js';
import {fraction} from './pointer.js';
import {draw} from './output.js';
import {deliver} from './download.js';
import {calibration} from './calibration.js';
const $=id=>document.getElementById(id);
let source,mark,plan,load=0;
const cubeFaces={},faceLoad=Object.fromEntries(FACES.map(face=>[face,0]));
let clues=[];
function fill(select,entries){for(const [value,label] of entries){const option=document.createElement('option');option.value=value;option.textContent=label;select.append(option);}}
for(const id of ['clue-a-face','clue-b-face'])fill($(id),FACES.map(face=>[face,`${FACE_LABEL[face]}面`]));
for(const id of ['clue-a-edge','clue-b-edge'])fill($(id),EDGES.map(edge=>[edge,`${EDGE_LABEL[edge]}边`]));
$('clue-b-face').value='right';
function refresh(){overlay($('overlay'),mark.points,mark.up);}
function dirty(){ $('png').disabled=$('record').disabled=true; $('probe').textContent=''; }
function render(){
  dirty();
  try{
    plan=createPlan(values($('settings')),source.kind==='cube'?null:(mark.up?mark.points:null),$('sampling').value);
    draw($('output'),project(source,plan));
    $('png').disabled=$('record').disabled=false;
    $('status').textContent=source.kind==='cube'?'已按六面环境贴图取景':
      mark.up?'已校平并生成切图':mark.points.length?'仅有一个标记，当前按原朝向取景':'按原朝向取景';
  }catch(e){$('status').textContent=e.message;}
}
function replace(image,points){
  source=image;mark=calibration(points);
  $('pano-section').hidden=false;$('cube-section').hidden=true;
  sourceView($('source'),source);
  $('overlay').width=$('source').width;$('overlay').height=$('source').height;refresh();render();
}
function replaceCube(cube){
  source=cube;mark=calibration();
  $('pano-section').hidden=true;$('cube-section').hidden=false;
  cubeNet($('cube-net'),cube);render();
}
function readSpec(){
  const explicit={};
  for(const select of document.querySelectorAll('#face-orient select')){
    if(!select.value)continue;
    const face=select.dataset.face;
    explicit[face]={edge:select.value,to:face==='up'||face==='down'?'front':'up'};
  }
  return {frontUp:$('front-up').value,explicit,clues};
}
function applyCube(){
  const id=++load;
  try{
    const missing=FACES.filter(face=>!cubeFaces[face]);
    if(missing.length)throw Error(`还缺少${missing.map(face=>FACE_LABEL[face]+'面').join('、')}的图像。`);
    const rotations=solveOrientations(readSpec()),cube=cubeRaster(cubeFaces,rotations);
    if(id!==load)return;
    replaceCube(cube);
    $('cube-status').textContent=`已采用朝向（交付图顺时针）：${FACES.map(face=>`${FACE_LABEL[face]} ${rotations[face]*90}°`).join('，')}`;
  }catch(error){if(id===load)$('cube-status').textContent=error.message;}
}
function renderClues(){
  const list=$('clue-list');list.textContent='';
  clues.forEach((clue,index)=>{
    const item=document.createElement('li'),remove=document.createElement('button');
    item.textContent=`${FACE_LABEL[clue.a.face]}面${EDGE_LABEL[clue.a.edge]}边 接 ${FACE_LABEL[clue.b.face]}面${EDGE_LABEL[clue.b.edge]}边（${clue.order==='same'?'同序':'反序'}）`;
    remove.type='button';remove.textContent='删除';
    remove.onclick=()=>{clues.splice(index,1);renderClues();};
    item.append(' ',remove);list.append(item);
  });
}
$('overlay').onclick=e=>{
  try{mark.add(fraction($('overlay'),e));refresh();render();}catch(error){$('status').textContent=error.message;}
};
$('reset').onclick=()=>{mark=calibration();refresh();render();};
$('upload').onchange=async e=>{const id=++load;try{const image=await importImage(e.target.files[0]);if(id===load)replace(image,[]);}catch(error){if(id===load)$('status').textContent=error.message;}};
$('demo').onclick=()=>{++load;replace(demo(),demoAnchors);};
for(const face of FACES)$(`face-${face}`).onchange=async e=>{
  const id=++faceLoad[face];
  try{
    const image=await importFace(e.target.files[0],FACE_LABEL[face]);
    if(id===faceLoad[face]){cubeFaces[face]=image;$('cube-status').textContent=`已读取${FACE_LABEL[face]}面（${image.width} 像素见方）。`;}
  }catch(error){if(id===faceLoad[face])$('cube-status').textContent=error.message;}
};
$('clue-add').onclick=()=>{
  clues.push({a:{face:$('clue-a-face').value,edge:$('clue-a-edge').value},
    b:{face:$('clue-b-face').value,edge:$('clue-b-edge').value},order:$('clue-order').value});
  renderClues();
};
$('cube-apply').onclick=applyCube;
$('cube-demo').onclick=()=>{
  const fixture=cubeDemo();
  for(const face of FACES){cubeFaces[face]=fixture.faces[face];$(`face-${face}`).value='';}
  $('front-up').value=fixture.frontUp;
  for(const select of document.querySelectorAll('#face-orient select'))select.value='';
  clues=fixture.clues;renderClues();applyCube();
};
$('settings').onsubmit=e=>{e.preventDefault();render();};
$('settings').oninput=()=>{dirty();$('status').textContent='视角已修改，请更新切图。';};
$('output').onclick=e=>{
  if($('png').disabled)return;
  const [u,v]=fraction($('output'),e), canvas=$('output');
  const d=describe(plan,source,Math.min(canvas.width-1,Math.floor(u*canvas.width)),Math.min(canvas.height-1,Math.floor(v*canvas.height)));
  $('probe').textContent=d.face?
    `${FACE_LABEL[d.face]}面原图 · 列 ${d.column} · 行 ${d.row} · 经度 ${d.longitude.toFixed(2)}° · 纬度 ${d.latitude.toFixed(2)}°`:
    `源列 ${d.column} · 源行 ${d.row} · 经度 ${d.longitude.toFixed(2)}° · 纬度 ${d.latitude.toFixed(2)}°`;
};
$('png').onclick=()=>$('output').toBlob(blob=>{if(blob)deliver(blob,'horizon-view.png');});
$('record').onclick=()=>deliver(new Blob([exportPlan(plan,source)],{type:'application/json'}),'horizon-view.json');
replace(demo(),demoAnchors);
