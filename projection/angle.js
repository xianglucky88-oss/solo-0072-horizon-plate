export const radians=deg=>deg*Math.PI/180;
export const degrees=rad=>rad*180/Math.PI;
export const mod=(n,d)=>((n%d)+d)%d;
export const clamp=(x,min,max)=>Math.min(max,Math.max(min,x));
