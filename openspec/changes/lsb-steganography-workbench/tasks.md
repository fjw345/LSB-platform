> 本任务清单按 **3 人小组（成员 A / 成员 B / 成员 C）** 均衡拆分（每人 7 项，共 21 项任务），模块目录严格隔离以避免 Git 合并冲突，并确保每位成员在助教检查时均有清晰可讲解的核心实现与实验报告章节。
>
> **官方校验图片提醒（只读）**：课程提供的校验图片位于 `pic/可供选用的图片/`（`256灰度/` 19 张含 `4X2.BMP`、`4X4.bmp`；`24位真彩图/` 15 张含 `LENA_COLOR.BMP`、`test14.bmp` 等）。测试与实验必须**只读读取**，严禁修改原文件，扫描时请忽略大小写匹配 `.bmp`/`.BMP` 并跳过 `Thumbs.db`；特别注意 `24位真彩图/test14.bmp` 为 `600×400`（超 512 须仅给警告而非硬拒绝），`256灰度/test6.bmp` 与 `test7.bmp` 末尾各有 2 字节冗余数据（校验须用 `byteLength >= bfOffBits + rowStride * Math.abs(biHeight)`）。

### 团队角色与独占目录总览

| 成员 | 姓名 / 学号（待填） | 核心职责 | 独占代码 / 文档路径 | 负责实验报告章节 | 任务数 |
| --- | --- | --- | --- | --- | --- |
| **成员 A** | 朵玉伟 | 共享类型契约、纯二进制 BMP 编解码引擎与基础顺序 LSB 核心 | `src/types.ts`、`src/core/bmp-codec.ts`、`src/fixtures/bmp-generator.ts`、`src/core/lsb-sequential.ts`、`tests/bmp-codec.test.ts`、`tests/lsb-sequential.test.ts` | 数据结构设计、BMP 格式自动识别、最大字节数计算与 32 位长度头存储设计、基础实验结果 | 7 |
| **成员 B** | 房纪委 | 密码学随机间隔 LSB（必做 ❹）与三大鲁棒性实验算法（必做 ❶❷❸） | `src/core/prng-hash.ts`、`src/core/lsb-keyed-interval.ts`、`src/experiments/metrics.ts`、`src/experiments/noise.ts`、`src/experiments/jpeg-compare.ts`、`src/experiments/crop.ts`、`tests/lsb-keyed-interval.test.ts`、`tests/experiments.test.ts` | 带密钥随机间隔文献与算法设计、随机噪声设计及四项必做进阶实验量化分析 | 7 |
| **成员 C** | 陈浩然 | 工程脚手架、Web 可视化工作台（第 21 页布局）、实验面板与报告统稿 | `package.json`、`tsconfig.json`、`vite.config.ts`、`index.html`、`src/ui/**`、`docs/experiment-report-template.md`、`README.md` | 系统总体交互流程设计、界面演示截图整编与报告统稿 | 7 |

### 三阶段并行协作节奏

- **阶段 M0（先行冻结契约）**：完成 Vite + TypeScript + Vitest 工程脚手架与 `src/types.ts` 共享接口契约并合入主分支，解锁三线并行开发。
- **阶段 M1（三线并行开发，零文件冲突）**：成员 A、B、C 分别在独立分支和独占目录中完成各自编码与单元测试。
- **阶段 M2（联调统稿与验收）**：三线合并联调，跑通含外部 Windows“画图”JPEG 转存回环在内的全部必做实验，完成实验报告汇编、零图片处理库合规审计与全量验证。

## 1. 阶段 M0：工程脚手架与共享接口契约冻结（先行解锁并行）

- [x] 1.1 [成员C] 初始化 Vite + TypeScript + Vitest 工程配置（`package.json`、`tsconfig.json`、`vite.config.ts`）与目录骨架，确保运行时零第三方依赖且严禁引入任何图片处理库
- [x] 1.2 [成员A] 会同成员 B、C 在 `src/types.ts` 冻结共享数据结构与函数接口契约（`BmpImage`、`EmbedOptions`、`ExtractResult`、`NoiseConfig`、`CropMargins`、`ExperimentMetrics`），解锁三线并行开发

## 2. 阶段 M1（并行线一 — 成员 A）：纯二进制 BMP 编解码引擎与顺序 LSB 核心

