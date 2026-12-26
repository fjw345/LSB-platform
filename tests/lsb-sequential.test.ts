import { describe, expect, it } from 'vitest';
import {
  cloneBmpImage,
  getCarrierByte,
  getCarrierByteCount,
  parseBmp,
  serializeBmp,
  setCarrierByte,
} from '../src/core/bmp-codec';
import {
  LsbError,
  calculateMaxEmbedBytes,
  embedSequential,
  extractSequential,
} from '../src/core/lsb-sequential';
import {
  createGrayscaleBmp,
  createTestBmp256Grayscale,
  createTestBmp256Truecolor,
  createTestBmp4x2,
  createTestBmp4x4,
  createTruecolorBmp,
} from '../src/fixtures/bmp-generator';

const encoder = new TextEncoder();

function expectLsbError(fn: () => unknown, code: 'EMPTY_MESSAGE' | 'CAPACITY_EXCEEDED'): void {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(LsbError);
    expect((error as LsbError).code).toBe(code);
    return;
  }
  throw new Error(`期望抛出 LsbError(${code})，但调用未抛出异常`);
}

function bytesToBits(bytes: Uint8Array): number[] {
  const bits: number[] = [];
  for (const byte of bytes) {
    for (let bit = 7; bit >= 0; bit -= 1) {
      bits.push((byte >>> bit) & 1);
    }
  }
  return bits;
}

describe('最大可嵌入字节数计算', () => {
  it('256x256 灰度与真彩图按 32 位长度头公式计算容量', () => {
    const gray = parseBmp(createTestBmp256Grayscale());
    const color = parseBmp(createTestBmp256Truecolor());

    expect(calculateMaxEmbedBytes(gray)).toBe(8188);
    expect(calculateMaxEmbedBytes(color)).toBe(24572);
    expect(calculateMaxEmbedBytes(gray, 'no-header')).toBe(8192);
    expect(calculateMaxEmbedBytes(color, 'no-header')).toBe(24576);
  });

  it('微型测试图在无长度头教学模式下容量为 1 与 2 字节', () => {
    const bmp4x2 = parseBmp(createTestBmp4x2());
    const bmp4x4 = parseBmp(createTestBmp4x4());

    expect(calculateMaxEmbedBytes(bmp4x2, 'no-header')).toBe(1);
    expect(calculateMaxEmbedBytes(bmp4x2)).toBe(0);
    expect(calculateMaxEmbedBytes(bmp4x4, 'no-header')).toBe(2);
    expect(calculateMaxEmbedBytes(bmp4x4)).toBe(0);
  });
});

