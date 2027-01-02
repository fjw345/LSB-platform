import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  cloneBmpImage,
  getCarrierByte,
  getCarrierByteCount,
  parseBmp,
  setCarrierByte,
} from '../src/core/bmp-codec';
import { embedKeyedInterval } from '../src/core/lsb-keyed-interval';
import { embedSequential, extractSequential } from '../src/core/lsb-sequential';
import { CropError, cropBmp, runCropExperiment } from '../src/experiments/crop';
import { JpegCompareError, compareJpegRoundTrip } from '../src/experiments/jpeg-compare';
import {
  MetricsError,
  computeExperimentMetrics,
  computeImageMetrics,
  computePayloadMetrics,
} from '../src/experiments/metrics';
import { NoiseError, injectRandomNoise, runNoiseExperiment } from '../src/experiments/noise';
import {
  createGrayscaleBmp,
  createTestBmp256Grayscale,
  createTestBmp256Truecolor,
  createTruecolorBmp,
} from '../src/fixtures/bmp-generator';

const encoder = new TextEncoder();

describe('metrics 量化指标计算', () => {
  it('相同图像 MSE 为 0、PSNR 为 Infinity、差异掩码全 0', () => {
    const image = parseBmp(createTestBmp256Grayscale());
    const m = computeImageMetrics(image, cloneBmpImage(image));

    expect(m.mse).toBe(0);
    expect(m.psnr).toBe(Number.POSITIVE_INFINITY);
    expect(m.modifiedCarrierBytes).toBe(0);
    expect(m.modifiedCarrierRatio).toBe(0);
    expect(m.lsbDiffMask.every((v) => v === 0)).toBe(true);
  });

  it('按视觉坐标精确计算 MSE、PSNR、修改字节占比与 lsbDiffMask（含正负 biHeight 对齐）', () => {
    const ref = parseBmp(
      createGrayscaleBmp(4, 2, {
        bottomUp: true,
        pixel: () => 100,
      }),
    );
    const tgt = parseBmp(
      createGrayscaleBmp(4, 2, {
        bottomUp: false,
        pixel: (x, y) => {
          if (y === 0 && x === 1) return 101; // diff 1, LSB changed
          if (y === 1 && x === 2) return 102; // diff 2, LSB unchanged
          return 100;
        },
      }),
    );

    const m = computeImageMetrics(ref, tgt);
    const expectedMse = (1 * 1 + 2 * 2) / 8;
    expect(m.totalCarrierBytes).toBe(8);
    expect(m.modifiedCarrierBytes).toBe(2);
    expect(m.modifiedCarrierRatio).toBeCloseTo(2 / 8, 12);
    expect(m.mse).toBeCloseTo(expectedMse, 12);
    expect(m.psnr).toBeCloseTo(10 * Math.log10((255 * 255) / expectedMse), 10);
    expect(Array.from(m.lsbDiffMask)).toEqual([0, 1, 0, 0, 0, 0, 0, 0]);
  });

  it('正确计算载荷 BER、字节匹配率（含提取截断情况）', () => {
    const orig = new Uint8Array([0b10101010, 0b11110000]);
    const extracted = new Uint8Array([0b10101011]); // 第 0 字节错 1 bit，第 1 字节缺失按 8 bit 计错
    const pm = computePayloadMetrics(orig, extracted);

    expect(pm.comparedBytes).toBe(2);
    expect(pm.comparedBits).toBe(16);
    expect(pm.bitErrors).toBe(9);
    expect(pm.ber).toBeCloseTo(9 / 16, 12);
    expect(pm.matchedBytes).toBe(0);
    expect(pm.byteMatchRate).toBe(0);

    const exact = computePayloadMetrics('LSB-2026', encoder.encode('LSB-2026'));
    expect(exact.ber).toBe(0);
    expect(exact.byteMatchRate).toBe(1);
  });

  it('尺寸或位深不一致时抛出 MetricsError', () => {
    const g1 = parseBmp(createGrayscaleBmp(8, 8));
    const g2 = parseBmp(createGrayscaleBmp(8, 4));
    const c1 = parseBmp(createTruecolorBmp(8, 8));
    expect(() => computeImageMetrics(g1, g2)).toThrow(MetricsError);
    expect(() => computeImageMetrics(g1, c1)).toThrow(MetricsError);

    const combined = computeExperimentMetrics(g1, g1, 'ok', encoder.encode('ok'));
    expect(combined.psnr).toBe(Number.POSITIVE_INFINITY);
    expect(combined.ber).toBe(0);
  });
});

