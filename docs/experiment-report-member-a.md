# 实验报告章节素材（成员 A：朵玉伟）

> 对应任务：1.2、2.1–2.5、5.3。  
> 本文件是最终实验报告的成员 A 素材稿，最终由成员 C 统稿并合并进
> `docs/experiment-report-template.md` 的对应章节。

## 1. 数据结构设计

### 1.1 共享接口契约

共享类型集中定义在 `src/types.ts`，只包含类型声明，不依赖任何图片处理库或第三方运行时包。核心数据结构如下：

| 类型 | 用途 |
| --- | --- |
| `BmpImage` | BMP 解析后的内存模型（头部原字节、调色板、像素数据区、尺寸与方向元数据） |
| `EmbedOptions` | 嵌入选项（长度头模式、带密钥随机间隔算法的密钥与最大步长） |
| `ExtractOptions` | 提取选项（继承嵌入选项，并增加 `expectedByteLength` 参考载荷长度） |
| `EmbedResult` | 一次嵌入的结果（新载体图、容量、载荷字节数/比特数、占用载体字节数） |
| `ExtractResult` | 一次提取的结构化结果（文本、原始字节、比特流、长度头状态、安全提示） |
| `NoiseConfig` | 随机噪声实验参数 |
| `CropMargins` | 上、下、左、右剪裁边距 |
| `ExperimentMetrics` | MSE、PSNR、BER、字节匹配率、LSB 差异掩码等实验指标 |

### 1.2 `BmpImage` 内存模型

`BmpImage` 保存的内容与对应 BMP 结构如下：

| 字段 | 类型 | 含义 |
| --- | --- | --- |
| `format` | `'grayscale-8' \| 'truecolor-24'` | 由 `biBitCount` 自动识别的图像类型 |
| `width` / `height` | `number` | 像素宽高，`height = |biHeight|` |
| `bitCount` | `8 \| 24` | 位深 |
| `channels` | `1 \| 3` | 每像素有效载体字节数 |
| `bottomUp` | `boolean` | `true` 表示 `biHeight > 0` 自底向上，`false` 表示自顶向下 |
| `activeRowBytes` | `number` | 每行有效字节数 `width * channels` |
| `rowStride` | `number` | 文件内每行字节数（含 4 字节对齐填充） |
| `pixelOffset` | `number` | 位图数据区起始偏移 `bfOffBits` |
| `headerBytes` | `Uint8Array` | `BITMAPFILEHEADER + BITMAPINFOHEADER + 调色板/间隙` 的完整原始字节副本 |
| `palette` | `Uint8Array` | 8 位图的 `RGBQUAD` 原始字节；24 位图为空数组 |
| `paletteIsLinearGrayscale` | `boolean` | 是否为标准 256 级线性灰度表（每项 `R=G=B=索引`） |
| `pixelData` | `Uint8Array` | 位图数据区原始字节副本（含行末填充），长度 `bfSize - pixelOffset` |
| `warnings` | `string[]` | 解析阶段的非致命警告（例如调色板非标准灰度） |

不变量与载体映射：

- `headerBytes.length === pixelOffset`，序列化时原样回写，保证头部与调色板无损。
- `pixelData.length === bfSize - pixelOffset`，序列化时原样回写。
- 有效载体字节数 `N = width * height * channels`，不含每行末尾填充。
- 逻辑载体下标 `k` 到 `pixelData` 偏移的映射为  
  `row = floor(k / activeRowBytes)`、`col = k % activeRowBytes`、`offset = row * rowStride + col`。
- `rowStride = floor((width * bitCount + 31) / 32) * 4`。

### 1.3 顺序 LSB 模块契约

`src/core/lsb-sequential.ts` 对外提供：

- `calculateMaxEmbedBytes(image, mode)`：计算最大可嵌入字节数；
- `embedSequential(image, message, options)`：顺序 LSB 嵌入，返回 `EmbedResult`，不修改传入的原图；
- `extractSequential(image, options)`：顺序 LSB 提取，始终返回 `ExtractResult`，不抛出未捕获异常；
- `encodeUtf8(text)`：UTF-8 编码工具。

## 2. 流程设计（成员 A 部分）

### 2.1 BMP 解析流程

