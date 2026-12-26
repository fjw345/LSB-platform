/**
 * 纯二进制 BMP 编解码引擎（成员 A / 任务 2.1、2.2）
 *
 * 严格不使用任何第三方图片处理库，也不调用 <img>、createImageBitmap、
 * canvas.drawImage、canvas.toBlob 等浏览器图像编解码接口；
 * 所有解析与写出均直接基于 ArrayBuffer / DataView / Uint8Array 按字节完成。
 */

import type { BitPlaneChannel, BmpFormat, BmpImage } from '../types';

const FILE_HEADER_SIZE = 14;
const INFO_HEADER_MIN_SIZE = 40;
const DEFAULT_MAX_DIMENSION = 512;
const GRAYSCALE_PALETTE_COUNT = 256;

/** BMP 解析错误码，用于界面区分错误类别并给出明确提示 */
export type BmpParseErrorCode =
  | 'BAD_MAGIC'
  | 'TRUNCATED'
  | 'INVALID_HEADER'
  | 'UNSUPPORTED_HEADER'
  | 'UNSUPPORTED_COMPRESSION'
  | 'UNSUPPORTED_BIT_DEPTH'
  | 'INVALID_DIMENSIONS'
  | 'DIMENSION_LIMIT'
  | 'WIDTH_ALIGNMENT'
  | 'INVALID_PALETTE';

/** 结构化的 BMP 解析/参数错误（不抛出未捕获异常，由调用方捕获展示） */
export class BmpParseError extends Error {
  readonly code: BmpParseErrorCode;

  constructor(code: BmpParseErrorCode, message: string) {
    super(message);
    this.name = 'BmpParseError';
    this.code = code;
  }
}

/** BMP 解析选项 */
export interface ParseBmpOptions {
  /**
   * 是否允许宽度不是 4 的倍数（剪裁实验等兼容模式）。
   * 默认 false：常规模式要求宽度为 4 的倍数；无论是否允许，行步长均按
   * floor((width * bitCount + 31) / 32) * 4 计算并跳过行末填充。
   */
  allowUnalignedWidth?: boolean;
  /** 最大宽/高（默认 512，按课程要求限制） */
  maxDimension?: number;
}

/** 构造新 BMP 字节流的参数 */
export interface EncodeBmpOptions {
  width: number;
  height: number;
  bitCount: 8 | 24;
  /**
   * 有效像素字节（文件扫描行顺序，行内按 BGR 或灰度索引排列，不含行末填充）。
   * 长度必须等于 width * height * (bitCount / 8)。
   */
  pixels: Uint8Array;
  /** 8 位图调色板 RGBQUAD 原始字节；缺省时写入 0..255 线性灰度调色板；24 位图不应提供 */
  palette?: Uint8Array;
  /** 是否自底向上存储，默认 true（biHeight 为正） */
  bottomUp?: boolean;
}

function toUint8Array(source: ArrayBuffer | Uint8Array): Uint8Array {
  return source instanceof Uint8Array ? source : new Uint8Array(source);
}

function isSupportedBitCount(bitCount: number): bitCount is 8 | 24 {
  return bitCount === 8 || bitCount === 24;
}

function createLinearGrayscalePalette(): Uint8Array {
  const palette = new Uint8Array(GRAYSCALE_PALETTE_COUNT * 4);
  for (let i = 0; i < GRAYSCALE_PALETTE_COUNT; i += 1) {
    palette[i * 4] = i;
    palette[i * 4 + 1] = i;
    palette[i * 4 + 2] = i;
    palette[i * 4 + 3] = 0;
  }
  return palette;
}

/**
 * 判定 8 位调色板是否为标准 256 级线性灰度表：共 256 项且每项 R=G=B=索引 0..255。
 * 非标准调色板仍可解析，但解析器会给出警告，避免改 LSB 后出现颜色跳变而被误解。
 */
function isLinearGrayscalePalette(palette: Uint8Array, paletteCount: number): boolean {
  if (paletteCount !== GRAYSCALE_PALETTE_COUNT || palette.length !== GRAYSCALE_PALETTE_COUNT * 4) {
    return false;
  }
  for (let i = 0; i < GRAYSCALE_PALETTE_COUNT; i += 1) {
    const p = i * 4;
    if (palette[p + 2] !== i || palette[p + 1] !== i || palette[p] !== i) {
      return false;
    }
  }
  return true;
}

