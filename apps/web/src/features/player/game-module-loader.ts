import type { GameComponentProps, GameModule } from '@gamehub/game-sdk';
import type { ComponentType } from 'react';

export type ResolvedGameComponent = ComponentType<GameComponentProps>;
export type ResolvedGameModule = GameModule<ResolvedGameComponent>;
export type GameModuleLoader = (slug: string) => Promise<ResolvedGameModule | null>;

const DISCOVERED_GAME_UI_MODULES = import.meta.glob<ResolvedGameModule>(
  '../../../../../games/*/ui/Game.tsx',
);

function normalizeModulePath(slug: string): string | null {
  const cleanSlug = slug.trim();
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(cleanSlug)) {
    return null;
  }
  return `../../../../../games/${cleanSlug}/ui/Game.tsx`;
}

export function hasDiscoveredGameModule(slug: string): boolean {
  const path = normalizeModulePath(slug);
  if (!path) {
    return false;
  }
  return Object.hasOwn(DISCOVERED_GAME_UI_MODULES, path);
}

/**
 * Lazy-loads a self-contained game UI module from `games/<slug>/ui/Game.tsx`.
 * Returns `null` when the game engine/UI has not been added to the workspace yet.
 */
export async function loadDiscoveredGameModule(slug: string): Promise<ResolvedGameModule | null> {
  const path = normalizeModulePath(slug);
  if (!path) {
    return null;
  }

  const importer = DISCOVERED_GAME_UI_MODULES[path];
  if (!importer) {
    return null;
  }

  const loaded = await importer();
  if (!loaded || typeof loaded.default !== 'function') {
    return null;
  }

  return loaded;
}