1. 检查文件长度至少 54 字节，读取 `BITMAPFILEHEADER` 的 `bfType`、`bfSize`、`bfOffBits`，校验 `bfType == 0x4D42`（`"BM"`）。
2. 读取 `BITMAPINFOHEADER` 的 `biSize`、`biWidth`、`biHeight`、`biPlanes`、`biBitCount`、`biCompression`、`biSizeImage`、`biClrUsed`：
   - 拒绝 `biCompression != 0` 的压缩 BMP；
   - 仅接受 `biBitCount == 8` 或 `24`；
   - 校验 `biPlanes == 1`、宽高为正且不超过 512；
   - 常规模式校验宽度为 4 的倍数；剪裁等兼容模式可通过 `allowUnalignedWidth` 放宽，但仍按通用步长跳过行末填充。
3. 对 8 位图读取 `RGBQUAD` 调色板（`biClrUsed == 0` 时按 256 项），检测是否为 0..255 线性灰度表，非标准时写入警告。
4. 计算 `rowStride` 与所需像素数据字节数，校验 `bfSize`、像素区偏移和实际文件长度是否完整。
5. 生成 `BmpImage`：保留 `headerBytes`（含调色板）与 `pixelData`，并通过 `toRgbaFrame` 按视觉方向与调色板映射为 RGBA 帧缓冲区供 Canvas 渲染。

### 2.2 顺序 LSB 嵌入流程

1. 按 `mode` 计算 `maxBytes`；将文本按 UTF-8 编码为载荷字节；空消息或载荷超过 `maxBytes` 时抛出带错误码的 `LsbError`。
2. 克隆 `BmpImage`（不修改原图）。
3. `standard` 模式：把载荷长度 `L` 的 32 位大端序二进制按 MSB-first 写入前 32 个有效载体字节的最低位。
4. 把 `L` 个载荷字节按 MSB-first 写入后续载体字节最低位，写入方式为 `byte = (byte & 0xFE) | bit`。
5. 返回新载体图及 `payloadByteLength`、`payloadBitCount`、`usedCarrierBytes`、`maxBytes` 统计信息。

### 2.3 顺序 LSB 提取流程

1. 计算 `maxBytes`，校验 `mode` 与可选的 `expectedByteLength`。
2. `standard` 模式先读取前 32 个载体字节的最低位还原长度 `L`，判断 `0 < L <= maxBytes` 是否成立。
3. 未提供参考长度且长度头合法时按 `L` 提取载荷；长度头异常时按安全上限 `maxBytes` 提取原始字节并返回 `headerCorrupted = true`、`ok = false` 与安全提示。
4. 提供 `expectedByteLength` 时按参考长度强制读取载荷；长度头缺失/不一致仅标记 `headerCorrupted = true`，仍返回原始字节与比特流供误码对比。
5. 将载荷比特流重新组合为字节，尝试以严格 UTF-8 解码；失败时使用替换字符解码并设置 `textDecodingFailed = true`，全程不抛异常。

## 3. 关键问题

### 3.1 如何确定图片类型

由 `biBitCount` 唯一确定：

- `biBitCount == 8`：8 位 256 级灰度图，读取 `RGBQUAD` 调色板（每像素 1 个索引字节，`channels = 1`）；额外检测调色板是否为线性灰度表。
- `biBitCount == 24`：24 位真彩图，无调色板，像素按 B、G、R 顺序存储（每像素 3 个载体字节，`channels = 3`）。
- 其他位深（1/4/16/32 位）一律拒绝；压缩格式（`biCompression != 0`）一律拒绝。

### 3.2 如何计算最大可嵌入字节数

有效载体字节总数：

`N = width × height × channels`

- 默认自包含模式（32 位长度头）：`maxBytes = max(0, floor(N / 8) - 4)`
- 无长度头教学模式：`maxBytes = floor(N / 8)`

每个消息字节需要 8 个载体字节；32 位长度头占用 32 个载体字节，等价于 4 个消息字节的容量。典型容量如下：

| 图像 | N | 标准模式 maxBytes | 无长度头模式 maxBytes |
| --- | ---: | ---: | ---: |
| `4x2.bmp` 灰度 | 8 | 0 | 1 |
| `4x4.bmp` 灰度 | 16 | 0 | 2 |
| 256×256 灰度 | 65,536 | 8,188 | 8,192 |
| 256×256 真彩 | 196,608 | 24,572 | 24,576 |
| 512×512 真彩 | 786,432 | 98,300 | 98,304 |

### 3.3 如何在载体中存储嵌入信息长度

- 默认采用 **32 位无符号大端序长度头**，紧随其后的载荷为 UTF-8 字节流。
- 长度头的 32 个比特按 MSB-first 写入前 32 个有效载体字节的最低位：`byte = (byte & 0xFE) | bit`。
- 选择 32 位而不用 16 位的原因：课程允许的图像最大为 512×512，24 位真彩图无长度头容量可达 `98,304` 字节，已超过 16 位无符号整数上限 `65,535`。
- 采用长度头而不是分隔符/EOF 标记，可以精确计算容量，并避免与任意 UTF-8 多字节序列冲突。
- `4x2.bmp` 只有 8 个载体字节、`4x4.bmp` 只有 16 个载体字节，无法容纳 32 位长度头，因此提供显式切换的“无长度头教学模式”，用于课程第 27 页的逐比特手工验证。

