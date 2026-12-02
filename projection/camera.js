import {radians} from './angle.js';
export function camera(settings){
  const {yaw,pitch,fov,width,height}=settings;
  if(![yaw,pitch,fov].every(Number.isFinite)||Math.abs(yaw)>360||Math.abs(pitch)>89||fov<25||fov>120||
     ![width,height].every(n=>Number.isInteger(n)&&n>=32&&n<=1000)||width*height>600000)
    throw Error('方位、俯仰、横向视角或取景尺寸不在允许范围。');
  const a=radians(yaw), b=radians(pitch);
  const forward=[Math.sin(a)*Math.cos(b),Math.sin(b),Math.cos(a)*Math.cos(b)];
  const right=[Math.cos(a),0,-Math.sin(a)];
  const up=[-Math.sin(a)*Math.sin(b),Math.cos(b),-Math.cos(a)*Math.sin(b)];
  return {forward,right,up,tan:Math.tan(radians(fov)/2),settings:{yaw,pitch,fov,width,height}};
}
