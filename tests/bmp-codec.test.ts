import { describe, expect, it } from 'vitest';
import {
  BmpParseError,
  carrierIndexToPixelDataOffset,
  clearLowBitPlanes,
  cloneBmpImage,
  encodeBmp,
  extractBitPlane,
  getCarrierByte,
  getCarrierByteCount,
  parseBmp,
  serializeBmp,
  setCarrierByte,
  toRgbaFrame,
  type BmpParseErrorCode,
} from '../src/core/bmp-codec';
import {
  BUILT_IN_TEST_IMAGES,
  createBuiltInTestBmp,
  createGrayscaleBmp,
  createTestBmp4x2,
  createTruecolorBmp,
} from '../src/fixtures/bmp-generator';

function expectBmpError(fn: () => unknown, code: BmpParseErrorCode): void {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(BmpParseError);
    expect((error as BmpParseError).code).toBe(code);
    return;
  }
  throw new Error(`期望抛出 BmpParseError(${code})，但调用未抛出异常`);
}

function mutateBmp(bytes: Uint8Array, mutate: (view: DataView) => void): Uint8Array {
  const copy = bytes.slice();
  mutate(new DataView(copy.buffer));
  return copy;
}

describe('parseBmp 头部解析与类型识别', () => {
  it('解析 8 位 256 级灰度 BMP 并读取线性灰度调色板', () => {
    const bytes = createTestBmp4x2();
    const image = parseBmp(bytes);

    expect(image.format).toBe('grayscale-8');
    expect(image.width).toBe(4);
    expect(image.height).toBe(2);
    expect(image.bitCount).toBe(8);
    expect(image.channels).toBe(1);
    expect(image.bottomUp).toBe(true);
    expect(image.activeRowBytes).toBe(4);
    expect(image.rowStride).toBe(4);
    expect(image.pixelOffset).toBe(14 + 40 + 256 * 4);
    expect(image.palette.length).toBe(256 * 4);
    expect(image.paletteIsLinearGrayscale).toBe(true);
    expect(image.warnings).toEqual([]);
    expect(image.pixelData.length).toBe(4 * 2);
    expect(image.headerBytes).toEqual(bytes.slice(0, image.pixelOffset));

    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    expect(view.getUint16(0, true)).toBe(0x4d42);
    expect(view.getUint32(2, true)).toBe(bytes.length);
    expect(view.getUint32(10, true)).toBe(image.pixelOffset);
    expect(view.getUint32(14, true)).toBe(40);
    expect(view.getUint16(28, true)).toBe(8);
    expect(view.getUint32(30, true)).toBe(0);
  });

  it('解析 24 位真彩 BMP，无调色板且每像素 3 个有效载体字节', () => {
    const bytes = createTruecolorBmp(4, 2, {
      bottomUp: false,
      pixel: (x, _y) => [10 + x, 20, 30],
    });
    const image = parseBmp(bytes);

    expect(image.format).toBe('truecolor-24');
    expect(image.width).toBe(4);
    expect(image.height).toBe(2);
    expect(image.bitCount).toBe(24);
    expect(image.channels).toBe(3);
    expect(image.bottomUp).toBe(false);
    expect(image.activeRowBytes).toBe(12);
    expect(image.rowStride).toBe(12);
    expect(image.pixelOffset).toBe(54);
    expect(image.palette.length).toBe(0);
    expect(image.paletteIsLinearGrayscale).toBe(false);
    expect(image.pixelData.length).toBe(24);

    // 24 位图在文件中按 B、G、R 存放：第一个像素应为 B=30, G=20, R=10
    expect(Array.from(image.pixelData.slice(0, 3))).toEqual([30, 20, 10]);
    expect(Array.from(image.pixelData.slice(3, 6))).toEqual([30, 20, 11]);
  });

  it('保留 biHeight 正负所表示的存储方向，并正确映射 RGBA 视觉坐标', () => {
    const pixel = (x: number, y: number): number => y * 10 + x;
    const topDown = parseBmp(createGrayscaleBmp(4, 2, { pixel, bottomUp: false }));
    const bottomUp = parseBmp(createGrayscaleBmp(4, 2, { pixel, bottomUp: true }));

    expect(topDown.bottomUp).toBe(false);
    expect(bottomUp.bottomUp).toBe(true);

    const topRgba = toRgbaFrame(topDown);
    const bottomRgba = toRgbaFrame(bottomUp);
    expect(Array.from(topRgba)).toEqual(Array.from(bottomRgba));

    // 视觉左上角 (0,0) 灰度 0；视觉 (1,0) 灰度 1；视觉 (0,1) 灰度 10
    expect(Array.from(topRgba.slice(0, 4))).toEqual([0, 0, 0, 255]);
    expect(Array.from(topRgba.slice(4, 8))).toEqual([1, 1, 1, 255]);
    expect(Array.from(topRgba.slice(16, 20))).toEqual([10, 10, 10, 255]);
  });

  it('24 位真彩渲染时将 BGR 还原为 RGBA', () => {
    const image = parseBmp(
      createTruecolorBmp(4, 1, {
        bottomUp: false,
        pixel: (x) => [10 + x, 20, 30],
      }),
    );
    const rgba = toRgbaFrame(image);
    expect(Array.from(rgba.slice(0, 4))).toEqual([10, 20, 30, 255]);
    expect(Array.from(rgba.slice(12, 16))).toEqual([13, 20, 30, 255]);
  });

  it('非标准单调灰度调色板给出警告但仍可解析', () => {
    const reversedPalette = new Uint8Array(256 * 4);
    for (let i = 0; i < 256; i += 1) {
      const value = 255 - i;
      reversedPalette[i * 4] = value;
      reversedPalette[i * 4 + 1] = value;
      reversedPalette[i * 4 + 2] = value;
    }
    const bytes = encodeBmp({
      width: 4,
      height: 2,
      bitCount: 8,
      pixels: new Uint8Array(8),
      palette: reversedPalette,
    });
    const image = parseBmp(bytes);

    expect(image.paletteIsLinearGrayscale).toBe(false);
    expect(image.warnings.length).toBeGreaterThan(0);
  });

  it('生成器支持任意宽度并按通用行对齐公式计算步长', () => {
    const bytes = createTruecolorBmp(5, 3);
    const strict = (): void => {
      parseBmp(bytes);
    };
    expectBmpError(strict, 'WIDTH_ALIGNMENT');

    const image = parseBmp(bytes, { allowUnalignedWidth: true });
    expect(image.rowStride).toBe(16);
    expect(image.activeRowBytes).toBe(15);
    expect(image.pixelData.length).toBe(16 * 3);
    expect(getCarrierByteCount(image)).toBe(15 * 3);
  });

  it('有效载体下标跳过每行末尾的填充字节', () => {
    const bytes = createTruecolorBmp(5, 2, {
      bottomUp: false,
      pixel: () => [1, 2, 3],
    });
    const image = parseBmp(bytes, { allowUnalignedWidth: true });
    const fillerBefore = image.pixelData[15];

    // 下标 14 是第 0 行最后一个有效字节，下标 15 应映射到第 1 行开头（偏移 16）而非填充字节
    expect(carrierIndexToPixelDataOffset(image, 14)).toBe(14);
    expect(carrierIndexToPixelDataOffset(image, 15)).toBe(16);
    expect(getCarrierByte(image, 15)).toBe(3);
    expect(getCarrierByte(image, 16)).toBe(2);
    expect(getCarrierByteCount(image)).toBe(30);

    setCarrierByte(image, 14, 0xa5);
    setCarrierByte(image, 15, 0x5a);
    expect(image.pixelData[14]).toBe(0xa5);
    expect(image.pixelData[16]).toBe(0x5a);
    expect(image.pixelData[15]).toBe(fillerBefore);

    expect(() => setCarrierByte(image, 30, 0)).toThrow(RangeError);
    expect(() => setCarrierByte(image, -1, 0)).toThrow(RangeError);
  });
});

