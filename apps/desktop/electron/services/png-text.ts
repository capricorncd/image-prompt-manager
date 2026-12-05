import { crc32, inflateSync } from 'node:zlib';

const signature = Buffer.from('89504e470d0a1a0a', 'hex');
const textTypes = new Set(['iTXt', 'tEXt', 'zTXt']);
const fieldNames = new Set([
  'ImageAssetMetadata', 'GenerationPrompt', 'generation_prompt', 'Description', 'description',
  'ImageDescription', 'parameters', 'prompt',
]);

export function* pngChunks(png: Buffer) {
  if (!png.subarray(0, 8).equals(signature)) throw new Error('Invalid PNG signature');
  for (let start = 8; start + 12 <= png.length;) {
    const length = png.readUInt32BE(start);
    const end = start + 12 + length;
    if (end > png.length) throw new Error('Truncated PNG');
    const data = png.subarray(start + 8, end - 4);
    const type = png.toString('ascii', start + 4, start + 8);
    const separator = textTypes.has(type) ? data.indexOf(0) : -1;
    const key = separator >= 1 && separator <= 79 ? data.toString('latin1', 0, separator) : '';
    yield { start, end, type, key, data, separator };
    if (type === 'IEND') {
      if (length !== 0 || end !== png.length) throw new Error('Invalid PNG ending');
      return;
    }
    start = end;
  }
  throw new Error('Missing PNG ending');
}

export function readPngFields(png: Buffer): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  for (const { start, end, type, key, data, separator } of pngChunks(png)) {
    if (!fieldNames.has(key)) continue;
    if (crc32(png.subarray(start + 4, end - 4)) !== png.readUInt32BE(end - 4)) {
      throw new Error('PNG text checksum mismatch: ' + key);
    }
    let content = data.subarray(separator + 1);
    let compressed = false;
    if (type === 'iTXt') {
      if (content.length < 4 || content[0] > 1 || content[1] !== 0) throw new Error('Invalid iTXt');
      compressed = content[0] === 1;
      const languageEnd = content.indexOf(0, 2);
      const translatedEnd = content.indexOf(0, languageEnd + 1);
      if (languageEnd < 0 || translatedEnd < 0) throw new Error('Invalid iTXt language fields');
      content = content.subarray(translatedEnd + 1);
    } else if (type === 'zTXt') {
      if (content[0] !== 0) throw new Error('Invalid zTXt compression');
      compressed = true;
      content = content.subarray(1);
    }
    const text = compressed ? inflateSync(content, { maxOutputLength: 64 * 1024 * 1024 }) : content;
    fields[key] = text.toString(type === 'iTXt' ? 'utf8' : 'latin1');
  }
  return fields;
}

function internationalText(key: string, value: string) {
  const content = Buffer.concat([Buffer.from(key + '\0\0\0\0\0', 'latin1'), Buffer.from(value)]);
  const chunk = Buffer.alloc(12 + content.length);
  chunk.writeUInt32BE(content.length);
  chunk.write('iTXt', 4);
  content.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
  return chunk;
}

export function replacePngFields(png: Buffer, changes: Record<string, string>) {
  const parts: Buffer[] = [signature];
  for (const { start, end, type, key } of pngChunks(png)) {
    if (Object.hasOwn(changes, key)) continue;
    if (type === 'IEND') {
      for (const [name, value] of Object.entries(changes)) parts.push(internationalText(name, value));
    }
    parts.push(png.subarray(start, end));
  }
  return Buffer.concat(parts);
}
