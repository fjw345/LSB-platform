## Context

本设计面向《信息安全》课程“LSB 信息隐藏”实验（2026）。课程明确要求：
- 编程语言与界面不限，参考界面见课程 PDF 第 21 页；
- **严禁使用任何现有的图片处理函数库或工具包**；
- 必须自动识别并同时支持 **256 级灰度 BMP（8-bit）** 与 **24 位真彩色 BMP（24-bit）**，常规尺寸不超过 `512x512` 且宽度为 4 的倍数；
- 除基础顺序 LSB 嵌入/提取外，还必须完成四项进阶实验：❶ 随机噪声鲁棒性对比、❷ 经 Windows“画图”转存 JPEG 再回转 24 位 BMP 的抗有损压缩分析、❸ 抗剪裁能力分析与实践验证、❹ 带密钥的随机间隔 LSB 算法设计与实现；
- 实验报告需涵盖数据结构、流程设计、关键问题（类型判定、最大字节数计算、长度存储方式、随机噪声设计）及全部实验结果分析（第 26 页），建议按 `4x2.bmp`、`4x4.bmp` 微型图逐步验证（第 27 页）。

当前仓库已包含课程要求 PDF 及只读官方校验图片库 `pic/可供选用的图片/`（`24位真彩图/` 15 张含 `LENA_COLOR.BMP` 与 `test1.bmp`～`test14.bmp`；`256灰度/` 19 张含 `4X2.BMP`、`4X4.bmp`、`8X8.bmp`、`4X16.bmp`、`16X16.bmp`、`DIP7_2.BMP`、`lake.BMP` 与 `test1.bmp`～`test12.BMP`），尚无应用源代码。

## Goals / Non-Goals

**Goals:**
- 以零运行时依赖的 TypeScript + 原生 HTML5 Canvas `ImageData` 实现 100% 透明的二进制 BMP 解析、修改、渲染与序列化，便于助教逐行核验代码合规性。
- 完整支持顺序 LSB（含 32-bit 长度头自包含模式与 `4x2`/`4x4` 无头教学微测模式）以及基于纯手写 SHA-256 + SplitMix32 的两阶段带密钥随机间隔 LSB。
- 内置纯字节生成的标准测试 BMP 样本及完整的四大鲁棒性实验评估工具（MSE、PSNR、BER、字节匹配率、差异热力图）。
- 提供对齐第 21 页参考布局的直观单页工作台、位平面可视化面板以及覆盖第 26 页全部要点的实验报告模板与 Markdown 数据导出。
- 通过 Vitest 建立确定性的二进制级自动化测试套件。

**Non-Goals:**
- 不支持带压缩格式的 BMP（`RLE4`/`RLE8`/`JPEG`/`PNG` 压缩类型）。
- 不在前端代码内自行编解码 JPEG/PNG；实验 ❷ 按课程第 24 页规定通过外部 Windows“画图”完成 JPEG 转存再回导 24 位 BMP。
- 不实现频域隐写（DCT/DWT）或机器学习隐写分析。
- 不依赖任何后端服务或数据库持久化（全部计算与文件导出均在浏览器本地完成）。

## Decisions

### D1. 技术栈与渲染边界：TypeScript + Vite + Canvas `ImageData`
- **选择**：采用 TypeScript + Vite 构建单页 Web 应用，所有文件读取均通过 `File.arrayBuffer()` 获取原始字节流，用 `DataView` / `Uint8Array` 解析并构建 `Uint8ClampedArray` RGBA 像素缓冲区，最后仅调用 `ctx.createImageData` / `ctx.putImageData` 显示到 `<canvas>`，导出则通过 `new Blob([bmpBytes], { type: 'image/bmp' })`。
- **理由**：彻底杜绝任何第三方图片库（如 Pillow、OpenCV、bmp-js）及浏览器原生 BMP 解码器（`<img>`、`createImageBitmap`、`drawImage`、`toBlob`），跨平台免安装环境即可向助教直观演示，且便于通过 Vitest 对纯核心模块进行位级断言。
- **备选方案**：Python Tkinter 或 C++ Win32 界面。虽同样可零依赖解析 BMP，但可视化差异热力图、位平面对照及小组跨系统协作演示成本更高。