/**
 * 解析未压缩 BMP（BI_RGB）字节流，自动识别 8 位灰度图与 24 位真彩图。
 * 对非法魔数、压缩格式、不支持的位深、尺寸/宽度约束、调色板或截断文件
 * 抛出带错误码的 {@link BmpParseError}。
 */
export function parseBmp(
  source: ArrayBuffer | Uint8Array,
  options: ParseBmpOptions = {},
): BmpImage {
  const bytes = toUint8Array(source);

  if (bytes.byteLength < FILE_HEADER_SIZE + INFO_HEADER_MIN_SIZE) {
    throw new BmpParseError('TRUNCATED', 'BMP 文件头不完整：至少需要 54 字节');
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  if (view.getUint16(0, true) !== 0x4d42) {
    throw new BmpParseError('BAD_MAGIC', '不是合法的 BMP 文件：文件头魔数不是 "BM"');
  }

  const fileSize = view.getUint32(2, true);
  const pixelOffset = view.getUint32(10, true);
  const infoHeaderSize = view.getUint32(14, true);

  if (infoHeaderSize < INFO_HEADER_MIN_SIZE) {
    throw new BmpParseError(
      'UNSUPPORTED_HEADER',
      `不支持的信息头长度 biSize=${infoHeaderSize}（至少需要 ${INFO_HEADER_MIN_SIZE}）`,
    );
  }
  if (FILE_HEADER_SIZE + infoHeaderSize > bytes.byteLength) {
    throw new BmpParseError('TRUNCATED', `BMP 信息头截断（biSize=${infoHeaderSize} 超出文件长度）`);
  }

  const width = view.getInt32(18, true);
  const rawHeight = view.getInt32(22, true);
  const planes = view.getUint16(26, true);
  const bitCount = view.getUint16(28, true);
  const compression = view.getUint32(30, true);
  const sizeImage = view.getUint32(34, true);
  const clrUsedRaw = view.getUint32(46, true);

  if (compression !== 0) {
    throw new BmpParseError(
      'UNSUPPORTED_COMPRESSION',
      `不支持压缩格式 BMP（biCompression=${compression}），仅支持 BI_RGB 未压缩格式`,
    );
  }

  if (!isSupportedBitCount(bitCount)) {
    throw new BmpParseError(
      'UNSUPPORTED_BIT_DEPTH',
      `不支持的位深 ${bitCount}，仅支持 8 位灰度图与 24 位真彩图`,
    );
  }

  if (width <= 0 || rawHeight === 0) {
    throw new BmpParseError('INVALID_DIMENSIONS', `非法的图像尺寸 ${width}x${rawHeight}`);
  }
  if (planes !== 1) {
    throw new BmpParseError('INVALID_HEADER', `非法的平面数 biPlanes=${planes}，仅支持 1`);
  }

  const height = Math.abs(rawHeight);
  const maxDimension = options.maxDimension ?? DEFAULT_MAX_DIMENSION;
  if (width > maxDimension || height > maxDimension) {
    throw new BmpParseError(
      'DIMENSION_LIMIT',
      `图像尺寸 ${width}x${height} 超过上限 ${maxDimension}x${maxDimension}`,
    );
  }

  if (options.allowUnalignedWidth !== true && width % 4 !== 0) {
    throw new BmpParseError(
      'WIDTH_ALIGNMENT',
      `常规模式要求图像宽度为 4 的倍数，当前宽度为 ${width}`,
    );
  }

  const paletteStart = FILE_HEADER_SIZE + infoHeaderSize;
  if (pixelOffset < paletteStart) {
    throw new BmpParseError(
      'INVALID_HEADER',
      `像素数据偏移 bfOffBits=${pixelOffset} 小于头部结束位置 ${paletteStart}`,
    );
  }
  if (pixelOffset > bytes.byteLength) {
    throw new BmpParseError('TRUNCATED', `像素数据偏移 bfOffBits=${pixelOffset} 超出文件长度`);
  }

  let palette = new Uint8Array(0);
  let paletteCount = 0;
  if (bitCount === 8) {
    paletteCount = clrUsedRaw === 0 ? GRAYSCALE_PALETTE_COUNT : clrUsedRaw;
    if (paletteCount < 1 || paletteCount > GRAYSCALE_PALETTE_COUNT) {
      throw new BmpParseError('INVALID_PALETTE', `非法的调色板颜色数 biClrUsed=${clrUsedRaw}`);
    }
    const paletteBytes = paletteCount * 4;
    if (paletteStart + paletteBytes > pixelOffset) {
      throw new BmpParseError(
        'INVALID_PALETTE',
        `8 位 BMP 调色板不完整：需要 ${paletteBytes} 字节，但 bfOffBits 仅到 ${pixelOffset}`,
      );
    }
    palette = bytes.slice(paletteStart, paletteStart + paletteBytes);
  }

  const channels: 1 | 3 = bitCount === 8 ? 1 : 3;
  const activeRowBytes = width * channels;
  const rowStride = Math.floor((width * bitCount + 31) / 32) * 4;
  const expectedDataSize = rowStride * height;

  if (sizeImage !== 0 && sizeImage < expectedDataSize) {
    throw new BmpParseError(
      'INVALID_HEADER',
      `biSizeImage=${sizeImage} 小于实际像素数据所需字节数 ${expectedDataSize}`,
    );
  }

  if (fileSize < pixelOffset + expectedDataSize) {
    throw new BmpParseError(
      'TRUNCATED',
      `像素数据截断：文件大小 ${fileSize} 小于 bfOffBits + 行步长×高度 = ${pixelOffset + expectedDataSize}`,
    );
  }
  if (fileSize > bytes.byteLength) {
    throw new BmpParseError(
      'TRUNCATED',
      `文件被截断：bfSize=${fileSize} 大于实际字节数 ${bytes.byteLength}`,
    );
  }

  const format: BmpFormat = bitCount === 8 ? 'grayscale-8' : 'truecolor-24';
  const paletteIsLinearGrayscale =
    bitCount === 8 ? isLinearGrayscalePalette(palette, paletteCount) : false;
  const warnings: string[] = [];
  if (bitCount === 8 && !paletteIsLinearGrayscale) {
    warnings.push('8 位调色板不是标准 0..255 线性灰度表，修改像素索引最低位可能引起颜色跳变');
  }

  return {
    format,
    width,
    height,
    bitCount,
    channels,
    bottomUp: rawHeight > 0,
    activeRowBytes,
    rowStride,
    pixelOffset,
    headerBytes: bytes.slice(0, pixelOffset),
    palette,
    paletteIsLinearGrayscale,
    pixelData: bytes.slice(pixelOffset, fileSize),
    warnings,
  };
}

/**
 * 将 BmpImage 无损序列化为 BMP 字节流：完整保留原头部与调色板字节，
 * 仅按当前 pixelData 回写像素数据区（嵌入操作只改 pixelData，因此文件结构不变）。
 */
export function serializeBmp(image: BmpImage): Uint8Array {
  const output = new Uint8Array(image.headerBytes.length + image.pixelData.length);
  output.set(image.headerBytes, 0);
  output.set(image.pixelData, image.headerBytes.length);
  return output;
}

/** 深拷贝 BmpImage，用于“原图 / 载体图”并存时互不影响 */
export function cloneBmpImage(image: BmpImage): BmpImage {
  return {
    ...image,
    headerBytes: image.headerBytes.slice(),
    palette: image.palette.slice(),
    pixelData: image.pixelData.slice(),
    warnings: [...image.warnings],
  };
}

/** 有效载体字节总数 N = width * height * channels（不含行末对齐填充） */
export function getCarrierByteCount(image: BmpImage): number {
  return image.activeRowBytes * image.height;
}

/**
 * 有效载体下标 k 映射为 pixelData 内的偏移量（跳过每行末尾 [activeRowBytes, rowStride) 填充）。
 */
export function carrierIndexToPixelDataOffset(image: BmpImage, index: number): number {
  const count = getCarrierByteCount(image);
  if (!Number.isInteger(index) || index < 0 || index >= count) {
    throw new RangeError(`载体字节下标 ${index} 超出范围 [0, ${count})`);
  }
  const row = Math.floor(index / image.activeRowBytes);
  const col = index % image.activeRowBytes;
  return row * image.rowStride + col;
}

/** 按逻辑载体下标读取有效载体字节（跳过行末填充） */
export function getCarrierByte(image: BmpImage, index: number): number {
  return image.pixelData[carrierIndexToPixelDataOffset(image, index)];
}

/** 按逻辑载体下标写入有效载体字节（跳过行末填充），值自动截断为 0..255 */
export function setCarrierByte(image: BmpImage, index: number, value: number): void {
  image.pixelData[carrierIndexToPixelDataOffset(image, index)] = value & 0xff;
}

/**
 * 用有效像素字节重新构造一份标准未压缩 BMP 字节流（供测试夹具、剪裁实验等复用）。
 * pixels 为文件扫描行顺序且不含行末填充；本函数自动补零行末填充并重写全部头部字段。
 */
export function encodeBmp(options: EncodeBmpOptions): Uint8Array {
  const { width, height, bitCount, pixels } = options;

  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new RangeError(`非法的图像尺寸 ${width}x${height}`);
  }
  if (!isSupportedBitCount(bitCount)) {
    throw new RangeError(`不支持的位深 ${bitCount}`);
  }

  const channels = bitCount === 8 ? 1 : 3;
  const expectedPixelBytes = width * height * channels;
  if (pixels.length !== expectedPixelBytes) {
    throw new RangeError(
      `有效像素字节长度 ${pixels.length} 与 ${width}x${height}x${channels}=${expectedPixelBytes} 不一致`,
    );
  }

  let palette: Uint8Array;
  if (bitCount === 8) {
    palette = options.palette ? options.palette.slice() : createLinearGrayscalePalette();
    if (palette.length === 0 || palette.length % 4 !== 0 || palette.length > 256 * 4) {
      throw new RangeError(`8 位调色板字节长度非法：${palette.length}`);
    }
  } else {
    if (options.palette && options.palette.length > 0) {
      throw new RangeError('24 位真彩 BMP 不应提供调色板');
    }
    palette = new Uint8Array(0);
  }

  const bottomUp = options.bottomUp !== false;
  const paletteCount = palette.length / 4;
  const pixelOffset = FILE_HEADER_SIZE + INFO_HEADER_MIN_SIZE + palette.length;
  const rowStride = Math.floor((width * bitCount + 31) / 32) * 4;
  const dataSize = rowStride * height;
  const fileSize = pixelOffset + dataSize;

  const output = new Uint8Array(fileSize);
  const view = new DataView(output.buffer);

  view.setUint16(0, 0x4d42, true);
  view.setUint32(2, fileSize, true);
  view.setUint32(6, 0, true);
  view.setUint32(10, pixelOffset, true);

  view.setUint32(14, INFO_HEADER_MIN_SIZE, true);
  view.setInt32(18, width, true);
  view.setInt32(22, bottomUp ? height : -height, true);
  view.setUint16(26, 1, true);
  view.setUint16(28, bitCount, true);
  view.setUint32(30, 0, true);
  view.setUint32(34, dataSize, true);
  view.setInt32(38, 0, true);
  view.setInt32(42, 0, true);
  view.setUint32(46, paletteCount, true);
  view.setUint32(50, 0, true);

  output.set(palette, FILE_HEADER_SIZE + INFO_HEADER_MIN_SIZE);

  const activeRowBytes = width * channels;
  for (let row = 0; row < height; row += 1) {
    const sourceOffset = row * activeRowBytes;
    const targetOffset = pixelOffset + row * rowStride;
    output.set(pixels.subarray(sourceOffset, sourceOffset + activeRowBytes), targetOffset);
  }

  return output;
}

