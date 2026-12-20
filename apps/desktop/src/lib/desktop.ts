import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { EditableImage, ImageRecipe, ImageSaveMode } from '../types/image-edit';
import type { MetadataWriteResult, PNGMetadata, SDImageMetadata } from '../types/metadata';
import type { TransferResult } from '../../shared/image-transfer';
import { getValueToWrite, parseSDParameters } from './sd-params';
import { mergeTimelineEdits, timelineInfo, unpack } from './timeline';

interface Snapshot {
  revision: string;
  tags: Record<string, unknown>;
  fields?: Record<string, unknown>;
  envelope?: string;
  timelineError?: string;
}

const snapshot = (file: string) => invoke<Snapshot>('read_metadata', { file });

function decode(raw: Snapshot): PNGMetadata {
  const { tags } = raw;
  const parameters = parseSDParameters(String(tags.Parameters ?? ''), String(tags.UserComment ?? ''));
  try {
    if (raw.timelineError) throw new Error(raw.timelineError);
    const fields = raw.fields ?? (raw.envelope !== undefined ? unpack(raw.envelope).fields : null);
    if (fields) {
      parameters.timeline = timelineInfo(fields, String(tags.ImageDescription ?? ''));
      if (Object.keys(fields).length) tags.Timeline = fields;
    }
  } catch (e) {
    parameters.timelineError = String(e);
  }
  return { tags, parameters };
}

async function writeImageMetadata(file: string, meta: SDImageMetadata, expectedRevision?: string, target?: string): Promise<MetadataWriteResult> {
  try {
    const edits = meta.timelineEdits;
    const standard = meta.standardEdited || (!meta.timeline?.present && !edits && !meta.timelineError);
    const change: Record<string, unknown> = {};
    if (standard) {
      change.parameters = getValueToWrite(meta);
      change.comment = meta.userComment;
    }
    if (edits && Object.keys(edits).length) {
      // Batch edits must merge each file's own record and preserve its unknown fields.
      const raw = await snapshot(file);
      if (expectedRevision && raw.revision !== expectedRevision) throw new Error('Image changed on disk');
      expectedRevision = raw.revision;
      if (raw.timelineError || (!raw.fields && raw.envelope === undefined))
        throw new Error(raw.timelineError || 'No writable Timeline container');
      const { fields, direct } = raw.fields ? { fields: raw.fields, direct: false } : unpack(raw.envelope);
      const { record, changes } = mergeTimelineEdits(fields, edits, file.replace(/^.*[\\/]/, ''), !meta.timeline);
      if (raw.fields) change.fields = changes;
      else {
        const envelope = { ...fields, ...changes, ImageAssetMetadata: typeof fields.ImageAssetMetadata === 'string' ? changes.ImageAssetMetadata : record };
        change.envelope = JSON.stringify(direct ? record : envelope).replace(/[^\x20-\x7e]/g,
          c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
      }
    }
    const raw = await invoke<Snapshot | null>('write_metadata', { file, target, expectedRevision, change });
    return raw ? { ok: true, meta: decode(raw), revision: raw.revision } : { ok: true };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
}

// Keep image bytes out of JSON. Each packet starts with a little-endian JSON length.
function packet(header: object, bytes: Uint8Array) {
  const json = new TextEncoder().encode(JSON.stringify(header));
  const out = new Uint8Array(4 + json.length + bytes.length);
  new DataView(out.buffer).setUint32(0, json.length, true);
  out.set(json, 4);
  out.set(bytes, 4 + json.length);
  return out;
}

export const desktop = {
  confirm: (message: string) => invoke<boolean>('confirm_action', { message }),
  openDirectory: () => invoke<string | null>('open_directory'),
  chooseOutputDirectory: () => invoke<string | null>('choose_output_directory'),
  addDirectoryByPath: (dir: string) => invoke<string | null>('add_directory', { dir }),
  removeDirectory: (dir: string) => invoke<void>('remove_directory', { dir }),
  renameDirectory: (dir: string, newName: string) => invoke<{ ok: boolean; newPath?: string; error?: string }>('rename_directory', { dir, newName }),
  openListedFolder: (dir: string) => invoke<void>('open_folder', { dir }),
  revealImage: (file: string) => invoke<void>('reveal_image', { file }),
  copyPath: (path: string) => navigator.clipboard.writeText(path),
  async listImages(dir: string) {
    const entries = await invoke<string[]>('list_images', { dir });
    entries.sort(new Intl.Collator().compare);
    return { entries, total: entries.length };
  },
  renameImages: (files: string[], prefix: string) =>
    invoke<{ originalPath: string; newPath: string }[]>('rename_images', { files, prefix }),
  transferImages: (files: string[], destination: string, copy: boolean) =>
    invoke<TransferResult>('transfer_images', { files, destination, copy }),
  hasEditHistory: (file: string) => invoke<boolean>('image_history', { file }),
  deleteFile: (file: string, includeHistory = false) =>
    invoke<{ ok: boolean; error?: string; historyTrashed?: boolean }>('delete_image', { file, includeHistory }),
  buildSavePath: (file: string, name: string) => invoke<string>('save_path', { file, name }),
  showSaveDialogWithSuggestedName: (file: string, name: string) => invoke<string | null>('save_dialog', { file, name }),
  readImageMetadata: async (file: string) => decode(await snapshot(file)),
  writeImageMetadata,
  saveImageWithMetadata: (file: string, target: string, meta: SDImageMetadata) => writeImageMetadata(file, meta, undefined, target),
  async readEditableImage(file: string): Promise<EditableImage> {
    const data = await invoke<ArrayBuffer>('read_edit', { file });
    const size = new DataView(data).getUint32(0, true);
    const header = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 4, size)));
    return { ...header, bytes: new Uint8Array(data, 4 + size) };
  },
  saveEditedImage: (file: string, revision: string, recipe: ImageRecipe, bytes: Uint8Array, mode: ImageSaveMode) =>
    invoke<string>('save_edit', packet({ file, revision, recipe, mode }, bytes)),
  restoreEditedImage: (file: string, revision: string) => invoke<string>('restore_edit', { file, revision }),
  saveCollage: (dir: string, output: string, bytes: Uint8Array) =>
    invoke<{ path: string; savedHere: boolean }>('save_collage', packet({ dir, output }, bytes)),
  onLocaleChange(callback: (locale: string) => void) {
    const subscription = listen<string>('app-locale', e => callback(e.payload));
    return () => { void subscription.then(unlisten => unlisten()); };
  },
};
