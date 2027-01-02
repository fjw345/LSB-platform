/**
 * 纯字节级随机噪声生成、注入与鲁棒性对比模块（成员 B / 任务 3.5，必做实验一）
 *
 * 使用确定性 SplitMix32 与部分 Fisher-Yates 洗牌无放回地选取指定覆盖率的目标
 * 载体字节或像素，施加微幅扰动（±maxAmplitude，保证实际改值）或低位翻转，
 * 随后自动执行盲提取与定长容错提取并输出 MSE、PSNR、BER 等量化指标。
 */

import type {
  BmpImage,
  ExperimentMetrics,
  ExtractResult,
  LsbHeaderMode,
  NoiseConfig,
} from '../types';
import {
  cloneBmpImage,
  getCarrierByte,
  getCarrierByteCount,
  setCarrierByte,
} from '../core/bmp-codec';
import { extractKeyedInterval } from '../core/lsb-keyed-interval';
import { encodeUtf8, extractSequential } from '../core/lsb-sequential';
import { createSplitMix32 } from '../core/prng-hash';
import { computeExperimentMetrics, computeImageMetrics } from './metrics';

/** 噪声配置错误 */
export class NoiseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NoiseError';
  }
}

/** 噪声注入结果 */
export interface NoiseInjectionResult {
  /** 注入噪声后的新图像（不修改传入的原载体图） */
  image: BmpImage;
  /** 实际生效的归一化配置 */
  config: Required<NoiseConfig>;
  /** 实际被选中的噪声单元数（通道字节数或像素数） */
  selectedUnits: number;
  /** 可选单元总数 */
  totalUnits: number;
  /** 实际被修改的有效载体字节数 */
  modifiedCarrierBytes: number;
  /** 实际被修改的有效载体字节占比 0..1 */
  modifiedCarrierRatio: number;
  /** 注入噪声后的 MSE */
  mse: number;
  /** 注入噪声后的 PSNR（dB） */
  psnr: number;
}

/** 随机噪声鲁棒性实验选项 */
export interface NoiseExperimentOptions {
  /** 噪声配置 */
  noise: NoiseConfig;
  /** 原始嵌入信息（字符串或 UTF-8 字节） */
  originalMessage: string | Uint8Array;
  /** 提取算法，缺省为顺序 LSB */
  algorithm?: 'sequential' | 'keyed';
  /** 顺序 LSB 长度头模式，缺省为 standard */
  mode?: LsbHeaderMode;
  /** 带密钥随机间隔算法的密钥（algorithm === 'keyed' 时必填） */
  key?: string;
  /** 带密钥随机间隔算法的最大步长 K */
  maxStep?: number;
}

/** 随机噪声鲁棒性实验结果 */
export interface NoiseExperimentResult {
  /** 含噪载体图 */
  noisyImage: BmpImage;
  /** 噪声注入过程统计 */
  injection: NoiseInjectionResult;
  /** 未传参考长度的盲提取结果（用于展示长度头是否受损） */
  blindExtracted: ExtractResult;
  /** 传入参考消息字节长度的容错提取结果 */
  extracted: ExtractResult;
  /** 综合量化指标（基于容错提取结果与原载体图对比） */
  metrics: ExperimentMetrics;
}

function normalizeNoiseConfig(config: NoiseConfig): Required<NoiseConfig> {
  if (!Number.isSafeInteger(config.seed)) {
    throw new NoiseError(`随机种子必须为安全整数，当前为 ${config.seed}`);
  }
  if (!Number.isFinite(config.coverage) || config.coverage < 0 || config.coverage > 1) {
    throw new NoiseError(`噪声覆盖率必须位于 [0, 1] 区间，当前为 ${config.coverage}`);
  }
  if (config.mode !== 'amplitude' && config.mode !== 'low-bit-flip') {
    throw new NoiseError(`不支持的噪声模式：${String(config.mode)}`);
  }

  const maxAmplitude = config.maxAmplitude ?? 1;
  if (!Number.isSafeInteger(maxAmplitude) || maxAmplitude < 1 || maxAmplitude > 255) {
    throw new NoiseError(`微幅扰动上限 maxAmplitude 必须为 1..255 的整数，当前为 ${maxAmplitude}`);
  }

  const scope = config.scope ?? 'channel';
  if (scope !== 'channel' && scope !== 'pixel') {
    throw new NoiseError(`不支持的噪声作用域：${String(scope)}`);
  }

  return {
    seed: config.seed,
    coverage: config.coverage,
    mode: config.mode,
    maxAmplitude,
    scope,
  };
}