/**
 * 将原始 BMP 像素按视觉方向（顶左为原点）与调色板手动映射为 RGBA 帧缓冲区，
 * 供 `ctx.createImageData` / `ctx.putImageData` 渲染。
 */
export function toRgbaFrame(image: BmpImage): Uint8ClampedArray {
  const { width, height, bitCount, rowStride, bottomUp, pixelData, palette } = image;
  const rgba = new Uint8ClampedArray(width * height * 4);

  for (let y = 0; y < height; y += 1) {
    const fileRow = bottomUp ? height - 1 - y : y;
    const rowBase = fileRow * rowStride;
    for (let x = 0; x < width; x += 1) {
      const out = (y * width + x) * 4;
      if (bitCount === 8) {
        const index = pixelData[rowBase + x];
        const p = index * 4;
        rgba[out] = palette[p + 2] ?? 0;
        rgba[out + 1] = palette[p + 1] ?? 0;
        rgba[out + 2] = palette[p] ?? 0;
      } else {
        const base = rowBase + x * 3;
        rgba[out] = pixelData[base + 2];
        rgba[out + 1] = pixelData[base + 1];
        rgba[out + 2] = pixelData[base];
      }
      rgba[out + 3] = 255;
    }
  }

  return rgba;
}

function resolveChannel(image: BmpImage, channel?: BitPlaneChannel): BitPlaneChannel {
  if (image.bitCount === 8) {
    if (channel !== undefined && channel !== 'gray') {
      throw new RangeError('8 位灰度图仅支持 gray 通道');
    }
    return 'gray';
  }
  if (channel === 'gray') {
    throw new RangeError('24 位真彩图不支持 gray 通道，请选择 r / g / b');
  }
  return channel ?? 'r';
}

