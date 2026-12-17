# 项目结构

仓库使用 npm workspaces。根目录的 `package.json` 通过 `apps/*` 声明工作区，桌面应用位于 `apps/desktop/`。

## 源码入口

以下路径均相对于 `apps/desktop/`。

| 路径 | 职责 |
| --- | --- |
| `src-tauri/src/main.rs` | 创建窗口、菜单和本地图片协议，记住窗口大小 |
| `src/lib/desktop.ts`、`src-tauri/src/commands.rs` | 在 WebView 与 Rust 间传递命令和二进制图像数据 |
| `src-tauri/src/files.rs`、`src-tauri/src/shell.rs` | 校验目录和文件路径，枚举、重命名、移动、复制文件，调用回收站和资源管理器 |
| `src-tauri/src/metadata.rs`、`src/lib/sd-params.ts` | 读取图片标签，解析和序列化生成参数，暂存及校验修改 |
| `src/lib/timeline.ts`、`src-tauri/src/formats.rs` | 合并 Timeline 字段，读写 PNG 文本块，保留裁剪前的图片元数据 |
| `src-tauri/src/history.rs`、`src/types/image-edit.ts` | 校验图片版本，保存编辑参数和原图，处理意外中断后的恢复 |
| `src/lib/folder-drag.ts` | 处理应用内目录排序和图片向目录的拖放 |
| `src/components/CollageDialog.tsx`、`src/components/CollagePreview.tsx` | 拼图布局、排序和每格图片调整 |
| `src/lib/collage-layout.ts`、`src/lib/collage-render.ts`、`src-tauri/src/files.rs` | 计算格子位置、渲染预览及 PNG，写入新文件 |
| `src/components/DirectorySidebar.tsx`、`src/components/ImageGrid.tsx` | 文件夹列表、拖放、缩略图和批量选中 |
| `src/components/MetadataPanel.tsx` | 单张及批量元数据编辑、命名和另存 |
| `src/components/LargeImageModal.tsx`、`src/lib/image-crop.ts` | 大图浏览、裁剪框交互、坐标计算与图像变换 |
| `src/stores/app-store.ts`、`src/i18n/index.ts` | 用 Zustand 管理界面状态，保存目录列表和当前目录，提供中、英、日三种界面文案 |

WebView 通过 Tauri 命令请求文件操作。缩略图通过 `ipm` 协议读取已打开目录中的图片。大图与拼图传输使用二进制数据，前 4 字节是小端序的 JSON 头长度，头部后面是原始图片字节。批量重命名先在同一目录暂存文件和恢复记录，如回滚失败会保留 `.ipm-*/rename.json` 和未复原的文件。

## Timeline 元数据

元数据面板使用五个可编辑字段。

| 界面字段 | `ImageAssetMetadata` 属性 |
| --- | --- |
| 原始生成提示词 | `generation_prompt` |
| 画面描述 | `setting_description` |
| 一致性约束 | `consistency_constraints`（字符串数组） |
| 素材名称 | `asset_name` |
| 素材类型 | `asset_type` |

PNG 从 `tEXt`、`iTXt` 和 `zTXt` 文本块读取信息。保存 Timeline 编辑时会合并已有记录，修改提示词或描述时分别同步更新 `GenerationPrompt` 或 `Description`。未涉及的文本块和图像数据保留。

JPEG、WebP 和 TIFF 使用 `XMP-dc:Description`，GIF 使用 `File:Comment`。如果目标字段已有普通文字说明，程序会保留原文。批量写入 Timeline 字段遇到这种文件时，会将该文件计入失败数。标准 SD 参数和 EXIF 标签由独立的元数据保存逻辑处理。

## 构建与输出

在仓库根目录运行 `npm run dev`，Tauri 启动 Vite 开发服务器和 Rust 主程序。发布构建会先执行 TypeScript 检查，再把 `apps/desktop/dist/` 的前端资源嵌入程序。Windows 版本的 `exiftool/` 来自锁定的 `exiftool-vendored.exe` 依赖。macOS 版本在应用包的 `Contents/Resources/exiftool/` 内放置 Perl 版 ExifTool，由系统 Perl 执行。

便携包包含程序及完整的 `exiftool/` 目录。Windows 通过 Tauri 生成 NSIS 安装包。macOS 将 Intel 和 Apple Silicon 两个架构合并为一个应用，再使用 `productbuild` 生成 PKG。具体流程见[构建脚本](../.github/workflows/desktop-release.yml)和[中文开发说明](../README.zh-CN.md#开发与打包)。
