## Why

面向《信息安全》课程“LSB 信息隐藏”实验（2026），需要从零构建一套完全不依赖任何图片处理库的二进制 BMP 信息隐藏与鲁棒性实验系统。该系统既要满足基础顺序 LSB 嵌入/提取、两种 BMP 格式自动识别及图形交互要求，又要在同一工作台中完成随机噪声、JPEG 有损压缩、图像剪裁以及带密钥随机间隔 LSB 等四项必做进阶实验，并导出满足实验报告要求的量化对比数据。

## What Changes

- 构建基于 `ArrayBuffer` / `DataView` / `Uint8Array` 的纯手写 BMP 二进制编解码与位平面提取引擎，支持自动识别并同时处理 8 位 256 级灰度图与 24 位真彩图，并通过 Canvas `ImageData` 直接渲染原始像素。
- 实现顺序 LSB 信息隐藏核心模块：容量自动计算、32-bit 大端序长度头自包含协议（并兼容第 27 页 `4x2.bmp`、`4x4.bmp` 无长度头教学微测模式）、UTF-8 字节长度控制及受损载体容错提取。
- 设计并实现带密钥的随机间隔 LSB 嵌入/提取算法（必做 ❹）：基于纯手写 SHA-256 种子派生与 SplitMix32 PRNG 的两阶段自适应有界正整数随机步长跳址方案。
- 实现鲁棒性实验套件（必做 ❶❷❸）：可控密度与微幅度的纯字节随机噪声注入器、外部“画图”JPEG 转存回环导入与误码率（BER）/PSNR 对比分析器、纯二进制 BMP 像素剪裁模拟器。
- 实现对齐课程第 21 页参考界面的 Web 单页工作台、0~7 位平面与 LSB 差异可视化面板、纯字节标准测试 BMP 样本生成器（含 `4x2.bmp`、`4x4.bmp` 及灰度/真彩测试图），以及覆盖课程第 26 页全部要点的实验报告模板与实验数据导出能力。

## Capabilities

### New Capabilities

- `bmp-binary-codec`: 纯手写二进制 BMP 文件头/信息头/调色板/像素阵列解析、8 位灰度与 24 位真彩格式自动识别、位平面分解、RGBA 帧缓冲转换与无损 BMP 序列化写出。
- `lsb-core-steganography`: 顺序 LSB 容量计算、32 位长度头封装（含 `4x2`/`4x4` 微型图无头教学模式）、UTF-8 输入长度控制、LSB 嵌入与受损长度头容错提取。
- `keyed-random-interval-lsb`: 基于密钥派生的确定性伪随机间隔（两阶段自适应有界随机步长）LSB 嵌入、提取与错误密钥防护验证。
- `robustness-analysis-suite`: 随机噪声生成与注入（必做 ❶）、JPEG 有损压缩转存回环对比分析（必做 ❷）、纯二进制 BMP 剪裁实验验证（必做 ❸）及 MSE/PSNR/BER 量化评估。
- `workbench-ui-and-reporting`: 课程第 21 页参考布局交互界面、位平面与实验对比视图、纯二进制标准测试 BMP 样本生成与实验报告模板/结果导出。

### Modified Capabilities

无（首次建仓，尚无既有规范）。

## Impact

- 新增独立前端工程结构（`package.json`、`vite.config.ts`、`tsconfig.json`、`index.html`、`src/core/`、`src/experiments/`、`src/fixtures/`、`src/ui/`、`tests/`、`docs/`）。
- 运行时零第三方依赖，**不使用任何图片处理库或浏览器原生 BMP 编解码接口**；仅开发与测试阶段使用 TypeScript、Vite 与 Vitest。
- 保留课程说明文件 `课程实验+——+LSB隐藏（2026）.pdf` 原样不受影响。