/**
 * 提取指定通道的第 bit（0=LSB .. 7=MSB）位平面，返回黑/白二值 RGBA 帧缓冲区。
 * 缺省通道：8 位图为 gray，24 位图为 r。
 */
export function extractBitPlane(
  image: BmpImage,
  bit: number,
  channel?: BitPlaneChannel,
): Uint8ClampedArray {
  if (!Number.isInteger(bit) || bit < 0 || bit > 7) {
    throw new RangeError(`位平面编号 ${bit} 超出范围 [0, 7]`);
  }
  const resolvedChannel = resolveChannel(image, channel);
  const { width, height, bitCount, rowStride, bottomUp, pixelData } = image;
  const rgba = new Uint8ClampedArray(width * height * 4);

  for (let y = 0; y < height; y += 1) {
    const fileRow = bottomUp ? height - 1 - y : y;
    const rowBase = fileRow * rowStride;
    for (let x = 0; x < width; x += 1) {
      let value: number;
      if (bitCount === 8) {
        value = pixelData[rowBase + x];
      } else {
        const base = rowBase + x * 3;
        value = pixelData[base + (resolvedChannel === 'r' ? 2 : resolvedChannel === 'g' ? 1 : 0)];
      }
      const bitValue = (value >> bit) & 1;
      const gray = bitValue === 1 ? 255 : 0;
      const out = (y * width + x) * 4;
      rgba[out] = gray;
      rgba[out + 1] = gray;
      rgba[out + 2] = gray;
      rgba[out + 3] = 255;
    }
  }

  return rgba;
}