describe('noise 随机噪声实验（必做实验一）', () => {
  it('相同随机种子完全可复现，不同种子产生不同结果', () => {
    const base = parseBmp(createTestBmp256Grayscale());
    const carrier = embedSequential(base, '信息安全随机噪声鲁棒性验证').image;
    const config = { seed: 20261228, coverage: 0.25, mode: 'amplitude' as const, maxAmplitude: 1 };

    const r1 = runNoiseExperiment(carrier, { noise: config, originalMessage: '信息安全随机噪声鲁棒性验证' });
    const r2 = runNoiseExperiment(carrier, { noise: config, originalMessage: '信息安全随机噪声鲁棒性验证' });
    const r3 = runNoiseExperiment(carrier, {
      noise: { ...config, seed: 20261229 },
      originalMessage: '信息安全随机噪声鲁棒性验证',
    });

    expect(r1.noisyImage.pixelData).toEqual(r2.noisyImage.pixelData);
    expect(r1.metrics.mse).toBe(r2.metrics.mse);
    expect(r1.metrics.psnr).toBe(r2.metrics.psnr);
    expect(r1.metrics.ber).toBe(r2.metrics.ber);
    expect(r1.noisyImage.pixelData).not.toEqual(r3.noisyImage.pixelData);
  });

  it('10%~50% 覆盖率的微幅噪声与低位翻转均保持 PSNR >= 35 dB 且引起误码', () => {
    const base = parseBmp(createTestBmp256Truecolor());
    const message = 'Robustness test payload under micro-amplitude random noise 1234567890!';
    const carrier = embedSequential(base, message).image;

    for (const cfg of [
      { seed: 1, coverage: 0.2, mode: 'amplitude' as const, maxAmplitude: 1 },
      { seed: 2, coverage: 0.5, mode: 'amplitude' as const, maxAmplitude: 3 },
      { seed: 3, coverage: 0.3, mode: 'low-bit-flip' as const },
    ]) {
      const res = runNoiseExperiment(carrier, { noise: cfg, originalMessage: message });
      expect(res.metrics.psnr).toBeGreaterThanOrEqual(35);
      expect(res.metrics.modifiedCarrierBytes).toBe(
        Math.round(getCarrierByteCount(carrier) * cfg.coverage),
      );
      expect(res.metrics.ber).toBeGreaterThan(0);
      expect(res.extracted.ok).toBe(true);
    }
  });

  it('支持 scope: pixel、带密钥算法对比，并拒绝非法噪声参数', () => {
    const base = parseBmp(createTruecolorBmp(32, 32));
    const message = 'keyed-noise-check';
    const keyed = embedKeyedInterval(base, message, { key: 'noise-key', maxStep: 6 }).image;

    const pixelNoise = injectRandomNoise(keyed, {
      seed: 42,
      coverage: 0.1,
      mode: 'low-bit-flip',
      scope: 'pixel',
    });
    expect(pixelNoise.selectedUnits).toBe(Math.round(32 * 32 * 0.1));
    expect(pixelNoise.modifiedCarrierBytes).toBe(pixelNoise.selectedUnits * 3);

    const keyedRes = runNoiseExperiment(keyed, {
      noise: { seed: 42, coverage: 0.25, mode: 'low-bit-flip' },
      originalMessage: message,
      algorithm: 'keyed',
      key: 'noise-key',
      maxStep: 6,
    });
    expect(keyedRes.extracted.ok).toBe(true);
    expect(keyedRes.metrics.ber).toBeGreaterThan(0);

    expect(() =>
      injectRandomNoise(base, { seed: 1, coverage: 1.5, mode: 'amplitude' }),
    ).toThrow(NoiseError);
    expect(() =>
      injectRandomNoise(base, { seed: 1, coverage: 0.1, mode: 'amplitude', maxAmplitude: 0 }),
    ).toThrow(NoiseError);
    expect(() =>
      injectRandomNoise(base, { seed: 1.2, coverage: 0.1, mode: 'amplitude' }),
    ).toThrow(NoiseError);
  });
});

