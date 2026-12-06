import { app, screen, type BrowserWindow } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

interface WindowState {
  width: number;
  height: number;
  maximized: boolean;
  displayId: number;
}

function settingsPath(): string {
  return path.join(app.getPath('userData'), 'window-state.json');
}

function readWindowState(): WindowState | undefined {
  try {
    const state = JSON.parse(fs.readFileSync(settingsPath(), 'utf8'));
    if (
      Number.isSafeInteger(state?.width) &&
      state.width > 0 &&
      Number.isSafeInteger(state.height) &&
      state.height > 0
    ) {
      return state;
    }
  } catch {
    // The first launch and an unreadable preference both use the default size.
  }
}

export function getInitialWindowState() {
  const state = readWindowState();
  const display =
    screen.getAllDisplays().find((item) => item.id === state?.displayId) ?? screen.getPrimaryDisplay();
  const area = display.workArea;
  const minWidth = Math.min(800, area.width);
  const minHeight = Math.min(600, area.height);
  const width = Math.min(area.width, Math.max(minWidth, state?.width ?? 1280));
  const height = Math.min(area.height, Math.max(minHeight, state?.height ?? 800));
  return {
    bounds: {
      width,
      height,
      minWidth,
      minHeight,
      x: area.x + Math.floor((area.width - width) / 2),
      y: area.y + Math.floor((area.height - height) / 2),
    },
    maximized: state?.maximized === true,
  };
}

export function saveWindowState(win: BrowserWindow, maximized: boolean): void {
  const bounds = win.getNormalBounds();
  const display = screen.getDisplayMatching(win.isMinimized() ? bounds : win.getBounds());
  const state: WindowState = { width: bounds.width, height: bounds.height, maximized, displayId: display.id };
  const file = settingsPath();
  const temporaryFile = `${file}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(temporaryFile, JSON.stringify(state));
    fs.renameSync(temporaryFile, file);
  } catch (error) {
    console.warn('Could not save window size', error);
    try {
      fs.rmSync(temporaryFile, { force: true });
    } catch {
      /* Best effort cleanup. */
    }
  }
}
