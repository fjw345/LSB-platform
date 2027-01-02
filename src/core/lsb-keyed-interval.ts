/**
 * 带密钥的随机间隔 LSB 信息隐藏核心（成员 B / 任务 3.2，必做实验四）
 *
 * 两阶段自适应有界正整数随机步长协议（与 design.md D4 一致）：
 * - 第一阶段（32 位大端序长度头）：步长 ∈ [1, maxStepHdr]，其中
 *   maxStepHdr = max(1, min(K, floor(N / 64)))，仅依赖载体总字节数 N 与 K，
 *   因此提取端在未知消息长度 L 时也能完全复现前 32 个嵌入位置。
 * - 第二阶段（8 * L 位 UTF-8 载荷）：步长 ∈ [1, max(1, min(K, remainingCarriers - remainingBits + 1))]，
 *   低负载时充分分散随机间隔，接近满载时自动收敛步长至 1，确保严格递增、无碰撞且永不越界。
 */

import type {
  BmpImage,
  EmbedOptions,
  EmbedResult,
  ExtractOptions,
  ExtractResult,
} from '../types';
import {
  cloneBmpImage,
  getCarrierByte,
  getCarrierByteCount,
  setCarrierByte,
} from './bmp-codec';
import { encodeUtf8, type MessageInput } from './lsb-sequential';
import { createKeyedPrng } from './prng-hash';

const HEADER_BITS = 32;
const BITS_PER_BYTE = 8;

/** 默认最大随机步长 K */
export const DEFAULT_MAX_STEP = 8;

export type KeyedLsbErrorCode =
  | 'EMPTY_KEY'
  | 'INVALID_MAX_STEP'
  | 'EMPTY_MESSAGE'
  | 'CAPACITY_EXCEEDED';

/** 带密钥随机间隔 LSB 参数或容量错误 */
export class KeyedLsbError extends Error {
  readonly code: KeyedLsbErrorCode;

  constructor(code: KeyedLsbErrorCode, message: string) {
    super(message);
    this.name = 'KeyedLsbError';
    this.code = code;
  }
}

/** 当前密钥与最大步长 K 下的动态容量明细 */
export interface KeyedCapacityInfo {
  /** 有效载体字节总数 N */
  carrierCount: number;
  /** 第一阶段长度头实际使用的最大步长上界 */
  headerMaxStep: number;
  /** 第一阶段生成的 32 个长度头载体下标（不足 32 字节时为空数组） */
  headerPositions: number[];
  /** 第一阶段最后一个载体下标（不足 32 字节时为 -1） */
  headerEndIndex: number;
  /** 长度头之后剩余可用载体字节数 */
  remainingCarriersAfterHeader: number;
  /** 该密钥与 K 下真实可用的最大载荷字节数 */
  maxBytes: number;
}

/** 带密钥随机间隔嵌入结果（扩展自共享 EmbedResult，附带位置诊断信息） */
export interface KeyedEmbedResult extends EmbedResult {
  /** 实际使用的最大随机步长 K */
  maxStep: number;
  /** 长度头 32 个嵌入载体下标 */
  headerPositions: number[];
  /** 载荷 8*L 个嵌入载体下标 */
  payloadPositions: number[];
  /** 最后一个嵌入的载体字节下标 */
  lastCarrierIndex: number;
}

function validateKey(key: string | undefined): string {
  if (typeof key !== 'string' || key.trim().length === 0) {
    throw new KeyedLsbError('EMPTY_KEY', '密钥不能为空（不能仅包含空白字符）');
  }
  return key;
}

function resolveMaxStep(maxStep?: number): number {
  const resolved = maxStep ?? DEFAULT_MAX_STEP;
  if (!Number.isSafeInteger(resolved) || resolved < 1) {
    throw new KeyedLsbError('INVALID_MAX_STEP', `最大步长 K 必须为正整数，当前为 ${String(maxStep)}`);
  }
  return resolved;
}

function toPayloadBytes(message: MessageInput): Uint8Array {
  return typeof message === 'string' ? encodeUtf8(message) : message;
}

function writeBit(image: BmpImage, carrierIndex: number, bit: number): void {
  const value = getCarrierByte(image, carrierIndex);
  setCarrierByte(image, carrierIndex, (value & 0xfe) | (bit & 1));
}

function readBit(image: BmpImage, carrierIndex: number): number {
  return getCarrierByte(image, carrierIndex) & 1;
}