describe('jpeg-compare 有损压缩回环对比（必做实验二）', () => {
  it('模拟 DCT 量化破坏前 32 位长度头与像素后，按参考长度完成容错提取与量化统计', () => {
    const base = parseBmp(createTestBmp256Truecolor());
    const message = 'JPEG round-trip fault tolerant comparison payload!';
    const carrier = embedSequential(base, message).image;

    // 模拟有损转存回 24 位 BMP（头部损坏 + 低位轻微失真）
    const simulated = cloneBmpImage(carrier);
    for (let i = 0; i < 32; i += 1) {
      setCarrierByte(simulated, i, getCarrierByte(simulated, i) ^ 1);
    }
    for (let i = 32; i < 32 + encoder.encode(message).length * 8; i += 3) {
      const val = getCarrierByte(simulated, i);
      setCarrierByte(simulated, i, val > 128 ? val - 3 : val + 3);
    }

    const res = compareJpegRoundTrip(carrier, simulated, { originalMessage: message });
    expect(res.headerDamaged).toBe(true);
    expect(res.blindExtracted.ok).toBe(false);
    expect(res.extracted.ok).toBe(true);
    expect(res.extracted.headerCorrupted).toBe(true);
    expect(res.metrics.ber).toBeGreaterThan(0);
    expect(res.metrics.mse).toBeGreaterThan(0);
    expect(res.metrics.psnr).toBeLessThan(Number.POSITIVE_INFINITY);
  });

  it('只读读取官方 LENA_COLOR.BMP 完成原始字节流传入回环对比', () => {
    const lenaPath = resolve(process.cwd(), 'pic/可供选用的图片/24位真彩图/LENA_COLOR.BMP');
    const lenaBytes = new Uint8Array(readFileSync(lenaPath));
    const original = parseBmp(lenaBytes);
    const message = 'LENA JPEG round-trip check';
    const carrier = embedSequential(original, message).image;

    const roundTrip = cloneBmpImage(carrier);
    setCarrierByte(roundTrip, 0, getCarrierByte(roundTrip, 0) ^ 1);
    const rawRoundTrip = new Uint8Array(roundTrip.headerBytes.length + roundTrip.pixelData.length);
    rawRoundTrip.set(roundTrip.headerBytes, 0);
    rawRoundTrip.set(roundTrip.pixelData, roundTrip.headerBytes.length);

    const res = compareJpegRoundTrip(carrier, rawRoundTrip, { originalMessage: message });
    expect(res.headerDamaged).toBe(true);
    expect(res.extracted.ok).toBe(true);
    expect(res.extracted.text).toBe(message);
    expect(res.metrics.ber).toBe(0);
  });

  it('拦截非 24 位载体、位深/尺寸不匹配与空参考信息', () => {
    const gray = parseBmp(createGrayscaleBmp(16, 16));
    const c16 = parseBmp(createTruecolorBmp(16, 16));
    const c20 = parseBmp(createTruecolorBmp(20, 16));

    const expectJpegErr = (fn: () => unknown, code: JpegCompareError['code']) => {
      try {
        fn();
      } catch (err) {
        expect(err).toBeInstanceOf(JpegCompareError);
        expect((err as JpegCompareError).code).toBe(code);
        return;
      }
      throw new Error(`期望抛出 JpegCompareError(${code})`);
    };

    expectJpegErr(() => compareJpegRoundTrip(gray, gray, { originalMessage: 'a' }), 'NOT_TRUECOLOR_CARRIER');
    expectJpegErr(() => compareJpegRoundTrip(c16, gray, { originalMessage: 'a' }), 'BIT_DEPTH_MISMATCH');
    expectJpegErr(() => compareJpegRoundTrip(c16, c20, { originalMessage: 'a' }), 'DIMENSION_MISMATCH');
    expectJpegErr(() => compareJpegRoundTrip(c16, c16, { originalMessage: '' }), 'EMPTY_ORIGINAL_MESSAGE');
  });
});

