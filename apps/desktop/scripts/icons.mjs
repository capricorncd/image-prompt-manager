import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32 } from 'node:zlib';

const desktop = fileURLToPath(new URL('../', import.meta.url));
const source = join(desktop, 'build/icon.svg');
const cli = createRequire(import.meta.url).resolve('@tauri-apps/cli/tauri.js');
const meta = JSON.parse(readFileSync(source, 'utf8').match(/<metadata>(.*?)<\/metadata>/s)[1]);
const sizes = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256];
const temp = mkdtempSync(join(tmpdir(), 'ipm-icons-'));

function uint(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
}
function text(key, value) {
  const body = Buffer.from('iTXt' + key + '\0\0\0\0\0' + value);
  return Buffer.concat([uint(body.length - 4), body, uint(crc32(body))]);
}
function png(size) {
  const b = readFileSync(join(temp, size + 'x' + size + '.png'));
  if (b.readUInt32BE(16) !== size || b.readUInt32BE(20) !== size) throw Error('Unexpected icon size');
  return Buffer.concat([b.subarray(0, -12), text('ImageAssetMetadata', JSON.stringify(meta)),
    text('Description', meta.setting_description), text('GenerationPrompt', meta.generation_prompt), b.subarray(-12)]);
}
function ico(list) {
  const header = Buffer.alloc(6 + 16 * list.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(list.length, 4);
  let offset = header.length;
  const images = list.map((size, i) => {
    const bytes = png(size);
    const p = 6 + i * 16;
    header[p] = header[p + 1] = size % 256;
    header.writeUInt16LE(1, p + 4);
    header.writeUInt16LE(32, p + 6);
    header.writeUInt32LE(bytes.length, p + 8);
    header.writeUInt32LE(offset, p + 12);
    offset += bytes.length;
    return bytes;
  });
  return Buffer.concat([header, ...images]);
}

try {
  const render = (...args) => execFileSync(process.execPath, [cli, 'icon', source, '-o', temp, ...args]);
  render();
  render(...[...sizes, 320, 676, 1024].flatMap(n => ['-p', String(n)]));
  const win = ico(sizes);
  copyFileSync(join(temp, 'icon.icns'), join(desktop, 'build/icon.icns'));
  writeFileSync(join(desktop, 'build/icon.png'), png(1024));
  writeFileSync(join(desktop, 'build/icon.ico'), win);
  writeFileSync(join(desktop, 'build/icon64.ico'), ico([64]));
  writeFileSync(join(desktop, 'favicon.ico'), win);
  writeFileSync(join(desktop, '../../docs/logo.png'), png(320));
  writeFileSync(join(desktop, '../../docs/logo-676x676.png'), png(676));
} finally {
  rmSync(temp, { recursive: true, force: true });
}
