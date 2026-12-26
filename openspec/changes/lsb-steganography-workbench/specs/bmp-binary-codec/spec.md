## ADDED Requirements

### Requirement: 纯字节解析 BMP 文件头与信息头
系统 SHALL 直接通过 `ArrayBuffer` 与 `DataView`（小端序）解析 14 字节 `BITMAPFILEHEADER`（校验 `bfType == 0x4D42` 即 `"BM"`、读取 `bfSize` 与 `bfOffBits`）和至少 40 字节 `BITMAPINFOHEADER`（读取 `biWidth`、`biHeight`、`biPlanes == 1`、`biBitCount`、`biCompression == 0`），校验长度时采用 `buffer.byteLength >= bfOffBits + rowStride * Math.abs(biHeight)` 以容忍文件末尾冗余字节（例如 `pic/可供选用的图片/256灰度/test6.bmp` 与 `test7.bmp` 中 `byteLength = bfSize + 2`），且 MUST 禁止调用任何第三方图片解析库或浏览器原生图像解码 API（如 `<img>`、`createImageBitmap`、`canvas.drawImage`）。

#### Scenario: 解析合法未压缩 BMP 文件头
- **WHEN** 用户导入符合规范的未压缩 BMP 二进制字节流（`bfType = 0x4D42`、`biPlanes = 1`、`biCompression = 0`）
- **THEN** 系统正确提取文件大小、像素数据偏移量 `bfOffBits`、图像宽高、位深与存储方向（`biHeight > 0` 自底向上或 `biHeight < 0` 自顶向下）

#### Scenario: 拒绝非法魔数或压缩 BMP 文件
- **WHEN** 用户导入非 `"BM"` 魔数文件、截断文件头或 `biCompression != 0`（如 RLE/JPEG 压缩）的 BMP 文件
- **THEN** 系统拒绝加载并返回明确的结构化错误信息，不抛出未捕获异常

### Requirement: 自动识别并区分 256 级灰度图与 24 位真彩图
系统 SHALL 根据 `biBitCount` 自动识别并区分 8 位 256 级灰度 BMP（`biBitCount == 8`，解析调色板 `RGBQUAD` 表并将每像素 1 字节索引作为 LSB 载体字节）与 24 位真彩 BMP（`biBitCount == 24`，每像素 B、G、R 共 3 字节均作为 LSB 载体字节），并按通用公式 `stride = Math.floor((width * bitCount + 31) / 32) * 4` 兼容任意宽度的 4 字节行对齐填充；对超出课件名义简化范围 `512×512`（但在安全上限 `4096×4096` 内，如 `pic/可供选用的图片/24位真彩图/test14.bmp` 为 `600×400`）或宽度非 4 倍数的合法 BMP，系统 MUST 正常加载并仅附带非阻塞警告标记。

#### Scenario: 自动识别 8 位 256 级灰度图并读取调色板
- **WHEN** 系统加载 `biBitCount == 8` 的未压缩 BMP 文件
- **THEN** 系统将其识别为 `grayscale-8`，读取 `14 + biSize` 至 `bfOffBits` 之间的 `RGBQUAD` 调色板并检测其是否为单调线性灰度表（非单调时给出警告），每像素有效载体字节数为 1

#### Scenario: 自动识别 24 位真彩色图
- **WHEN** 系统加载 `biBitCount == 24` 的未压缩 BMP 文件
- **THEN** 系统将其识别为 `truecolor-24`，无需调色板，按 B、G、R 字节顺序映射每像素 3 个有效载体字节

#### Scenario: 兼容 pic 目录全部官方校验图片（含超 512 尺寸与尾部冗余字节）
- **WHEN** 测试以只读方式批量解析 `pic/可供选用的图片/256灰度/`（19 张）与 `pic/可供选用的图片/24位真彩图/`（15 张）中的全部 `.bmp`/`.BMP` 文件（跳过 `Thumbs.db`）
- **THEN** 全部 34 张图片均成功解析并可无损回读，其中 `test14.bmp`（`600×400`）正常加载并附带尺寸超 `512×512` 的非阻塞警告，`test6.bmp` 与 `test7.bmp`（末尾多 2 字节）不被误拒

#### Scenario: 拒绝不支持的位深或异常损坏尺寸
- **WHEN** 系统加载位深为 1/4/16/32 位，或宽高 `<= 0` 或超过安全上限（`4096×4096`）的 BMP 文件
- **THEN** 系统拒绝处理并给出明确的格式或尺寸约束提示

### Requirement: 原始像素到 Canvas RGBA 帧缓冲转换与位平面提取
系统 SHALL 支持正向（`biHeight > 0` 自底向上存储）与负向（`biHeight < 0` 自顶向下存储）扫描行顺序，将原始 BMP 像素与调色板手动映射为顶左起点的 `Uint8ClampedArray` RGBA 缓冲区供 Canvas `putImageData` 渲染，并 SHALL 支持提取 0（LSB）至 7（MSB）共 8 个二值位平面与逐级去除低位平面的预览图像（对应课程课件第 10–15 页）。

#### Scenario: 自底向上 BMP 正确还原视觉坐标并生成 RGBA 帧
- **WHEN** 系统渲染 `biHeight > 0` 的 8 位灰度或 24 位真彩 BMP
- **THEN** 原始像素数组第 0 行（文件内首行）被映射至 RGBA 帧缓冲区的最底行，视觉方向与标准图像查看器完全一致

#### Scenario: 提取指定位平面与逐级去除低位平面
- **WHEN** 用户请求查看指定通道（灰度/R/G/B）的第 `p`（`0 <= p <= 7`）位平面，或去除 `0..k` 位平面
- **THEN** 系统生成仅含 `0` 与 `255` 灰度值的二值位平面 RGBA 缓冲区，或将对应低位清零后的重建图像缓冲区

### Requirement: 无损构造与导出载体 BMP 二进制文件
系统 SHALL 在嵌入或修改载体字节后，完整保留原文件的头部与调色板字节，按 BMP 4 字节行对齐步长回写像素数据区（行末填充字节保持清零或原值），输出标准 `.bmp` 二进制字节流供保存与二次读取，且 MUST 不使用 `canvas.toBlob` 等原生编码接口。

#### Scenario: 序列化导出的载体 BMP 可无损回读
- **WHEN** 系统将内存中的 `BmpImage` 序列化为 `Uint8Array` 后重新调用解析函数
- **THEN** 重新解析得到的文件头、信息头、调色板与全部有效像素字节均与序列化前逐字节一致
