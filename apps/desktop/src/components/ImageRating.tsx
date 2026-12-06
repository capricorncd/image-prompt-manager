import { Star } from 'lucide-react';
import { t } from '../i18n';
import { ratingKey, stars, toggleRating, useImageRatings } from '../stores/image-ratings';

export function ImageRating({ file }: { file: string }) {
  const value = useImageRatings(s => s.ratings[ratingKey(file)] ?? 0);
  const saveFailed = useImageRatings(s => s.saveFailed);
  return (
    <div>
      <div role="group" aria-label={t('grid.rating')} className="inline-flex items-center">
        {stars.map(n => (
          <button key={n} type="button" aria-pressed={value === n} aria-label={t('grid.stars', { n })}
            title={t(value === n ? 'grid.clearRating' : 'grid.stars', { n })}
            onClick={() => toggleRating(file, n)}
            className="grid size-6 place-items-center rounded text-zinc-500 hover:text-amber-300 focus-visible:outline-emerald-400">
            <Star size={16} className={n <= value ? 'fill-amber-400 text-amber-400' : undefined} />
          </button>
        ))}
      </div>
      {saveFailed && <p role="alert" className="text-xs text-amber-300">{t('grid.ratingSaveFailed')}</p>}
    </div>
  );
}
