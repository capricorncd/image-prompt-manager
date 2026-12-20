import { useRef } from 'react';
import { Minus, Plus, Box, Grid2X2, Mountain, Shapes, UserRound } from 'lucide-react';
import type { SDImageMetadata, TimelineFields } from '../types/metadata';
import { t } from '../i18n';
import { languageParts } from '../lib/timeline';
import { MetadataField } from './MetadataField';

const assetTypes = [
  { value: 'character', icon: UserRound },
  { value: 'scene', icon: Mountain },
  { value: 'prop', icon: Box },
  { value: 'grid_storyboard', icon: Grid2X2 },
  { value: 'other', icon: Shapes },
];

interface Props {
  meta: SDImageMetadata;
  onChange: (meta: SDImageMetadata) => void;
  batchMode?: boolean;
  allowBatchTimeline?: boolean;
}

function numOrNull(s: string): number | null {
  const n = parseInt(s, 10);
  return Number.isNaN(n) ? null : n;
}

function floatOrNull(s: string): number | null {
  const n = parseFloat(s);
  return Number.isNaN(n) ? null : n;
}

function LanguageFields({ label, value, onChange }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const parts = languageParts(value);
  const dialog = useRef<HTMLDialogElement>(null);
  const code = useRef<HTMLInputElement>(null);
  const target = useRef({ index: 0, add: false });
  function open(index: number, add: boolean) {
    target.current = { index, add };
    code.current!.value = add ? '' : parts[index].tag.trim().slice(6, -1);
    dialog.current!.showModal();
    code.current!.select();
  }
  function save() {
    onChange(parts.map(part => part.tag + part.text).join('\n'));
  }
  const icon = 'grid size-6 shrink-0 place-items-center rounded text-zinc-400 enabled:hover:bg-zinc-700 enabled:hover:text-white disabled:opacity-30';
  return (
    <>
      {parts.map(({ tag, text }, index) => (
        <MetadataField
          key={index}
          label={label}
          actions={<>
            <button type="button" title={t('timeline.code')} aria-haspopup="dialog"
              className="rounded px-1 text-xs text-emerald-400 hover:bg-zinc-700"
              onClick={() => open(index, false)}>{tag.trim() || '[lang:…]'}</button>
            <button type="button" className={icon} title={t('timeline.remove')} aria-label={t('timeline.remove')}
              disabled={parts.length === 1} onClick={() => {
                if (parts.length > 1) { parts.splice(index, 1); save(); }
              }}><Minus size={14} /></button>
            <button type="button" className={icon} title={t('timeline.add')} aria-label={t('timeline.add')}
              onClick={() => open(index, true)}><Plus size={14} /></button>
          </>}
          rows={5}
          className="h-[148px]"
          value={text}
          onChange={next => { parts[index].text = next; save(); }}
        />
      ))}
      <dialog ref={dialog} aria-label={t('timeline.code')} onKeyDown={e => e.stopPropagation()}
        className="m-auto w-80 max-w-[90vw] rounded-lg border border-zinc-700 bg-zinc-900 p-4 text-zinc-200 shadow-xl backdrop:bg-black/60">
        <form onSubmit={e => {
          e.preventDefault();
          const { index, add } = target.current;
          const tag = '[lang:' + code.current!.value + '] ';
          if (add) parts.splice(index + 1, 0, { tag, text: '' });
          else parts[index].tag = tag;
          dialog.current!.close();
          save();
        }}>
          <label className="text-sm">{t('timeline.code')}
            <input ref={code} required pattern="[a-zA-Z0-9_\-]+" autoComplete="off" placeholder="zh, en, ja, zh-Hant"
              className="mt-2 w-full rounded border border-zinc-600 bg-zinc-800 px-2 py-1.5 focus:border-emerald-500 focus:outline-none" />
          </label>
          <div className="mt-4 flex justify-end gap-2">
            <button type="button" className="rounded px-3 py-1.5 text-xs hover:bg-zinc-800"
              onClick={() => dialog.current!.close()}>{t('grid.cancel')}</button>
            <button type="submit" className="rounded bg-emerald-700 px-3 py-1.5 text-xs text-white">{t('timeline.ok')}</button>
          </div>
        </form>
      </dialog>
    </>
  );
}

