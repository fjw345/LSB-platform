import { createTruecolorBmp } from '../fixtures/bmp-generator';

// 用样本生成器的像素回调绘制固定的日落湖景，不加载外部图片。
export function landscape(): Uint8Array {
  const width = 384, height = 288;
  const scene = new Uint32Array(width * height);
  let seed = 197;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  function line(x: number, y: number, length: number, color: number) {
    if (y < 0 || y >= height) return;
    const start = Math.max(0, Math.floor(x));
    const end = Math.min(width, Math.floor(x + length));
    if (end > start) scene.fill(color, y * width + start, y * width + end);
  }
  function mix(a: number, b: number, t: number) {
    let rgb = 0;
    for (const shift of [0, 8, 16]) {
      rgb |= Math.round(((a >> shift) & 255) * (1-t) + ((b >> shift) & 255) * t) << shift;
    }
    return rgb;
  }
  for (let y = 0; y < 180; y++) {
    const sky = y < 58 ? mix(0x68c9d3, 0xffd8a8, y/58) : mix(0xffd8a8, 0xff895f, (y-58)/122);
    line(0, y, width, sky);
    if (Math.abs(y-93) < 39) {
      const r = Math.sqrt(39**2 - (y-93)**2);
      line(224-r, y, 2*r, 0xfff4c8);
    }
  }
  for (const [x,y,w] of [[16,58,120],[265,82,95],[112,102,74],[303,34,110],[-40,86,83]]) {
    for (let n=0;n<35;n++) {
      const f=random();
      line(x+f*w, y-Math.round(random()*10*Math.sin(f*Math.PI)), random()*w*.4, 0xffe8bf);
    }
  }
  function pine(x: number, base: number, h: number, color: number) {
    for (let j=0;j<h;j++) {
      const r = j*(.08+.09*random()+.07*((j*5/h)%1));
      line(x-r,base-h+j,2*r+1,color);
    }
  }
  function ridge(points: number[], color: number, trees: number) {
    let noise = 0;
    for (let x=0;x<width;x++) {
      const p=x/width*(points.length-1), i=Math.floor(p);
      noise = noise*.86 + (random()-.5)*3;
      const top = Math.round(points[i]+(points[i+1]-points[i])*(p-i)+noise);
      for (let y=top;y<180;y++) scene[y*width+x]=color;
      if (trees && random()<.5) pine(x,top+3,Math.floor(trees*random())+4,color);
    }
  }
  ridge([62,92,97,126,103,121,133,108,86,100,74],0xdd9080,0);
  ridge([110,85,120,132,145,135,149,127,139,100,112],0x97788a,0);
  ridge([102,124,139,147,164,160,148,154,131,118,80],0x4a7082,0);
  ridge([88,119,145,154,174,180,175,168,166,148,122],0x215666,10);
  ridge([119,144,169,174,180,185,182,173,167,149],0x103c4b,16);
  for(let y=180;y<height;y++) {
    const t=(y-180)/(height-180);
    line(0,y,width,mix(0xffbd87,0x468d9c,t**.65));
    for(let n=0;n<45;n++) {
      const x=Math.floor(random()*width);
      const reflection=scene[(179-Math.floor(t*90))*width+x];
      const light=Math.abs(x-224)<(7+random()*27) && random()>.28;
      line(x,y,random()*32,light?0xffe799:mix(reflection,0x64b8b5,.2+random()*.7));
    }
  }
  for (const [x,y] of [[139,48],[157,57],[173,40],[276,66]]) {
    for (let n=-6;n<=6;n++) line(x+n,y-Math.round(Math.sqrt(Math.abs(n))*1.4),1,0x153c4b);
  }
  for(let x=0;x<width;x++) {
    const y0=Math.round(299-90*Math.exp(-x/72)-105*Math.exp((x-width)/80)+4*random());
    for(let y=y0;y<height;y++) scene[y*width+x]=0x0b2d38;
    if (random()>.58) pine(x,y0+6,Math.floor((height-y0+16)*random()),0x0b2d38);
  }
  for(const [x,y,h] of [[22,240,154],[51,251,110],[79,273,80],[311,280,90],[349,242,137],[375,220,165]]) {
    pine(x,y,h,0x092935);
  }
  return createTruecolorBmp(width,height,{pixel(x,y) {
    const rgb=scene[y*width+x];
    return [rgb>>16,(rgb>>8)&255,rgb&255];
  }});
}