### D2. BMP 二进制数据结构与通用行对齐地址映射
内存模型 `BmpImage` 保存完整头部字节副本、结构化元数据、调色板副本（8 位图）及原始像素数据区副本：

| 结构 | 字节偏移（文件内） | 字段与类型（小端序） | 说明 |
| --- | --- | --- | --- |
| `BITMAPFILEHEADER` | `0..1` | `bfType: uint16` | 必须为 `0x4D42`（ASCII `"BM"`） |
| `BITMAPFILEHEADER` | `2..5` | `bfSize: uint32` | 文件总字节数 |
| `BITMAPFILEHEADER` | `10..13` | `bfOffBits: uint32` | 位图数据区起始偏移 |
| `BITMAPINFOHEADER` | `14..17` | `biSize: uint32` | 信息头长度（>= 40） |
| `BITMAPINFOHEADER` | `18..21` | `biWidth: int32` | 图像宽度（像素） |
| `BITMAPINFOHEADER` | `22..25` | `biHeight: int32` | 正值自底向上，负值自顶向下 |
| `BITMAPINFOHEADER` | `26..27` | `biPlanes: uint16` | 必须为 `1` |
| `BITMAPINFOHEADER` | `28..29` | `biBitCount: uint16` | 仅接受 `8`（灰度）或 `24`（真彩） |
| `BITMAPINFOHEADER` | `30..33` | `biCompression: uint32` | 必须为 `0`（BI_RGB 无压缩） |
| `BITMAPINFOHEADER` | `34..37` | `biSizeImage: uint32` | 像素区字节数（0 时由尺寸推算） |
| `BITMAPINFOHEADER` | `46..49` | `biClrUsed: uint32` | 调色板颜色数（8 位图 0 默认 256） |
| `RGBQUAD[]` | `14 + biSize .. bfOffBits - 1` | `[B, G, R, Reserved]` × `paletteCount` | 仅 8 位灰度图使用；写入时原样保留 |

- **行步长与有效载体映射**：
  - `channels = biBitCount / 8`（8 位为 `1`，24 位为 `3`）
  - `activeRowBytes = width * channels`
  - `rowStride = Math.floor((width * biBitCount + 31) / 32) * 4`
  - 逻辑载体下标 `k ∈ [0, width * height * channels - 1]` 映射至像素数据区偏移：`row = Math.floor(k / activeRowBytes)`、`col = k % activeRowBytes`、`offset = row * rowStride + col`。
  - 跳过每行尾部 `[activeRowBytes, rowStride - 1]` 的填充字节，既保证常规 4 倍数宽度零额外开销，又在剪裁实验产生任意宽度 BMP 时保持文件完全合规。
- **8 位灰度调色板校验**：LSB 直接修改像素索引字节的最低位（`index ^ 1`）。解析 8 位 BMP 时检测 `RGBQUAD` 是否满足灰度单调（`R === G === B` 且随索引递增），确保修改 LSB 仅带来 ±1 亮度微扰；若遇非单调索引调色板则发出警告。

### D3. 嵌入长度存储协议（32-bit 大端序长度头 + 无头教学模式）
- **选择**：默认采用 **32-bit（4 字节）无符号大端序长度头** 紧随前置位写入，后接 UTF-8 编码的消息字节流。
  - 最大字节数公式：`maxBytes = Math.max(0, Math.floor(N / 8) - 4)`。
