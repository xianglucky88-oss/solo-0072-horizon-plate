import {camera} from './camera.js';
import {blockGrid, sphericalBlock} from './spherical-block.js';
import {toRay} from './sphere.js';
import {radians} from './angle.js';

export function normalizeMargin(margin){
  const m=Number.isInteger(margin)?{top:margin,right:margin,bottom:margin,left:margin}:{...margin};
  for(const side of ['top','right','bottom','left'])
    if(!Number.isInteger(m[side])||m[side]<0)throw Error(`留量 ${side} 需为非负整数。`);
  return m;
}

// 区块上的一个采样点在机位画幅中的归一化位置（像素坐标以像素中心计）。
// 返回 null 表示该点位于机位后方或恰在成像平面的侧后向，无法入画。
function projected(cam,ray){
  const depth=cam.forward[0]*ray[0]+cam.forward[1]*ray[1]+cam.forward[2]*ray[2];
  if(depth<=0)return null;
  const side=cam.right[0]*ray[0]+cam.right[1]*ray[1]+cam.right[2]*ray[2];
  const upc=cam.up[0]*ray[0]+cam.up[1]*ray[1]+cam.up[2]*ray[2];
  const {width,height}=cam.settings;
  const x=width/2+side/depth*width/(2*cam.tan)-0.5;
  const y=height/2-upc/depth*width/(2*cam.tan)-0.5;
  return {x,y,depth};
}

function centerRay(block){
  const lon=radians(block.lon0+block.lonWidth/2),lat=radians(block.lat0+block.latWidth/2);
  return toRay(0.5+lon/(2*Math.PI),0.5-lat/Math.PI);
}

// 判定一个机位能否完整覆盖一个展品区块。
// 覆盖=全部采样点（边+角+内部）同处一张投影内，四周满足留量，且最小投影尺寸达标。
export function evaluateCoverage(camSettings,blockInput,options={}){
  const cam=camera(camSettings);
  const block=sphericalBlock(blockInput);
  const margin=normalizeMargin(options.margin??0);
  const minProjection=options.minProjectionPx??0;
  if(!Number.isInteger(minProjection)||minProjection<0)throw Error('最小投影尺寸需为非负整数。');
  const subdivisions=options.subdivisions??48;
  const points=blockGrid(block,subdivisions);
  const {width,height}=cam.settings;
  const minX=0.5+margin.left, maxX=width-1.5-margin.right;
  const minY=0.5+margin.top, maxY=height-1.5-margin.bottom;
  let xMin=Infinity,xMax=-Infinity,yMin=Infinity,yMax=-Infinity,behind=0;
  for(const p of points){
    const q=projected(cam,p.ray);
    if(q===null){behind++;continue;}
    if(q.x<xMin)xMin=q.x;if(q.x>xMax)xMax=q.x;
    if(q.y<yMin)yMin=q.y;if(q.y>yMax)yMax=q.y;
  }
  // 有点位于后方时，透视投影在成像半球外发散，投影框不具几何意义，直接置空。
  const validBox=behind===0;
  const projectedWidth=validBox?xMax-xMin:null;
  const projectedHeight=validBox?yMax-yMin:null;
  const centerProjected=projected(cam,centerRay(block));
  const centerInFrame=centerProjected!==null&&
    centerProjected.x>=0&&centerProjected.x<=width-1&&
    centerProjected.y>=0&&centerProjected.y<=height-1;
  const reasons=[];
  if(behind>0)reasons.push(`区块有 ${behind} 个采样点位于机位后方或越出成像半球（两个机位分看半件不算覆盖）`);
  if(validBox&&(xMin<minX||xMax>maxX||yMin<minY||yMax>maxY))
    reasons.push('区块投影未满足四边留量或一角越出画幅');
  const smallest=validBox?Math.min(projectedWidth,projectedHeight):null;
  if(smallest!==null&&smallest+1<minProjection)
    reasons.push(`最小投影尺寸 ${smallest.toFixed(1)}px 小于要求 ${minProjection}px`);
  return {covered:reasons.length===0,blockId:block.id,
    projectedBox:validBox?{xMin,xMax,yMin,yMax,width:projectedWidth,height:projectedHeight,smallest}:null,
    centerInFrame,margin,sampleCount:points.length,behind,
    minProjectionPx:minProjection,reasons};
}

// 对一批按输入优先顺序排列的机位预计算覆盖矩阵。
export function coverageMatrix(cameras,blocks,options={}){
  return cameras.map((camSettings,index)=>{
    const details=blocks.map(block=>evaluateCoverage(camSettings,block,options));
    return {cameraIndex:index,cameraId:camSettings.id??String(index),
      covers:details.filter(d=>d.covered).map(d=>d.blockId),details};
  });
}