function decodeText(bytes: Uint8Array): { text: string; failed: boolean } {
  if (bytes.length === 0) {
    return { text: '', failed: false };
  }
  try {
    return {
      text: new TextDecoder('utf-8', { fatal: true }).decode(bytes),
      failed: false,
    };
  } catch {
    return {
      text: new TextDecoder('utf-8').decode(bytes),
      failed: true,
    };
  }
}

function makeFailureResult(
  declaredLength: number | null,
  headerCorrupted: boolean,
  usedCarrierBytes: number,
  warning: string,
): ExtractResult {
  return {
    text: '',
    bytes: new Uint8Array(0),
    bits: new Uint8Array(0),
    declaredLength,
    headerCorrupted,
    ok: false,
    payloadByteLength: 0,
    usedCarrierBytes,
    textDecodingFailed: false,
    warning,
  };
}

function computeHeaderStage(
  carrierCount: number,
  key: string,
  maxStep: number,
): {
  prng: ReturnType<typeof createKeyedPrng>;
  headerMaxStep: number;
  headerPositions: number[];
  headerEndIndex: number;
  remainingCarriersAfterHeader: number;
  maxBytes: number;
} {
  const prng = createKeyedPrng(key);
  if (carrierCount < HEADER_BITS) {
    return {
      prng,
      headerMaxStep: 1,
      headerPositions: [],
      headerEndIndex: -1,
      remainingCarriersAfterHeader: 0,
      maxBytes: 0,
    };
  }

  const headerMaxStep = Math.max(1, Math.min(maxStep, Math.floor(carrierCount / 64)));
  const headerPositions: number[] = [];
  let pos = -1;

  for (let i = 0; i < HEADER_BITS; i += 1) {
    const step = prng.nextInt(1, headerMaxStep);
    pos += step;
    headerPositions.push(pos);
  }

  const remainingCarriersAfterHeader = carrierCount - 1 - pos;
  const maxBytes = Math.floor(remainingCarriersAfterHeader / BITS_PER_BYTE);

  return {
    prng,
    headerMaxStep,
    headerPositions,
    headerEndIndex: pos,
    remainingCarriersAfterHeader,
    maxBytes,
  };
}

function computePayloadPositions(
  prng: ReturnType<typeof createKeyedPrng>,
  startAfterIndex: number,
  carrierCount: number,
  payloadByteLength: number,
  maxStep: number,
): number[] {
  const payloadBits = payloadByteLength * BITS_PER_BYTE;
  const payloadPositions: number[] = [];
  let pos = startAfterIndex;

  for (let i = 0; i < payloadBits; i += 1) {
    const remainingCarriers = carrierCount - 1 - pos;
    const remainingBits = payloadBits - i;
    const bound = Math.max(1, Math.min(maxStep, remainingCarriers - remainingBits + 1));
    const step = prng.nextInt(1, bound);
    pos += step;
    payloadPositions.push(pos);
  }

  return payloadPositions;
}

/**
 * 检视指定图像、密钥与最大步长 K 下的第一阶段跳跃结果及真实剩余可用容量。
 */
export function inspectKeyedCapacity(
  image: BmpImage,
  key: string,
  maxStep: number = DEFAULT_MAX_STEP,
): KeyedCapacityInfo {
  const validKey = validateKey(key);
  const validMaxStep = resolveMaxStep(maxStep);
  const carrierCount = getCarrierByteCount(image);
  const stage1 = computeHeaderStage(carrierCount, validKey, validMaxStep);

  return {
    carrierCount,
    headerMaxStep: stage1.headerMaxStep,
    headerPositions: stage1.headerPositions,
    headerEndIndex: stage1.headerEndIndex,
    remainingCarriersAfterHeader: stage1.remainingCarriersAfterHeader,
    maxBytes: stage1.maxBytes,
  };
}

/**
 * 计算给定载体图像、密钥与最大步长 K 下的真实最大可嵌入字节数。
 */
export function calculateKeyedMaxEmbedBytes(
  image: BmpImage,
  key: string,
  maxStep: number = DEFAULT_MAX_STEP,
): number {
  return inspectKeyedCapacity(image, key, maxStep).maxBytes;
}

/**
 * 生成两阶段完整的嵌入载体字节下标序列，用于算法验证与单元测试断言。
 */