- **理由**：`512 × 512 × 3 / 8 = 98,304` 字节，已超过 16 位无符号整数上限（`65,535`），故必须使用 32 位；相较分隔符/EOF 标记法，长度头法不会与任意 UTF-8 多字节序列发生冲突，且可精确计算最大容量并迅速发现密钥错误或载体受损。
- **教学微测子模式（0 字节头）**：针对课程第 27 页的 `4x2.bmp`（仅 8 像素 = 1 字节）与 `4x4.bmp`（仅 16 像素 = 2 字节），无法容纳 4 字节长度头，故提供显式切换的“无长度头教学模式”（`maxBytes = Math.floor(N / 8)`），使学生与助教可以直接验证 `"?"`（`0x3F`）与 `"?S"`（`0x3F, 0x53`）的逐比特嵌入结果以及 `"AbCd"` 超限拦截。

### D4. 带密钥的随机间隔 LSB 算法（两阶段自适应有界随机步长）
- **PRNG 与密钥派生**：纯 TypeScript 手写 SHA-256，对密钥 UTF-8 字节做哈希后取前 32 位与次 32 位组合（或 XOR 折叠）初始化 SplitMix32 状态机；所有位位置严格通过累加正整数步长 `pos += step`（`step >= 1`）生成，天然严格递增、无位置碰撞且无需维护已访问集合。
- **两阶段解耦解决长度循环依赖**：
  1. **第一阶段（前 32 bit 长度头）**：每步随机步长区间为 `[1, maxStepHdr]`，其中 `maxStepHdr = Math.max(1, Math.min(K, Math.floor(N / 64)))`（`K` 为用户配置的步长上限，默认 `8`）。由于 `maxStepHdr` 仅依赖载体总字节数 `N` 与 `K`，提取端在未知消息长度 `L` 时也能完全复现这 32 个下标并读出 `L`。
  2. **第二阶段（后 `8 * L` bit 载荷）**：读取到合法 `L` 后，已知剩余载体字节数 `remainingCarriers = N - pos` 与剩余待写/待读比特数 `remainingBits`，每步从 `[1, Math.max(1, Math.min(K, remainingCarriers - remainingBits + 1))]` 中抽取步长。这样在负载较小时提供充分分散的随机间隔，在接近满载时自动收敛步长保证绝不越界。
- **容量与安全**：仍保持与顺序模式相同的可用上限公式 `maxBytes = Math.max(0, Math.floor(N / 8) - 4)`（若因第一阶段实际跳跃消耗较多空间，可在嵌入时精确汇报剩余可用比特与上限）。无密钥或错误密钥导致第一阶段读出的 32 个位置错乱，无法还原出合法 `L` 或有效明文。

### D5. 受损载体容错提取与量化指标
- **痛点**：JPEG 有损压缩（DCT 量化）、强随机噪声或剪裁往往直接破坏前 32 位长度头，若提取器盲目信任损坏的长度头，会导致返回空串、乱码长度或内存越界。
- **解决方案**：所有提取接口均支持可选参数 `expectedByteLength`。常规提取未传该参数时，校验 `0 < L <= maxBytes`，非法则返回 `headerCorrupted: true` 与安全提示；实验对比面板（噪声/JPEG/剪裁）传入原消息 UTF-8 字节长度后，强制按 `32 + 8 * expectedByteLength` 读取比特流并逐比特计算汉明距离 `BER = errorBits / totalBits`、字节匹配率、图像 `MSE` 与 `PSNR`（`10 * log10(255^2 / MSE)`，`MSE = 0` 时记为 `∞`）。

