/**
 * LSB 信息隐藏工作台 — 共享类型契约（成员 A / 任务 1.2）
 *
 * 本文件只包含类型定义，不依赖任何图片处理库、浏览器原生图像解码 API
 * 或第三方运行时包。成员 A / B / C 三个并行分支均以本文件为唯一接口契约。
 */

/** 支持的 BMP 图像类型（由 biBitCount 自动识别） */
export type BmpFormat = 'grayscale-8' | 'truecolor-24';

/**
 * 长度头模式：
 * - `standard`：默认模式，在载体字节流最前面写入 32 位大端序无符号载荷长度；
 * - `no-header`：面向 4x2 / 4x4 等微型测试图的无长度头教学模式。
 */
export type LsbHeaderMode = 'standard' | 'no-header';

/** 位平面/低比特清除操作可选的通道 */
export type BitPlaneChannel = 'gray' | 'r' | 'g' | 'b';

/**
 * 纯二进制 BMP 内存模型。
 *
 * 解析后同时保留完整的原始头部字节副本（含调色板）与位图数据区副本，
 * 因此未修改的 BMP 经 `serializeBmp` 写出后可以逐字节无损回读。
 * 嵌入、噪声注入等会修改载体字节的操作应修改 `pixelData`（或使用
 * `src/core/bmp-codec.ts` 提供的载体字节读写函数），不要修改 `headerBytes`。
 */
export interface BmpImage {
  /** 由 biBitCount 自动识别出的图像类型 */
  format: BmpFormat;
  /** 像素宽度（biWidth） */
  width: number;
  /** 像素高度（|biHeight|，始终为正数） */
  height: number;
  /** 位深：仅支持 8 或 24 */
  bitCount: 8 | 24;
  /** 每像素通道/有效载体字节数：灰度图 1，真彩图 3 */
  channels: 1 | 3;
  /** true = 自底向上存储（biHeight > 0）；false = 自顶向下存储（biHeight < 0） */
  bottomUp: boolean;
  /** 每行有效字节数 width * channels（不含行末填充） */
  activeRowBytes: number;
  /** 每行存储步长（含行末 4 字节对齐填充）：floor((width * bitCount + 31) / 32) * 4 */
  rowStride: number;
  /** 位图数据区在文件中的起始偏移量 bfOffBits */
  pixelOffset: number;
  /** 完整头部原样字节：BITMAPFILEHEADER + BITMAPINFOHEADER + 调色板/间隙，长度等于 pixelOffset */
  headerBytes: Uint8Array;
  /** 8 位灰度图的 RGBQUAD 调色板原始字节（4 字节/项）；24 位真彩图为空数组 */
  palette: Uint8Array;
  /** 调色板是否为标准 256 级线性灰度表（每项 R=G=B=索引）；24 位图恒为 false */
  paletteIsLinearGrayscale: boolean;
  /** 位图数据区原始字节副本（含每行末尾对齐填充），长度 = bfSize - pixelOffset */
  pixelData: Uint8Array;
  /** 解析过程中产生的非致命警告（例如调色板非标准灰度） */
  warnings: string[];
}

/**
 * LSB 嵌入/提取的共享选项。
 * 顺序 LSB 使用 `mode`；带密钥随机间隔 LSB 使用 `key` 与 `maxStep`（固定标准长度头模式）。
 */
export interface EmbedOptions {
  /** 长度头模式，缺省为 `standard`（带密钥随机间隔算法固定使用 `standard`） */
  mode?: LsbHeaderMode;
  /** 带密钥随机间隔算法的密钥（顺序算法忽略该字段） */
  key?: string;
  /** 带密钥随机间隔算法的最大步长 K，缺省为 8（顺序算法忽略该字段） */
  maxStep?: number;
}

/** 提取选项；在 `EmbedOptions` 基础上允许传入已知载荷长度用于容错提取 */
export interface ExtractOptions extends EmbedOptions {
  /**
   * 已知的原始载荷字节长度（UTF-8 字节数）。
   * 传入后即使 32 位长度头受损，也按该长度读取载荷比特流。
   * 无长度头教学模式未传入时，按容量安全上限读取。
   */
  expectedByteLength?: number;
}