describe('课程第 27 页微型图手工位级验证', () => {
  it('4x2 灰度图嵌入并提取单字符 "?"', () => {
    const original = parseBmp(createTestBmp4x2());
    const originalSnapshot = serializeBmp(original);

    const result = embedSequential(original, '?', { mode: 'no-header' });
    const carrier = result.image;

    expect(result.maxBytes).toBe(1);
    expect(result.payloadByteLength).toBe(1);
    expect(result.payloadBitCount).toBe(8);
    expect(result.usedCarrierBytes).toBe(8);
    expect(serializeBmp(original)).toEqual(originalSnapshot);

    // "?" = 0x3F = 00111111，按 MSB-first 写入前 8 个载体字节最低位
    const expectedBits = bytesToBits(encoder.encode('?'));
    for (let i = 0; i < 8; i += 1) {
      expect(getCarrierByte(carrier, i) & 1).toBe(expectedBits[i]);
      expect(getCarrierByte(carrier, i) & 0xfe).toBe(getCarrierByte(original, i) & 0xfe);
    }

    const extracted = extractSequential(carrier, { mode: 'no-header' });
    expect(extracted.ok).toBe(true);
    expect(extracted.text).toBe('?');
    expect(extracted.declaredLength).toBeNull();
    expect(extracted.headerCorrupted).toBe(false);
    expect(extracted.payloadByteLength).toBe(1);
    expect(Array.from(extracted.bytes)).toEqual([0x3f]);
    expect(extracted.bits.length).toBe(8);
    expect(extracted.usedCarrierBytes).toBe(8);

    const explicit = extractSequential(carrier, {
      mode: 'no-header',
      expectedByteLength: 1,
    });
    expect(explicit.text).toBe('?');
    expect(explicit.ok).toBe(true);

    const reparsed = parseBmp(serializeBmp(carrier));
    expect(extractSequential(reparsed, { mode: 'no-header' }).text).toBe('?');

    const tooLongReference = extractSequential(carrier, {
      mode: 'no-header',
      expectedByteLength: 2,
    });
    expect(tooLongReference.ok).toBe(false);
    expect(tooLongReference.warning).toContain('无效');

    // 4x2 无法容纳 32 bit 长度头，标准模式下任何非空消息都应被拦截
    expectLsbError(() => embedSequential(original, '?'), 'CAPACITY_EXCEEDED');
  });

  it('4x4 灰度图嵌入并提取 "?S"', () => {
    const original = parseBmp(createTestBmp4x4());
    const result = embedSequential(original, '?S', { mode: 'no-header' });
    const carrier = result.image;

    expect(result.maxBytes).toBe(2);
    expect(result.payloadByteLength).toBe(2);
    expect(result.payloadBitCount).toBe(16);
    expect(result.usedCarrierBytes).toBe(16);

    const expectedBits = bytesToBits(encoder.encode('?S'));
    expect(expectedBits.length).toBe(16);
    for (let i = 0; i < 16; i += 1) {
      expect(getCarrierByte(carrier, i) & 1).toBe(expectedBits[i]);
    }

    const extracted = extractSequential(carrier, { mode: 'no-header' });
    expect(extracted.ok).toBe(true);
    expect(extracted.text).toBe('?S');
    expect(extracted.payloadByteLength).toBe(2);
    expect(Array.from(extracted.bytes)).toEqual([0x3f, 0x53]);
    expect(extracted.bits.length).toBe(16);
  });

  it('4x4 灰度图嵌入 "AbCd" 与空消息时被拦截', () => {
    const original = parseBmp(createTestBmp4x4());

    expectLsbError(
      () => embedSequential(original, 'AbCd', { mode: 'no-header' }),
      'CAPACITY_EXCEEDED',
    );
    try {
      embedSequential(original, 'AbCd', { mode: 'no-header' });
    } catch (error) {
      expect((error as LsbError).message).toContain('4 字节');
      expect((error as LsbError).message).toContain('2');
    }

    expectLsbError(() => embedSequential(original, '', { mode: 'no-header' }), 'EMPTY_MESSAGE');
    expectLsbError(() => embedSequential(original, new Uint8Array(0)), 'EMPTY_MESSAGE');
  });
});