describe('crop 纯二进制 BMP 剪裁器与抗剪裁实验（必做实验三）', () => {
  it('自底向上 BMP 剪裁底部 1 行或左侧 1 列导致严重失步，且左侧剪裁后行步长与文件头合法重算', () => {
    const base = parseBmp(createGrayscaleBmp(32, 16, { bottomUp: true }));
    const message = 'Crop robustness experiment payload!';
    const carrier = embedSequential(base, message).image;

    const bottomCrop = runCropExperiment(carrier, {
      margins: { top: 0, bottom: 1, left: 0, right: 0 },
      originalMessage: message,
    });
    expect(bottomCrop.croppedImage.width).toBe(32);
    expect(bottomCrop.croppedImage.height).toBe(15);
    expect(bottomCrop.payloadMetrics.ber).toBeGreaterThan(0.1);
    expect(bottomCrop.blindExtracted.text).not.toBe(message);

    const leftCrop = runCropExperiment(carrier, {
      margins: { top: 0, bottom: 0, left: 1, right: 0 },
      originalMessage: message,
    });
    expect(leftCrop.croppedImage.width).toBe(31);
    expect(leftCrop.croppedImage.rowStride).toBe(32);
    const view = new DataView(leftCrop.bmpBytes.buffer, leftCrop.bmpBytes.byteOffset, leftCrop.bmpBytes.byteLength);
    expect(view.getUint32(2, true)).toBe(leftCrop.bmpBytes.length);
    expect(view.getInt32(18, true)).toBe(31);
    expect(view.getInt32(22, true)).toBe(16);
    expect(view.getUint32(34, true)).toBe(32 * 16);
    expect(leftCrop.payloadMetrics.ber).toBeGreaterThan(0.1);
  });

  it('自底向上 BMP 轻微剪裁视觉顶部 2 行且未触及底部存储区时，顺序载荷完整保留', () => {
    const base = parseBmp(createGrayscaleBmp(64, 32, { bottomUp: true }));
    const message = 'safe-at-bottom-rows';
    const carrier = embedSequential(base, message).image;

    const topCrop = runCropExperiment(carrier, {
      margins: { top: 2, bottom: 0, left: 0, right: 0 },
      originalMessage: message,
    });
    expect(topCrop.croppedImage.height).toBe(30);
    expect(topCrop.blindExtracted.ok).toBe(true);
    expect(topCrop.blindExtracted.text).toBe(message);
    expect(topCrop.payloadMetrics.ber).toBe(0);
    expect(topCrop.payloadMetrics.byteMatchRate).toBe(1);
  });

  it('自顶向下 BMP 剪裁视觉顶部 1 行导致顺序载荷失步', () => {
    const base = parseBmp(createGrayscaleBmp(64, 32, { bottomUp: false }));
    const message = 'top-down-sensitive';
    const carrier = embedSequential(base, message).image;

    const topCrop = runCropExperiment(carrier, {
      margins: { top: 1, bottom: 0, left: 0, right: 0 },
      originalMessage: message,
    });
    expect(topCrop.croppedImage.bottomUp).toBe(false);
    expect(topCrop.payloadMetrics.ber).toBeGreaterThan(0.1);
    expect(extractSequential(topCrop.croppedImage).text).not.toBe(message);
  });

  it('保留 8 位调色板且四向同时剪裁后的像素值精确对应原视觉区域', () => {
    const original = parseBmp(
      createGrayscaleBmp(8, 6, {
        bottomUp: true,
        pixel: (x, y) => y * 20 + x * 2,
      }),
    );
    const cropped = cropBmp(original, { top: 1, bottom: 2, left: 2, right: 1 });
    expect(cropped.image.width).toBe(5);
    expect(cropped.image.height).toBe(3);
    expect(cropped.image.rowStride).toBe(8);
    expect(cropped.image.palette).toEqual(original.palette);

    for (let y = 0; y < cropped.image.height; y += 1) {
      const fileRow = cropped.image.height - 1 - y;
      for (let x = 0; x < cropped.image.width; x += 1) {
        const expectedPixel = (y + 1) * 20 + (x + 2) * 2;
        expect(cropped.image.pixelData[fileRow * cropped.image.rowStride + x]).toBe(expectedPixel);
      }
    }
  });

  it('拒绝负数/非整数边距与剪裁后宽高非正数的参数', () => {
    const image = parseBmp(createGrayscaleBmp(8, 8));
    const expectCropErr = (fn: () => unknown, code: CropError['code']) => {
      try {
        fn();
      } catch (err) {
        expect(err).toBeInstanceOf(CropError);
        expect((err as CropError).code).toBe(code);
        return;
      }
      throw new Error(`期望抛出 CropError(${code})`);
    };

    expectCropErr(() => cropBmp(image, { top: -1, bottom: 0, left: 0, right: 0 }), 'INVALID_MARGIN');
    expectCropErr(() => cropBmp(image, { top: 0.5, bottom: 0, left: 0, right: 0 }), 'INVALID_MARGIN');
    expectCropErr(() => cropBmp(image, { top: 4, bottom: 4, left: 0, right: 0 }), 'INVALID_CROP_SIZE');
    expectCropErr(() => cropBmp(image, { top: 0, bottom: 0, left: 5, right: 4 }), 'INVALID_CROP_SIZE');
  });
});
