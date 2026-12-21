import type { GameAds, RewardedAdResult } from './types.js';

const DISABLED_RESULT: RewardedAdResult = {
  rewarded: false,
  reason: 'disabled',
};

/**
 * Default no-op rewarded ads adapter used in MVP and whenever ads are turned off.
 */
export function createDisabledAdsAdapter(): GameAds {
  return {
    isRewardedAvailable: () => false,
    showRewarded: async () => ({ ...DISABLED_RESULT }),
  };
}