describe('顺序 LSB 标准长度头协议', () => {
  it('先写 32 位大端序长度头，再写载荷 MSB-first 比特流', () => {
    const original = parseBmp(createGrayscaleBmp(16, 16));
    const result = embedSequential(original, 'Hi');
    const carrier = result.image;

    expect(result.maxBytes).toBe(28);
    expect(result.payloadByteLength).toBe(2);
    expect(result.payloadBitCount).toBe(16);
    expect(result.usedCarrierBytes).toBe(48);

    // 长度头 L=2 的 MSB-first 展开写入前 32 个载体字节
    for (let i = 0; i < 32; i += 1) {
      expect(getCarrierByte(carrier, i) & 1).toBe((2 >>> (31 - i)) & 1);
    }

    const payloadBytes = encoder.encode('Hi');
    const payloadBits = bytesToBits(payloadBytes);
    for (let i = 0; i < payloadBits.length; i += 1) {
      expect(getCarrierByte(carrier, 32 + i) & 1).toBe(payloadBits[i]);
    }

    // 使用过的载体字节变化幅度不超过 1，未使用字节保持不变
    for (let i = 0; i < getCarrierByteCount(original); i += 1) {
      const before = getCarrierByte(original, i);
      const after = getCarrierByte(carrier, i);
      if (i < 48) {
        expect(Math.abs(after - before)).toBeLessThanOrEqual(1);
      } else {
        expect(after).toBe(before);
      }
    }

    const extracted = extractSequential(carrier);
    expect(extracted.ok).toBe(true);
    expect(extracted.text).toBe('Hi');
    expect(extracted.declaredLength).toBe(2);
    expect(extracted.headerCorrupted).toBe(false);
    expect(extracted.payloadByteLength).toBe(2);
    expect(extracted.bits.length).toBe(16);
    expect(Array.from(extracted.bytes)).toEqual(Array.from(payloadBytes));
    expect(extracted.usedCarrierBytes).toBe(48);
    expect(extracted.textDecodingFailed).toBe(false);
  });

  it('256x256 灰度图与真彩图支持中英文 UTF-8 文本回环', () => {
    const message = 'Hello, LSB! 你好，信息隐藏 2026';
    const expectedBytes = encoder.encode(message);
    const images = [
      parseBmp(createTestBmp256Grayscale()),
      parseBmp(createTestBmp256Truecolor()),
    ];

    for (const image of images) {
      const before = serializeBmp(image);
      const result = embedSequential(image, message);
      expect(serializeBmp(image)).toEqual(before);
      expect(result.image).not.toBe(image);
      expect(result.payloadByteLength).toBe(expectedBytes.length);
      expect(result.usedCarrierBytes).toBe(32 + expectedBytes.length * 8);

      const extracted = extractSequential(result.image);
      expect(extracted.ok).toBe(true);
      expect(extracted.text).toBe(message);
      expect(extracted.declaredLength).toBe(expectedBytes.length);
      expect(extracted.headerCorrupted).toBe(false);
      expect(extracted.payloadByteLength).toBe(expectedBytes.length);
      expect(extracted.bytes).toEqual(expectedBytes);
      expect(extracted.bits.length).toBe(expectedBytes.length * 8);
      expect(extracted.textDecodingFailed).toBe(false);

      const reparsed = parseBmp(serializeBmp(result.image));
      expect(extractSequential(reparsed).text).toBe(message);
    }
  });

  it('可直接嵌入 Uint8Array，非法 UTF-8 序列标记解码失败但不抛异常', () => {
    const image = parseBmp(createGrayscaleBmp(16, 16));
    const chinese = embedSequential(image, encoder.encode('中'));
    expect(extractSequential(chinese.image).text).toBe('中');

    const invalid = embedSequential(image, new Uint8Array([0xff, 0xfe]));
    const extracted = extractSequential(invalid.image);
    expect(extracted.ok).toBe(true);
    expect(extracted.textDecodingFailed).toBe(true);
    expect(extracted.text).toContain('\uFFFD');
    expect(extracted.payloadByteLength).toBe(2);
  });

  it('精确达到最大容量可嵌入，超出 1 字节则被拦截', () => {
    const image = parseBmp(createTestBmp256Grayscale());
    const maxBytes = calculateMaxEmbedBytes(image);
    const exactMessage = 'A'.repeat(maxBytes);

    const result = embedSequential(image, exactMessage);
    expect(result.maxBytes).toBe(8188);
    expect(result.payloadByteLength).toBe(8188);
    expect(result.usedCarrierBytes).toBe(getCarrierByteCount(image));

    const extracted = extractSequential(result.image);
    expect(extracted.ok).toBe(true);
    expect(extracted.text).toBe(exactMessage);
    expect(extracted.payloadByteLength).toBe(8188);

    expectLsbError(
      () => embedSequential(image, 'A'.repeat(maxBytes + 1)),
      'CAPACITY_EXCEEDED',
    );
  });
});

