import {viewRay} from './view-ray.js';
import {toSource} from './world-frame.js';
import {toUV} from './sphere.js';
export function lookup(plan,x,y){return toUV(toSource(plan.frame,viewRay(plan.cam,x,y)));}
