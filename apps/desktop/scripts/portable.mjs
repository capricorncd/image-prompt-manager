import { execFileSync } from 'node:child_process';
import { accessSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

if (process.platform !== 'win32' || process.arch !== 'x64') {
  throw new Error('Portable packaging requires Windows x64.');
}

const input = fileURLToPath(new URL('../src-tauri/target/release/', import.meta.url));
const release = fileURLToPath(new URL('../../../release/', import.meta.url));
const destination = join(release, 'Image-Prompt-Manager-Tauri-win-x64.zip');
const executable = 'image-prompt-manager.exe';

for (const file of [executable, 'exiftool/exiftool.exe', 'exiftool/exiftool_files/exiftool.pl']) {
  accessSync(join(input, file));
}

mkdirSync(release, { recursive: true });
execFileSync('tar.exe', ['-a', '-cf', destination, '-C', input, executable, 'exiftool'], {
  stdio: 'inherit',
});
console.log(destination);
