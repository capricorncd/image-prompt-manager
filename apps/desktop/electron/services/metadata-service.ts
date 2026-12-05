import fs from 'fs';
import path from 'node:path';
import { readTimeline, writeTimeline } from './timeline-metadata.js';
import { exiftool } from 'exiftool-vendored';
import type { SDImageMetadata, PNGMetadata } from '../types/metadata.js';
import { parseSDParameters, serializeSDParameters } from './sd-params.js';

/** ExifTool 中 PNG parameters 的 tag 名（PNG tEXt 键 "parameters"） */
const PNG_PARAMETERS_TAG = 'Parameters';
const EXIF_USER_COMMENT_TAG = 'UserComment';

export const getEmptyParameters = (): SDImageMetadata => ({
  prompt: '',
  negativePrompt: '',
  steps: null,
  sampler: null,
  cfgScale: null,
  seed: null,
  size: null,
  modelHash: null,
  model: null,
  raw: '',
  userComment: '',
});

/**
 * 从图片文件读取 SD 元数据。
 * 优先使用 PNG tEXt 键 "parameters"，其次 EXIF UserComment。
 */
export async function readImageInfo(filePath: string): Promise<PNGMetadata> {
  let tags: Record<string, unknown> = {};
  try {
    tags = (await exiftool.read(filePath)) as Record<string, unknown>;
  } catch {
    // PNG Timeline chunks remain accessible when ExifTool is unavailable.
  }
  const parameters = parseSDParameters(String(tags[PNG_PARAMETERS_TAG] ?? ''), String(tags[EXIF_USER_COMMENT_TAG] ?? ''));
  try {
    const { timeline, raw } = await readTimeline(filePath, String(tags.ImageDescription ?? ''));
    if (timeline) parameters.timeline = timeline;
    if (raw && Object.keys(raw).length) tags.Timeline = raw;
  } catch (error) {
    parameters.timelineError = error instanceof Error ? error.message : String(error);
  }
  return { tags, parameters };
}

/** 是否有 SD WebUI 格式数据（负向提示词或 Steps/Sampler/Seed 等） */
function hasSDWebUIData(meta: SDImageMetadata): boolean {
  return (
    (meta.negativePrompt != null && meta.negativePrompt.trim() !== '') ||
    meta.steps != null ||
    (meta.sampler != null && meta.sampler.trim() !== '') ||
    meta.cfgScale != null ||
    meta.seed != null ||
    (meta.size != null && meta.size.trim() !== '') ||
    (meta.model != null && meta.model.trim() !== '')
  );
}

/**
 * 原始信息是否为 JSON 对象（如 dreamina 等），若是则保留结构并合并 prompt 字段。
 */
function mergePromptIntoRawJson(meta: SDImageMetadata): string | null {
  const raw = (meta.raw ?? '').trim();
  if (raw === '' || raw[0] !== '{') return null;
  try {
    const obj = JSON.parse(raw) as Record<string, unknown>;
    if (obj == null || typeof obj !== 'object' || Array.isArray(obj)) return null;
    obj['prompt'] = (meta.prompt ?? '').trim();
    return JSON.stringify(obj);
  } catch {
    return null;
  }
}

/**
 * 决定写入 Parameters 的内容：
 * 有 SD 数据 → SD 格式；原内容是 JSON → 保留 JSON 并合并正向提示词为 prompt；否则只写正向提示词。
 */
function getValueToWrite(meta: SDImageMetadata): string {
  if (hasSDWebUIData(meta)) return serializeSDParameters(meta);
  const merged = mergePromptIntoRawJson(meta);
  if (merged != null) return merged;
  return (meta.prompt ?? '').trim();
}

/** ExifTool 写入时传入，原地覆盖原文件，不生成 *_original 备份 */
const WRITE_OVERWRITE_ARGS = ['-overwrite_original'];

/**
 * 仅修改指定文件的元数据（原地写入）。
 * 有 SD WebUI 数据则按 SD 格式写回，没有则只写入正向提示词。
 */
async function writeStandard(filePath: string, meta: SDImageMetadata): Promise<void> {
  const value = getValueToWrite(meta);
  const tags: Record<string, string> = {
    [PNG_PARAMETERS_TAG]: value,
    [EXIF_USER_COMMENT_TAG]: meta.userComment,
  };
  await exiftool.write(filePath, tags, {
    writeArgs: WRITE_OVERWRITE_ARGS,
  });
}

/**
 * 另存为：复制原图到目标路径，再对新文件写入元数据。
 * 不覆盖原图，保证图像二进制不被破坏，只修改/添加 Text Chunk。
 */
async function stageImageWithMetadata(
  originalPath: string,
  meta: SDImageMetadata,
  targetPath: string
): Promise<void> {
  // Stage all requested edits together; a failed edit must leave both source and target intact.
  const baseline = await fs.promises.stat(originalPath, { bigint: true });
  const stage = await fs.promises.mkdtemp(path.join(path.dirname(targetPath), '.ipm-'));
  try {
    const tempFile = path.join(stage, 'image' + path.extname(originalPath));
    await fs.promises.copyFile(originalPath, tempFile);
    const edits = meta.timelineEdits;
    if (meta.standardEdited || (!meta.timeline?.present && !edits && !meta.timelineError)) {
      await writeStandard(tempFile, meta);
    }
    if (edits && Object.keys(edits).length) await writeTimeline(tempFile, path.basename(originalPath), edits);
    const current = await fs.promises.stat(originalPath, { bigint: true });
    if (current.ino !== baseline.ino || current.mtimeNs !== baseline.mtimeNs || current.size !== baseline.size) {
      throw new Error('Image changed while saving. Reopen the image and retry.');
    }
    await fs.promises.rename(tempFile, targetPath);
  } finally {
    await fs.promises.rm(stage, { recursive: true, force: true });
  }
}

const inFlight = new Set<string>();

export async function saveImageWithMetadata(source: string, meta: SDImageMetadata, target: string) {
  const absolute = path.resolve(target);
  const key = process.platform === 'win32' ? absolute.toLowerCase() : absolute;
  if (inFlight.has(key)) throw new Error('Another save is in progress for this image.');
  inFlight.add(key);
  try {
    await stageImageWithMetadata(source, meta, absolute);
  } finally {
    inFlight.delete(key);
  }
}

export async function writeImageInfo(filePath: string, meta: SDImageMetadata): Promise<void> {
  return saveImageWithMetadata(filePath, meta, filePath);
}

/** 应用退出时关闭 exiftool 子进程 */
export async function endExifTool(): Promise<void> {
  await exiftool.end();
}
