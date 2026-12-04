import {createPlan} from '../../projection/plan.js';
import {project} from '../../projection/project.js';
import {raster} from '../../projection/raster.js';
import {encodePNG} from './png-codec.js';
import {sha256} from './manifest.js';

// 用清单中冻结的机位/校平/采样参考复切，保证重开结果与签出画面一致。
export function renderCamera(cameraSettings,anchors,sampling,source){
  const plan=createPlan(cameraSettings,anchors,sampling);
  const image=project(source,plan);
  return {image,frameUp:plan.frame.up};
}

export function renderOutputs(manifest,source,{onlySigned=true}={}){
  const rasterSource=raster(source.width,source.height,source.data);
  const chosen=manifest.result.selectedCameraIds.filter(id=>
    !onlySigned||!manifest.signOff||manifest.signOff.cameraIds.includes(id));
  const outputs=[];
  for(const cameraId of chosen){
    const settings=manifest.cameras.find(c=>c.id===cameraId);
    const {image,frameUp}=renderCamera(settings,manifest.leveling.anchors,manifest.sampling,rasterSource);
    const png=encodePNG({width:image.width,height:image.height,data:image.pixels});
    const hash=sha256(png);
    outputs.push({cameraId,file:`${cameraId}.png`,width:image.width,height:image.height,
      sha256:hash,frameUp,png});
  }
  return outputs;
}

// 复切漂移检查：尺寸、校平基准、采样参考、成像哈希逐项核对。
export function compareReferences(manifest,liveSource,liveJob){
  const changes=[];
  if(liveSource.width!==manifest.source.width||liveSource.height!==manifest.source.height)
    throw Error(`源尺寸已变（${manifest.source.width}x${manifest.source.height} → ${liveSource.width}x${liveSource.height}），拒绝复切。`);
  if(liveSource.sha256!==manifest.source.sha256)
    changes.push({kind:'source-pixels',detail:'同尺寸但源像素哈希变化，仍按签出时冻结的参考复切，未静默替换批准画面。'});
  if(liveJob){
    const a=JSON.stringify(liveJob.anchors??null),b=JSON.stringify(manifest.leveling.anchors);
    if(a!==b)changes.push({kind:'leveling',detail:'校平锚点参考已改，复切沿用清单内原锚点。'});
    if((liveJob.sampling??'bilinear')!==manifest.sampling)
      changes.push({kind:'sampling',detail:`采样参考已改（${manifest.sampling} → ${liveJob.sampling??'bilinear'}），复切沿用原采样。`});
  }
  return changes;
}