describe('受损长度头容错提取', () => {
  const image = parseBmp(createGrayscaleBmp(8, 8));
  const carrier = embedSequential(image, 'hi').image;

  function corruptHeaderLength(target: typeof carrier, value: number): void {
    const bits = bytesToBits(new Uint8Array([(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff]));
    for (let i = 0; i < 32; i += 1) {
      const current = getCarrierByte(target, i);
      setCarrierByte(target, i, (current & 0xfe) | bits[i]);
    }
  }

  it('正常长度头与参考长度一致时 headerCorrupted 为 false', () => {
    const normal = extractSequential(carrier);
    expect(normal.text).toBe('hi');
    expect(normal.headerCorrupted).toBe(false);

    const referenced = extractSequential(carrier, { expectedByteLength: 2 });
    expect(referenced.text).toBe('hi');
    expect(referenced.headerCorrupted).toBe(false);
    expect(referenced.ok).toBe(true);
    expect(referenced.warning).toBeUndefined();
  });

  it('长度头非法且无参考长度时按安全上限返回原始字节', () => {
    const corrupted = cloneBmpImage(carrier);
    corruptHeaderLength(corrupted, 0xffffffff);

    const extracted = extractSequential(corrupted);
    expect(extracted.ok).toBe(false);
    expect(extracted.headerCorrupted).toBe(true);
    expect(extracted.declaredLength).toBe(0xffffffff);
    expect(extracted.payloadByteLength).toBe(calculateMaxEmbedBytes(image));
    expect(extracted.payloadByteLength).toBe(4);
    expect(extracted.bytes.length).toBe(4);
    expect(extracted.bits.length).toBe(32);
    expect(extracted.warning).toBeTruthy();
    expect(extracted.usedCarrierBytes).toBe(32 + 4 * 8);
    // 前两个载荷字节仍位于原位置
    expect(Array.from(extracted.bytes.slice(0, 2))).toEqual(Array.from(encoder.encode('hi')));
  });

  it('长度头非法但传入参考长度时按参考长度精确提取', () => {
    const corrupted = cloneBmpImage(carrier);
    corruptHeaderLength(corrupted, 0xffffffff);

    const extracted = extractSequential(corrupted, { expectedByteLength: 2 });
    expect(extracted.ok).toBe(true);
    expect(extracted.headerCorrupted).toBe(true);
    expect(extracted.declaredLength).toBe(0xffffffff);
    expect(extracted.text).toBe('hi');
    expect(extracted.payloadByteLength).toBe(2);
    expect(Array.from(extracted.bytes)).toEqual(Array.from(encoder.encode('hi')));
    expect(extracted.usedCarrierBytes).toBe(32 + 2 * 8);
    expect(extracted.warning).toBeTruthy();

    const longer = extractSequential(corrupted, { expectedByteLength: 3 });
    expect(longer.ok).toBe(true);
    expect(longer.payloadByteLength).toBe(3);
    expect(Array.from(longer.bytes.slice(0, 2))).toEqual(Array.from(encoder.encode('hi')));
    expect(longer.warning).toBeTruthy();
  });

  it('长度头为 0 与参考长度不一致时均标记 headerCorrupted', () => {
    const zeroHeader = cloneBmpImage(carrier);
    corruptHeaderLength(zeroHeader, 0);
    const extracted = extractSequential(zeroHeader, { expectedByteLength: 2 });
    expect(extracted.ok).toBe(true);
    expect(extracted.headerCorrupted).toBe(true);
    expect(extracted.declaredLength).toBe(0);
    expect(extracted.text).toBe('hi');

    const normal = extractSequential(carrier);
    expect(normal.headerCorrupted).toBe(false);
    const mismatch = extractSequential(carrier, { expectedByteLength: 3 });
    expect(mismatch.ok).toBe(true);
    expect(mismatch.headerCorrupted).toBe(true);
    expect(mismatch.declaredLength).toBe(2);
    expect(mismatch.warning).toContain('不一致');
  });

  it('参考长度超出容量时返回结构化失败结果而不抛异常', () => {
    const corrupted = cloneBmpImage(carrier);
    corruptHeaderLength(corrupted, 0xffffffff);

    const extracted = extractSequential(corrupted, { expectedByteLength: 5 });
    expect(extracted.ok).toBe(false);
    expect(extracted.payloadByteLength).toBe(0);
    expect(extracted.bytes.length).toBe(0);
    expect(extracted.headerCorrupted).toBe(true);
    expect(extracted.warning).toContain('无效');
  });

  it('载体不足 32 bit 时标准模式安全失败并提示使用无头模式', () => {
    const tiny = parseBmp(createTestBmp4x2());
    const extracted = extractSequential(tiny);
    expect(extracted.ok).toBe(false);
    expect(extracted.headerCorrupted).toBe(true);
    expect(extracted.declaredLength).toBeNull();
    expect(extracted.bytes.length).toBe(0);
    expect(extracted.warning).toContain('无长度头');
  });
});

describe('非 4 倍数宽度载体的行对齐填充处理', () => {
  it('嵌入/提取跳过行末填充字节且不破坏其值', () => {
    const original = parseBmp(createTruecolorBmp(5, 4), { allowUnalignedWidth: true });
    expect(original.rowStride).toBe(16);
    expect(original.activeRowBytes).toBe(15);
    expect(getCarrierByteCount(original)).toBe(60);

    const result = embedSequential(original, 'Hi');
    const carrier = result.image;

    // 每行末尾第 15 个字节是填充字节，不应被 LSB 嵌入修改
    for (let row = 0; row < 4; row += 1) {
      const paddingOffset = row * 16 + 15;
      expect(carrier.pixelData[paddingOffset]).toBe(original.pixelData[paddingOffset]);
    }

    const extracted = extractSequential(carrier);
    expect(extracted.text).toBe('Hi');
    expect(extracted.ok).toBe(true);

    const reparsed = parseBmp(serializeBmp(carrier), { allowUnalignedWidth: true });
    expect(extractSequential(reparsed).text).toBe('Hi');
  });
});
