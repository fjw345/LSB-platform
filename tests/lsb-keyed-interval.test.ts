import { describe, expect, it } from 'vitest';
import {
  getCarrierByte,
  getCarrierByteCount,
  parseBmp,
  serializeBmp,
  setCarrierByte,
} from '../src/core/bmp-codec';
import {
  KeyedLsbError,
  calculateKeyedMaxEmbedBytes,
  embedKeyedInterval,
  extractKeyedInterval,
  generateKeyedPositions,
  inspectKeyedCapacity,
  type KeyedLsbErrorCode,
} from '../src/core/lsb-keyed-interval';
import {
  createKeyedPrng,
  deriveSeedFromKey,
  sha256,
  sha256Hex,
} from '../src/core/prng-hash';
import {
  createGrayscaleBmp,
  createTestBmp256Grayscale,
  createTestBmp256Truecolor,
  createTestBmp4x2,
  createTruecolorBmp,
} from '../src/fixtures/bmp-generator';

const encoder = new TextEncoder();

function expectKeyedError(fn: () => unknown, code: KeyedLsbErrorCode): void {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(KeyedLsbError);
    expect((error as KeyedLsbError).code).toBe(code);
    return;
  }
  throw new Error(`期望抛出 KeyedLsbError(${code})，但未抛出异常`);
}

function assertStrictlyIncreasingInRange(positions: readonly number[], maxExclusive: number): void {
  for (let i = 0; i < positions.length; i += 1) {
    expect(positions[i]).toBeGreaterThanOrEqual(0);
    expect(positions[i]).toBeLessThan(maxExclusive);
    if (i > 0) {
      expect(positions[i]).toBeGreaterThan(positions[i - 1]);
    }
  }
}

describe('SHA-256 与 SplitMix32 确定性伪随机流', () => {
  it('手写 SHA-256 通过 NIST 标准测试向量校验', () => {
    expect(sha256Hex('')).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    expect(sha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')).toBe(
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    );
    expect(sha256('信息安全-2026')).toEqual(sha256(encoder.encode('信息安全-2026')));
  });

  it('相同密钥产生完全一致的 128 个伪随机步长序列', () => {
    const p1 = createKeyedPrng('key-2026');
    const p2 = createKeyedPrng('key-2026');
    const seq1 = Array.from({ length: 128 }, () => p1.nextInt(1, 8));
    const seq2 = Array.from({ length: 128 }, () => p2.nextInt(1, 8));

    expect(seq1).toEqual(seq2);
    expect(deriveSeedFromKey('key-2026')).toBe(deriveSeedFromKey('key-2026'));
  });

  it('仅差一个字符的密钥产生显著不同的步长序列与位置序列', () => {
    const pA = createKeyedPrng('key-2026a');
    const pB = createKeyedPrng('key-2026b');
    const seqA = Array.from({ length: 128 }, () => pA.nextInt(1, 8));
    const seqB = Array.from({ length: 128 }, () => pB.nextInt(1, 8));

    expect(seqA).not.toEqual(seqB);
    const diffCount = seqA.filter((value, i) => value !== seqB[i]).length;
    expect(diffCount).toBeGreaterThan(80);

    const posA = generateKeyedPositions(65536, 32, 'key-2026a', 8).allPositions;
    const posB = generateKeyedPositions(65536, 32, 'key-2026b', 8).allPositions;
    expect(posA).not.toEqual(posB);
  });
});

