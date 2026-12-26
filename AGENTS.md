# AGENTS.md — 信息安全课程实验：LSB 信息隐藏工作台（2026）

本文件为团队使用的全部协作智能体（Antigravity、Claude Code、Cursor、Codex、DeepSeek Harness `dsh`）提供仓库级统一基线约束，请严格遵守。

## 1. 项目概述与唯一事实源（SSOT）

- **项目目标**：构建零运行时依赖的 TypeScript + Vite + HTML5 Canvas + Vitest 单页应用，完成课程要求的纯二进制 BMP 解析、顺序 LSB、带密钥随机间隔 LSB、三项鲁棒性实验及实验报告数据导出。
- **唯一事实源**：架构、规范与任务分解以 `openspec/config.yaml` 及 `openspec/changes/lsb-steganography-workbench/` 下的 `proposal.md`、`design.md`、`specs/*/spec.md`、`tasks.md` 为准；编写或修改代码前须先阅读对应规范。
- **只读保护**：严禁修改、覆盖、移动或删除根目录下的 `课程实验+——+LSB隐藏（2026）.pdf` 以及官方校验图片库 `pic/`（`pic/可供选用的图片/24位真彩图/` 与 `pic/可供选用的图片/256灰度/`）；单元测试与实验脚本仅允许以只读方式读取 `pic/` 内原图（所有输出仅写入内存、临时目录或浏览器下载）。

## 2. 硬性红线约束（严禁任何图片处理库 / 原生图像编解码器）

1. **依赖红线**：`package.json` 的运行时 `dependencies` **必须为空**。严禁引入 `bmp-js`、`jimp`、`sharp`、`upng-js`、`canvas` 等任何第三方图片处理库；仅允许 `typescript`、`vite`、`vitest` 等开发与测试依赖。
2. **API 红线**：严禁调用浏览器原生图像编解码接口处理 BMP：
   - 禁止 `<img>`、`new Image()`、`createImageBitmap`、`ctx.drawImage` 解码 BMP；
   - 禁止 `canvas.toBlob('image/bmp')`、`canvas.toDataURL('image/bmp')` 编码导出 BMP。
3. **合规实现边界**：`BITMAPFILEHEADER`（14B）、`BITMAPINFOHEADER`（>=40B）、`RGBQUAD` 调色板、4 字节行对齐步长映射、位平面提取、顺序/带密钥随机间隔 LSB 嵌入提取、随机噪声注入、BMP 剪裁与 `.bmp` 文件写出，均必须基于 `ArrayBuffer` / `DataView` / `Uint8Array` 手写按字节实现。Canvas 2D 仅允许通过 `ctx.createImageData` + `ctx.putImageData` 渲染手写生成的 `Uint8ClampedArray` RGBA 帧缓冲区。

## 3. 三人并行分工与文件独占边界

严格遵循 `openspec/changes/lsb-steganography-workbench/tasks.md` 的三阶段（M0 冻结契约 → M1 三线并行 → M2 联调统稿）与独占目录表：

- **成员 A**：`src/types.ts`（M0 会同冻结）、`src/core/bmp-codec.ts`、`src/fixtures/bmp-generator.ts`、`src/core/lsb-sequential.ts`、`tests/bmp-codec.test.ts`、`tests/lsb-sequential.test.ts`
- **成员 B**：`src/core/prng-hash.ts`、`src/core/lsb-keyed-interval.ts`、`src/experiments/metrics.ts`、`src/experiments/noise.ts`、`src/experiments/jpeg-compare.ts`、`src/experiments/crop.ts`、`tests/lsb-keyed-interval.test.ts`、`tests/experiments.test.ts`
- **成员 C**：`package.json`、`tsconfig.json`、`vite.config.ts`、`index.html`、`src/ui/**`、`docs/experiment-report-template.md`、`README.md`

**Agent 行为守则**：
- 开始编码前，若用户尚未指明其负责的角色（成员 A / B / C）或具体任务编号（如 `3.2`），须先向用户确认。
- 在 M1 并行期内不得擅自跨界修改其他成员独占的文件；若确实需要变更 `src/types.ts` 共享接口契约，须明确提示三方同步。

## 4. 核心技术不变量（Implementation Invariants）

