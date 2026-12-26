/**
 * 顺序 LSB 信息隐藏核心（成员 A / 任务 2.4、2.5）
 *
 * 协议（与 `openspec/changes/lsb-steganography-workbench/design.md` D3、D5 一致）：
 * - standard 模式：先写 32 位大端序无符号载荷长度 L（MSB-first），再写 8*L 位 UTF-8 载荷；
 * - no-header 模式：直接从第 0 个有效载体字节写载荷，用于 4x2 / 4x4 微型教学测试图；
 * - 每个载体字节只使用最低位，写入 `(byte & 0xFE) | bit`，其余 7 位保持不变；
 * - 有效载体遍历顺序跳过每行末尾的 4 字节对齐填充。
 */

import type {
  BmpImage,
  EmbedOptions,
  EmbedResult,
  ExtractOptions,
  ExtractResult,
  LsbHeaderMode,
} from '../types';
import {
  cloneBmpImage,
  getCarrierByte,
  getCarrierByteCount,
  setCarrierByte,
} from './bmp-codec';

/** 嵌入输入：字符串按 UTF-8 编码，也可直接传入已有字节序列 */
export type MessageInput = string | Uint8Array;

export type LsbErrorCode = 'EMPTY_MESSAGE' | 'CAPACITY_EXCEEDED' | 'INVALID_MODE';

/** 顺序 LSB 嵌入参数错误 */
export class LsbError extends Error {
  readonly code: LsbErrorCode;

  constructor(code: LsbErrorCode, message: string) {
    super(message);
    this.name = 'LsbError';
    this.code = code;
  }
}

const HEADER_BITS = 32;
const BITS_PER_BYTE = 8;

function resolveMode(mode?: LsbHeaderMode): LsbHeaderMode {
  const resolved = mode ?? 'standard';
  if (resolved !== 'standard' && resolved !== 'no-header') {
    throw new LsbError('INVALID_MODE', `未知的长度头模式：${String(mode)}`);
  }
  return resolved;
}

/**
 * 计算最大可嵌入字节数。
 * - standard：maxBytes = max(0, floor(N / 8) - 4)，预留 32 bit 大端序长度头；
 * - no-header：maxBytes = floor(N / 8)。
 * 其中 N 为有效载体字节数（8 位图 channels=1，24 位图 channels=3，不含行末填充）。
 */
export function calculateMaxEmbedBytes(
  image: BmpImage,
  mode: LsbHeaderMode = 'standard',
): number {
  const resolvedMode = resolveMode(mode);
  const carriers = getCarrierByteCount(image);
  if (resolvedMode === 'no-header') {
    return Math.floor(carriers / BITS_PER_BYTE);
  }
  return Math.max(0, Math.floor(carriers / BITS_PER_BYTE) - HEADER_BITS / BITS_PER_BYTE);
}

/** 将文本按 UTF-8 编码为字节序列 */
export function encodeUtf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function toPayloadBytes(message: MessageInput): Uint8Array {
  if (typeof message === 'string') {
    return encodeUtf8(message);
  }
  return message;
}

function writeBit(image: BmpImage, carrierIndex: number, bit: number): void {
  const value = getCarrierByte(image, carrierIndex);
  setCarrierByte(image, carrierIndex, (value & 0xfe) | (bit & 1));
}

function readBit(image: BmpImage, carrierIndex: number): number {
  return getCarrierByte(image, carrierIndex) & 1;
}

