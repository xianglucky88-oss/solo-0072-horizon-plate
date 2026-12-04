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
import {migrationPanel} from './migration.js';
const $=id=>document.getElementById(id);
let source,mark,plan,load=0;
const migrator=migrationPanel({getSource:()=>source});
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

// 馆方新基准迁移
$('migration-records').onchange=async e=>{
  try{
    const info=await migrator.loadRecords(e.target.files[0]);
    $('migration-results').textContent=`已载入 ${info.datumCount} 个候选基准、${info.orderCount} 张旧单。`;
  }catch(error){$('migration-results').textContent=error.message;}
};
$('migration-run').onclick=()=>{
  try{
    const rows=migrator.run();
    $('migration-save').disabled=false;
    $('migration-results').innerHTML=rows.map(r=>{
      const detail=r.status==='resolved'
        ?`基准 ${r.datumId}${r.equivalentIds&&r.equivalentIds.length>1?`（等价：${r.equivalentIds.join('、')}）`:''}，普通地标 ${r.ordinaryHits??0}/${r.ordinaryTotal??0}`
        :r.status==='ambiguous'
          ?`分歧基准 ${r.datumIds.join('、')}；可补查角落地标后重跑`
          :`未确定，保留原件${r.reason?`：${r.reason}`:''}`;
      return `<div class="order ${r.status}"><b>${r.orderId}</b> · ${r.status} · ${detail}</div>`;
    }).join('');
  }catch(error){$('migration-results').textContent=error.message;}
};
$('migration-save').onclick=async()=>{
  try{await migrator.save();}catch(error){$('migration-results').textContent=error.message;}
};
$('migration-probe').onclick=()=>{
  try{
    const out=migrator.probe($('migration-order').value.trim(),
      Number($('migration-x').value),Number($('migration-y').value));
    $('migration-probe-out').textContent=
      `新基准方位 ${out.azimuth.toFixed(3)}° · 俯仰 ${out.elevation.toFixed(3)}° · 源列 ${out.source?.column} · 源行 ${out.source?.row}`;
  }catch(error){$('migration-probe-out').textContent=error.message;}
};
$('migration-recut').onclick=()=>{
  try{
    const {image,newReadings}=migrator.recut($('migration-order').value.trim());
    draw($('output'),image);
    $('migration-probe-out').textContent=
      `已按冻结相机复切；新基准读数 yaw ${newReadings.yaw.toFixed(2)}° pitch ${newReadings.pitch.toFixed(2)}° roll ${newReadings.roll.toFixed(2)}°（旧控件可能无法表达）。`;
  }catch(error){$('migration-probe-out').textContent=error.message;}
};
$('migration-reopen').onchange=async e=>{
  try{
    const rows=await migrator.reopen(e.target.files[0]);
    $('migration-results').innerHTML=rows.map(r=>
      `<div class="order ${r.status}"><b>${r.orderId}</b> · ${r.status}</div>`).join('');
    $('migration-save').disabled=false;
  }catch(error){$('migration-results').textContent=error.message;}
};
replace(demo(),demoAnchors);
