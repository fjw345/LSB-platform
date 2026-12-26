import { parseBmp } from '../core/bmp-codec';
import type { BmpImage, LsbHeaderMode } from '../types';

export function readImage(data: ArrayBuffer | Uint8Array) {
  const image = parseBmp(data, { maxDimension: 4096, allowUnalignedWidth: true });
  const notes = [...image.warnings];
  if (image.width > 512 || image.height > 512) notes.push('尺寸超过课件的 512 × 512 范围');
  if (image.width % 4) notes.push('宽度不是 4 的倍数，已按行填充读取');
  const mode: LsbHeaderMode = image.width * image.height * image.channels < 40
    ? 'no-header' : 'standard';
  return { image, notes, mode };
}

export function paint(canvas: HTMLCanvasElement, image: Pick<BmpImage, 'width' | 'height'>, pixels: Uint8ClampedArray) {
  canvas.width = image.width;
  canvas.height = image.height;
  canvas.classList.toggle('pixel', Math.max(image.width, image.height) <= 64);
  const context = canvas.getContext('2d')!;
  const frame = context.createImageData(image.width, image.height);
  frame.data.set(pixels);
  context.putImageData(frame, 0, 0);
}

export function download(bytes: Uint8Array, name: string) {
  const file = new Blob([new Uint8Array(bytes)], { type: 'image/bmp' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30_000);
}