/**
 * 逐级去除低位平面（将低 clearedLowBits 位清零）后的重建预览 RGBA 帧缓冲区。
 * - 8 位灰度图：清零像素索引的低位后按调色板映射；
 * - 24 位真彩图：缺省清零 R/G/B 三通道低位，指定 channel 时只清零该通道。
 */
export function clearLowBitPlanes(
  image: BmpImage,
  clearedLowBits: number,
  channel?: BitPlaneChannel,
): Uint8ClampedArray {
  if (!Number.isInteger(clearedLowBits) || clearedLowBits < 0 || clearedLowBits > 8) {
    throw new RangeError(`清除位数 ${clearedLowBits} 超出范围 [0, 8]`);
  }

  const resolvedChannel = channel === undefined ? undefined : resolveChannel(image, channel);
  const mask = (0xff << clearedLowBits) & 0xff;
  const { width, height, bitCount, rowStride, bottomUp, pixelData, palette } = image;
  const rgba = new Uint8ClampedArray(width * height * 4);

  for (let y = 0; y < height; y += 1) {
    const fileRow = bottomUp ? height - 1 - y : y;
    const rowBase = fileRow * rowStride;
    for (let x = 0; x < width; x += 1) {
      const out = (y * width + x) * 4;
      if (bitCount === 8) {
        const index = pixelData[rowBase + x] & mask;
        const p = index * 4;
        rgba[out] = palette[p + 2] ?? 0;
        rgba[out + 1] = palette[p + 1] ?? 0;
        rgba[out + 2] = palette[p] ?? 0;
      } else {
        const base = rowBase + x * 3;
        const blue = resolvedChannel === undefined || resolvedChannel === 'b' ? pixelData[base] & mask : pixelData[base];
        const green =
          resolvedChannel === undefined || resolvedChannel === 'g' ? pixelData[base + 1] & mask : pixelData[base + 1];
        const red =
          resolvedChannel === undefined || resolvedChannel === 'r' ? pixelData[base + 2] & mask : pixelData[base + 2];
        rgba[out] = red;
        rgba[out + 1] = green;
        rgba[out + 2] = blue;
      }
      rgba[out + 3] = 255;
    }
  }

  return rgba;
}
