/**
 * 图像质量与载荷误码率量化指标计算模块（成员 B / 任务 3.4）
 *
 * 按视觉像素坐标 (x, y) 对齐比较两幅 BMP（正确处理 biHeight 正/负扫描行方向），
 * 跳过每行末尾的 4 字节对齐填充字节，输出 MSE、PSNR、修改字节占比、BER、
 * 字节匹配率与逐像素 LSB 差异掩码。
 */

import type { BmpImage, ExperimentMetrics } from '../types';
import { encodeUtf8 } from '../core/lsb-sequential';

const POPCOUNT_4BIT = [0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4];

/** 指标计算参数不匹配错误 */
export class MetricsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MetricsError';
  }
}

/** 两幅图像之间的视觉与载体字节统计指标 */
export interface ImageMetrics {
  mse: number;
  psnr: number;
  modifiedCarrierBytes: number;
  modifiedCarrierRatio: number;
  totalCarrierBytes: number;
  lsbDiffMask: Uint8Array;
}

/** 原始载荷与提取载荷之间的误码率与字节匹配率 */
export interface PayloadMetrics {
  bitErrors: number;
  comparedBits: number;
  ber: number;
  matchedBytes: number;
  comparedBytes: number;
  byteMatchRate: number;
}

function popcount8(value: number): number {
  const byte = value & 0xff;
  return POPCOUNT_4BIT[byte >>> 4] + POPCOUNT_4BIT[byte & 0x0f];
}

function assertCompatibleImages(reference: BmpImage, target: BmpImage): void {
  if (reference.width !== target.width || reference.height !== target.height) {
    throw new MetricsError(
      `图像尺寸不一致：参考图为 ${reference.width}x${reference.height}，目标图为 ${target.width}x${target.height}`,
    );
  }
  if (reference.bitCount !== target.bitCount) {
    throw new MetricsError(
      `图像位深不一致：参考图为 ${reference.bitCount} 位，目标图为 ${target.bitCount} 位`,
    );
  }
}

/**
 * 计算两幅同尺寸同位深 BMP 间的 MSE、PSNR、修改载体字节数/占比与逐像素 LSB 差异掩码。
 */
export function computeImageMetrics(reference: BmpImage, target: BmpImage): ImageMetrics {
  assertCompatibleImages(reference, target);

  const { width, height, channels } = reference;
  const totalCarrierBytes = width * height * channels;
  const lsbDiffMask = new Uint8Array(width * height);
  let sumSq = 0;
  let modifiedCarrierBytes = 0;

  for (let y = 0; y < height; y += 1) {
    const refFileRow = reference.bottomUp ? height - 1 - y : y;
    const tgtFileRow = target.bottomUp ? height - 1 - y : y;
    const refRowBase = refFileRow * reference.rowStride;
    const tgtRowBase = tgtFileRow * target.rowStride;

    for (let x = 0; x < width; x += 1) {
      const pixelOffset = x * channels;
      let lsbChanged = false;

      for (let c = 0; c < channels; c += 1) {
        const a = reference.pixelData[refRowBase + pixelOffset + c];
        const b = target.pixelData[tgtRowBase + pixelOffset + c];
        if (a !== b) {
          modifiedCarrierBytes += 1;
          const diff = a - b;
          sumSq += diff * diff;
          if (((a ^ b) & 1) === 1) {
            lsbChanged = true;
          }
        }
      }

      if (lsbChanged) {
        lsbDiffMask[y * width + x] = 1;
      }
    }
  }

  const mse = totalCarrierBytes === 0 ? 0 : sumSq / totalCarrierBytes;
  const psnr = mse === 0 ? Infinity : 10 * Math.log10((255 * 255) / mse);
  const modifiedCarrierRatio =
    totalCarrierBytes === 0 ? 0 : modifiedCarrierBytes / totalCarrierBytes;

  return {
    mse,
    psnr,
    modifiedCarrierBytes,
    modifiedCarrierRatio,
    totalCarrierBytes,
    lsbDiffMask,
  };
}

/**
 * 单独计算两幅图像之间的逐像素 LSB 差异掩码（视觉行主序，长度 width * height）。
 */
export function computeLsbDiffMask(reference: BmpImage, target: BmpImage): Uint8Array {
  return computeImageMetrics(reference, target).lsbDiffMask;
}

/**
 * 计算原始载荷与提取字节序列之间的比特误码率（BER）与字节匹配率。
 * 当 extracted 长度短于 original 时，缺失字节按全错（8 bit/字节）计入误码。
 */
export function computePayloadMetrics(
  original: string | Uint8Array,
  extracted: Uint8Array,
): PayloadMetrics {
  const originalBytes = typeof original === 'string' ? encodeUtf8(original) : original;
  const comparedBytes = originalBytes.length;
  const comparedBits = comparedBytes * 8;
  let bitErrors = 0;
  let matchedBytes = 0;

  for (let i = 0; i < comparedBytes; i += 1) {
    if (i < extracted.length) {
      const xor = originalBytes[i] ^ extracted[i];
      if (xor === 0) {
        matchedBytes += 1;
      } else {
        bitErrors += popcount8(xor);
      }
    } else {
      bitErrors += 8;
    }
  }

  const ber = comparedBits === 0 ? 0 : bitErrors / comparedBits;
  const byteMatchRate =
    comparedBytes === 0 ? (extracted.length === 0 ? 1 : 0) : matchedBytes / comparedBytes;

  return {
    bitErrors,
    comparedBits,
    ber,
    matchedBytes,
    comparedBytes,
    byteMatchRate,
  };
}

/**
 * 综合计算图像质量指标与载荷误码指标，产出符合共享契约的 ExperimentMetrics。
 */
export function computeExperimentMetrics(
  reference: BmpImage,
  target: BmpImage,
  originalPayload: string | Uint8Array,
  extractedBytes: Uint8Array,
): ExperimentMetrics {
  const imageMetrics = computeImageMetrics(reference, target);
  const payloadMetrics = computePayloadMetrics(originalPayload, extractedBytes);

  return {
    mse: imageMetrics.mse,
    psnr: imageMetrics.psnr,
    modifiedCarrierBytes: imageMetrics.modifiedCarrierBytes,
    modifiedCarrierRatio: imageMetrics.modifiedCarrierRatio,
    bitErrors: payloadMetrics.bitErrors,
    comparedBits: payloadMetrics.comparedBits,
    ber: payloadMetrics.ber,
    matchedBytes: payloadMetrics.matchedBytes,
    comparedBytes: payloadMetrics.comparedBytes,
    byteMatchRate: payloadMetrics.byteMatchRate,
    lsbDiffMask: imageMetrics.lsbDiffMask,
  };
}