export function generateKeyedPositions(
  carrierCount: number,
  payloadByteLength: number,
  key: string,
  maxStep: number = DEFAULT_MAX_STEP,
): {
  headerPositions: number[];
  payloadPositions: number[];
  allPositions: number[];
  headerMaxStep: number;
  maxBytes: number;
} {
  if (!Number.isSafeInteger(carrierCount) || carrierCount < 0) {
    throw new RangeError(`载体字节数必须为非负安全整数：${carrierCount}`);
  }
  if (!Number.isSafeInteger(payloadByteLength) || payloadByteLength < 0) {
    throw new RangeError(`载荷字节数必须为非负安全整数：${payloadByteLength}`);
  }

  const validKey = validateKey(key);
  const validMaxStep = resolveMaxStep(maxStep);
  const stage1 = computeHeaderStage(carrierCount, validKey, validMaxStep);

  if (payloadByteLength > stage1.maxBytes) {
    throw new KeyedLsbError(
      'CAPACITY_EXCEEDED',
      `载荷长度 ${payloadByteLength} 字节超过当前密钥与步长参数下的最大容量 ${stage1.maxBytes} 字节`,
    );
  }

  const payloadPositions = computePayloadPositions(
    stage1.prng,
    stage1.headerEndIndex,
    carrierCount,
    payloadByteLength,
    validMaxStep,
  );

  return {
    headerPositions: stage1.headerPositions,
    payloadPositions,
    allPositions: [...stage1.headerPositions, ...payloadPositions],
    headerMaxStep: stage1.headerMaxStep,
    maxBytes: stage1.maxBytes,
  };
}

/**
 * 带密钥随机间隔 LSB 嵌入（不修改传入的 image，返回新的载体图）。
 */
export function embedKeyedInterval(
  image: BmpImage,
  message: MessageInput,
  options: EmbedOptions,
): KeyedEmbedResult {
  const validKey = validateKey(options.key);
  const validMaxStep = resolveMaxStep(options.maxStep);
  const payload = toPayloadBytes(message);

  if (payload.length === 0) {
    throw new KeyedLsbError('EMPTY_MESSAGE', '待嵌入信息不能为空：请输入至少 1 个字节的文本');
  }

  const carrierCount = getCarrierByteCount(image);
  const stage1 = computeHeaderStage(carrierCount, validKey, validMaxStep);

  if (payload.length > stage1.maxBytes) {
    throw new KeyedLsbError(
      'CAPACITY_EXCEEDED',
      `待嵌入信息为 ${payload.length} 字节，超过当前密钥与步长 K=${validMaxStep} 下的最大可嵌入字节数 ${stage1.maxBytes}`,
    );
  }

  const payloadPositions = computePayloadPositions(
    stage1.prng,
    stage1.headerEndIndex,
    carrierCount,
    payload.length,
    validMaxStep,
  );

  const carrier = cloneBmpImage(image);
  const length = payload.length;

  for (let i = 0; i < HEADER_BITS; i += 1) {
    const bit = (length >>> (31 - i)) & 1;
    writeBit(carrier, stage1.headerPositions[i], bit);
  }

  let posCursor = 0;
  for (let byteIndex = 0; byteIndex < payload.length; byteIndex += 1) {
    const byte = payload[byteIndex];
    for (let bit = 7; bit >= 0; bit -= 1) {
      writeBit(carrier, payloadPositions[posCursor], (byte >>> bit) & 1);
      posCursor += 1;
    }
  }

  const lastCarrierIndex =
    payloadPositions.length > 0
      ? payloadPositions[payloadPositions.length - 1]
      : stage1.headerEndIndex;

  return {
    image: carrier,
    maxBytes: stage1.maxBytes,
    payloadByteLength: payload.length,
    payloadBitCount: payload.length * BITS_PER_BYTE,
    usedCarrierBytes: HEADER_BITS + payload.length * BITS_PER_BYTE,
    maxStep: validMaxStep,
    headerPositions: stage1.headerPositions,
    payloadPositions,
    lastCarrierIndex,
  };
}