function perturbByte(
  value: number,
  mode: NoiseConfig['mode'],
  maxAmplitude: number,
  prng: ReturnType<typeof createSplitMix32>,
): number {
  if (mode === 'low-bit-flip') {
    return value ^ 1;
  }

  const magnitude = prng.nextInt(1, maxAmplitude);
  const sign = prng.nextInt(0, 1) === 0 ? -1 : 1;
  const candidate = value + sign * magnitude;
  if (candidate >= 0 && candidate <= 255) {
    return candidate;
  }
  const flipped = value - sign * magnitude;
  return Math.min(255, Math.max(0, flipped));
}

function selectRandomIndices(
  totalUnits: number,
  targetUnits: number,
  prng: ReturnType<typeof createSplitMix32>,
): Int32Array {
  const pool = new Int32Array(totalUnits);
  for (let i = 0; i < totalUnits; i += 1) {
    pool[i] = i;
  }
  for (let i = 0; i < targetUnits; i += 1) {
    const swapIdx = prng.nextInt(i, totalUnits - 1);
    const temp = pool[i];
    pool[i] = pool[swapIdx];
    pool[swapIdx] = temp;
  }
  return pool.subarray(0, targetUnits);
}

/**
 * 向载体 BMP 注入可控、可复现的纯字节随机噪声（不修改传入的原图）。
 */
export function injectRandomNoise(
  image: BmpImage,
  config: NoiseConfig,
): NoiseInjectionResult {
  const normalized = normalizeNoiseConfig(config);
  const noisy = cloneBmpImage(image);
  const prng = createSplitMix32(normalized.seed >>> 0);
  const totalCarrierBytes = getCarrierByteCount(image);
  const totalUnits =
    normalized.scope === 'pixel' ? image.width * image.height : totalCarrierBytes;
  const targetUnits = Math.min(
    totalUnits,
    Math.max(0, Math.round(totalUnits * normalized.coverage)),
  );

  const selected = selectRandomIndices(totalUnits, targetUnits, prng);

  for (let i = 0; i < selected.length; i += 1) {
    const unitIndex = selected[i];
    if (normalized.scope === 'pixel') {
      const baseCarrierIndex = unitIndex * image.channels;
      for (let c = 0; c < image.channels; c += 1) {
        const carrierIndex = baseCarrierIndex + c;
        const originalValue = getCarrierByte(noisy, carrierIndex);
        setCarrierByte(
          noisy,
          carrierIndex,
          perturbByte(originalValue, normalized.mode, normalized.maxAmplitude, prng),
        );
      }
    } else {
      const originalValue = getCarrierByte(noisy, unitIndex);
      setCarrierByte(
        noisy,
        unitIndex,
        perturbByte(originalValue, normalized.mode, normalized.maxAmplitude, prng),
      );
    }
  }

  const imageMetrics = computeImageMetrics(image, noisy);
  return {
    image: noisy,
    config: normalized,
    selectedUnits: targetUnits,
    totalUnits,
    modifiedCarrierBytes: imageMetrics.modifiedCarrierBytes,
    modifiedCarrierRatio: imageMetrics.modifiedCarrierRatio,
    mse: imageMetrics.mse,
    psnr: imageMetrics.psnr,
  };
}

/**
 * 执行完整的随机噪声鲁棒性对比实验：注入噪声 → 盲提取/定长容错提取 → 计算 MSE/PSNR/BER。
 */
export function runNoiseExperiment(
  carrierImage: BmpImage,
  options: NoiseExperimentOptions,
): NoiseExperimentResult {
  const algorithm = options.algorithm ?? 'sequential';
  const originalBytes =
    typeof options.originalMessage === 'string'
      ? encodeUtf8(options.originalMessage)
      : options.originalMessage;
  const injection = injectRandomNoise(carrierImage, options.noise);

  const blindExtracted =
    algorithm === 'keyed'
      ? extractKeyedInterval(injection.image, {
          key: options.key,
          maxStep: options.maxStep,
        })
      : extractSequential(injection.image, {
          mode: options.mode,
        });

  const extracted =
    algorithm === 'keyed'
      ? extractKeyedInterval(injection.image, {
          key: options.key,
          maxStep: options.maxStep,
          expectedByteLength: originalBytes.length,
        })
      : extractSequential(injection.image, {
          mode: options.mode,
          expectedByteLength: originalBytes.length,
        });

  const metrics = computeExperimentMetrics(
    carrierImage,
    injection.image,
    originalBytes,
    extracted.bytes,
  );

  return {
    noisyImage: injection.image,
    injection,
    blindExtracted,
    extracted,
    metrics,
  };
}
