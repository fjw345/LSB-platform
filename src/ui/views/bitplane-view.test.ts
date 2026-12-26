import { expect, test } from 'vitest';
import { clearLowBitPlanes, extractBitPlane, parseBmp } from '../../core/bmp-codec';
import { embedSequential } from '../../core/lsb-sequential';
import { createTestBmp4x2, createTestBmp256Truecolor } from '../../fixtures/bmp-generator';
import { highlight } from './bitplane-view';

test('4 × 2 的 ? 在视觉坐标中改变六个像素，清掉最低位后预览一致', () => {
  const source = parseBmp(createTestBmp4x2());
  const { image } = embedSequential(source, '?', { mode: 'no-header' });
  const diff = highlight(extractBitPlane(source, 0), extractBitPlane(image, 0));
  expect(diff.count).toBe(6);
  expect(diff.first).toBe(0);
  expect(Array.from(diff.pixels.slice(0, 4))).toEqual([255, 136, 48, 255]);
  expect(highlight(clearLowBitPlanes(source, 1), clearLowBitPlanes(image, 1)).count).toBe(0);
});

test('真彩图各通道仅 Bit 0 存在差异', () => {
  const source = parseBmp(createTestBmp256Truecolor());
  const { image } = embedSequential(source, '色彩与亮度');
  for (const channel of ['r', 'g', 'b'] as const) {
    for (let bit = 0; bit < 8; bit++) {
      const diff = highlight(extractBitPlane(source, bit, channel), extractBitPlane(image, bit, channel));
      expect(diff.count > 0).toBe(bit === 0);
    }
  }
});