function readPayloadAtPositions(
  image: BmpImage,
  positions: readonly number[],
): { bytes: Uint8Array; bits: Uint8Array } {
  const bitCount = positions.length;
  const byteCount = Math.floor(bitCount / BITS_PER_BYTE);
  const bits = new Uint8Array(bitCount);
  const bytes = new Uint8Array(byteCount);

  for (let i = 0; i < bitCount; i += 1) {
    const bit = readBit(image, positions[i]);
    bits[i] = bit;
    if (bit === 1) {
      bytes[i >> 3] |= 1 << (7 - (i % 8));
    }
  }

  return { bytes, bits };
}

/**
 * 带密钥随机间隔 LSB 提取。
 * 空密钥或非法步长 K 直接抛出 {@link KeyedLsbError} 拦截；
 * 对错密钥、受损载体、长度头越界等情况一律返回结构化的 {@link ExtractResult}，不抛出未捕获异常。
 */
export function extractKeyedInterval(
  image: BmpImage,
  options: ExtractOptions,
): ExtractResult {
  const validKey = validateKey(options.key);
  const validMaxStep = resolveMaxStep(options.maxStep);
  const carrierCount = getCarrierByteCount(image);

  if (carrierCount < HEADER_BITS) {
    return makeFailureResult(
      null,
      true,
      0,
      `载体仅含 ${carrierCount} 个有效载体字节，不足 32 bit 长度头`,
    );
  }

  const stage1 = computeHeaderStage(carrierCount, validKey, validMaxStep);
  let declaredLength = 0;
  for (let i = 0; i < HEADER_BITS; i += 1) {
    declaredLength = ((declaredLength << 1) | readBit(image, stage1.headerPositions[i])) >>> 0;
  }

  const maxBytes = stage1.maxBytes;
  const validHeader = declaredLength >= 1 && declaredLength <= maxBytes;
  const expected = options.expectedByteLength;

  if (expected !== undefined) {
    if (!Number.isInteger(expected) || expected < 1 || expected > maxBytes) {
      return makeFailureResult(
        declaredLength,
        !validHeader,
        HEADER_BITS,
        `参考载荷长度 ${expected} 无效（长度头声明 ${declaredLength}，当前密钥下最大可嵌入 ${maxBytes} 字节）`,
      );
    }

    const payloadPositions = computePayloadPositions(
      stage1.prng,
      stage1.headerEndIndex,
      carrierCount,
      expected,
      validMaxStep,
    );
    const { bytes, bits } = readPayloadAtPositions(image, payloadPositions);
    const decoded = decodeText(bytes);
    const headerCorrupted = !validHeader || declaredLength !== expected;
    const warnings: string[] = [];

    if (!validHeader) {
      warnings.push(
        `密钥可能不正确或载体未包含有效消息（长度头声明 ${declaredLength}，当前最大可嵌入 ${maxBytes} 字节），已按参考长度 ${expected} 提取`,
      );
    } else if (declaredLength !== expected) {
      warnings.push(
        `长度头声明 ${declaredLength} 字节，与参考长度 ${expected} 不一致，已按参考长度提取`,
      );
    }
    if (decoded.failed) {
      warnings.push('解码出非合法 UTF-8 字节，密钥可能不正确或载体已受损');
    }

    return {
      text: decoded.text,
      bytes,
      bits,
      declaredLength,
      headerCorrupted,
      ok: true,
      payloadByteLength: expected,
      usedCarrierBytes: HEADER_BITS + payloadPositions.length,
      textDecodingFailed: decoded.failed,
      ...(warnings.length > 0 ? { warning: warnings.join('；') } : {}),
    };
  }

  if (!validHeader) {
    return makeFailureResult(
      declaredLength,
      true,
      HEADER_BITS,
      `密钥可能不正确或载体未包含有效消息（长度头声明 ${declaredLength}，当前最大可嵌入 ${maxBytes} 字节）`,
    );
  }

  const payloadPositions = computePayloadPositions(
    stage1.prng,
    stage1.headerEndIndex,
    carrierCount,
    declaredLength,
    validMaxStep,
  );
  const { bytes, bits } = readPayloadAtPositions(image, payloadPositions);
  const decoded = decodeText(bytes);

  return {
    text: decoded.text,
    bytes,
    bits,
    declaredLength,
    headerCorrupted: false,
    ok: true,
    payloadByteLength: declaredLength,
    usedCarrierBytes: HEADER_BITS + payloadPositions.length,
    textDecodingFailed: decoded.failed,
    ...(decoded.failed
      ? { warning: '解码出非合法 UTF-8 字节，密钥可能不正确或载体已受损' }
      : {}),
  };
}