/** 一次成功嵌入的返回结果 */
export interface EmbedResult {
  /** 嵌入后的新图像（不修改调用方传入的原图） */
  image: BmpImage;
  /** 当前模式/算法下的最大可嵌入字节数 */
  maxBytes: number;
  /** 本次载荷的字节数（UTF-8 编码后） */
  payloadByteLength: number;
  /** 本次载荷写入的比特数（不含长度头） */
  payloadBitCount: number;
  /** 本次实际占用的载体字节数（标准模式 = 32 + 8*L；无头模式 = 8*L） */
  usedCarrierBytes: number;
}

/** 一次提取的结果；任何输入下都返回该结构，不抛出未捕获异常 */
export interface ExtractResult {
  /** 解码后的 UTF-8 文本；非法序列以替换字符展示 */
  text: string;
  /** 提取出的原始载荷字节 */
  bytes: Uint8Array;
  /** 提取出的载荷比特流（0/1，每元素一个比特，MSB-first，长度为 8 * bytes.length） */
  bits: Uint8Array;
  /** 32 位长度头声明的载荷字节数；无头模式、载体不足 32 bit 或长度头不可读时为 null */
  declaredLength: number | null;
  /** 长度头异常（越界、不足 32 bit）或与 `expectedByteLength` 不一致 */
  headerCorrupted: boolean;
  /** 是否成功按有效长度提取了载荷 */
  ok: boolean;
  /** 实际读取的载荷字节数 */
  payloadByteLength: number;
  /** 实际消耗的载体字节数（含长度头） */
  usedCarrierBytes: number;
  /** UTF-8 解码时是否遇到非法字节序列 */
  textDecodingFailed: boolean;
  /** 面向用户的安全提示（长度头异常、参考长度无效等） */
  warning?: string;
}

/** 随机噪声扰动模式 */
export type NoiseMode = 'amplitude' | 'low-bit-flip';

/** 随机噪声实验参数（成员 B 的噪声注入模块与成员 C 的实验面板共用） */
export interface NoiseConfig {
  /** 随机种子；相同配置重复执行结果完全一致 */
  seed: number;
  /** 覆盖率 0..1（按 `scope` 选中的载体字节/像素比例） */
  coverage: number;
  /** `amplitude`：施加 ±maxAmplitude 的微幅扰动；`low-bit-flip`：随机翻转低位 */
  mode: NoiseMode;
  /** 微幅扰动幅度上限（默认 1，建议 1..3） */
  maxAmplitude?: number;
  /** 覆盖率的作用对象，默认 `channel`（24 位图按通道字节统计） */
  scope?: 'channel' | 'pixel';
}

/** 四方向像素剪裁边距（单位：像素） */
export interface CropMargins {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

/** 鲁棒性实验量化指标（成员 B 的 metrics.ts 产出，成员 C 的界面与报告导出使用） */
export interface ExperimentMetrics {
  /** 两幅图像间的均方误差（0..255 标度） */
  mse: number;
  /** 峰值信噪比（dB）；MSE 为 0 时为 Infinity */
  psnr: number;
  /** 被修改的有效载体字节数 */
  modifiedCarrierBytes: number;
  /** 被修改的有效载体字节占比 0..1 */
  modifiedCarrierRatio: number;
  /** 载荷比特错误数 */
  bitErrors: number;
  /** 参与比较的载荷比特总数 */
  comparedBits: number;
  /** 比特误码率 BER = bitErrors / comparedBits（0..1） */
  ber: number;
  /** 逐字节完全匹配的载荷字节数 */
  matchedBytes: number;
  /** 参与比较的载荷字节总数 */
  comparedBytes: number;
  /** 字节匹配率 = matchedBytes / comparedBytes（0..1） */
  byteMatchRate: number;
  /** 逐像素 LSB 差异掩码（长度 width*height；1 表示该像素任一载体字节 LSB 被修改） */
  lsbDiffMask: Uint8Array;
}
