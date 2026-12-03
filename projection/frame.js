import {lookup} from './lookup.js';
import {toSource} from './world-frame.js';
import {toRay} from './sphere.js';
import {degrees} from './angle.js';
import {dot} from './vector.js';

// 透视画幅几何：画内判断、源图地标在成片上的落点、边界余量与镜头前后。
const EPS=1e-6;

// 目标像素中心在归一化画幅中的位置（-1..1，x 右、y 下）。
export function normalized(cam,x,y){
  const {width,height}=cam.settings;
  return {sx:2*(x+.5)/width-1,sy:2*(y+.5)/height-1};
}

// 画内即边线也算。
export function inside(cam,x,y){
  const {sx,sy}=normalized(cam,x,y);
  return Math.abs(sx)<=1+EPS&&Math.abs(sy)<=1+EPS;
}

// 边线一个像素以内的稳定余量；用于把“恰好贴着边”的地标判为按采样可翻转。
export function borderMargin(cam,x,y){
  const {width,height}=cam.settings, {sx,sy}=normalized(cam,x,y);
  return Math.min(1-Math.abs(sx),1-Math.abs(sy))*Math.min(width,height)/2;
}

// 成片像素（可含小数）在源图上的落点，与成像使用同一射线。
export function landing(plan,source,x,y){
  const [u,v]=lookup(plan,x,y);
  return {u,v,column:u*source.width,row:v*source.height};
}

// 把源图坐标反投到成片：区分画内、镜头背后、侧面画外三种情况。
export function locate(plan,source,u,v){
  const cam=plan.cam, ray=toSource(plan.frame,toRay(u,v)), {width,height}=cam.settings;
  const facing=dot(ray,cam.forward), norm=Math.hypot(...ray);
  const angle=degrees(Math.acos(Math.max(-1,Math.min(1,facing/norm))));
  if(facing<=0)return {state:'behind',angle};
  const h=dot(ray,cam.right)/facing, w=dot(ray,cam.up)/facing;
  const x=(h/cam.tan+1)*width/2-.5, y=height/2-w/cam.tan*width/2-.5;
  if(Math.abs(h)>1e12||Math.abs(w)>1e12)return {state:'behind',angle};
  if(!inside(cam,x,y))return {state:'outside',x,y,angle};
  const margin=borderMargin(cam,x,y);
  return {state:'inside',x,y,u,v,angle,margin,border:margin<1.01};
}