describe('parseBmp 非法输入拒绝', () => {
  const valid = createGrayscaleBmp(4, 2);

  it('拒绝非 BM 魔数', () => {
    expectBmpError(() => parseBmp(mutateBmp(valid, (view) => view.setUint16(0, 0x1234, true))), 'BAD_MAGIC');
  });

  it('拒绝不足 54 字节或截断的 BMP', () => {
    expectBmpError(() => parseBmp(valid.slice(0, 40)), 'TRUNCATED');
    expectBmpError(() => parseBmp(valid.slice(0, valid.length - 1)), 'TRUNCATED');
  });

  it('拒绝 biSize 小于 40 的信息头', () => {
    expectBmpError(() => parseBmp(mutateBmp(valid, (view) => view.setUint32(14, 20, true))), 'UNSUPPORTED_HEADER');
  });

  it('拒绝压缩格式（biCompression != 0）', () => {
    expectBmpError(() => parseBmp(mutateBmp(valid, (view) => view.setUint32(30, 1, true))), 'UNSUPPORTED_COMPRESSION');
  });

  it('拒绝不支持的位深', () => {
    expectBmpError(() => parseBmp(mutateBmp(valid, (view) => view.setUint16(28, 32, true))), 'UNSUPPORTED_BIT_DEPTH');
  });

  it('拒绝非 1 的 biPlanes', () => {
    expectBmpError(() => parseBmp(mutateBmp(valid, (view) => view.setUint16(26, 2, true))), 'INVALID_HEADER');
  });

  it('拒绝非正尺寸与超过 512x512 的尺寸', () => {
    expectBmpError(() => parseBmp(mutateBmp(valid, (view) => view.setInt32(18, 0, true))), 'INVALID_DIMENSIONS');
    expectBmpError(() => parseBmp(mutateBmp(valid, (view) => view.setInt32(18, 516, true))), 'DIMENSION_LIMIT');
    expectBmpError(() => parseBmp(mutateBmp(valid, (view) => view.setInt32(22, -513, true))), 'DIMENSION_LIMIT');
  });

  it('拒绝 8 位调色板数量非法或调色板不完整', () => {
    expectBmpError(() => parseBmp(mutateBmp(valid, (view) => view.setUint32(46, 300, true))), 'INVALID_PALETTE');
    expectBmpError(() => parseBmp(mutateBmp(valid, (view) => view.setUint32(10, 100, true))), 'INVALID_PALETTE');
  });

  it('拒绝像素数据不完整的文件', () => {
    const corrupt = mutateBmp(valid, (view) => view.setUint32(34, 1, true));
    expectBmpError(() => parseBmp(corrupt), 'INVALID_HEADER');
  });
});