function readPayload(
  image: BmpImage,
  startCarrierIndex: number,
  payloadByteLength: number,
): { bytes: Uint8Array; bits: Uint8Array } {
  const bitCount = payloadByteLength * BITS_PER_BYTE;
  const bits = new Uint8Array(bitCount);
  const bytes = new Uint8Array(payloadByteLength);

  for (let i = 0; i < bitCount; i += 1) {
    const bit = readBit(image, startCarrierIndex + i);
    bits[i] = bit;
    if (bit === 1) {
      bytes[i >> 3] |= 1 << (7 - (i % 8));
    }
  }

  return { bytes, bits };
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

function isValidExpectedLength(expectedByteLength: number, maxBytes: number): boolean {
  return (
    Number.isInteger(expectedByteLength) &&
    expectedByteLength >= 1 &&
    expectedByteLength <= maxBytes
  );
}

function buildResult(
  image: BmpImage,
  startCarrierIndex: number,
  targetBytes: number,
  declaredLength: number | null,
  headerCorrupted: boolean,
  ok: boolean,
  warning: string | undefined,
): ExtractResult {
  const { bytes, bits } = readPayload(image, startCarrierIndex, targetBytes);
  const decoded = decodeText(bytes);
  return {
    text: decoded.text,
    bytes,
    bits,
    declaredLength,
    headerCorrupted,
    ok,
    payloadByteLength: targetBytes,
    usedCarrierBytes: startCarrierIndex + targetBytes * BITS_PER_BYTE,
    textDecodingFailed: decoded.failed,
    ...(warning !== undefined ? { warning } : {}),
  };
}

/**
 * 顺序 LSB 嵌入（不修改传入的 image，返回新的载体图）。
 * 空消息或超过最大可嵌入字节数时抛出带错误码的 {@link LsbError}。
 */
export function embedSequential(
  image: BmpImage,
  message: MessageInput,
  options: EmbedOptions = {},
): EmbedResult {
  const mode = resolveMode(options.mode);
  const maxBytes = calculateMaxEmbedBytes(image, mode);
  const payload = toPayloadBytes(message);

  if (payload.length === 0) {
    throw new LsbError('EMPTY_MESSAGE', '待嵌入信息不能为空：请输入至少 1 个字节的文本');
  }
  if (payload.length > maxBytes) {
    throw new LsbError(
      'CAPACITY_EXCEEDED',
      `待嵌入信息为 ${payload.length} 字节，超过当前最大可嵌入字节数 ${maxBytes}`,
    );
  }

  const carrier = cloneBmpImage(image);
  let carrierIndex = 0;

  if (mode === 'standard') {
    const length = payload.length;
    for (let bit = 31; bit >= 0; bit -= 1) {
      writeBit(carrier, carrierIndex, (length >>> bit) & 1);
      carrierIndex += 1;
    }
  }

  for (let i = 0; i < payload.length; i += 1) {
    const byte = payload[i];
    for (let bit = 7; bit >= 0; bit -= 1) {
      writeBit(carrier, carrierIndex, (byte >>> bit) & 1);
      carrierIndex += 1;
    }
  }

  return {
    image: carrier,
    maxBytes,
    payloadByteLength: payload.length,
    payloadBitCount: payload.length * BITS_PER_BYTE,
    usedCarrierBytes: carrierIndex,
  };
}

/**
 * 顺序 LSB 提取。任何受损载体都返回结构化的 {@link ExtractResult}，不抛出异常。
 *
 * 长度头处理：
 * - standard + 合法长度头（0 < L <= maxBytes）且未提供参考长度：按 L 提取；
 * - standard + 提供合法 expectedByteLength：按参考长度提取，长度头缺失/不一致时标记 headerCorrupted；
 * - standard + 长度头异常且未提供参考长度：按安全上限 maxBytes 提取原始字节，ok=false；
 * - no-header + 提供 expectedByteLength：按参考长度提取；未提供时按 maxBytes 全量提取。
 */
export function extractSequential(
  image: BmpImage,
  options: ExtractOptions = {},
): ExtractResult {
  const mode = resolveMode(options.mode);
  const carriers = getCarrierByteCount(image);
  const maxBytes = calculateMaxEmbedBytes(image, mode);
  const expected = options.expectedByteLength;
  const hasExpected = expected !== undefined;

  if (mode === 'no-header') {
    let targetBytes: number;
    let ok = true;
    let warning: string | undefined;
    let headerCorrupted = false;

    if (hasExpected) {
      if (!isValidExpectedLength(expected, maxBytes)) {
        return makeFailureResult(
          null,
          false,
          0,
          `参考载荷长度 ${expected} 无效（当前最大可嵌入字节数为 ${maxBytes}）`,
        );
      }
      targetBytes = expected;
    } else {
      targetBytes = maxBytes;
      if (targetBytes === 0) {
        ok = false;
        warning = '载体不足以容纳任何完整字节（无长度头教学模式）';
      }
    }

    return buildResult(
      image,
      0,
      targetBytes,
      null,
      headerCorrupted,
      ok,
      warning,
    );
  }

  // standard 模式
  if (carriers < HEADER_BITS) {
    return makeFailureResult(
      null,
      true,
      0,
      `载体仅含 ${carriers} 个有效载体字节，不足 32 bit 长度头；请改用无长度头教学模式`,
    );
  }

  let declaredLength = 0;
  for (let i = 0; i < HEADER_BITS; i += 1) {
    declaredLength = ((declaredLength << 1) | readBit(image, i)) >>> 0;
  }

  const validHeader = declaredLength > 0 && declaredLength <= maxBytes;

  if (hasExpected && !isValidExpectedLength(expected, maxBytes)) {
    return makeFailureResult(
      declaredLength,
      !validHeader,
      HEADER_BITS,
      `参考载荷长度 ${expected} 无效（长度头声明 ${declaredLength}，最大可嵌入字节数 ${maxBytes}）`,
    );
  }

  if (hasExpected) {
    const targetBytes = expected;
    const headerCorrupted = !validHeader || declaredLength !== targetBytes;
    const warnings: string[] = [];
    if (!validHeader) {
      warnings.push(
        `长度头损坏或超出容量（声明 ${declaredLength}，最大 ${maxBytes}），已按参考长度 ${targetBytes} 提取`,
      );
    } else if (declaredLength !== targetBytes) {
      warnings.push(
        `长度头声明 ${declaredLength} 字节，与参考长度 ${targetBytes} 不一致，已按参考长度提取`,
      );
    }
    return buildResult(
      image,
      HEADER_BITS,
      targetBytes,
      declaredLength,
      headerCorrupted,
      true,
      warnings.length > 0 ? warnings.join('；') : undefined,
    );
  }

  if (validHeader) {
    return buildResult(
      image,
      HEADER_BITS,
      declaredLength,
      declaredLength,
      false,
      true,
      undefined,
    );
  }

  // 长度头异常且没有参考长度：按安全上限返回原始字节与比特流，供误码分析
  const warning = `长度头损坏或超出容量（声明 ${declaredLength}，最大 ${maxBytes}），已按安全上限 ${maxBytes} 提取原始字节`;
  return buildResult(
    image,
    HEADER_BITS,
    maxBytes,
    declaredLength,
    true,
    false,
    warning,
  );
}