### 3.4 行对齐与填充字节处理

BMP 每行按 4 字节对齐：`rowStride = floor((width * bitCount + 31) / 32) * 4`。读写载体时使用逻辑下标映射并跳过每行末尾的 `[activeRowBytes, rowStride)` 填充字节；填充字节在嵌入、提取和序列化过程中保持原值。常规模式要求宽度为 4 的倍数，以便常规图无额外填充；剪裁实验可通过兼容参数解析任意宽度，仍遵循通用行步长公式。

### 3.5 8 位灰度调色板合法性

解析 8 位 BMP 时检查调色板是否为 256 项且每项满足 `R = G = B = 索引`。若调色板非标准，则保留原始调色板、记录警告但不拒绝加载；这样既兼容外部软件生成的非常规调色板，也能提醒用户修改索引最低位可能引起颜色跳变。

### 3.6 受损长度头容错提取

- 长度头读取出的 `L` 满足 `0 < L <= maxBytes` 时才视为合法。
- 长度头异常且调用方未提供参考长度时：标记 `headerCorrupted = true`、`ok = false`，按安全上限 `maxBytes` 返回原始字节与比特流，并给出安全提示，不抛出运行时异常。
- 调用方提供 `expectedByteLength` 时：强制按 `32 + 8 × expectedByteLength` 读取载荷（无长度头模式按 `8 × expectedByteLength`），并逐比特比较；长度头异常或被破坏只作为标记，不影响按参考长度提取和误码分析。

### 3.7 零图片处理库约束

- `src/types.ts` 仅包含类型声明。
- `src/core/bmp-codec.ts`、`src/core/lsb-sequential.ts`、`src/fixtures/bmp-generator.ts` 仅导入仓库内部模块，运行时不依赖任何第三方包。
- 所有头部解析、调色板映射、位平面提取、LSB 嵌入/提取、行对齐与 BMP 写出均直接使用 `ArrayBuffer`、`DataView`、`Uint8Array`、`Uint8ClampedArray` 按字节实现；未调用 `<img>`、`createImageBitmap`、`canvas.drawImage`、`canvas.toBlob` 等浏览器原生图像编解码接口。

## 4. 基础实验结果

### 4.1 验证环境与执行结果

本分支按分工只包含成员 A 负责的代码，不包含成员 C 负责的 `package.json`、`vite.config.ts`、`index.html` 等工程脚手架。为验证成员 A 模块，在隔离验证环境中使用与实际项目一致的 strict TypeScript 配置执行：

```text
tsc --noEmit                    -> 0 errors
vitest run --pool=threads       -> 2 test files, 42 tests passed
vite build (library smoke)      -> passed, 11.18 kB output
```

其中测试覆盖：

- `tests/bmp-codec.test.ts`：26 个用例；
- `tests/lsb-sequential.test.ts`：16 个用例。

全工程脚手架由成员 C 合入主分支后，需随全仓再执行一次最终的 `typecheck` / `test` / `build` 验收；成员 A 负责范围内的报告、合规审计与模块验证已完成。

### 4.2 课程第 27 页微型图手工验证结果

测试样本由 `src/fixtures/bmp-generator.ts` 纯字节生成，默认自底向上存储，所有像素初值低位为 0，便于观察被修改位置。以下数值按视觉坐标（左上为第 0 行）展示。

**`4x2.bmp` 无长度头模式嵌入 `"?"`（`0x3F = 00111111`）**

有效载体字节的文件扫描顺序（自底向上）为 `[64, 128, 190, 254, 0, 64, 128, 190]`，嵌入后末尾最低位依次为 `0,0,1,1,1,1,1,1`：

| 视觉行 | 嵌入前 | 嵌入后 |
| --- | --- | --- |
| 第 0 行 | 0, 64, 128, 190 | 1, 65, 129, 191 |
| 第 1 行 | 64, 128, 190, 254 | 64, 128, 191, 255 |

提取结果：`text = "?"`、`bytes = [0x3F]`、`payloadByteLength = 1`、`usedCarrierBytes = 8`。

**`4x4.bmp` 无长度头模式嵌入 `"?S"`（`0x3F, 0x53 = 00111111 01010011`）**

