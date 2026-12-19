# Image Prompt Manager

**English** · [简体中文](README.zh-CN.md)

<img src="docs/logo.png" width="88" height="88" alt="Image Prompt Manager" />

Browse local images and edit their prompts, Stable Diffusion generation parameters, and ComfyUI Timeline metadata. Open a full-size preview to crop, rotate, or flip an image while keeping its generation data.

![Image Prompt Manager in English with the folder list, image gallery, and ComfyUI Timeline editor](docs/screenshot.png)

## Download

Choose an installer from [GitHub Releases](https://github.com/capricorncd/image-prompt-manager/releases).

| Platform | Installer | Requirements |
| --- | --- | --- |
| Windows | x64 setup EXE | Microsoft Edge WebView2 Runtime |
| macOS | Universal PKG | Intel or Apple silicon, system Perl |

The installers are distributed without publisher certificates. The macOS package is not notarized by Apple. Your operating system may display a warning or block installation.

If you build the portable Windows version, keep the **exiftool** folder beside **image-prompt-manager.exe**. The app uses ExifTool to read raw tags and write metadata for several image formats.

### Moving from the Electron version

Add your folders again on first launch. The Tauri app stores its own folder list, ratings, and preferences. It reads metadata embedded in your images and existing recovery records in the **.image-prompt-manager** folder. Avoid editing the same image in both apps at once.

## Browse and organize

1. Click **Open Folder** or drag folders into the sidebar. The app remembers the last image you viewed in each folder.
2. Search by filename, filter by rating, or sort by name or stars. Click a star again to clear a rating. Ratings stay on this device.
3. Select a thumbnail to see its metadata. Double-click to open the full-size viewer, or use the context menu to reveal the file in Explorer or Finder.
4. Drag images to another folder to move them. Choose the copy option to keep the originals. The app transfers edit history and skips conflicting files.

Removing a folder from the sidebar leaves it on disk. Deleting an image sends it to the system trash. You can choose whether to include its recovery history.

## Edit metadata

Expand **ComfyUI Timeline** to edit the generation prompt, visual description, consistency constraints, asset name, and asset type. Enter one constraint per line. PNG, JPEG, WebP, TIFF, and GIF use different [metadata fields](docs/PROJECT_STRUCTURE.md#timeline-元数据).

Expand the other parameters section to change the positive and negative prompts, user comment, steps, CFG scale, seed, sampler, image size, or model. The copy button includes unsaved text and line breaks. The raw information view shows the original tags as JSON.

**Save** writes changes to the image. **Save As** creates a copy. When you rename an individual image while saving its metadata, the app writes the new file before moving the original to the trash.

## Batch editing and collages

| Action | Shortcut or control |
| --- | --- |
| Select individual files | Ctrl-click or Command-click |
| Select a range in the current sort order | Shift-click |
| Select all filtered results | Select All in batch mode |
| Exit batch mode | Esc after closing any open menus or dialogs |
| Browse full-size images | Left and Right arrows |
| Toggle crop orientation or cycle aspect ratios | Up or Down arrow in image editing mode |

Batch rename keeps file extensions and numbers images in gallery order, starting at 0001. Batch **Save As** also adds a four-digit suffix.

Select two or more images to create a collage. Choose a row, column, 2 × 2 grid, 3 × 3 grid, or automatic grid. Drag to reorder the tiles, adjust each crop, and set the spacing and background color. Exporting creates a new PNG and leaves the source images unchanged.

## Crop and restore

Turn on image editing in the full-size viewer to crop, flip horizontally, or rotate in 90° steps. Editing supports static PNG, JPEG, and static WebP. **Reset** discards pending edits. **Restore Original** recovers the original file from the first recoverable save.

By default, saving or leaving an edited image writes the result to disk and keeps a recovery copy in **.image-prompt-manager**. The app preserves prompts, workflows, Timeline data, and comments. The metadata sidebar saves only the current image, even in batch mode.

**Overwrite original** permanently replaces the file and removes its recovery copy when you explicitly save. Switching images asks for confirmation. Closing the viewer directly still uses a recoverable save.

## Development

The desktop app uses Tauri 2, Rust, React, and TypeScript. For Windows development, install Node.js 24 or later, stable Rust with MSVC, Visual Studio C++ Build Tools, the Windows SDK, and WebView2. Run these commands from the repository root.

~~~sh
npm ci
npm run dev
~~~

| Command | Output |
| --- | --- |
| npm test | TypeScript checks, frontend build, and Rust tests |
| npm run build | Desktop executable without an installer |
| npm run package | Windows NSIS installer |
| npm run package:portable | Windows x64 ZIP with ExifTool |
| npm run icons -w apps/desktop | Windows, macOS, favicon, and documentation assets from [icon.svg](apps/desktop/build/icon.svg) |

For macOS, follow the [release workflow](.github/workflows/desktop-release.yml). It prepares the Perl distribution of ExifTool, builds both CPU targets, verifies the app bundle, and packages it for installation in /Applications.

See the [project structure](docs/PROJECT_STRUCTURE.md) and [icon guide](docs/APP_ICON.md) for implementation details in Chinese.

## Publishing a release

Push a new stable tag of the form `vMAJOR.MINOR.PATCH` on the release commit. The tag must match the version in the root and desktop npm packages, Tauri configuration, Rust package and both lockfiles. GitHub Actions publishes the Windows x64 installer and universal macOS package together after both builds and checks pass. Branch pushes do not publish installers.

## License

[MIT](LICENSE) · Capricorncd
