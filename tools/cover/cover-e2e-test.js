import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, writeFile, rm, access} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {dirname} from 'node:path';
import {decodePNG, encodePNG} from './png-codec.js';

const root=join(dirname(fileURLToPath(import.meta.url)),'..','..');
const cli=join(root,'tools','cover','cli.js');
const run=(...args)=>execFileSync(process.execPath,[cli,...args],{encoding:'utf8'});
let work;

test.beforeEach(async()=>{
  work=await mkdtemp(join(tmpdir(),'cover-e2e-'));
  execFileSync(process.execPath,[join(root,'tools','cover','example-generator.js')]);
});
test.afterEach(async()=>{await rm(work,{recursive:true,force:true});});

const jobPath=()=>join(root,'examples','job.json');
const panoPath=()=>join(root,'examples','panorama.png');

test('端到端：求解 → 成片与清单 → 签出 → 同参考复切哈希一致',async()=>{
  const out=join(work,'out');
  const log=run('solve',jobPath(),out);
  assert.match(log,/最少机位数：3/);
  const manifest=JSON.parse(await readFile(join(out,'cover-manifest.json'),'utf8'));
  assert.deepEqual(manifest.result.selectedCameraIds,['C1','C2','C3']);
  // 跨缝展品 E1 的覆盖回查链。
  const trace=manifest.result.coverageTrace.find(t=>t.blockId==='E1');
  assert.deepEqual(trace.coveredBySelected,['C1']);
  assert.deepEqual(trace.allCoveringCameras,['C1']);
  // 每个入选机位都有一张成片，且记录了哈希与校平基准。
  for(const id of manifest.result.selectedCameraIds){
    await access(join(out,`${id}.png`));
    const rec=manifest.outputs.find(o=>o.cameraId===id);
    assert.ok(rec.sha256.length===64&&Array.isArray(rec.frameUp));
  }
  // C4 是中心在画内但一角越界的反例，不得入选。
  const c4=manifest.cameraReports.find(c=>c.cameraId==='C4');
  const e3=c4.blocks.find(b=>b.blockId==='E3');
  assert.equal(e3.centerInFrame,true);
  assert.equal(e3.covered,false);

  run('sign',join(out,'cover-manifest.json'),'C1','C2');
  const recut=join(work,'recut');
  run('recut',join(out,'cover-manifest.json'),recut);
  const h1a=await readFile(join(out,'C1.png')),h1b=await readFile(join(recut,'C1.png'));
  assert.ok(h1a.equals(h1b));
  // 未签出的 C3 不应出现在复切目录。
  await assert.rejects(access(join(recut,'C3.png')));
});

test('端到端：源尺寸相同但像素与校平参考已改时，告警并按原参考复切',async()=>{
  const out=join(work,'out');run('solve',jobPath(),out);
  run('sign',join(out,'cover-manifest.json'),'C1');
  // 同尺寸、改一个像素的源。
  const img=decodePNG(await readFile(panoPath()));
  img.data[0]=img.data[0]===255?0:255;
  const modifiedPano=join(work,'pano-mod.png');
  await writeFile(modifiedPano,encodePNG({width:img.width,height:img.height,data:img.data}));
  const manifest=JSON.parse(await readFile(join(out,'cover-manifest.json'),'utf8'));
  manifest.source.path=modifiedPano;
  const modManifest=join(work,'mod-manifest.json');
  await writeFile(modManifest,JSON.stringify(manifest,null,2));
  const job=JSON.parse(await readFile(jobPath(),'utf8'));
  job.anchors=[[0.21,0.4],[0.7,0.45]];
  const modJob=join(work,'job-mod.json');
  await writeFile(modJob,JSON.stringify(job,null,2));
  const recut=join(work,'recut');
  let code=0;
  try{run('recut',modManifest,recut,'--job',modJob);}catch(e){code=e.status;}
  assert.equal(code,4); // 有参考变化但无漂移 → 退出码 4
  const recutManifest=JSON.parse(await readFile(join(recut,'recut-manifest.json'),'utf8'));
  assert.equal(recutManifest.recut.usedFrozenReferences,true);
  assert.deepEqual(recutManifest.recut.changes.map(c=>c.kind).sort(),['leveling','source-pixels']);
  // 复切仍产出与签出时同哈希的成片。
  assert.ok((await readFile(join(out,'C1.png'))).equals(await readFile(join(recut,'C1.png'))));
});

test('端到端：源尺寸变化硬拒绝，未签出清单默认不能复切',async()=>{
  const out=join(work,'out');run('solve',jobPath(),out);
  run('sign',join(out,'cover-manifest.json'),'C1');
  const small=join(work,'small.png');
  await writeFile(small,encodePNG({width:64,height:32,data:new Uint8ClampedArray(64*32*4)}));
  const manifest=JSON.parse(await readFile(join(out,'cover-manifest.json'),'utf8'));
  manifest.source.path=small;
  const wrong=join(work,'wrong.json');
  await writeFile(wrong,JSON.stringify(manifest,null,2));
  assert.throws(()=>run('recut',wrong,join(work,'r1')),/源尺寸已变/);
  const fresh=JSON.parse(await readFile(join(out,'cover-manifest.json'),'utf8'));
  fresh.signOff=null;
  const unsigned=join(work,'unsigned.json');
  await writeFile(unsigned,JSON.stringify(fresh,null,2));
  assert.throws(()=>run('recut',unsigned,join(work,'r2')),/签出机位组/);
});

test('端到端：超预算任务返回非零码并报告仍需张数与未覆盖展品',async()=>{
  const job=JSON.parse(await readFile(jobPath(),'utf8'));
  job.budget=1;
  const budgetJob=join(work,'job-b1.json');
  await writeFile(budgetJob,JSON.stringify(job,null,2));
  let code=0,log='';
  try{run('solve',budgetJob,join(work,'b1'));}catch(e){code=e.status;log=e.stdout+e.stderr;}
  assert.equal(code,2);
  assert.match(log,/超预算，仍需 2 张/);
  assert.match(log,/预算内仍未覆盖：E2, E3/);
});

test('端到端：不能签出未入选最少套图的机位',async()=>{
  const out=join(work,'out');run('solve',jobPath(),out);
  assert.throws(()=>run('sign',join(out,'cover-manifest.json'),'C4'),/不能签出/);
});

test('端到端：清单记录被篡改导致复切漂移时返回退出码 3',async()=>{
  const out=join(work,'out');run('solve',jobPath(),out);
  run('sign',join(out,'cover-manifest.json'),'C1');
  const manifest=JSON.parse(await readFile(join(out,'cover-manifest.json'),'utf8'));
  manifest.outputs.find(o=>o.cameraId==='C1').sha256='0'.repeat(64);
  const tampered=join(work,'tampered.json');
  await writeFile(tampered,JSON.stringify(manifest,null,2));
  let code=0,log='';
  try{run('recut',tampered,join(work,'drift'));}catch(e){code=e.status;log=e.stdout+e.stderr;}
  assert.equal(code,3);
  assert.match(log,/漂移/);
});
