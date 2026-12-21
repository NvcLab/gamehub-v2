import { useSyncExternalStore } from 'react';

function subscribeVisibility(onStoreChange: () => void): () => void {
  if (typeof document === 'undefined') {
    return () => {};
  }
  document.addEventListener('visibilitychange', onStoreChange);
  return () => {
    document.removeEventListener('visibilitychange', onStoreChange);
  };
}

function getVisibilitySnapshot(): boolean {
  if (typeof document === 'undefined') {
    return true;
  }
  return document.visibilityState !== 'hidden';
}

function getServerVisibilitySnapshot(): boolean {
  return true;
}

/**
 * Tracks whether the current browser tab is visible (`document.visibilityState !== 'hidden'`).
 */
export function usePageVisibility(): boolean {
  return useSyncExternalStore(
    subscribeVisibility,
    getVisibilitySnapshot,
    getServerVisibilitySnapshot,
  );
}

/**
 * Returns `intervalMs` while the tab is visible and `false` while hidden,
 * pausing TanStack Query polling on background tabs.
 */
export function useVisibilityPollingInterval(intervalMs: number): number | false {
  const isVisible = usePageVisibility();
  return isVisible ? intervalMs : false;
}
