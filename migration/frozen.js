import {norm} from '../projection/vector.js';
import {degrees,radians} from '../projection/angle.js';
import {toDatum} from './datum.js';

// 冻结相机：直接保存源图原生坐标中的三轴，不再绑定任何 yaw/pitch 控件。
// 迁移后旧成片可能相对新基准带倾斜，因此必须绕开控件可表达范围，按真实射线复切。
export function freezeCamera(basis){
  const {forward,right,up,tan,width,height}=basis;
  for(const v of [forward,right,up])
    if(!Array.isArray(v)||v.length!==3||v.some(n=>!Number.isFinite(n))||Math.abs(norm(v)-1)>1e-6)
      throw Error('冻结相机的三轴必须是单位向量。');
  if(!Number.isFinite(tan)||tan<=0)throw Error('冻结相机缺少有效的焦距参数。');
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1)throw Error('冻结相机画幅无效。');
  return {forward:[...forward],right:[...right],up:[...up],tan,width,height,
    settings:{fov:degrees(2*Math.atan(tan)),width,height}};
}

// 与 projection/view-ray.js 完全一致的成像射线公式，保证像素定位不变。
export function frozenRay(frozen,x,y){
  const h=(2*(x+.5)-frozen.width)/frozen.width*frozen.tan;
  const v=(frozen.height-2*(y+.5))/frozen.width*frozen.tan;
  return [0,1,2].map(i=>frozen.forward[i]+frozen.right[i]*h+frozen.up[i]*v);
}

// 旧控件可表达的相机无横滚：right 必须落在基准地平面上。
// 由中心锚（forward）与基准反推符合旧视角控件约束的三轴。
export function basisFromCenter(datum,forwardRay){
  const f=toDatum(datum,forwardRay);
  const n=norm(f);
  if(n<1e-9)throw Error('中心锚射线无效。');
  const F=f.map(x=>x/n);
  const yaw=Math.atan2(F[0],F[2]);
  const pitch=Math.asin(Math.max(-1,Math.min(1,F[1])));
  // 旧 camera.js 的构造（在基准坐标内复刻）。
  const forward=[Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),Math.cos(yaw)*Math.cos(pitch)];
  const right=[Math.cos(yaw),0,-Math.sin(yaw)];
  const up=[-Math.sin(yaw)*Math.sin(pitch),Math.cos(pitch),-Math.cos(yaw)*Math.sin(pitch)];
  return {forward,right,up,yaw:degrees(yaw),pitch:degrees(pitch)};
}

// 在给定基准内读取相机的 yaw/pitch/roll。roll 不再被旧控件约束，可能非零。
export function readingsInDatum(datum,frozen){
  const F=toDatum(datum,frozen.forward);
  const R=toDatum(datum,frozen.right);
  const U=toDatum(datum,frozen.up);
  const yaw=degrees(Math.atan2(F[0],F[2]));
  const pitch=degrees(Math.asin(Math.max(-1,Math.min(1,F[1]))));
  // 相机上轴相对无横滚上轴（forward 绕 right 抬升）的转角。
  const noRollUp=[-Math.sin(radians(yaw))*Math.sin(radians(pitch)),
    Math.cos(radians(pitch)),-Math.cos(radians(yaw))*Math.sin(radians(pitch))];
  const roll=degrees(Math.atan2(
    U[0]*noRollUp[2]-U[2]*noRollUp[0],
    U[0]*noRollUp[0]+U[1]*noRollUp[1]+U[2]*noRollUp[2]));
  return {yaw,pitch,roll,fov:frozen.settings.fov};
}
