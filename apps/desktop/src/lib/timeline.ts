import type { TimelineFields, TimelineInfo } from '../types/metadata';

type Fields = Record<string, unknown>;
const valueText = (value: unknown) => typeof value === 'string' ? value : value == null ? '' : JSON.stringify(value, null, 2);
const keys = ['asset_name', 'asset_type', 'generation_prompt', 'setting_description', 'reconstructed_prompt', 'consistency_constraints'] as const;

export function languageParts(value: string) {
  const parts: { tag: string; text: string }[] = [];
  for (const line of value.split(/\r\n?|\n/)) {
    const tag = line.match(/^\[lang::?[a-z0-9_-]+\][ \t]*/i)?.[0] ?? '';
    if (tag || !parts.length) parts.push({ tag: tag.replace('::', ':'), text: line.slice(tag.length) });
    else parts[parts.length - 1].text += '\n' + line;
  }
  return parts;
}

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
    reconstructed_prompt: valueText(record.reconstructed_prompt),
    consistency_constraints: Array.isArray(constraints) ? constraints.map(valueText).join('\n') : valueText(constraints),
  };
}

function mergeLanguageParts(original: string, edit: string) {
  const updates = languageParts(edit);
  if (!updates[0].tag || !original) return edit;
  const parts = languageParts(original);
  const used = new Set<number>();
  for (const update of updates) {
    const index = parts.findIndex((part, i) => !used.has(i) &&
      part.tag.trim().toLowerCase() === update.tag.trim().toLowerCase());
    if (index < 0) {
      used.add(parts.length);
      parts.push(update);
    } else {
      used.add(index);
      parts[index].text = update.text;
    }
  }
  return parts.map(part => part.tag + part.text).join('\n');
}

export function mergeTimelineEdits(fields: Fields, edits: Partial<TimelineFields>, name: string, batch = false) {
  const previous = parseRecord(fields);
  const record: Fields = { schema_version: 1, asset_name: name, asset_type: 'image', generation_mode: 'external', reference_images: [], ...previous };
  const changes: Record<string, string> = {};
  for (const key of keys) {
    if (!Object.hasOwn(edits, key)) continue;
    let value = edits[key];
    if (typeof value !== 'string') throw new Error('Invalid Timeline field: ' + key);
    if (key === 'setting_description' || key === 'reconstructed_prompt') {
      value = languageParts(value).map(part => part.tag + part.text).join('\n');
      if (batch) value = mergeLanguageParts(timelineInfo(fields)[key], value);
    }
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

export function unpack(value: unknown) {
  if (value === undefined || value === '') return { fields: {} as Fields, direct: false };
  const fields = object(value);
  const direct = !Object.hasOwn(fields, 'ImageAssetMetadata') && ('schema_version' in fields || 'asset_type' in fields || 'generation_prompt_status' in fields);
  return { fields: direct ? { ImageAssetMetadata: fields } : fields, direct };
}
