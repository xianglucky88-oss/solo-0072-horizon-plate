import {cross,norm,scale,unit} from './vector.js';
import {toRay} from './sphere.js';
import {anchorPair} from './anchors.js';
export function levelUp(points){
  const [a,b]=anchorPair(points).map(p=>toRay(...p));
  const axis=cross(a,b);
  if(norm(axis)<0.07) throw Error('两点过近或近于正对，无法确定地平线。');
  const normal=unit(axis);
  if(Math.abs(normal[1])<0.13) throw Error('地平线过陡，请重新标定。');
  return normal[1]>0?normal:scale(normal,-1);
}
