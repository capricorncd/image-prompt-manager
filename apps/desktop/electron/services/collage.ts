import * as fs from 'node:fs/promises';
import path from 'node:path';
import { pngChunks } from './png-text.js';

export async function writeCollage(dir: string, png: Uint8Array) {
  if (!(png instanceof Uint8Array)) throw new Error('Invalid PNG data');
  const bytes = Buffer.from(png.buffer, png.byteOffset, png.byteLength);
  let imageData = false;
  for (const chunk of pngChunks(bytes)) {
    if (chunk.type === 'IDAT') imageData = true;
  }
  if (!imageData) throw new Error('Missing PNG image data');
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  for (let n = 1; ; n++) {
    const filename = path.join(dir, `collage_${stamp}${n === 1 ? '' : '_' + n}.png`);
    let file;
    try {
      file = await fs.open(filename, 'wx');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue;
      throw error;
    }
    try {
      try {
        await file.writeFile(bytes);
      } finally {
        await file.close();
      }
      return filename;
    } catch (error) {
      await fs.unlink(filename);
      throw error;
    }
  }
}
