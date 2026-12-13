import { copyPngMetadata, pngChunks } from './png-text.js';

// Keep entire metadata packets, including unknown generation fields and their original encoding.
export function* jpegSegments(image: Buffer) {
  if (image.readUInt16BE(0) !== 0xffd8) throw new Error('Invalid JPEG');
  for (let i = 2; i + 4 <= image.length;) {
    if (image[i] !== 0xff) throw new Error('Invalid JPEG marker');
    while (image[i + 1] === 0xff) i++;
    const marker = image[i + 1];
    if (marker === 0xda) {
      yield { marker, bytes: image.subarray(i) };
      return;
    }
    const length = image.readUInt16BE(i + 2);
    const end = i + 2 + length;
    if (length < 2 || end > image.length) throw new Error('Truncated JPEG');
    yield { marker, bytes: image.subarray(i, end) };
    i = end;
  }
  throw new Error('Missing JPEG scan');
}

export function* webpChunks(image: Buffer) {
  if (image.toString('ascii', 0, 4) !== 'RIFF' || image.toString('ascii', 8, 12) !== 'WEBP')
    throw new Error('Invalid WebP');
  for (let i = 12; i < image.length;) {
    const length = image.readUInt32LE(i + 4);
    const end = i + 8 + length + (length % 2);
    if (end > image.length) throw new Error('Truncated WebP');
    yield {
      type: image.toString('ascii', i, i + 4),
      data: image.subarray(i + 8, i + 8 + length),
      bytes: image.subarray(i, end),
    };
    i = end;
  }
}

// Plain text EXIF (description, prompt/workflow in Make/Model, UserComment, etc.)
// can be copied verbatim. Delegate other tags, previews and unusual layouts to ExifTool.
const textTags = new Set([0x010e, 0x010f, 0x0110, 0x0131, 0x0132, 0x013b, 0x8298, 0x9286]);

function needsExifCleanup(packet: Buffer) {
  const data = packet.toString('ascii', 0, 6) === 'Exif\0\0' ? packet.subarray(6) : packet;
  if (data.length < 8) return true;
  const little = data.toString('ascii', 0, 2) === 'II';
  if (!little && data.toString('ascii', 0, 2) !== 'MM') return true;
  const view = new DataView(data.buffer, data.byteOffset, data.length);
  if (view.getUint16(2, little) !== 42) return true;
  function needsCleanup(offset: number, root: boolean): boolean {
    if (offset < 8 || offset + 2 > data.length) return true;
    const end = offset + 2 + view.getUint16(offset, little) * 12;
    if (end + 4 > data.length || view.getUint32(end, little) !== 0) return true;
    for (let i = offset + 2; i < end; i += 12) {
      const tag = view.getUint16(i, little);
      if (textTags.has(tag)) continue;
      if (root && tag === 0x8769 && !needsCleanup(view.getUint32(i + 8, little), false)) continue;
      return true;
    }
    return false;
  }
  return needsCleanup(view.getUint32(4, little), true);
}

function hasGeometry(packet: Buffer) {
  return /:(Orientation|ImageWidth|ImageHeight|ImageLength|PixelXDimension|PixelYDimension|Thumbnails)\b/.test(packet.toString('latin1'));
}

function jpegMetadata(marker: number) {
  return marker === 0xe1 || marker === 0xed || marker === 0xfe;
}

function copyJpegMetadata(source: Buffer, rendered: Buffer) {
  const metadata: Buffer[] = [];
  let cleanup = false;
  for (const { marker, bytes } of jpegSegments(source)) {
    if (!jpegMetadata(marker)) continue;
    metadata.push(bytes);
    if (marker === 0xe1) {
      const packet = bytes.subarray(4);
      cleanup ||= packet.toString('ascii', 0, 4) === 'Exif' ? needsExifCleanup(packet) : hasGeometry(packet);
    }
  }
  if (!metadata.length) return { bytes: rendered, cleanup: false };
  const parts = [rendered.subarray(0, 2)];
  for (const { marker, bytes } of jpegSegments(rendered)) {
    if (jpegMetadata(marker)) continue;
    if (marker !== 0xe0 && metadata.length) {
      parts.push(...metadata);
      metadata.length = 0;
    }
    parts.push(bytes);
  }
  return { bytes: Buffer.concat(parts), cleanup };
}

function copyWebpMetadata(source: Buffer, rendered: Buffer, size: { width: number; height: number }) {
  const metadata: Buffer[] = [];
  let flags = 0;
  let cleanup = false;
  for (const { type, bytes, data } of webpChunks(source)) {
    if (type !== 'EXIF' && type !== 'XMP ') continue;
    flags |= type === 'EXIF' ? 0x08 : 0x04;
    cleanup ||= type === 'EXIF' ? needsExifCleanup(data) : hasGeometry(data);
    metadata.push(bytes);
  }

  if (!metadata.length) return { bytes: rendered, cleanup: false };

  // A simple VP8/VP8L canvas export needs a VP8X header before it can carry metadata.
  const header = Buffer.alloc(30);
  rendered.copy(header, 0, 0, 12);
  header.write('VP8X', 12);
  header.writeUInt32LE(10, 16);
  header.writeUIntLE(size.width - 1, 24, 3);
  header.writeUIntLE(size.height - 1, 27, 3);
  const parts: Buffer[] = [header];
  for (const { type, data, bytes } of webpChunks(rendered)) {
    if (type === 'EXIF' || type === 'XMP ' || type === 'VP8X') continue;
    if (type === 'ICCP') flags |= 0x20;
    if (type === 'ALPH' || (type === 'VP8L' && (data[4] & 0x10))) flags |= 0x10;
    parts.push(bytes);
  }
  header[20] = flags;
  const bytes = Buffer.concat([...parts, ...metadata]);
  bytes.writeUInt32LE(bytes.length - 8, 4);
  return { bytes, cleanup };
}

export function copyCropMetadata(source: Buffer, rendered: Buffer, mime: string, size: { width: number; height: number }) {
  if (mime === 'image/jpeg') return copyJpegMetadata(source, rendered);
  if (mime === 'image/webp') return copyWebpMetadata(source, rendered, size);
  const cleanup = Array.from(pngChunks(source)).some(c =>
    c.type === 'eXIf' ? needsExifCleanup(c.data) : c.key.startsWith('XML:') && hasGeometry(c.data)
  );
  return { bytes: copyPngMetadata(source, rendered), cleanup };
}
