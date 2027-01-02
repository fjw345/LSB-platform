/**
 * 纯二进制 BMP 剪裁器与抗剪裁实验验证模块（成员 B / 任务 3.6，必做实验三）
 *
 * 按上、下、左、右像素边距从视觉坐标系剪裁原始 BMP，保留原扫描行方向（biHeight 符号）
 * 与 8 位调色板，自动重算 4 字节行对齐步长并重写 BITMAPFILEHEADER / BITMAPINFOHEADER，
 * 输出可合法回读的剪裁后 BMP 字节流与解析对象，并支持直接执行提取误码率对比。
 */

import type {
  BmpImage,
  CropMargins,
  ExtractResult,
  LsbHeaderMode,
} from '../types';
import { encodeBmp, parseBmp } from '../core/bmp-codec';
import { extractKeyedInterval } from '../core/lsb-keyed-interval';
import { encodeUtf8, extractSequential } from '../core/lsb-sequential';
import { computePayloadMetrics, type PayloadMetrics } from './metrics';

export type CropErrorCode = 'INVALID_MARGIN' | 'INVALID_CROP_SIZE';

/** 剪裁参数错误 */
export class CropError extends Error {
  readonly code: CropErrorCode;

  constructor(code: CropErrorCode, message: string) {
    super(message);
    this.name = 'CropError';
    this.code = code;
  }
}

/** 纯二进制 BMP 剪裁结果 */
export interface CropResult {
  /** 重新解析后的剪裁 BMP 内存模型 */
  image: BmpImage;
  /** 合法写出（含新文件头与 4 字节行对齐填充）的 BMP 字节流 */
  bmpBytes: Uint8Array;
  /** 实际应用的四向剪裁边距 */
  margins: CropMargins;
}

/** 抗剪裁实验选项 */
export interface CropExperimentOptions {
  /** 上、下、左、右剪裁像素数 */
  margins: CropMargins;
  /** 原始嵌入信息（字符串或 UTF-8 字节） */
  originalMessage: string | Uint8Array;
  /** 提取算法，缺省为顺序 LSB */
  algorithm?: 'sequential' | 'keyed';
  /** 顺序 LSB 长度头模式，缺省为 standard */
  mode?: LsbHeaderMode;
  /** 带密钥随机间隔算法的密钥 */
  key?: string;
  /** 带密钥随机间隔算法的最大步长 K */
  maxStep?: number;
}

/** 抗剪裁实验结果 */
export interface CropExperimentResult {
  /** 剪裁后图像对象 */
  croppedImage: BmpImage;
  /** 剪裁后合法 BMP 字节流 */
  bmpBytes: Uint8Array;
  /** 实际应用的四向剪裁边距 */
  margins: CropMargins;
  /** 未传参考长度的盲提取结果 */
  blindExtracted: ExtractResult;
  /** 按参考消息长度执行容错提取的结果 */
  extracted: ExtractResult;
  /** 载荷比特误码率与字节匹配率 */
  payloadMetrics: PayloadMetrics;
}

function validateMargins(margins: CropMargins): CropMargins {
  const entries: readonly [string, number][] = [
    ['top', margins.top],
    ['bottom', margins.bottom],
    ['left', margins.left],
    ['right', margins.right],
  ];
  for (const [name, value] of entries) {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new CropError('INVALID_MARGIN', `剪裁边距 ${name} 必须为非负整数，当前为 ${value}`);
    }
  }
  return {
    top: margins.top,
    bottom: margins.bottom,
    left: margins.left,
    right: margins.right,
  };
}

/**
 * 纯二进制剪裁 BMP：不依赖任何图片库，按视觉方向裁切像素后重新编码并回读校验。
 */
export function cropBmp(image: BmpImage, margins: CropMargins): CropResult {
  const validMargins = validateMargins(margins);
  const { top, bottom, left, right } = validMargins;
  const newWidth = image.width - left - right;
  const newHeight = image.height - top - bottom;

  if (newWidth <= 0 || newHeight <= 0) {
    throw new CropError(
      'INVALID_CROP_SIZE',
      `剪裁后图像尺寸必须大于 0：原尺寸 ${image.width}x${image.height}，边距上${top}/下${bottom}/左${left}/右${right} 将得到 ${newWidth}x${newHeight}`,
    );
  }

  const { channels, bottomUp, rowStride, pixelData } = image;
  const newActiveRowBytes = newWidth * channels;
  const newPixels = new Uint8Array(newActiveRowBytes * newHeight);
  const leftByteOffset = left * channels;

  for (let newFileRow = 0; newFileRow < newHeight; newFileRow += 1) {
    const newVisualY = bottomUp ? newHeight - 1 - newFileRow : newFileRow;
    const srcVisualY = top + newVisualY;
    const srcFileRow = bottomUp ? image.height - 1 - srcVisualY : srcVisualY;
    const srcStart = srcFileRow * rowStride + leftByteOffset;
    const dstStart = newFileRow * newActiveRowBytes;
    newPixels.set(pixelData.subarray(srcStart, srcStart + newActiveRowBytes), dstStart);
  }

  const bmpBytes = encodeBmp({
    width: newWidth,
    height: newHeight,
    bitCount: image.bitCount,
    pixels: newPixels,
    bottomUp,
    ...(image.bitCount === 8 ? { palette: image.palette } : {}),
  });

  const cropped = parseBmp(bmpBytes, {
    allowUnalignedWidth: true,
    maxDimension: Math.max(512, newWidth, newHeight),
  });

  return {
    image: cropped,
    bmpBytes,
    margins: validMargins,
  };
}

/**
 * 执行完整的抗剪裁鲁棒性实验：剪裁 → 盲提取/定长容错提取 → 统计载荷误码率。
 */
export function runCropExperiment(
  carrierImage: BmpImage,
  options: CropExperimentOptions,
): CropExperimentResult {
  const algorithm = options.algorithm ?? 'sequential';
  const originalBytes =
    typeof options.originalMessage === 'string'
      ? encodeUtf8(options.originalMessage)
      : options.originalMessage;
  const crop = cropBmp(carrierImage, options.margins);

  const blindExtracted =
    algorithm === 'keyed'
      ? extractKeyedInterval(crop.image, {
          key: options.key,
          maxStep: options.maxStep,
        })
      : extractSequential(crop.image, {
          mode: options.mode,
        });

  const extracted =
    algorithm === 'keyed'
      ? extractKeyedInterval(crop.image, {
          key: options.key,
          maxStep: options.maxStep,
          expectedByteLength: originalBytes.length,
        })
      : extractSequential(crop.image, {
          mode: options.mode,
          expectedByteLength: originalBytes.length,
        });

  const payloadMetrics = computePayloadMetrics(originalBytes, extracted.bytes);

  return {
    croppedImage: crop.image,
    bmpBytes: crop.bmpBytes,
    margins: crop.margins,
    blindExtracted,
    extracted,
    payloadMetrics,
  };
}
