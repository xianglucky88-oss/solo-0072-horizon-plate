import {createHash} from 'node:crypto';
import {coverageMatrix} from '../../projection/coverage.js';
import {sphericalBlock} from '../../projection/spherical-block.js';
import {minimumCover, budgetedPick} from '../../projection/set-cover.js';

export function sha256(buffer){return createHash('sha256').update(buffer).digest('hex');}

// 校平参考：两个地平线锚点（归一化坐标）或 null（沿用原朝向）。
function validateAnchors(anchors){
  if(anchors===null)return null;
  if(!Array.isArray(anchors)||anchors.length!==2||
     anchors.some(p=>!Array.isArray(p)||p.length!==2||p.some(n=>!Number.isFinite(n)||n<0||n>1)))
    throw Error('校平参考需为两个 [u,v] 归一化坐标，或 null 表示原朝向。');
  return anchors.map(p=>[...p]);
}

export function validateJob(job){
  if(!job||typeof job!=='object')throw Error('任务配置需为 JSON 对象。');
  if(!job.source||typeof job.source.path!=='string')throw Error('缺少 source.path。');
  if(job.sampling&&!['nearest','bilinear'].includes(job.sampling))throw Error('采样方式仅支持 nearest/bilinear。');
  const anchors=validateAnchors(job.anchors??null);
  if(!Array.isArray(job.exhibits)||job.exhibits.length===0)throw Error('至少需要一个展品。');
  const exhibits=job.exhibits.map(sphericalBlock);
  const ids=new Set();
  for(const e of exhibits){if(ids.has(e.id))throw Error(`展品 id 重复：${e.id}`);ids.add(e.id);}
  if(!Array.isArray(job.cameras)||job.cameras.length===0)throw Error('至少需要一个候选机位。');
  const camIds=new Set();
  const cameras=job.cameras.map((cam,i)=>{
    const id=String(cam.id??i);
    if(camIds.has(id))throw Error(`机位 id 重复：${id}`);
    camIds.add(id);
    return {...cam,id};
  });
  const margin=job.margin??0;
  const minProjectionPx=job.minProjectionPx??0;
  const budget=job.budget===undefined?null:job.budget;
  if(budget!==null&&(!Number.isInteger(budget)||budget<0))throw Error('预算需为非负整数或省略。');
  return {
    sourcePath:job.source.path,
    anchors,sampling:job.sampling??'bilinear',
    exhibits,cameras,margin,minProjectionPx,
    subdivisions:job.subdivisions??48,budget,
    sourceWidth:job.source.width??null,sourceHeight:job.source.height??null
  };
}

export function planCover(job,sourceMeta,pngHash){
  const options={margin:job.margin,minProjectionPx:job.minProjectionPx,subdivisions:job.subdivisions};
  const matrix=coverageMatrix(job.cameras,job.exhibits,options);
  const blockIds=job.exhibits.map(e=>e.id);
  const sets=matrix.map(row=>row.covers);
  const solved=job.budget===null?minimumCover(sets,blockIds):budgetedPick(sets,blockIds,job.budget);
  const selectedCameras=solved.selected.map(i=>job.cameras[i]);
  const coverageTrace=blockIds.map(id=>{
    const providers=solved.coverageByBlock.find(r=>r.blockId===id).cameraIndices
      .filter(i=>solved.selected.includes(i)).map(i=>job.cameras[i].id);
    const allProviders=solved.coverageByBlock.find(r=>r.blockId===id).cameraIndices.map(i=>job.cameras[i].id);
    return {blockId:id,coveredBySelected:providers,allCoveringCameras:allProviders};
  });
  const cameraReports=matrix.map((row,i)=>{
    const {id,...view}=job.cameras[i];
    return {
    cameraId:id,priority:i,
    view,
    selected:solved.selected.includes(i),
    covers:row.covers,
    blocks:row.details.map(d=>({blockId:d.blockId,covered:d.covered,centerInFrame:d.centerInFrame,
      projectedBox:d.projectedBox,reasons:d.reasons}))
    };
  });
  return {
    schema:'cover-set-manifest/v1',
    createdAt:new Date().toISOString(),
    source:{path:job.sourcePath,width:sourceMeta.width,height:sourceMeta.height,sha256:pngHash},
    leveling:{anchors:job.anchors},
    sampling:job.sampling,
    rules:{margin:options.margin,minProjectionPx:job.minProjectionPx,subdivisions:job.subdivisions},
    exhibits:job.exhibits,
    cameras:job.cameras,
    result:{
      status:solved.status,
      feasible:solved.feasible,
      minimum:solved.minimum,
      lowerBound:solved.lowerBound??null,
      budget:job.budget,
      withinBudget:solved.withinBudget??null,
      shortfall:solved.shortfall??null,
      selectedCameraIds:selectedCameras.map(c=>c.id),
      uncoverableIds:solved.uncoverableIds,
      uncoveredAtBudget:solved.uncoveredAtBudget??[],
      coverageTrace
    },
    cameraReports,
    // 已签出（批准）的机位组；首次求解时为空，sign 命令写入。
    signOff:null,
    outputs:[]
  };
}
