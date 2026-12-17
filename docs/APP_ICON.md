# 应用图标

![橙红色山景对话气泡](logo.png)

[icon.svg](../apps/desktop/build/icon.svg) 是应用和文档共用的矢量源文件。橙色圆日和橙红双峰位于白色对话气泡内，圆角背景由橙色过渡到玫红色。侧栏、图库空白页和桌面图标使用同一造型。

## 调整任务栏上的视觉大小

系统决定图标占用的方格，画布边缘的透明区域决定图案在方格里有多大。当前 SVG 的画布为 1254 × 1254，圆角底板宽 1184、高 1160。按不透明度 50% 计算，导出 32 像素时可见图案约为 30 × 30，导出 24 像素时约为 22 × 22。

要缩小图案，可围绕画布中心等比放大 viewBox，让四周多留一些透明空间。例如将 viewBox 改成 `-45 -45 1344 1344`。要放大图案则反向调整，注意不要裁掉圆角。保持正方形画布，并在浅色和深色背景下查看 16、24、32 像素的实际效果。

## 生成和检查

在仓库根目录运行 `npm run icons -w apps/desktop`。开发服务器和前端构建也会自动执行[生成脚本](../apps/desktop/scripts/icons.mjs)。修改图案时请同步更新 SVG 的 metadata 记录，手动改动下列导出文件会在下次生成时被覆盖。

| 输出文件 | 用途 |
| --- | --- |
| apps/desktop/build/icon.png | 1024 × 1024 应用图标 |
| apps/desktop/build/icon.ico | Windows 图标，含 16、20、24、32、40、48、64、96、128、256 像素 |
| apps/desktop/build/icon64.ico | 单尺寸 64 × 64 图标 |
| apps/desktop/build/icon.icns | macOS 常规与 Retina 图标 |
| apps/desktop/favicon.ico | 网页图标，与 Windows ICO 一致 |
| docs/logo.png、docs/logo-676x676.png | 文档用图，分别为 320 × 320 和 676 × 676 像素 |

旧版分层文件 icon.psd 仅供追溯。[Tauri 配置](../apps/desktop/src-tauri/tauri.conf.json) 使用导出的 PNG、ICO 和 ICNS。