describe('位平面提取与低位清除', () => {
  const pixel = (x: number, y: number): number => y * 4 + x;
  const image = parseBmp(createGrayscaleBmp(4, 2, { pixel, bottomUp: true }));
  const topDownImage = parseBmp(createGrayscaleBmp(4, 2, { pixel, bottomUp: false }));

  it('提取 8 位灰度图的第 0、1 位平面并还原视觉方向', () => {
    const plane0 = extractBitPlane(image, 0, 'gray');
    const plane1 = extractBitPlane(image, 1, 'gray');

    for (let i = 0; i < 8; i += 1) {
      const out = i * 4;
      expect(plane0[out]).toBe(i & 1 ? 255 : 0);
      expect(plane0[out + 3]).toBe(255);
      expect(plane1[out]).toBe(i & 2 ? 255 : 0);
    }

    expect(Array.from(extractBitPlane(image, 0))).toEqual(Array.from(extractBitPlane(topDownImage, 0)));
  });

  it('提取 24 位真彩图指定通道位平面，并拒绝非法通道', () => {
    const color = parseBmp(
      createTruecolorBmp(4, 1, {
        bottomUp: false,
        pixel: (x) => [x + 1, 0b00000010, 0b00000011],
      }),
    );

    const redPlane0 = extractBitPlane(color, 0, 'r');
    const greenPlane1 = extractBitPlane(color, 1, 'g');
    const bluePlane0 = extractBitPlane(color, 0, 'b');

    for (let x = 0; x < 4; x += 1) {
      expect(redPlane0[x * 4]).toBe(x % 2 === 0 ? 255 : 0);
      expect(greenPlane1[x * 4]).toBe(255);
      expect(bluePlane0[x * 4]).toBe(255);
    }

    expect(() => extractBitPlane(color, 0, 'gray')).toThrow(RangeError);
    expect(() => extractBitPlane(image, 0, 'r')).toThrow(RangeError);
    expect(() => extractBitPlane(image, 8, 'gray')).toThrow(RangeError);
  });

  it('逐级去除低位平面后重新映射调色板', () => {
    const cleared = clearLowBitPlanes(image, 1);

    for (let i = 0; i < 8; i += 1) {
      const expected = (i & 0xfe) * 1;
      expect(cleared[i * 4]).toBe(expected);
      expect(cleared[i * 4 + 1]).toBe(expected);
      expect(cleared[i * 4 + 2]).toBe(expected);
    }

    expect(Array.from(clearLowBitPlanes(image, 0))).toEqual(Array.from(toRgbaFrame(image)));
    expect(() => clearLowBitPlanes(image, 9)).toThrow(RangeError);
  });

  it('24 位图可按通道清除低位', () => {
    const color = parseBmp(
      createTruecolorBmp(4, 1, {
        bottomUp: false,
        pixel: () => [0b00000011, 0b00000111, 0b00000101],
      }),
    );

    const onlyGreenCleared = clearLowBitPlanes(color, 1, 'g');
    expect(Array.from(onlyGreenCleared.slice(0, 4))).toEqual([3, 6, 5, 255]);

    const allCleared = clearLowBitPlanes(color, 1);
    expect(Array.from(allCleared.slice(0, 4))).toEqual([2, 6, 4, 255]);
  });
});

