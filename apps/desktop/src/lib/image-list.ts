import { useMemo } from 'react';
import { create } from 'zustand';
import { useAppStore } from '../stores/app-store';
import { ratingKey, useImageRatings } from '../stores/image-ratings';

export type ImageSort = 'nameAsc' | 'nameDesc' | 'ratingDesc' | 'ratingAsc';
const nameOrder = new Intl.Collator();
export const useListFilters = create<{ query: string; rating: number | null; sort: ImageSort }>(() => ({
  query: '', rating: null, sort: 'nameAsc',
}));

export function useVisibleImages() {
  const paths = useAppStore(s => s.imagePaths);
  const ratings = useImageRatings(s => s.ratings);
  const { query, rating, sort } = useListFilters();
  const entries = useMemo(() => paths.map(path => ({
    path,
    name: path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1),
    score: ratings[ratingKey(path)] ?? 0,
  })), [paths, ratings]);
  return useMemo(() => {
    const needle = query.trim().toLowerCase();
    const visible = entries.filter(entry => (!needle || entry.name.toLowerCase().includes(needle)) &&
      (rating === null || entry.score === rating));
    visible.sort((a, b) => {
      if (sort === 'ratingDesc' || sort === 'ratingAsc') {
        const diff = sort === 'ratingDesc' ? b.score - a.score : a.score - b.score;
        if (diff) return diff;
      }
      return sort === 'nameDesc' ? nameOrder.compare(b.name, a.name) : nameOrder.compare(a.name, b.name);
    });
    return visible.map(entry => entry.path);
  }, [entries, query, rating, sort]);
}
