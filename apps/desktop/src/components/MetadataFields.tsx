import { Box, Grid2X2, Mountain, Shapes, UserRound } from 'lucide-react';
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
                const parts = languageParts(value);
                return parts.map(({ tag, text }, index) => (
                  <MetadataField
                    key={key + index}
                    label={[t('timeline.' + key), tag.trim()].filter(Boolean).join(' ')}
                    rows={5}
                    className="h-[148px]"
                    value={text}
                    onChange={next => editTimeline(key, parts.map((part, i) =>
                      part.tag + (index === i ? next : part.text)).join('\n'))}
                  />
                ));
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
