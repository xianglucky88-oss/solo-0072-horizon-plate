export function values(form){
  // 表单以具名控件读取；元素没有 namedItem 时按属性名回退。
  const field=key=>form.elements.namedItem?form.elements.namedItem(key):form.elements[key];
  return Object.fromEntries(['yaw','pitch','fov','width','height'].map(key=>[key,field(key).valueAsNumber]));
}
