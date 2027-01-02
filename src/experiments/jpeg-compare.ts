/**
 * 外部 Windows“画图”JPEG 有损压缩回环导入对比模块（成员 B / 任务 3.6，必做实验二）
 *
 * 按课程第 24 页要求：24 位真彩 BMP 嵌入信息后由外部工具另存为 JPEG 再转回 24 位 BMP。
 * 本模块仅校验格式/尺寸一致性并执行盲提取与参考长度容错提取，输出 BER、字节匹配率、
 * 长度头受损状态以及载体图像 MSE / PSNR 量化差异统计。
 */

import type {
  BmpImage,
  ExperimentMetrics,
  ExtractResult,
  LsbHeaderMode,
} from '../types';
import { parseBmp, type ParseBmpOptions } from '../core/bmp-codec';
import { extractKeyedInterval } from '../core/lsb-keyed-interval';
import { encodeUtf8, extractSequential } from '../core/lsb-sequential';
import { computeExperimentMetrics } from './metrics';

export type JpegCompareErrorCode =
  | 'NOT_TRUECOLOR_CARRIER'
  | 'BIT_DEPTH_MISMATCH'
  | 'DIMENSION_MISMATCH'
  | 'EMPTY_ORIGINAL_MESSAGE';

/** JPEG 回环对比错误 */
export class JpegCompareError extends Error {
  readonly code: JpegCompareErrorCode;

  constructor(code: JpegCompareErrorCode, message: string) {
    super(message);
    this.name = 'JpegCompareError';
    this.code = code;
  }
}

/** JPEG 回环对比选项 */
export interface JpegCompareOptions {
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
  /** 传入原始字节流时的 BMP 解析选项覆盖 */
  parseOptions?: ParseBmpOptions;
}

/** JPEG 回环对比结果 */
export interface JpegCompareResult {
  /** 解析并校验通过的回环 24 位 BMP 图像 */
  roundTripImage: BmpImage;
  /** 未传参考长度的盲提取结果（用于展示 DCT 量化对长度头的破坏） */
  blindExtracted: ExtractResult;
  /** 按参考消息长度执行容错提取后的结果 */
  extracted: ExtractResult;
  /** 长度头是否受损或与参考长度不一致 */
  headerDamaged: boolean;
  /** 综合量化指标（MSE / PSNR / BER / 字节匹配率 / 差异掩码） */
  metrics: ExperimentMetrics;
}

function isBmpImage(source: BmpImage | ArrayBuffer | Uint8Array): source is BmpImage {
  return !(source instanceof ArrayBuffer) && !(source instanceof Uint8Array);
}

/**
 * 对比原 24 位真彩载体 BMP 与经 JPEG 转存回的 24 位 BMP。
 */
export function compareJpegRoundTrip(
  carrierImage: BmpImage,
  roundTripSource: BmpImage | ArrayBuffer | Uint8Array,
  options: JpegCompareOptions,
): JpegCompareResult {
  if (carrierImage.bitCount !== 24) {
    throw new JpegCompareError(
      'NOT_TRUECOLOR_CARRIER',
      `JPEG 有损压缩回环实验要求 24 位真彩 BMP 载体，当前为 ${carrierImage.bitCount} 位`,
    );
  }

  const roundTripImage = isBmpImage(roundTripSource)
    ? roundTripSource
    : parseBmp(roundTripSource, {
        maxDimension: Math.max(512, carrierImage.width, carrierImage.height),
        allowUnalignedWidth: carrierImage.width % 4 !== 0,
        ...options.parseOptions,
      });

  if (roundTripImage.bitCount !== carrierImage.bitCount) {
    throw new JpegCompareError(
      'BIT_DEPTH_MISMATCH',
      `导入图像位深不匹配：回环图为 ${roundTripImage.bitCount} 位，原载体图为 ${carrierImage.bitCount} 位`,
    );
  }
  if (
    roundTripImage.width !== carrierImage.width ||
    roundTripImage.height !== carrierImage.height
  ) {
    throw new JpegCompareError(
      'DIMENSION_MISMATCH',
      `导入图像尺寸不匹配：回环图为 ${roundTripImage.width}x${roundTripImage.height}，原载体图为 ${carrierImage.width}x${carrierImage.height}`,
    );
  }

  const originalBytes =
    typeof options.originalMessage === 'string'
      ? encodeUtf8(options.originalMessage)
      : options.originalMessage;
  if (originalBytes.length === 0) {
    throw new JpegCompareError('EMPTY_ORIGINAL_MESSAGE', '原始参考信息不能为空');
  }

  const algorithm = options.algorithm ?? 'sequential';
  const blindExtracted =
    algorithm === 'keyed'
      ? extractKeyedInterval(roundTripImage, {
          key: options.key,
          maxStep: options.maxStep,
        })
      : extractSequential(roundTripImage, {
          mode: options.mode,
        });

  const extracted =
    algorithm === 'keyed'
      ? extractKeyedInterval(roundTripImage, {
          key: options.key,
          maxStep: options.maxStep,
          expectedByteLength: originalBytes.length,
        })
      : extractSequential(roundTripImage, {
          mode: options.mode,
          expectedByteLength: originalBytes.length,
        });

  const metrics = computeExperimentMetrics(
    carrierImage,
    roundTripImage,
    originalBytes,
    extracted.bytes,
  );
  const headerDamaged = blindExtracted.headerCorrupted || extracted.headerCorrupted;

  return {
    roundTripImage,
    blindExtracted,
    extracted,
    headerDamaged,
    metrics,
  };
}
