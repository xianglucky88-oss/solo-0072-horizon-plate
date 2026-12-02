export const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
export const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
export const scale=(a,n)=>a.map(x=>x*n);
export const norm=a=>Math.hypot(...a);
export const unit=a=>scale(a,1/norm(a));
