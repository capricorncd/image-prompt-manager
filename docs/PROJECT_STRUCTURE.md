# 项目结构

仓库使用 npm workspaces。根目录的 `package.json` 通过 `apps/*` 声明工作区，桌面应用位于 `apps/desktop/`。

## 源码入口

以下路径均相对于 `apps/desktop/`。

| 路径 | 职责 |
| --- | --- |
| `electron/main.ts` | 创建窗口、加载预加载脚本，注册用于显示本地图片的协议 |
| `electron/preload.ts`、`src/vite-env.d.ts` | 向渲染进程暴露 `window.electronAPI` 并声明前端调用类型 |
| `electron/ipc-handlers.ts`、`electron/shared-state.ts` | 处理目录选择、文件菜单、保存请求，记录已打开的目录 |
| `electron/services/file-service.ts`、`electron/services/reveal-file.ts` | 枚举和监听目录中的图片，在资源管理器中定位文件 |
| `electron/services/metadata-service.ts`、`electron/services/sd-params.ts` | 读取图片标签，解析或序列化生成参数，保存元数据 |
| `electron/services/timeline-metadata.ts`、`electron/services/png-text.ts` | 映射 Timeline 字段，读写 PNG 文本块 |
| `electron/services/image-edit.ts`、`electron/types/image-edit.ts` | 校验图片版本，保存编辑参数、编辑结果及可恢复的原始文件 |
| `electron/services/batch-rename.ts`、`shared/image-name.ts` | 生成编号文件名，批量重命名图片和对应的恢复记录 |
| `src/components/CollageDialog.tsx`、`src/components/CollagePreview.tsx` | 拼图布局、排序和每格图片调整 |
| `src/lib/collage-layout.ts`、`src/lib/collage-render.ts`、`electron/services/collage.ts` | 计算格子位置、渲染预览及 PNG，写入新文件 |
| `src/components/DirectorySidebar.tsx`、`src/components/ImageGrid.tsx` | 文件夹列表、拖放、缩略图和批量选中 |
| `src/components/MetadataPanel.tsx` | 单张及批量元数据编辑、命名和另存 |
| `src/components/LargeImageModal.tsx`、`src/lib/image-crop.ts` | 大图浏览、裁剪框交互、坐标计算与图像变换 |
| `src/stores/app-store.ts`、`src/i18n/index.ts` | 用 Zustand 管理界面状态，保存目录列表和当前目录，提供中、英、日三种界面文案 |

渲染进程使用上下文隔离，通过预加载脚本调用主进程的 IPC 接口。图片读取、目录监听和磁盘写入在主进程执行。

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

从仓库根目录执行 `npm run dev` 启动开发环境。执行 `npm run package` 时，根脚本调用桌面工作区的 `build` 脚本。

1. TypeScript 按 `apps/desktop/tsconfig.json` 检查类型。
2. Vite 将 React 界面输出到 `apps/desktop/dist/`，将 Electron 主进程和预加载脚本输出到 `apps/desktop/dist-electron/`。
3. 窗口使用 CommonJS 预加载脚本 `preload.cjs`。打包前会运行 `node --check dist-electron/preload.cjs` 检查构建产物的语法。
4. electron-builder 根据桌面工作区的 `package.json` 打包，输出到仓库根目录的 `release/`。Windows 配置了 NSIS 安装包和便携版，macOS 配置了 DMG 和 ZIP。
