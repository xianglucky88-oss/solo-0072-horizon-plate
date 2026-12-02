import {levelUp} from '../projection/level.js';
export function calibration(initial=[]){
  return {points:initial,up:initial.length===2?levelUp(initial):null,
    add(point){
      if(this.points.length!==1){this.points=[point];this.up=null;return;}
      const next=[...this.points,point], up=levelUp(next);this.points=next;this.up=up;
    }};
}
