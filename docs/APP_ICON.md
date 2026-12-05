# 应用图标

当前图标使用深青绿色底、鼠尾草绿对话气泡和杏橙色圆日。窗口、打包程序和 README 使用不同尺寸的资源。

| 仓库路径 | 用途 |
| --- | --- |
| `apps/desktop/build/icon.png` | 1024 × 1024 像素的应用图标，随程序打包 |
| `apps/desktop/build/icon.ico` | Windows 窗口和打包图标，包含 16 至 256 像素的多个尺寸 |
| `apps/desktop/favicon.ico` | `index.html` 引用的页面图标，当前与 Windows ICO 内容一致 |
| `apps/desktop/build/icon64.ico` | 单尺寸的 64 × 64 像素图标 |
| `apps/desktop/build/icon.psd` | 仓库保留的分层设计文件。打包时使用导出的 PNG 和 ICO |
| `docs/logo.png`、`docs/logo-676x676.png` | 文档用 PNG，尺寸分别为 320 × 320 和 676 × 676 像素 |

## 更换图标

1. 更新 `apps/desktop/build/icon.png` 和多尺寸 `icon.ico`，并同步更新页面图标、64 像素 ICO 及文档用 PNG。
2. 在仓库根目录运行 `npm run package`。
3. 在 Windows 上检查 `release/` 中的可执行文件及启动后的窗口图标。README 显示的是 `docs/logo.png`。

`apps/desktop/package.json` 将 `build/` 配置为 electron-builder 的构建资源目录，并通过 `extraResources` 将 ICO 和 PNG 一起复制到应用的 `resources/build/`。窗口在 Windows 上优先读取 ICO，在其他平台优先读取 PNG。详见[窗口加载代码](../apps/desktop/electron/main.ts)。