- **BMP 格式支持**：自动识别并同时支持未压缩（`biCompression === 0`）的 **8 位 256 级灰度 BMP**（`biBitCount === 8`，校验 `RGBQUAD` 灰度单调性）与 **24 位真彩 BMP**（`biBitCount === 24`，BGR 三字节顺序）；正确处理 `biHeight > 0`（自底向上）与 `biHeight < 0`（自顶向下）扫描行顺序。
- **行对齐与寻址**：有效载体字节寻址必须跳过每行末尾的 4 字节对齐填充字节，步长公式为 `rowStride = Math.floor((width * bitCount + 31) / 32) * 4`。
- **长度协议与容错**：默认采用 32-bit 大端序字节长度头（`maxBytes = Math.max(0, Math.floor(N / 8) - 4)`），同时保留无长度头教学微测子模式（覆盖课程第 27 页 `4x2.bmp` 嵌入 `"?"`、`4x4.bmp` 嵌入 `"?S"` 及 `"AbCd"` 超限拦截）；提取函数须支持 `expectedByteLength` 参数以实现受损长度头容错提取，避免 JPEG 压缩或剪裁后抛出未捕获异常。
- **官方校验图片库（`pic/`）实测兼容约束**：
  - 官方校验图位于 `pic/可供选用的图片/256灰度/`（19 张 8 位灰度 BMP，调色板均为标准 `0..255` 线性灰度，含 `4X2.BMP`、`4X4.bmp`、`8X8.bmp`、`4X16.bmp`、`16X16.bmp`、`DIP7_2.BMP`、`lake.BMP`、`test1.bmp`～`test12.BMP`）与 `pic/可供选用的图片/24位真彩图/`（15 张 24 位真彩 BMP，含 `LENA_COLOR.BMP`、`test1.bmp`～`test14.bmp`）。
  - **`test14.bmp` 超 512 尺寸（`600×400`）**：虽然课件第 22 页注明尺寸不超过 `512×512`，但 `pic/可供选用的图片/24位真彩图/test14.bmp` 实测为 `600×400`。解析器对超出 `512×512`（但在安全上限 `4096×4096` 内）的合法 BMP **必须正常加载并仅返回非阻塞尺寸提示警告**，不得报错拒绝。
  - **`test6.bmp` / `test7.bmp` 尾部冗余字节**：`pic/可供选用的图片/256灰度/test6.bmp`（`66616` B vs `bfSize=66614`）与 `test7.bmp`（`263224` B vs `bfSize=263222`）末尾各有 2 字节冗余数据。长度校验必须使用 `buffer.byteLength >= bfOffBits + rowStride * Math.abs(biHeight)`，容忍尾部多余字节，仅拒绝截断文件。
  - **大小写扩展名与 `Thumbs.db`**：目录内混合 `.BMP` 与 `.bmp` 扩展名且包含 Windows `Thumbs.db`；文件选择器（`accept=".bmp,.BMP"`）与测试扫描须忽略大小写匹配 `.bmp` 并跳过 `Thumbs.db`。

## 5. 多 Agent 协同与 OpenSpec 工作流约定

- **各工具配置与技能目录映射（平等维护，禁止单边魔改）**：
  - 仓库同时维护 5 套工具配置目录：`.agent/`（Antigravity）、`.claude/`（Claude Code，配合根目录 `CLAUDE.md` 引用本文件）、`.cursor/`（Cursor）、`.codex/`（Codex）、`.dsh/`（DeepSeek Harness）。
  - 任何 Agent 不得删除或破坏其他工具的配置目录；若执行 `openspec.cmd update` 更新官方模板，须同步刷新 `.agent/`、`.claude/`、`.cursor/`、`.codex/`，并将 `.agent/skills/*` 同步复制至 `.dsh/skills/`（因 OpenSpec CLI 暂未内置 `dsh` 适配器）。
- **跨 Agent 上下文交接与无状态恢复（Handoff Protocol）**：
  - 不同成员（朵玉伟 / 房纪委 / 陈浩然）或同一成员切换不同 Agent 接力开发时，**不依赖前序工具的私有聊天记录**；接手会话启动时，Agent 必须先读取 `openspec/changes/lsb-steganography-workbench/tasks.md`、`src/types.ts`（如已创建）及 `git status` / `git diff` 确认当前分支进度。
  - **规范变更先行**：若实现过程中发现设计缺陷或需调整跨模块行为，须先更新 `openspec/changes/lsb-steganography-workbench/` 下对应的 `design.md` 或 `specs/*/spec.md` 并通过校验，避免口头约定导致其他同事的 Agent 按旧规范生成冲突代码。
- **Git 分支、锁文件与并行防冲突纪律**：
  - **M1 并行期文件隔离**：建议按成员角色在独立分支（如 `feat/member-a-codec`、`feat/member-b-experiments`、`feat/member-c-ui`）开发，严禁顺手格式化或修改他人独占目录文件。
  - **共享文件变更管控**：`package.json` / `package-lock.json` 仅由成员 C 在 M0 初始化及确需调整开发脚本时维护（严禁任何 Agent 私自 `npm install` 第三方运行时包）；`src/types.ts` 在 M0 冻结后若需改动，须单独提交并在提交说明中提示三方同步拉取。
  - **`tasks.md` 合并准则**：M1 分支上各成员仅勾选自己名下的任务项（`- [ ]` → `- [x]`），避免改动他人任务行引发合并冲突。
- **统一编码风格、任务完成门禁与 OpenSpec CLI 规范**：
  - **统一环境与编码约定**：统一使用 UTF-8 编码与 LF/Git 标准换行、TypeScript `strict` 模式与原生 ES Modules，不引入 Prettier/ESLint 之外的个人风格大改，保持纯函数与清晰注释以便助教查验代码。
  - **任务勾选门禁**：每完成一项子任务，必须先通过 `npm run typecheck` 与对应单元测试（`npm test`），确认无误后再更新 `tasks.md` 复选框。
  - **跨平台 / Windows CLI 与规范校验**：Windows PowerShell 5.1 下调用 OpenSpec CLI 须使用 `openspec.cmd`（规避 `.ps1` 执行策略拦截）并设置 `$env:OPENSPEC_TELEMETRY = '0'`；修改任何 `specs/*/spec.md` 时，每条 `### Requirement:` 后的**第一行正文**必须包含空格分隔的大写 `SHALL` 或 `MUST`，每个场景标题必须使用四井号 `#### Scenario:`，修改后须运行 `openspec.cmd validate --all --strict --no-interactive` 确保零错误零警告。
