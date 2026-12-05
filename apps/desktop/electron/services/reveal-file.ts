import { execFile } from 'node:child_process';
import { shell } from 'electron';
import script from './reveal-file.ps1?raw';

export async function revealFile(file: string) {
  shell.showItemInFolder(file);
  if (process.platform !== 'win32') return;
  // Pass the file as UTF-8 data so quotes, brackets and Unicode stay literal.
  try {
    await new Promise<void>((resolve, reject) => {
      const command = Buffer.from(script, 'utf16le').toString('base64');
      const child = execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand', command],
        { windowsHide: true, timeout: 15000 }, error => error ? reject(error) : resolve());
      child.stdin?.on('error', reject);
      child.stdin?.end(file, 'utf8');
    });
  } catch (error) {
    console.warn('Could not confirm Explorer foreground activation.', error instanceof Error ? error.message : error);
  }
}
