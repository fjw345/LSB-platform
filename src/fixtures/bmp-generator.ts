/**
 * 纯字节标准测试 BMP 生成器（成员 A / 任务 2.3）
 *
 * 不读取任何外部图片资源、不调用浏览器图像编码 API；所有测试 BMP 均通过
 * `encodeBmp` 直接拼装头部与像素字节生成，可走与外部导入完全相同的解析管线。
 */

import { encodeBmp } from '../core/bmp-codec';

/** 灰度像素回调：参数为视觉坐标（左上角为 (0,0)），返回 0..255 灰度值 */
export type GrayscalePixelFn = (x: number, y: number, width: number, height: number) => number;

/** 真彩像素回调：返回 [R, G, B]（0..255） */
export type TruecolorPixelFn = (
  x: number,
  y: number,
  width: number,
  height: number,
) => readonly [number, number, number];

export interface GrayscaleBmpOptions {
  /** 自定义像素回调，缺省为对角灰度渐变（低比特恒为 0，便于观察 LSB 修改） */
  pixel?: GrayscalePixelFn;
  /** 是否自底向上存储，默认 true */
  bottomUp?: boolean;
}

export interface TruecolorBmpOptions {
  /** 自定义像素回调，缺省为水平/垂直渐变加棋盘蓝分量 */
  pixel?: TruecolorPixelFn;
  /** 是否自底向上存储，默认 true */
  bottomUp?: boolean;
}

function clampByte(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(255, Math.max(0, Math.round(value)));
}

const defaultGrayscalePixel: GrayscalePixelFn = (x, y, width, height) => {
  const denominator = Math.max(1, width - 1 + (height - 1));
  const value = Math.round(((x + y) * 255) / denominator);
  // 低比特置 0：嵌入前所有像素 LSB 均为 0，便于肉眼/测试观察被修改位置
  return value & 0xfe;
};

const defaultTruecolorPixel: TruecolorPixelFn = (x, y, width, height) => {
  const r = width <= 1 ? 128 : Math.round((x * 255) / (width - 1));
  const g = height <= 1 ? 128 : Math.round((y * 255) / (height - 1));
  const b = (x + y) % 2 === 0 ? 64 : 192;
  return [r, g, b];
};

/** 生成 8 位 256 级线性灰度 BMP 字节流 */
export function createGrayscaleBmp(
  width: number,
  height: number,
  options: GrayscaleBmpOptions = {},
): Uint8Array {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new RangeError(`非法的图像尺寸 ${width}x${height}`);
  }
  const pixel = options.pixel ?? defaultGrayscalePixel;
  const bottomUp = options.bottomUp !== false;
  const pixels = new Uint8Array(width * height);

  for (let fileRow = 0; fileRow < height; fileRow += 1) {
    const visualY = bottomUp ? height - 1 - fileRow : fileRow;
    for (let x = 0; x < width; x += 1) {
      pixels[fileRow * width + x] = clampByte(pixel(x, visualY, width, height));
    }
  }

  return encodeBmp({ width, height, bitCount: 8, pixels, bottomUp });
}

/** 生成 24 位真彩 BMP 字节流（文件内每像素按 B、G、R 存放） */
export function createTruecolorBmp(
  width: number,
  height: number,
  options: TruecolorBmpOptions = {},
): Uint8Array {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new RangeError(`非法的图像尺寸 ${width}x${height}`);
  }
  const pixel = options.pixel ?? defaultTruecolorPixel;
  const bottomUp = options.bottomUp !== false;
  const channels = 3;
  const pixels = new Uint8Array(width * height * channels);

  for (let fileRow = 0; fileRow < height; fileRow += 1) {
    const visualY = bottomUp ? height - 1 - fileRow : fileRow;
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = pixel(x, visualY, width, height);
      const offset = (fileRow * width + x) * channels;
      pixels[offset] = clampByte(b);
      pixels[offset + 1] = clampByte(g);
      pixels[offset + 2] = clampByte(r);
    }
  }

  return encodeBmp({ width, height, bitCount: 24, pixels, bottomUp });
}

/** 内置标准测试样本标识 */
export type BuiltInTestImageId = '4x2' | '4x4' | 'gray-256' | 'truecolor-256';

export interface BuiltInTestImage {
  id: BuiltInTestImageId;
  label: string;
  fileName: string;
  width: number;
  height: number;
  bitCount: 8 | 24;
}

/** 课程第 27 页微型测试图与常规标准测试图元数据，供工作台按钮直接渲染 */
export const BUILT_IN_TEST_IMAGES: readonly BuiltInTestImage[] = [
  { id: '4x2', label: '4x2 灰度', fileName: '4x2.bmp', width: 4, height: 2, bitCount: 8 },
  { id: '4x4', label: '4x4 灰度', fileName: '4x4.bmp', width: 4, height: 4, bitCount: 8 },
  { id: 'gray-256', label: '256x256 灰度', fileName: '256x256-gray.bmp', width: 256, height: 256, bitCount: 8 },
  {
    id: 'truecolor-256',
    label: '256x256 真彩',
    fileName: '256x256-truecolor.bmp',
    width: 256,
    height: 256,
    bitCount: 24,
  },
];

export function createTestBmp4x2(): Uint8Array {
  return createGrayscaleBmp(4, 2);
}

export function createTestBmp4x4(): Uint8Array {
  return createGrayscaleBmp(4, 4);
}

export function createTestBmp256Grayscale(): Uint8Array {
  return createGrayscaleBmp(256, 256);
}

export function createTestBmp256Truecolor(): Uint8Array {
  return createTruecolorBmp(256, 256);
}

/** 按内置样本标识生成对应 BMP 字节流 */
export function createBuiltInTestBmp(id: BuiltInTestImageId): Uint8Array {
  switch (id) {
    case '4x2':
      return createTestBmp4x2();
    case '4x4':
      return createTestBmp4x4();
    case 'gray-256':
      return createTestBmp256Grayscale();
    case 'truecolor-256':
      return createTestBmp256Truecolor();
    default: {
      const exhaustive: never = id;
      throw new RangeError(`未知的内置测试图标识：${String(exhaustive)}`);
    }
  }
}
