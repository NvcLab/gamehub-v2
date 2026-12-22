import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type CatalogSortOption = 'featured' | 'playable' | 'recent' | 'az';
export type CatalogViewMode = 'grid' | 'list';

export interface RecentGameEntry {
  readonly slug: string;
  readonly lastPlayedAt: number;
  readonly lastMode?: string;
}

export interface LibraryState {
  readonly favorites: readonly string[];
  readonly recent: readonly RecentGameEntry[];
  readonly viewMode: CatalogViewMode;
  readonly sortBy: CatalogSortOption;
  toggleFavorite: (slug: string) => void;
  recordRecentGame: (slug: string, modeId?: string, nowMs?: number) => void;
  clearRecent: () => void;
  setViewMode: (viewMode: CatalogViewMode) => void;
  setSortBy: (sortBy: CatalogSortOption) => void;
  resetLibraryState: () => void;
}

const MAX_RECENT_GAMES = 12;

export const DEFAULT_LIBRARY_STATE = {
  favorites: [] as readonly string[],
  recent: [] as readonly RecentGameEntry[],
  viewMode: 'grid' as CatalogViewMode,
  sortBy: 'featured' as CatalogSortOption,
};

export const useLibraryStore = create<LibraryState>()(
  persist(
    (set) => ({
      ...DEFAULT_LIBRARY_STATE,

      toggleFavorite: (slug) =>
        set((state) => {
          const exists = state.favorites.includes(slug);
          return {
            favorites: exists
              ? state.favorites.filter((item) => item !== slug)
              : [slug, ...state.favorites],
          };
        }),

      recordRecentGame: (slug, modeId, nowMs) =>
        set((state) => {
          const timestamp = nowMs ?? Date.now();
          const filtered = state.recent.filter((entry) => entry.slug !== slug);
          const nextEntry: RecentGameEntry = modeId
            ? { slug, lastPlayedAt: timestamp, lastMode: modeId }
            : { slug, lastPlayedAt: timestamp };
          return {
            recent: [nextEntry, ...filtered].slice(0, MAX_RECENT_GAMES),
          };
        }),

      clearRecent: () => set({ recent: [] }),

      setViewMode: (viewMode) => set({ viewMode }),

      setSortBy: (sortBy) => set({ sortBy }),

      resetLibraryState: () => set({ ...DEFAULT_LIBRARY_STATE }),
    }),
    {
      name: 'gamehub-library',
      partialize: (state) => ({
        favorites: state.favorites,
        recent: state.recent,
        viewMode: state.viewMode,
        sortBy: state.sortBy,
      }),
    },
  ),
);
