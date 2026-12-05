import fs from 'node:fs/promises';
import path from 'node:path';
import { exiftool } from 'exiftool-vendored';
import type { TimelineFields, TimelineInfo } from '../types/metadata.js';
import { readPngFields, replacePngFields } from './png-text.js';

type Fields = Record<string, unknown>;
const valueText = (value: unknown) => typeof value === 'string' ? value : value == null ? '' : JSON.stringify(value, null, 2);
const keys = ['asset_name', 'asset_type', 'generation_prompt', 'setting_description', 'consistency_constraints'] as const;

function object(value: unknown): Fields {
  const parsed = typeof value === 'string' ? JSON.parse(value) : value;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid Timeline metadata object');
  return parsed as Fields;
}

function parseRecord(fields: Fields) {
  return Object.hasOwn(fields, 'ImageAssetMetadata') ? object(fields.ImageAssetMetadata) : {};
}

function fallback(fields: Fields, names: string[]) {
  return names.map(key => valueText(fields[key])).find(Boolean) ?? '';
}

export function timelineInfo(fields: Fields, exifDescription = ''): TimelineInfo {
  const record = parseRecord(fields);
  const constraints = record.consistency_constraints;
  return {
    present: ['ImageAssetMetadata', 'GenerationPrompt', 'generation_prompt', 'Description', 'description', 'ImageDescription'].some(key => Object.hasOwn(fields, key)),
    asset_name: valueText(record.asset_name),
    asset_type: valueText(record.asset_type),
    generation_prompt: Object.hasOwn(record, 'generation_prompt') ? valueText(record.generation_prompt)
      : fallback(fields, ['GenerationPrompt', 'generation_prompt', 'parameters', 'prompt']),
    setting_description: Object.hasOwn(record, 'setting_description') ? valueText(record.setting_description)
      : fallback(fields, ['Description', 'description', 'ImageDescription']) || exifDescription,
    consistency_constraints: Array.isArray(constraints) ? constraints.map(valueText).join('\n') : valueText(constraints),
  };
}

export function mergeTimelineEdits(fields: Fields, edits: Partial<TimelineFields>, name: string) {
  const previous = parseRecord(fields);
  const record: Fields = { schema_version: 1, asset_name: name, asset_type: 'image', generation_mode: 'external', reference_images: [], ...previous };
  const changes: Record<string, string> = {};
  for (const key of keys) {
    if (!Object.hasOwn(edits, key)) continue;
    const value = edits[key];
    if (typeof value !== 'string') throw new Error('Invalid Timeline field: ' + key);
    if (key === 'generation_prompt') {
      if (Object.hasOwn(previous, key) && previous[key] !== (value || null)) {
        const history = previous.generation_history ?? [];
        if (!Array.isArray(history)) throw new Error('Invalid Timeline generation_history');
        record.generation_history = [...history, Object.fromEntries(Object.entries(previous)
          .filter(([k]) => k.startsWith('generation_') && k !== 'generation_history'))];
      }
      record[key] = value || null;
      record.generation_prompt_status = value ? 'exact' : 'unavailable';
      record.generation_prompt_source = 'User input in Image Prompt Manager';
      changes.GenerationPrompt = value;
    } else if (key === 'consistency_constraints') {
      record[key] = value.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    } else {
      record[key] = value;
      if (key === 'setting_description') changes.Description = value;
    }
  }
  if (!Object.hasOwn(record, 'generation_prompt') && !fallback(fields, ['GenerationPrompt', 'generation_prompt', 'parameters', 'prompt'])) {
    record.generation_prompt = null;
    record.generation_prompt_status = 'unavailable';
    record.generation_prompt_source = 'No original prompt supplied';
  }
  changes.ImageAssetMetadata = JSON.stringify(record);
  return { record, changes };
}

const xmpExtensions = new Set(['.jpg', '.jpeg', '.webp', '.tif', '.tiff']);

function containerTag(ext: string) {
  if (xmpExtensions.has(ext)) return 'XMP-dc:Description';
  if (ext === '.gif') return 'File:Comment';
  return null;
}

function unpack(value: unknown) {
  if (value === undefined || value === '') return { fields: {} as Fields, direct: false };
  const fields = object(value);
  const direct = !Object.hasOwn(fields, 'ImageAssetMetadata') && ('schema_version' in fields || 'asset_type' in fields || 'generation_prompt_status' in fields);
  return { fields: direct ? { ImageAssetMetadata: fields } : fields, direct };
}

async function readEnvelope(file: string, tag: string) {
  const tags: Fields = await exiftool.readRaw(file, { readArgs: ['-G1', '-a', '-' + tag, '-IFD0:ImageDescription'] });
  const value = tags[tag];
  // A pre-existing human caption or a GIF comment belongs to another editor.
  if (value != null && (typeof value !== 'string' || !value.trimStart().startsWith('{'))) {
    return { fields: {} as Fields, direct: false, occupied: true, description: valueText(tags['IFD0:ImageDescription']) };
  }
  return { ...unpack(value), occupied: false, description: valueText(tags['IFD0:ImageDescription']) };
}

export async function readTimeline(file: string, exifDescription: string) {
  const ext = path.extname(file).toLowerCase();
  if (ext === '.png') {
    const fields = readPngFields(await fs.readFile(file));
    return { timeline: timelineInfo(fields, exifDescription), raw: fields };
  }
  const tag = containerTag(ext);
  if (!tag) return {};
  const envelope = await readEnvelope(file, tag);
  if (envelope.occupied) return {};
  return { timeline: timelineInfo(envelope.fields, envelope.description), raw: envelope.fields };
}

export async function writeTimeline(file: string, name: string, edits: Partial<TimelineFields>) {
  const ext = path.extname(file).toLowerCase();
  if (ext === '.png') {
    const png = await fs.readFile(file);
    const { changes } = mergeTimelineEdits(readPngFields(png), edits, name);
    await fs.writeFile(file, replacePngFields(png, changes));
    return;
  }
  const tag = containerTag(ext);
  if (!tag) throw new Error('Unsupported Timeline format: ' + ext);
  const { fields, direct, occupied } = await readEnvelope(file, tag);
  if (occupied) throw new Error('Existing caption is not a Timeline record');
  const { record, changes } = mergeTimelineEdits(fields, edits, name);
  const envelope = { ...fields, ...changes, ImageAssetMetadata: typeof fields.ImageAssetMetadata === 'string' ? changes.ImageAssetMetadata : record };
  // ASCII escape sequences are portable even in GIF comment blocks with no charset.
  const json = JSON.stringify(direct ? record : envelope).replace(/[^\x20-\x7e]/g, c =>
    '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
  if (['.jpg', '.jpeg'].includes(ext) && Buffer.byteLength(json) > 65000) throw new Error('Timeline metadata exceeds the JPEG XMP size limit');
  await exiftool.write(file, { [tag]: json }, { writeArgs: ['-overwrite_original'] });
  const readBack = await readEnvelope(file, tag);
  if (JSON.stringify(parseRecord(readBack.fields)) !== JSON.stringify(record)) throw new Error('Timeline metadata verification failed');
}
