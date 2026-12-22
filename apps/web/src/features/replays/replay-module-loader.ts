import type { ReplayViewProps } from '@gamehub/game-sdk';
import type { ComponentType } from 'react';

export type ResolvedReplayComponent = ComponentType<ReplayViewProps>;

export interface ResolvedReplayModule {
  readonly ReplayView?: ResolvedReplayComponent;
  readonly default?: ResolvedReplayComponent;
}

export type ReplayModuleLoader = (slug: string) => Promise<ResolvedReplayComponent | null>;

const DISCOVERED_REPLAY_MODULES = import.meta.glob<ResolvedReplayModule>(
  '../../../../../games/*/ui/ReplayView.tsx',
);

function normalizeReplayModulePath(slug: string): string | null {
  const cleanSlug = slug.trim();
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(cleanSlug)) {
    return null;
  }
  return `../../../../../games/${cleanSlug}/ui/ReplayView.tsx`;
}

export function hasDiscoveredReplayModule(slug: string): boolean {
  const path = normalizeReplayModulePath(slug);
  if (!path) {
    return false;
  }
  return Object.hasOwn(DISCOVERED_REPLAY_MODULES, path);
}

/**
 * Lazy-loads a self-contained game replay viewer component from `games/<slug>/ui/ReplayView.tsx`.
 * Returns `null` when the game does not provide a ReplayView module.
 */
export async function loadDiscoveredReplayModule(
  slug: string,
): Promise<ResolvedReplayComponent | null> {
  const path = normalizeReplayModulePath(slug);
  if (!path) {
    return null;
  }

  const importer = DISCOVERED_REPLAY_MODULES[path];
  if (!importer) {
    return null;
  }

  const loaded = await importer();
  const component = loaded?.ReplayView ?? loaded?.default;
  if (typeof component !== 'function') {
    return null;
  }

  return component;
}