- [ ] 2.1 [成员A] 在 `src/core/bmp-codec.ts` 实现 `BITMAPFILEHEADER`、`BITMAPINFOHEADER`、`RGBQUAD` 小端序解析，自动识别 8 位 256 级灰度与 24 位真彩 BMP，校验魔数、未压缩标志与 8 位灰度调色板单调性，并兼容 `pic/` 实测边界（超 `512×512` 仅非阻塞警告、容忍 `byteLength >= bfSize` 尾部冗余字节）
- [x] 2.2 [成员A] 在 `src/core/bmp-codec.ts` 实现通用 4 字节行对齐步长下的有效载体字节读写映射（跳过行末填充字节）、正/负 `biHeight` 方向还原至 `Uint8ClampedArray` RGBA 帧缓冲区、Bit 0~7 位平面提取及无损 `.bmp` 序列化写出
- [ ] 2.3 [成员A] 在 `src/fixtures/bmp-generator.ts` 实现纯字节标准测试 BMP 生成器（课程第 27 页 `4x2.bmp`、`4x4.bmp` 灰度图及 `256x256` 灰度/24 位真彩图），并在 `tests/bmp-codec.test.ts` 中以只读方式批量验证 `pic/可供选用的图片/` 全部 34 张 `.bmp`/`.BMP` 文件（跳过 `Thumbs.db`）
- [x] 2.4 [成员A] 在 `src/core/lsb-sequential.ts` 实现最大可嵌入字节数计算（默认 32 位大端序长度头模式与微型图无长度头教学模式）、UTF-8 编码长度超限拦截、顺序 LSB 嵌入及受损长度头容错提取
- [ ] 2.5 [成员A] 编写 `tests/lsb-sequential.test.ts` 单元测试，直接读取 `pic/可供选用的图片/256灰度/` 中 `4X2.BMP`、`4X4.bmp`（及合成样本）完整验证嵌入 `"?"`、`"?S"`、`"AbCd"` 超限拦截，以及常规灰度/真彩图中英文回环与容错提取

## 3. 阶段 M1（并行线二 — 成员 B）：带密钥随机间隔 LSB 与三大鲁棒性实验算法

- [x] 3.1 [成员B] 在 `src/core/prng-hash.ts` 实现纯 TypeScript 手写 SHA-256 种子派生与 SplitMix32 确定性伪随机数发生器（不依赖外部密码学包）
- [x] 3.2 [成员B] 在 `src/core/lsb-keyed-interval.ts` 实现两阶段自适应有界正整数随机步长 LSB 嵌入、动态容量计算、同密钥提取及空密钥/错误密钥安全防护（必做实验四）
- [x] 3.3 [成员B] 编写 `tests/lsb-keyed-interval.test.ts` 单元测试，验证同密钥精确恢复、异密钥/异步长参数失步、严格递增无碰撞及接近满载不越界
- [x] 3.4 [成员B] 在 `src/experiments/metrics.ts` 实现图像 MSE、PSNR、修改载体字节数/占比、比特误码率（BER）、字节匹配率与 LSB 差异掩码计算模块
- [x] 3.5 [成员B] 在 `src/experiments/noise.ts` 实现可控随机种子、覆盖率与微幅度（保持 `PSNR >= 35 dB`）的纯字节随机噪声注入及提取对比功能（必做实验一）
- [x] 3.6 [成员B] 在 `src/experiments/jpeg-compare.ts` 与 `src/experiments/crop.ts` 实现外部“画图”JPEG 转存回 24 位 BMP 的容错提取对比器（必做实验二）和纯二进制 BMP 上/下/左/右剪裁器（自动重算行对齐与重写文件头，必做实验三），并完成 `tests/experiments.test.ts` 单元测试

## 4. 阶段 M1（并行线三 — 成员 C）：Web 工作台界面、可视化视图与报告导出

- [x] 4.1 [成员C] 在 `index.html` 与 `src/ui/styles.css` 搭建对齐课程第 21 页参考布局的界面骨架与样式（顶部读取/嵌入/存储/提取菜单栏与模式切换、左右双 Canvas 预览区、中上最大长度区、中下输入与提取文本区）
- [x] 4.2 [成员C] 在 `src/ui/main.ts` 实现基于 Canvas `ctx.putImageData` 的原始 RGBA 帧渲染（支持 `4x2`/`4x4` 微型图 `pixelated` 无模糊放大）、实时 UTF-8 字节计数校验、内置标准测试 BMP 一键加载及载体 `.bmp` 下载闭环
- [x] 4.3 [成员C] 在 `src/ui/views/bitplane-view.ts` 实现 Bit 0~7 位平面观察器、逐级去除低位平面重建预览（复现课件第 12~15 页）及嵌入前后 LSB 修改位置差异高亮视图
- [ ] 4.4 [成员C] 在 `src/ui/views/experiments-view.ts` 实现四大进阶实验交互面板（随机噪声参数与对比、Windows“画图”JPEG 回环导入对比、上下左右像素剪裁预览与验证、带密钥随机间隔参数配置）
- [ ] 4.5 [成员C] 在 `src/ui/report-export.ts` 实现实验参数与量化指标（MSE/PSNR/BER/提取对比）一键导出为 Markdown 实验记录功能

## 5. 阶段 M2：三线联调、实验报告分块撰写与全量验收

- [ ] 5.1 [成员C] 牵头合并三线分支并搭建 `docs/experiment-report-template.md` 与 `README.md` 框架，完成系统总体流程设计章节与界面完整交互联调
- [ ] 5.2 [成员B] 完成外部 Windows“画图”24 位 BMP → JPEG → 24 位 BMP 实测数据采集，并在实验报告中撰写随机噪声、JPEG 有损压缩、剪裁攻击与带密钥随机间隔 LSB 四部分原理、操作步骤与结果分析
- [ ] 5.3 [成员A] 在实验报告中撰写 BMP 二进制数据结构设计、格式自动识别、最大可嵌入字节数与 32 位长度头设计及基础实验结果分析，并执行全仓零图片处理库合规审计、`pic/` 只读完整性核对与 `typecheck` / `test` / `build` 终验