export function MetadataFields({ meta, onChange, batchMode, allowBatchTimeline }: Props) {
  function update(patch: Partial<SDImageMetadata>) {
    onChange({ ...meta, ...patch, standardEdited: true });
  }

  const timelineFields: (keyof TimelineFields)[] = [
    'setting_description', 'reconstructed_prompt', 'generation_prompt', 'consistency_constraints', 'asset_name', 'asset_type',
  ];
  function editTimeline(key: keyof TimelineFields, value: string) {
    const edits = { ...meta.timelineEdits };
    if (!batchMode && value === (meta.timeline?.[key] ?? '')) delete edits[key];
    else edits[key] = value;
    onChange({ ...meta, timelineEdits: Object.keys(edits).length ? edits : undefined });
  }

  return (
    <>
      {meta.timelineError && (
        <p role="alert" className="text-xs text-amber-300">{t('timeline.readError')} {meta.timelineError}</p>
      )}
      {(meta.timeline || (batchMode && allowBatchTimeline)) && !meta.timelineError && (
        <details open={meta.timeline?.present || undefined} className="rounded border border-zinc-700 p-2">
          <summary className="cursor-pointer text-sm text-zinc-200">ComfyUI Timeline</summary>
          <div className="mt-2 space-y-2">
            {timelineFields.map(key => {
              const value = meta.timelineEdits?.[key] ?? meta.timeline?.[key] ?? '';
              if (key === 'setting_description' || key === 'reconstructed_prompt') {
                return <LanguageFields key={key} label={t('timeline.' + key)} value={value}
                  onChange={next => editTimeline(key, next)} />;
              }
              return (
                <MetadataField
                  key={key}
                  label={t('timeline.' + key)}
                  rows={key === 'asset_type' ? undefined : key === 'asset_name' ? 1 : 3}
                  placeholder={key === 'asset_type' ? t('timeline.chooseType') : undefined}
                  choices={key === 'asset_type' ? assetTypes.map(type => ({
                    ...type, label: t('timeline.type.' + type.value),
                  })) : undefined}
                  value={value}
                  onChange={value => editTimeline(key, value)}
                />
              );
            })}
          </div>
        </details>
      )}
      <details className="rounded border border-zinc-700 p-2">
        <summary className="cursor-pointer text-sm text-zinc-200">{t('meta.otherParameters')}</summary>
        <div className="mt-2 space-y-3">
          <MetadataField
            label={t('meta.userComment')} value={meta.userComment} onChange={userComment => update({ userComment })}
            placeholder="User Comment" rows={3} className="min-h-[200px]"
          />
          <MetadataField
            label={t('meta.prompt')} value={meta.prompt} onChange={prompt => update({ prompt })}
            placeholder="Prompt" rows={3} className="min-h-[80px]"
          />
          <MetadataField
            label={t('meta.negativePrompt')} value={meta.negativePrompt} onChange={negativePrompt => update({ negativePrompt })}
            placeholder="Negative prompt" rows={2} className="min-h-[60px]"
          />
          <div className="grid grid-cols-2 gap-2">
            <MetadataField
              label={t('meta.steps')} value={meta.steps} onChange={value => update({ steps: numOrNull(value) })}
              type="number" min={1} placeholder="20"
            />
            <MetadataField
              label={t('meta.cfg')} value={meta.cfgScale} onChange={value => update({ cfgScale: floatOrNull(value) })}
              type="number" step={0.5} placeholder="7"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <MetadataField
              label={t('meta.seed')} value={meta.seed} onChange={value => update({ seed: numOrNull(value) })}
              type="number" placeholder="-"
            />
            <MetadataField
              label={t('meta.sampler')} value={meta.sampler} onChange={value => update({ sampler: value || null })}
              placeholder="Euler a"
            />
          </div>
          <MetadataField
            label={t('meta.size')} value={meta.size} onChange={value => update({ size: value || null })}
            placeholder="512x512"
          />
          <MetadataField label={t('meta.model')} value={meta.model} onChange={value => update({ model: value || null })} />
        </div>
      </details>
    </>
  );
}