### D6. 模块目录架构
```text
d:\信息安全LSB\
├─ index.html
├─ package.json
├─ tsconfig.json
├─ vite.config.ts
├─ src/
│  ├─ core/
│  │  ├─ bmp-codec.ts           # BMP 二进制解析/识别/调色板校验/RGBA/位平面/写出
│  │  ├─ lsb-sequential.ts      # 容量计算、UTF-8 编码、顺序嵌入与容错提取
│  │  ├─ prng-hash.ts           # 纯 TS 手写 SHA-256 与 SplitMix32
│  │  └─ lsb-keyed-interval.ts  # 两阶段带密钥随机间隔嵌入与提取
│  ├─ experiments/
│  │  ├─ metrics.ts             # MSE / PSNR / BER / 字节匹配率
│  │  ├─ noise.ts               # 纯字节随机噪声生成与注入（必做 ❶）
│  │  └─ crop.ts                # 纯二进制 BMP 上下左右剪裁器（必做 ❸）
│  ├─ fixtures/
│  │  └─ bmp-generator.ts       # 纯字节合成 4x2、4x4、灰度与 24 位真彩测试 BMP
│  ├─ ui/
│  │  ├─ main.ts                # 工作台入口与状态管理
│  │  ├─ styles.css             # 响应式清爽界面样式（对齐第 21 页布局）
│  │  ├─ report-export.ts       # 实验数据 Markdown 导出工具
│  │  └─ views/                 # 位平面观察器、四大实验面板组件
│  └─ types.ts                  # 共享类型定义
├─ tests/
│  ├─ bmp-codec.test.ts
│  ├─ lsb-sequential.test.ts    # 含 4x2 "?", 4x4 "?S", "AbCd" 验证
│  ├─ lsb-keyed-interval.test.ts
│  └─ experiments.test.ts
└─ docs/
   └─ experiment-report-template.md
```

## Risks / Trade-offs

- **[8 位 BMP 调色板非标准线性灰度导致改 LSB 跳色]** → 解析 8 位 BMP 时检测 `RGBQUAD` 是否满足灰度单调（`R=G=B` 且随索引递增），异常时在界面给出警告；内置生成器严格输出 `0..255` 线性灰度调色板。（注：`pic/可供选用的图片/256灰度/` 中全部 19 张图已实测为标准 `0..255` 线性灰度表。）
- **[官方校验图片库 `pic/` 中的真实文件边界情况]** → 经二进制检查发现 3 类边界情况：① `24位真彩图/test14.bmp` 尺寸为 `600×400`（超过课件第 22 页 `512×512` 简化说明），因此解析器对超出 `512×512`（安全上限 `4096×4096` 内）的文件仅返回非阻塞警告而不硬拒绝；② `256灰度/test6.bmp`（`66616` B vs `bfSize=66614`）与 `test7.bmp`（`263224` B vs `bfSize=263222`）末尾各有 2 字节冗余数据，因此长度校验采用 `buffer.byteLength >= bfOffBits + rowStride * Math.abs(biHeight)`；③ 文件名混合 `.BMP` / `.bmp` 且包含 `Thumbs.db`，文件选择器与测试扫描须忽略大小写匹配 `.bmp` 并跳过 `Thumbs.db`。
- **[有损压缩或剪裁破坏前 32 位长度头导致无法得知提取长度]** → 对比实验面板绑定原嵌入消息长度执行定长容错比特提取，常规提取在长度头越界时给出安全提示与有限字节预览。
- **[自底向上 BMP 的视觉“顶部剪裁”与字节流起点顺序直觉相反]** → 剪裁面板默认支持上/下/左/右四个方向分别测试并解释 BMP 扫描行倒序存储原理，将该现象转化为实验报告中的深度分析结论。
- **[随机间隔模式第一阶段跳跃占用的字节数可能压缩高负载空间]** → 第一阶段严格限制最大步长上界 `Math.floor(N / 64)`，最坏情况仅消耗约 `N / 2` 载体字节；在界面中精确计算并展示当前密钥与 `K` 下真实的剩余最大可嵌入字节数。

## Migration Plan

本项目为全新独立前端工程，无既有代码或生产数据迁移。后续实施阶段只需初始化 `package.json`（仅含 `typescript`、`vite`、`vitest` 等开发依赖），通过 `npm test` 验证核心算法并通过 `npm run build` 生成离线静态产物用于助教验收。

## Open Questions

当前核心技术选型（TypeScript + Canvas `ImageData` 纯二进制方案、完整覆盖全部必做内容的单 Change 范围、多工具协作配置）均已确认，且官方校验图片库已就位于 `pic/可供选用的图片/`（严禁修改原文件），可直接用于单元测试与界面 `读取图片` 回归验证，暂无阻塞性开放问题。