describe('两阶段自适应有界随机间隔 LSB 嵌入与提取', () => {
  it('8 位灰度图与 24 位真彩图同密钥精确恢复中英文与 Emoji，且不修改原图', () => {
    const gray = parseBmp(createTestBmp256Grayscale());
    const color = parseBmp(createTestBmp256Truecolor());
    const message = '信息安全 LSB 2026 Keyed-Interval! 🔐';

    for (const image of [gray, color]) {
      const snapshot = serializeBmp(image);
      const embedResult = embedKeyedInterval(image, message, {
        key: 'secret-2026',
        maxStep: 8,
      });

      // 原图逐字节未被修改
      expect(serializeBmp(image)).toEqual(snapshot);

      const carrierCount = getCarrierByteCount(image);
      const allPositions = [...embedResult.headerPositions, ...embedResult.payloadPositions];
      assertStrictlyIncreasingInRange(allPositions, carrierCount);

      const extracted = extractKeyedInterval(embedResult.image, {
        key: 'secret-2026',
        maxStep: 8,
      });
      expect(extracted.ok).toBe(true);
      expect(extracted.headerCorrupted).toBe(false);
      expect(extracted.textDecodingFailed).toBe(false);
      expect(extracted.text).toBe(message);
      expect(extracted.bytes).toEqual(encoder.encode(message));
      expect(extracted.declaredLength).toBe(encoder.encode(message).length);
      expect(extracted.usedCarrierBytes).toBe(32 + encoder.encode(message).length * 8);
    }
  });

  it('非 4 倍数宽度 BMP 正确跳过行末对齐填充字节并保持填充字节为零', () => {
    const unaligned = parseBmp(createGrayscaleBmp(11, 12), { allowUnalignedWidth: true });
    expect(unaligned.rowStride).toBe(12);
    expect(unaligned.activeRowBytes).toBe(11);

    const payload = 'pad-ok';
    const embedded = embedKeyedInterval(unaligned, payload, { key: 'unaligned-key', maxStep: 4 });
    for (let row = 0; row < embedded.image.height; row += 1) {
      expect(embedded.image.pixelData[row * embedded.image.rowStride + 11]).toBe(0);
    }

    const extracted = extractKeyedInterval(embedded.image, { key: 'unaligned-key', maxStep: 4 });
    expect(extracted.ok).toBe(true);
    expect(extracted.text).toBe(payload);
  });

  it('小图与常规图接近满载和恰好满载时步长自动收敛至 1 且绝不越界', () => {
    const samples = [
      parseBmp(createGrayscaleBmp(8, 8)),
      parseBmp(createGrayscaleBmp(16, 16)),
      parseBmp(createTruecolorBmp(16, 16)),
      parseBmp(createTestBmp256Grayscale()),
    ];

    for (const image of samples) {
      const capInfo = inspectKeyedCapacity(image, 'full-load-key', 12);
      expect(capInfo.maxBytes).toBe(calculateKeyedMaxEmbedBytes(image, 'full-load-key', 12));
      expect(capInfo.maxBytes).toBeGreaterThan(0);

      const exactPayload = new Uint8Array(capInfo.maxBytes);
      for (let i = 0; i < exactPayload.length; i += 1) {
        exactPayload[i] = (i * 37 + 13) & 0xff;
      }

      const embedded = embedKeyedInterval(image, exactPayload, {
        key: 'full-load-key',
        maxStep: 12,
      });
      const carrierCount = getCarrierByteCount(image);
      const allPositions = [...embedded.headerPositions, ...embedded.payloadPositions];
      assertStrictlyIncreasingInRange(allPositions, carrierCount);

      const extracted = extractKeyedInterval(embedded.image, {
        key: 'full-load-key',
        maxStep: 12,
      });
      expect(extracted.ok).toBe(true);
      expect(extracted.headerCorrupted).toBe(false);
      expect(extracted.bytes).toEqual(exactPayload);

      // 超出 1 字节必须拦截
      expectKeyedError(
        () =>
          embedKeyedInterval(image, new Uint8Array(capInfo.maxBytes + 1), {
            key: 'full-load-key',
            maxStep: 12,
          }),
        'CAPACITY_EXCEEDED',
      );
    }
  });

  it('载体不足 32 字节（如 4x2）时安全拦截而非崩溃', () => {
    const tiny = parseBmp(createTestBmp4x2());
    expect(calculateKeyedMaxEmbedBytes(tiny, 'k', 8)).toBe(0);
    expectKeyedError(
      () => embedKeyedInterval(tiny, '?', { key: 'k', maxStep: 8 }),
      'CAPACITY_EXCEEDED',
    );
    const extracted = extractKeyedInterval(tiny, { key: 'k', maxStep: 8 });
    expect(extracted.ok).toBe(false);
    expect(extracted.headerCorrupted).toBe(true);
    expect(extracted.declaredLength).toBeNull();
  });

  it('空密钥、空白密钥与非法步长 K 被直接拦截', () => {
    const image = parseBmp(createGrayscaleBmp(16, 16));

    for (const badKey of ['', '   ', '\t\n']) {
      expectKeyedError(() => embedKeyedInterval(image, 'hi', { key: badKey }), 'EMPTY_KEY');
      expectKeyedError(() => extractKeyedInterval(image, { key: badKey }), 'EMPTY_KEY');
    }
    expectKeyedError(() => embedKeyedInterval(image, 'hi', { key: undefined }), 'EMPTY_KEY');
    expectKeyedError(() => extractKeyedInterval(image, { key: undefined }), 'EMPTY_KEY');

    for (const badStep of [0, -1, 1.5, Number.NaN]) {
      expectKeyedError(
        () => embedKeyedInterval(image, 'hi', { key: 'valid', maxStep: badStep }),
        'INVALID_MAX_STEP',
      );
      expectKeyedError(
        () => extractKeyedInterval(image, { key: 'valid', maxStep: badStep }),
        'INVALID_MAX_STEP',
      );
    }

    expectKeyedError(() => embedKeyedInterval(image, '', { key: 'valid' }), 'EMPTY_MESSAGE');
  });

  it('错误密钥或不同步长 K 提取失步且安全返回提示，不抛出未捕获异常', () => {
    const image = parseBmp(createTestBmp256Grayscale());
    const secret = '绝密实验载荷-2026';
    const embedded = embedKeyedInterval(image, secret, { key: 'correct-key', maxStep: 8 });

    // 多个错误密钥测试：至少覆盖长度头越界的安全提示分支
    let sawOutOfRangeWarning = false;
    for (const wrongKey of ['wrong-key-1', 'wrong-key-2', 'wrong-key-3', 'wrong-key-4']) {
      const res = extractKeyedInterval(embedded.image, { key: wrongKey, maxStep: 8 });
      expect(res.text).not.toBe(secret);
      if (res.headerCorrupted && res.warning?.includes('密钥可能不正确或载体未包含有效消息')) {
        sawOutOfRangeWarning = true;
        expect(res.ok).toBe(false);
      }
    }
    expect(sawOutOfRangeWarning).toBe(true);

    // 相同密钥但步长 K 不同同样失步
    const wrongStepRes = extractKeyedInterval(embedded.image, {
      key: 'correct-key',
      maxStep: 4,
    });
    expect(wrongStepRes.text).not.toBe(secret);
    expect(wrongStepRes.ok).toBe(false);
    expect(wrongStepRes.headerCorrupted).toBe(true);
    expect(wrongStepRes.warning).toContain('密钥可能不正确或载体未包含有效消息');
  });

  it('长度头单比特受损时，传入 expectedByteLength 仍可容错提取完整载荷', () => {
    const image = parseBmp(createTestBmp256Truecolor());
    const message = 'fault-tolerant-keyed-payload';
    const messageBytes = encoder.encode(message);
    const embedded = embedKeyedInterval(image, message, { key: 'robust-key', maxStep: 8 });

    // 翻转长度头最高位，制造严重越界声明长度
    const corruptedPos = embedded.headerPositions[0];
    setCarrierByte(embedded.image, corruptedPos, getCarrierByte(embedded.image, corruptedPos) ^ 1);

    const blind = extractKeyedInterval(embedded.image, { key: 'robust-key', maxStep: 8 });
    expect(blind.ok).toBe(false);
    expect(blind.headerCorrupted).toBe(true);
    expect(blind.warning).toContain('密钥可能不正确或载体未包含有效消息');

    const recovered = extractKeyedInterval(embedded.image, {
      key: 'robust-key',
      maxStep: 8,
      expectedByteLength: messageBytes.length,
    });
    expect(recovered.ok).toBe(true);
    expect(recovered.headerCorrupted).toBe(true);
    expect(recovered.bytes).toEqual(messageBytes);
    expect(recovered.text).toBe(message);
    expect(recovered.warning).toContain('已按参考长度');
  });
});
