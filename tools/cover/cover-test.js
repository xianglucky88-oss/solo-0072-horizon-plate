import test from 'node:test';
import assert from 'node:assert/strict';
import {sphericalBlock, blockGrid} from '../../projection/spherical-block.js';
import {evaluateCoverage, coverageMatrix} from '../../projection/coverage.js';
import {minimumCover, budgetedPick} from '../../projection/set-cover.js';

// 构造判定时复用的公共规则。
const rules={margin:{top:6,right:6,bottom:6,left:6},minProjectionPx:20,subdivisions:64};
const cam=(over)=>({yaw:0,pitch:0,fov:90,width:320,height:240,...over});

test('跨经缝展品：lon1<lon0 的区块在跨缝机位下仍可完整覆盖',()=>{
  const block=sphericalBlock({id:'seam',lon0:340,lon1:20,lat0:-12,lat1:12});
  assert.equal(block.lonWidth,40);
  // 采样网格经度沿展开轴连续，最大经度不回卷。
  const pts=blockGrid(block,8);
  const lons=pts.map(p=>p.lon);
  // 展开轴连续：经度从 340 一路递增过 360 再到 380（=20°），中间不回卷。
  assert.equal(Math.min(...lons),340);
  assert.ok(Math.max(...lons)>360);
  assert.ok(lons.every(l=>l>=340&&l<=380));
  const headOn=evaluateCoverage(cam({yaw:0}),block,rules);
  assert.equal(headOn.covered,true);
  // 朝相反方向的机位只能看到半球另一侧，必判不覆盖。
  const back=evaluateCoverage(cam({yaw:180}),block,rules);
  assert.equal(back.covered,false);
  assert.ok(back.behind>0);
});

test('宽高比不同的候选：宽画幅与高画幅对同一区块给出不同判定',()=>{
  const tallBlock=sphericalBlock({id:'tall',lon0:-8,lon1:8,lat0:-40,lat1:40});
  const wideCam=cam({id:'w',fov:110,width:400,height:180});
  const tallCam=cam({id:'t',fov:110,width:220,height:320});
  // 高区块在高画幅中完整入画，在矮宽画幅中上下越界。
  assert.equal(evaluateCoverage(tallCam,tallBlock,rules).covered,true);
  const inWide=evaluateCoverage(wideCam,tallBlock,rules);
  assert.equal(inWide.covered,false);
  assert.ok(inWide.reasons.some(r=>r.includes('留量')||r.includes('越出画幅')));
  // 窄画幅（宽高比再次变化）则在左右留量上失败。
  const narrow=cam({id:'n',fov:110,width:120,height:320});
  const inNarrow=evaluateCoverage(narrow,tallBlock,rules);
  assert.equal(inNarrow.covered,false);
});

test('中心在画内但一角越界的候选判为不覆盖，且 centerInFrame 仍为 true',()=>{
  const block=sphericalBlock({id:'corner',lon0:-18,lon1:18,lat0:-32,lat1:32});
  // 抬高俯仰让区块中心仍入画，但底角越过画幅下边缘。
  const tilted=evaluateCoverage(cam({yaw:0,pitch:26,fov:70,width:260,height:300}),block,rules);
  assert.equal(tilted.centerInFrame,true);
  assert.equal(tilted.covered,false);
  assert.ok(tilted.reasons.some(r=>r.includes('留量')||r.includes('越出画幅')));
});

test('两个机位分看半件不算：任何单机位都不产生完整覆盖',()=>{
  const block=sphericalBlock({id:'half',lon0:-70,lon1:70,lat0:-10,lat1:10});
  const left=evaluateCoverage(cam({yaw:-45,fov:60}),block,rules);
  const right=evaluateCoverage(cam({yaw:45,fov:60}),block,rules);
  assert.equal(left.covered,false);
  assert.equal(right.covered,false);
  assert.ok(left.behind>0&&right.behind>0);
});

test('最小集合覆盖：求最少机位数，并列时按输入优先顺序取字典序最小解',()=>{
  const sets=[['A'],['A'],['B','C']];
  const r=minimumCover(sets,['A','B','C']);
  assert.equal(r.feasible,true);
  assert.equal(r.minimum,2);
  // 两组同规模二机位解 [0,2] 与 [1,2]，优先保留含更早机位 0 的 [0,2]。
  assert.deepEqual(r.selected,[0,2]);
  // 调换两个等效 A 机位的输入顺序后，入选的仍是排在更前的那个优先机位。
  const reordered=minimumCover([sets[1],sets[0],sets[2]],['A','B','C']);
  assert.deepEqual(reordered.selected,[0,2]);
  assert.deepEqual(reordered.selected.map(i=>[sets[1],sets[0],sets[2]][i]),[['A'],['B','C']]);
  // 暴力枚举交叉验证最优规模。
  for(let mask=1;mask<(1<<sets.length);mask++){
    const union=new Set();let count=0;
    sets.forEach((s,i)=>{if(mask>>i&1){count++;s.forEach(x=>union.add(x));}});
    if(union.size===3)assert.ok(count>=r.minimum);
  }
});

test('集合覆盖无解时给出无处覆盖的展品清单',()=>{
  const r=minimumCover([['A']],['A','B']);
  assert.equal(r.feasible,false);
  assert.deepEqual(r.uncoverableIds,['B']);
});

test('超预算：报告仍需张数与预算内未覆盖展品',()=>{
  const sets=[['A'],['B'],['C']];
  const r=budgetedPick(sets,['A','B','C'],1);
  assert.equal(r.withinBudget,false);
  assert.equal(r.shortfall,2);
  assert.deepEqual([...r.uncoveredAtBudget].sort(),['B','C']);
});

test('覆盖矩阵与可回查清单：每件展品可回查所有完整覆盖机位',()=>{
  const blocks=[
    sphericalBlock({id:'A',lon0:340,lon1:20,lat0:-10,lat1:10}),
    sphericalBlock({id:'B',lon0:60,lon1:100,lat0:-8,lat1:8})
  ];
  const cameras=[cam({id:'P0',yaw:0}),cam({id:'P1',yaw:80,fov:80,width:400,height:180})];
  const matrix=coverageMatrix(cameras,blocks,rules);
  assert.deepEqual(matrix[0].covers,['A']);
  assert.deepEqual(matrix[1].covers,['B']);
  const solved=minimumCover(matrix.map(r=>r.covers),['A','B']);
  const trace=solved.coverageByBlock.map(t=>({blockId:t.blockId,cameras:t.cameraIndices}));
  assert.deepEqual(trace,[{blockId:'A',cameras:[0]},{blockId:'B',cameras:[1]}]);
});

test('留量与最小投影尺寸达标线生效',()=>{
  const block=sphericalBlock({id:'m',lon0:-22,lon1:22,lat0:-10,lat1:10});
  const base={yaw:0,pitch:0,fov:48,width:320,height:240};
  const tight=evaluateCoverage(base,block,{margin:20,minProjectionPx:0,subdivisions:32});
  assert.equal(tight.covered,false);
  const relaxed=evaluateCoverage(base,block,{margin:0,minProjectionPx:0,subdivisions:32});
  assert.equal(relaxed.covered,true);
  const tooSmall=evaluateCoverage({...base,fov:40,width:64,height:64},
    sphericalBlock({id:'s',lon0:-5,lon1:5,lat0:-4,lat1:4}),
    {margin:0,minProjectionPx:40,subdivisions:32});
  assert.equal(tooSmall.covered,false);
  assert.ok(tooSmall.reasons.some(r=>r.includes('最小投影尺寸')));
});
