export function values(form){
  return Object.fromEntries(['yaw','pitch','fov','width','height'].map(key=>[key,form.elements.namedItem(key).valueAsNumber]));
}
