import { app, BrowserWindow, nativeImage, shell, protocol, net, session } from 'electron';
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { registerIpcHandlers, onAppQuit, setupAppMenu } from './ipc-handlers.js';
import { validatePathUnderRoot } from './shared-state.js';
import { getInitialWindowState, saveWindowState } from './window-state.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** 开发环境：Vite 渲染进程地址；生产：打包后的 index.html */
const VITE_DEV_SERVER_URL = process.env['VITE_DEV_SERVER_URL'];
const PRELOAD_SCRIPT = path.join(__dirname, 'preload.cjs');

/** 窗口图标路径：开发时从 build 目录读，打包后从 resources/build 读；Windows 优先 .ico，无则用 .png */
function getWindowIconPath(): string | undefined {
  const baseDir = app.isPackaged ? process.resourcesPath : path.join(__dirname, '..');
  const pngPath = path.join(baseDir, 'build', 'icon.png');
  const icoPath = path.join(baseDir, 'build', 'icon.ico');
  if (process.platform === 'win32') {
    if (fs.existsSync(icoPath)) return icoPath;
    if (fs.existsSync(pngPath)) return pngPath;
  } else {
    if (fs.existsSync(pngPath)) return pngPath;
  }
  return undefined;
}

function createWindow(): void {
  const iconPath = getWindowIconPath();
  const iconImage = iconPath ? nativeImage.createFromPath(iconPath) : null;
  const initial = getInitialWindowState();
  const win = new BrowserWindow({
    ...initial.bounds,
    ...(iconImage && !iconImage.isEmpty() && { icon: iconImage }),
    webPreferences: {
      preload: PRELOAD_SCRIPT,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: false,
    },
    show: false,
  });

  let maximized = initial.maximized;
  win.on('maximize', () => { maximized = true; });
  win.on('unmaximize', () => { maximized = false; });
  win.on('close', () => saveWindowState(win, win.isMinimized() ? maximized : win.isMaximized()));
  win.once('ready-to-show', () => {
    if (iconImage && !iconImage.isEmpty() && process.platform === 'win32') {
      win.setIcon(iconImage);
    }
    if (initial.maximized) win.maximize();
    win.show();
    if (VITE_DEV_SERVER_URL) win.webContents.openDevTools();
  });

  if (VITE_DEV_SERVER_URL) {
    win.loadURL(VITE_DEV_SERVER_URL);
  } else {
    win.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
}

/** 注册 local:// 协议，用于渲染进程安全加载当前工作目录下的本地图片 */
function registerLocalImageProtocol(): void {
  protocol.handle('local', (request) => {
    const url = new URL(request.url);
    const pathParam = url.searchParams.get('path');
    if (!pathParam) {
      return new Response('Missing path', { status: 400 });
    }
    const filePath = pathParam;
    if (!validatePathUnderRoot(filePath)) {
      return new Response('Forbidden', { status: 403 });
    }
    return net.fetch(pathToFileURL(filePath).href);
  });
}

/** 设置 Content-Security-Policy，消除 unsafe-eval 安全警告（开发与打包均生效） */
function setContentSecurityPolicy(): void {
  const csp = [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: local:",
    "connect-src 'self' ws: wss: https:",
    "frame-ancestors 'none'",
  ].join('; ');
  const ses = session.defaultSession;
  ses.webRequest.onHeadersReceived((details, callback) => {
    if (details.resourceType === 'mainFrame') {
      const headers = { ...details.responseHeaders };
      headers['Content-Security-Policy'] = [csp];
      callback({ responseHeaders: headers });
    } else {
      callback({ responseHeaders: details.responseHeaders });
    }
  });
}

app.whenReady().then(() => {
  setContentSecurityPolicy();
  registerLocalImageProtocol();
  registerIpcHandlers();
  createWindow();
  setupAppMenu();
});

app.on('window-all-closed', () => {
  onAppQuit().catch(() => {});
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