| 视觉行 | 嵌入前 | 嵌入后 |
| --- | --- | --- |
| 第 0 行 | 0, 42, 84, 128 | 0, 42, 85, 129 |
| 第 1 行 | 42, 84, 128, 170 | 42, 85, 128, 171 |
| 第 2 行 | 84, 128, 170, 212 | 85, 129, 171, 213 |
| 第 3 行 | 128, 170, 212, 254 | 128, 170, 213, 255 |

提取结果：`text = "?S"`、`bytes = [0x3F, 0x53]`、`payloadByteLength = 2`、`usedCarrierBytes = 16`。

**长度控制验证**

在 `4x4.bmp` 中尝试嵌入 `"AbCd"`（4 字节）被拦截，抛出 `CAPACITY_EXCEEDED`，提示为“待嵌入信息为 4 字节，超过当前最大可嵌入字节数 2”；空消息同样被拦截。

### 4.3 常规图像与边界结果

| 验证项 | 结果 |
| --- | --- |
| 256×256 灰度图嵌入中英文文本 | 提取文本逐字节一致，`headerCorrupted = false` |
| 256×256 真彩图嵌入中英文文本 | 提取文本逐字节一致，`headerCorrupted = false` |
| 长度头位序 | 前 32 个载体字节最低位等于 `L` 的 32 位大端序 MSB-first 展开 |
| 像素扰动边界 | 已使用载体字节变化量绝对值 ≤ 1，未使用载体字节完全不变 |
| 精确满载 | 256×256 灰度图嵌入 8188 字节成功，8189 字节被拦截 |
| 行对齐 | 5×4 真彩图（宽度非 4 倍数）读取/嵌入/提取均跳过填充字节，填充值未被破坏 |
| 头部与调色板 | 嵌入后头部与调色板字节保持不变，写出 BMP 可重新解析并提取原文 |
| 长度头损坏（`L = 0xFFFFFFFF`） | 无参考长度时按安全上限 4 字节返回原始数据并标记异常；传入参考长度 2 时仍能恢复 `"hi"` 且 `headerCorrupted = true` |
| 长度头为 0 或与参考长度不一致 | 标记 `headerCorrupted = true`，按参考长度返回数据，不抛异常 |
| `4x2` 标准模式提取 | 载体不足 32 bit，返回 `ok = false` 及改用无长度头模式的提示，不抛异常 |
| 非法 UTF-8 载荷 | 提取文本使用替换字符，`textDecodingFailed = true`，不抛异常 |

## 5. 零图片处理库合规审计

审计范围：`src/types.ts`、`src/core/bmp-codec.ts`、`src/core/lsb-sequential.ts`、`src/fixtures/bmp-generator.ts`、`tests/bmp-codec.test.ts`、`tests/lsb-sequential.test.ts`。

审计结果：

1. 运行时没有第三方依赖；`src` 内仅存在以下导入：
   - `src/core/bmp-codec.ts` → `../types`（仅类型）
   - `src/core/lsb-sequential.ts` → `../types`（仅类型）、`./bmp-codec`
   - `src/fixtures/bmp-generator.ts` → `../core/bmp-codec`
   - `src/types.ts` 无导入。
2. 对 `createImageBitmap`、`drawImage`、`toBlob`、`<img`、`new Image(`、`bmp-js`、`sharp`、`jimp`、`opencv`、`pillow` 等关键字做全文检查，仅在 `src/core/bmp-codec.ts` 顶部注释中以“禁止调用”的说明文字出现，没有任何可执行调用。
3. BMP 头部解析、调色板映射、位平面提取、LSB 嵌入/提取、行对齐与 BMP 写出均为 `ArrayBuffer` / `DataView` / `Uint8Array` 手写字节实现。
4. 测试使用的 BMP 全部由纯字节生成器构造，不依赖外部图片文件或图片处理库。

## 6. 任务与文件对应关系

| 任务 | 交付文件 |
| --- | --- |
| 1.2 共享接口契约 | `src/types.ts` |
| 2.1 / 2.2 BMP 解析、行对齐映射、RGBA、位平面与序列化 | `src/core/bmp-codec.ts` |
| 2.3 纯字节标准测试 BMP 生成器与 BMP 测试 | `src/fixtures/bmp-generator.ts`、`tests/bmp-codec.test.ts` |
| 2.4 / 2.5 顺序 LSB 嵌入/提取与测试 | `src/core/lsb-sequential.ts`、`tests/lsb-sequential.test.ts` |
| 5.3 报告章节、零图片库审计、模块终验 | `docs/experiment-report-member-a.md`、以上代码与测试 |
