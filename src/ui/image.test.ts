import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { serializeBmp, toRgbaFrame } from '../core/bmp-codec';
import { embedSequential, extractSequential } from '../core/lsb-sequential';
import { createGrayscaleBmp } from '../fixtures/bmp-generator';
import { readImage } from './image';

const folder = join('pic', '可供选用的图片');
const pictures = readdirSync(folder, { recursive: true, encoding: 'utf8' })
  .filter(name => /\.bmp$/i.test(name));

test('界面读取全部官方样本，序列化后保留头部与像素数据', () => {
  expect(pictures).toHaveLength(34);
  for (const file of pictures) {
    const data = new Uint8Array(readFileSync(join(folder, file)));
    const { image, notes } = readImage(data);
    const copy = readImage(serializeBmp(image)).image;
    expect(Buffer.compare(image.pixelData, copy.pixelData), file).toBe(0);
    expect(Buffer.compare(image.headerBytes, copy.headerBytes), file).toBe(0);
    expect(toRgbaFrame(image).length).toBe(image.width * image.height * 4);
    if (/test14\.bmp$/i.test(file)) expect(notes.join('')).toContain('512');
  }
});

test.each([['4x2.bmp', '?'], ['4x4.bmp', '?S']])('教学模式实际样本 %s 保存并重读', (file, value) => {
  const path = pictures.find(name => name.toLowerCase().endsWith(file))!;
  const { image, mode } = readImage(new Uint8Array(readFileSync(join(folder, path))));
  expect(mode).toBe('no-header');
  const out = embedSequential(image, value, { mode });
  expect(extractSequential(readImage(serializeBmp(out.image)).image, { mode }).text).toBe(value);
  expect(() => embedSequential(image, 'AbCd', { mode })).toThrow(/超过/);
});

test('非对齐宽度显示提示，超过安全上限的图片被拒绝', () => {
  expect(readImage(createGrayscaleBmp(5, 3)).notes.join('')).toContain('4 的倍数');
  expect(() => readImage(createGrayscaleBmp(4100, 1))).toThrow(/4096/);
});
