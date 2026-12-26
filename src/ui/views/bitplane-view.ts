import { clearLowBitPlanes, extractBitPlane } from '../../core/bmp-codec';
import type { BitPlaneChannel, BmpImage } from '../../types';
import { button, canvas, el, number, select, text } from '../dom';
import { paint } from '../image';

// 仅比较当前显示的两帧，不定义或替代实验模块的全图统计接口。
export function highlight(before: Uint8ClampedArray, after: Uint8ClampedArray) {
  const pixels = new Uint8ClampedArray(before.length);
  let count = 0, first = -1;
  for (let i = 0; i < pixels.length; i += 4) {
    const different = before[i] !== after[i] || before[i+1] !== after[i+1] || before[i+2] !== after[i+2];
    if (different) {
      if (!count) first = i / 4;
      count++;
    }
    pixels[i] = different ? 255 : 18;
    pixels[i+1] = different ? 136 : 41;
    pixels[i+2] = different ? 48 : 52;
    pixels[i+3] = 255;
  }
  return { pixels, count, first };
}

type Pair = { original: BmpImage; carrier?: BmpImage };

export function initPlanes(getImages: () => Pair) {
  let rebuild = false, bit = 0, cleared = 1, focused = false;
  const channel = select('channel');
  const steps = el('steps');

  function configure() {
    const { original } = getImages();
    const previous = channel.value;
    channel.replaceChildren();
    if (original.bitCount === 8) {
      channel.add(new Option('灰度', 'gray'));
    } else {
      if (rebuild) channel.add(new Option('全部 RGB', 'all'));
      for (const [key, label] of [['r', '红色 R'], ['g', '绿色 G'], ['b', '蓝色 B']]) {
        channel.add(new Option(label, key));
      }
      if (!rebuild && ['r', 'g', 'b'].includes(previous)) channel.value = previous;
    }
    channel.disabled = original.bitCount === 8;
    button('single').setAttribute('aria-pressed', String(!rebuild));
    button('rebuild').setAttribute('aria-pressed', String(rebuild));
    steps.replaceChildren();
    steps.setAttribute('aria-label', rebuild ? '清除的低位数' : '选择位平面');
    for (let n = 0; n <= (rebuild ? 8 : 7); n++) {
      const item = document.createElement('button');
      item.textContent = String(n);
      item.setAttribute('aria-label', rebuild ? `去除低 ${n} 位` : `Bit ${n}`);
      item.onclick = () => {
        if (rebuild) cleared = n;
        else bit = n;
        render();
      };
      steps.append(item);
    }
    render();
  }

  function render(zoom = false) {
    const { original, carrier } = getImages();
    const active = rebuild ? cleared : bit;
    Array.from(steps.children).forEach((item, i) => item.setAttribute('aria-pressed', String(i === active)));
    const selected = channel.value === 'all' ? undefined : channel.value as BitPlaneChannel;
    const frame = (bmp: BmpImage) => rebuild
      ? clearLowBitPlanes(bmp, cleared, selected)
      : extractBitPlane(bmp, bit, selected);
    const before = frame(original);
    const after = carrier && frame(carrier);
    const diff = after && highlight(before, after);
    const tag = rebuild ? `清除 ${cleared} 位` : 'Bit ' + bit;
    text('beforeLabel', tag);
    text('afterLabel', carrier ? tag : '');
    text('description', rebuild ? `将最低的 ${cleared} 位清零，观察重建图像`
      : `Bit ${bit}${bit === 0 ? ' · 最低有效位 (LSB)' : bit === 7 ? ' · 最高有效位 (MSB)' : ''}，黑色表示 0，白色表示 1`);
    canvas('after').hidden = canvas('diff').hidden = !after;
    el('afterEmpty').hidden = el('diffEmpty').hidden = !!after;
    text('changed', diff ? number(diff.count) + ' 像素' : '');
    const { width, height } = original;
    const w = Math.min(32, width), h = Math.min(24, height);
    const canZoom = !!diff?.count && (width > w || height > h);
    focused = zoom && canZoom;
    button('focus').disabled = !canZoom;
    text('focus', focused ? '显示全图' : '放大首处差异');
    const x = diff ? diff.first % width : 0;
    const y = diff ? Math.floor(diff.first / width) : 0;
    function draw(id: string, rgba: Uint8ClampedArray) {
      if (!focused) return paint(canvas(id), original, rgba);
      const left = Math.max(0, Math.min(x - Math.floor(w/2), width - w));
      const top = Math.max(0, Math.min(y - Math.floor(h/2), height - h));
      const crop = new Uint8ClampedArray(w * h * 4);
      for (let row = 0; row < h; row++) {
        const offset = ((row + top) * width + left) * 4;
        crop.set(rgba.subarray(offset, offset + w * 4), row * w * 4);
      }
      paint(canvas(id), { width: w, height: h }, crop);
    }
    draw('before', before);
    if (after && diff) {
      draw('after', after);
      draw('diff', diff.pixels);
    }
    text('legend', !diff ? '嵌入后可同时查看两幅图和差异。'
      : diff.count ? `橙色标出当前视图的不同像素。首处差异位于 (${x}, ${y})，坐标从左上角 (0, 0) 起算。数量按整幅图统计。`
      : '当前视图的像素完全一致。顺序 LSB 仅改变最低位，可切换至 Bit 0 查看。');
  }

  button('focus').onclick = () => render(!focused);
  button('single').onclick = () => { rebuild = false; configure(); };
  button('rebuild').onclick = () => { rebuild = true; configure(); };
  channel.onchange = () => render();
  for (const id of ['home', 'observe', 'back']) {
    button(id).onclick = () => {
      const active = id === 'observe';
      el('workspace').hidden = active;
      el('planes').hidden = !active;
      button('home').setAttribute('aria-pressed', String(!active));
      button('observe').setAttribute('aria-pressed', String(active));
      if (active) configure();
      if (id === 'back') button('home').focus();
    };
  }
}