describe('序列化与对象克隆', () => {
  it('解析后可逐字节无损回读 8 位与 24 位 BMP', () => {
    const grayBytes = createTestBmp4x2();
    const gray = parseBmp(grayBytes);
    expect(serializeBmp(gray)).toEqual(grayBytes);

    const colorBytes = createTruecolorBmp(4, 2);
    const color = parseBmp(colorBytes);
    expect(serializeBmp(color)).toEqual(colorBytes);

    const reparsed = parseBmp(serializeBmp(color));
    expect(reparsed.headerBytes).toEqual(color.headerBytes);
    expect(reparsed.palette).toEqual(color.palette);
    expect(reparsed.pixelData).toEqual(color.pixelData);
  });

  it('修改载体字节后头部与调色板保持不变，写出文件可重新解析', () => {
    const originalBytes = createTestBmp4x2();
    const image = parseBmp(originalBytes);
    setCarrierByte(image, 0, 0xfe);
    const output = serializeBmp(image);

    expect(image.headerBytes).toEqual(originalBytes.slice(0, image.pixelOffset));
    expect(parseBmp(output).pixelData).toEqual(image.pixelData);
    expect(output.length).toBe(originalBytes.length);
  });

  it('cloneBmpImage 生成互不影响的深拷贝', () => {
    const image = parseBmp(createTestBmp4x2());
    const clone = cloneBmpImage(image);
    setCarrierByte(clone, 0, 0x00);
    clone.warnings.push('clone 修改');

    expect(getCarrierByte(image, 0)).not.toBe(getCarrierByte(clone, 0));
    expect(image.warnings).toEqual([]);
  });

  it('encodeBmp 校验参数并生成可解析的 BMP', () => {
    expect(() =>
      encodeBmp({ width: 4, height: 2, bitCount: 8, pixels: new Uint8Array(7) }),
    ).toThrow(RangeError);
    expect(() =>
      encodeBmp({
        width: 4,
        height: 2,
        bitCount: 24,
        pixels: new Uint8Array(24),
        palette: new Uint8Array(4),
      }),
    ).toThrow(RangeError);

    const bytes = encodeBmp({
      width: 4,
      height: 2,
      bitCount: 8,
      pixels: new Uint8Array(8),
      bottomUp: false,
    });
    const image = parseBmp(bytes);
    expect(image.bottomUp).toBe(false);
    expect(image.paletteIsLinearGrayscale).toBe(true);
  });
});

describe('内置标准测试样本', () => {
  it('内置样本元数据完整且可按标识生成对应 BMP', () => {
    expect(BUILT_IN_TEST_IMAGES.map((item) => item.id)).toEqual([
      '4x2',
      '4x4',
      'gray-256',
      'truecolor-256',
    ]);

    for (const item of BUILT_IN_TEST_IMAGES) {
      const image = parseBmp(createBuiltInTestBmp(item.id));
      expect(image.width).toBe(item.width);
      expect(image.height).toBe(item.height);
      expect(image.bitCount).toBe(item.bitCount);
    }

    expect(() => createBuiltInTestBmp('unknown' as never)).toThrow(RangeError);
  });

  it('内置 256x256 灰度/真彩样本满足课程尺寸约束', () => {
    const gray = parseBmp(createBuiltInTestBmp('gray-256'));
    const color = parseBmp(createBuiltInTestBmp('truecolor-256'));
    expect([gray.width, gray.height, gray.bitCount]).toEqual([256, 256, 8]);
    expect([color.width, color.height, color.bitCount]).toEqual([256, 256, 24]);
  });
});
