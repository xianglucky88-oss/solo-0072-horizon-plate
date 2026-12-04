#!/usr/bin/env node
import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {dirname, isAbsolute, join, resolve} from 'node:path';
import {decodePNG} from './png-codec.js';
import {planCover, sha256, validateJob} from './manifest.js';
import {compareReferences, renderOutputs} from './render.js';

const usage=`机位覆盖规划工具
  solve  <job.json> <out-dir>          求最少机位套图，输出成片与可复切清单
  sign   <manifest.json> <id...>       签出批准一组机位，写入清单
  recut  <manifest.json> <out-dir> [--job <job.json>] [--allow-unsigned]
                                       按清单原参考重切；检测参考变化但不静默替换
`;

function resolvePath(base,p){return isAbsolute(p)?p:resolve(base,p);}

async function loadSource(jobPath,job){
  const sourcePath=resolvePath(dirname(jobPath),job.sourcePath);
  const buffer=await readFile(sourcePath);
  const image=decodePNG(buffer);
  if(job.sourceWidth!==null&&(image.width!==job.sourceWidth||image.height!==job.sourceHeight))
    throw Error('任务声明的源尺寸与实际 PNG 不符。');
  if(image.width!==image.height*2)throw Error('全景源需为 2:1 ERP 图。');
  return {image,hash:sha256(buffer)};
}

async function cmdSolve(args){
  const [jobArg,outArg]=args;
  if(!jobArg||!outArg)throw Error(usage);
  const jobPath=resolve(process.cwd(),jobArg),outDir=resolve(process.cwd(),outArg);
  const job=validateJob(JSON.parse(await readFile(jobPath,'utf8')));
  const {image,hash}=await loadSource(jobPath,job);
  const manifest=planCover(job,{width:image.width,height:image.height},hash);
  await mkdir(outDir,{recursive:true});
  if(manifest.result.feasible){
    const outputs=renderOutputs(manifest,image);
    for(const o of outputs){
      await writeFile(join(outDir,`${o.cameraId}.png`),o.png);
      manifest.outputs.push({cameraId:o.cameraId,file:`${o.cameraId}.png`,
        width:o.width,height:o.height,sha256:o.sha256,frameUp:o.frameUp});
    }
  }
  const manifestPath=join(outDir,'cover-manifest.json');
  await writeFile(manifestPath,JSON.stringify(manifest,null,2)+'\n');
  printResult(manifest,manifestPath,outDir);
  return manifest.result.feasible&&(manifest.result.withinBudget??true)?0:2;
}

async function cmdSign(args){
  const [manifestArg,...ids]=args;
  if(!manifestArg||ids.length===0)throw Error(usage);
  const manifestPath=resolve(process.cwd(),manifestArg);
  const manifest=JSON.parse(await readFile(manifestPath,'utf8'));
  const known=new Set(manifest.cameras.map(c=>c.id));
  const unknown=ids.filter(id=>!known.has(id));
  if(unknown.length)throw Error(`清单中不存在机位：${unknown.join(', ')}`);
  const selected=new Set(manifest.result.selectedCameraIds);
  const notSelected=ids.filter(id=>!selected.has(id));
  if(notSelected.length)
    throw Error(`机位未入选最少套图，不能签出：${notSelected.join(', ')}（入选机位：${manifest.result.selectedCameraIds.join(', ')}）`);
  const ordered=manifest.cameras.map(c=>c.id).filter(id=>ids.includes(id));
  manifest.signOff={cameraIds:ordered,signedAt:new Date().toISOString(),
    note:'已签出机位组；复切仅允许使用该组及清单冻结的参考。'};
  await writeFile(manifestPath,JSON.stringify(manifest,null,2)+'\n');
  console.log(`已签出：${ordered.join(', ')}`);
  return 0;
}

async function cmdRecut(args){
  let manifestArg,outArg,jobArg=null,allowUnsigned=false;
  for(let i=0;i<args.length;i++){
    if(args[i]==='--job')jobArg=args[++i];
    else if(args[i]==='--allow-unsigned')allowUnsigned=true;
    else if(!manifestArg)manifestArg=args[i];
    else if(!outArg)outArg=args[i];
  }
  if(!manifestArg||!outArg)throw Error(usage);
  const manifestPath=resolve(process.cwd(),manifestArg);
  const outDir=resolve(process.cwd(),outArg);
  const manifest=JSON.parse(await readFile(manifestPath,'utf8'));
  if(!manifest.signOff&&!allowUnsigned)
    throw Error('该清单尚无签出机位组；如需按当前选择复切请显式加 --allow-unsigned。');
  const sourcePath=resolvePath(dirname(manifestPath),manifest.source.path);
  let liveJob=null;
  if(jobArg){
    const jobPath=resolve(process.cwd(),jobArg);
    liveJob=JSON.parse(await readFile(jobPath,'utf8'));
  }
  const buffer=await readFile(sourcePath);
  const live=decodePNG(buffer);
  const changes=compareReferences(manifest,
    {width:live.width,height:live.height,sha256:sha256(buffer)},liveJob);
  // 始终以清单冻结的参考（锚点/采样/机位参数）复切，不读取已变化的实时参考。
  await mkdir(outDir,{recursive:true});
  const outputs=renderOutputs(manifest,live,{onlySigned:!allowUnsigned});
  const drift=[];
  for(const o of outputs){
    await writeFile(join(outDir,`${o.cameraId}.png`),o.png);
    const recorded=manifest.outputs.find(r=>r.cameraId===o.cameraId);
    if(recorded&&recorded.sha256!==o.sha256)
      drift.push(`${o.cameraId}: 成片哈希与签出记录不符（记录 ${recorded.sha256.slice(0,12)}…，现切 ${o.sha256.slice(0,12)}…）`);
    if(recorded&&JSON.stringify(recorded.frameUp)!==JSON.stringify(o.frameUp))
      drift.push(`${o.cameraId}: 校平基准向量漂移`);
  }
  const recutManifest=JSON.parse(JSON.stringify(manifest));
  recutManifest.recut={at:new Date().toISOString(),changes,drift,
    usedFrozenReferences:true,outputDir:outArg};
  await writeFile(join(outDir,'recut-manifest.json'),JSON.stringify(recutManifest,null,2)+'\n');
  if(changes.length){
    console.warn('检测到参考变化（仍按原参考复切，未静默替换批准画面）：');
    for(const c of changes)console.warn(`- [${c.kind}] ${c.detail}`);
  }else console.log('参考与签出时一致。');
  if(drift.length){for(const d of drift)console.error(`漂移：${d}`);return 3;}
  console.log(`复切完成：${outputs.map(o=>o.cameraId).join(', ')} → ${outDir}`);
  return changes.length?4:0;
}

function printResult(manifest,manifestPath,outDir){
  const r=manifest.result;
  console.log(`清单：${manifestPath}`);
  if(!r.feasible){
    console.log(`无可行解：展品 ${r.uncoverableIds.join(', ')} 在当前机位限制下无处覆盖。`);
    process.exitCode=2;return;
  }
  console.log(`最少机位数：${r.minimum}（下界 ${r.lowerBound}），入选：${r.selectedCameraIds.join(', ')}`);
  if(r.budget!==null){
    console.log(`预算 ${r.budget}：${r.withinBudget?'满足':`超预算，仍需 ${r.shortfall} 张`}`);
    if(r.uncoveredAtBudget.length)
      console.log(`预算内仍未覆盖：${r.uncoveredAtBudget.join(', ')}`);
  }
  for(const t of r.coverageTrace)
    console.log(`  ${t.blockId} ← 入选机位 [${t.coveredBySelected.join(', ')||'无'}]；全部可覆盖机位 [${t.allCoveringCameras.join(', ')}]`);
  console.log(`成片目录：${outDir}`);
}

const [,,command,...args]=process.argv;
const runners={solve:cmdSolve,sign:cmdSign,recut:cmdRecut};
if(!runners[command]){console.error(usage);process.exit(1);}
runners[command](args).then(code=>{process.exitCode=code??0;},
  err=>{console.error(`错误：${err.message}`);process.exit(1);});
