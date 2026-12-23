import type { GameComponentProps } from '@gamehub/game-sdk';
import { HintButton, useHintBudget } from '@gamehub/game-sdk/react';
import { BookOpen, RotateCcw, Shuffle, Sparkles, Trophy, Undo2, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createMahjongTranslator } from './i18n.js';
import { getSuitCornerColor, MahjongTileArt } from './MahjongTile.js';
import {
  type BoardTile,
  doFacesMatch,
  findBestHintPair,
  generateSolvableBoard,
  getAvailablePairs,
  getFreeTileIds,
  type HintRecommendation,
  type MahjongModeId,
  normalizeMahjongMode,
  reshuffleRemainingSolvable,
} from './mahjong-engine.js';

function formatClock(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export default function MahjongGame({ sdk }: GameComponentProps) {
  const mode: MahjongModeId = normalizeMahjongMode(sdk.modeId);
  const t = useMemo(() => createMahjongTranslator(sdk.env.locale), [sdk.env.locale]);

  const [seedNonce, setSeedNonce] = useState(0);
  const [tiles, setTiles] = useState<BoardTile[]>(() =>
    generateSolvableBoard(mode, `${mode}-init-0`),
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [history, setHistory] = useState<readonly [string, string, number][]>([]);
  const [score, setScore] = useState(0);
  const [combo, setCombo] = useState(1);
  const [shufflesUsed, setShufflesUsed] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [phase, setPhase] = useState<'playing' | 'won'>('playing');
  const [showRules, setShowRules] = useState(false);
  const [hintInfo, setHintInfo] = useState<HintRecommendation | null>(null);
  const [mismatchIds, setMismatchIds] = useState<readonly [string, string] | null>(null);

  const hintBudget = useHintBudget(sdk, { free: 2, rewarded: 3, placement: 'mahjong_hint' });
  const [paused, setPaused] = useState(false);
  const runIdRef = useRef<string | null>(null);
  const runGenRef = useRef<number>(0);
  const seedRef = useRef<string>(`${mode}-init-0`);
  const lastMatchAtRef = useRef<number>(0);
  const startTimeRef = useRef<number>(Date.now());
  const pausedAtRef = useRef<number | null>(null);
  const submittedRef = useRef(false);

  const startFreshDeal = useCallback(
    (nextMode: MahjongModeId, nonce: number) => {
      runGenRef.current += 1;
      const gen = runGenRef.current;
      const localSeed = sdk.env.challenge?.seed ?? `${nextMode}-${Date.now()}-${nonce}`;
      seedRef.current = localSeed;
      setTiles(generateSolvableBoard(nextMode, localSeed));
      setSelectedId(null);
      setHistory([]);
      setScore(0);
      setCombo(1);
      setShufflesUsed(0);
      setElapsedSec(0);
      setPhase('playing');
      setHintInfo(null);
      setMismatchIds(null);
      lastMatchAtRef.current = 0;
      startTimeRef.current = Date.now();
      pausedAtRef.current = null;
      submittedRef.current = false;
      hintBudget.reset();

      void sdk.runs
        .start(nextMode)
        .then((res) => {
          if (runGenRef.current !== gen) return;
          runIdRef.current = res.runToken;
          if (res.seed && res.seed !== localSeed) {
            seedRef.current = res.seed;
            setTiles(generateSolvableBoard(nextMode, res.seed));
          }
        })
        .catch(() => {
          if (runGenRef.current !== gen) return;
          runIdRef.current = null;
        });
    },
    [hintBudget.reset, sdk],
  );

  useEffect(() => {
    startFreshDeal(mode, seedNonce);
  }, [mode, seedNonce, startFreshDeal]);

  useEffect(() => {
    const unsubPause = sdk.hud.onPauseChange((nextPaused) => {
      setPaused(nextPaused);
      if (nextPaused) {
        pausedAtRef.current = Date.now();
      } else if (pausedAtRef.current !== null) {
        startTimeRef.current += Date.now() - pausedAtRef.current;
        pausedAtRef.current = null;
      }
    });
    const unsubRestart = sdk.hud.onRestart(() => {
      setSeedNonce((n) => n + 1);
    });
    return () => {
      unsubPause();
      unsubRestart();
    };
  }, [sdk.hud]);

  useEffect(() => {
    if (phase !== 'playing' || paused) return;
    const id = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - startTimeRef.current) / 1000));
    }, 1000);
    return () => window.clearInterval(id);
  }, [paused, phase]);

  const activeTiles = useMemo(() => tiles.filter((tile) => !tile.removed), [tiles]);
  const freeIds = useMemo(() => getFreeTileIds(tiles), [tiles]);
  const availablePairs = useMemo(() => getAvailablePairs(tiles), [tiles]);

  useEffect(() => {
    sdk.hud.setScore(score);
    sdk.hud.setMetrics([
      { label: t('hud.tiles'), value: `${activeTiles.length}/${tiles.length}` },
      { label: t('hud.pairs'), value: availablePairs.length },
      { label: t('hud.combo'), value: `${combo}×` },
      { label: t('hud.time'), value: formatClock(elapsedSec) },
    ]);
  }, [
    activeTiles.length,
    availablePairs.length,
    combo,
    elapsedSec,
    score,
    sdk.hud,
    t,
    tiles.length,
  ]);

  const bounds = useMemo(() => {
    let minX = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const tile of tiles) {
      if (tile.x < minX) minX = tile.x;
      if (tile.x + 2 > maxX) maxX = tile.x + 2;
      if (tile.y < minY) minY = tile.y;
      if (tile.y + 2 > maxY) maxY = tile.y + 2;
    }
    if (!Number.isFinite(minX)) {
      return { minX: 0, minY: 0, widthUnits: 12, heightUnits: 10 };
    }
    return {
      minX,
      minY,
      widthUnits: Math.max(4, maxX - minX),
      heightUnits: Math.max(4, maxY - minY),
    };
  }, [tiles]);

  const handleVictory = useCallback(
    (finalScore: number, totalElapsedSec: number) => {
      if (submittedRef.current) return;
      submittedRef.current = true;
      setPhase('won');
      sdk.audio.playCue?.('win');
      sdk.haptics.vibrate('success');

      const speedBonus = Math.max(0, 600 - totalElapsedSec) * 4;
      const totalScore = Math.min(50000, finalScore + speedBonus);
      setScore(totalScore);

      const finishRun = async () => {
        try {
          if (runIdRef.current) {
            const result = await sdk.runs.finish({
              runToken: runIdRef.current,
              modeId: mode,
              score: totalScore,
              durationMs: Math.max(1000, totalElapsedSec * 1000),
              metadata: {
                tiles_cleared: tiles.length,
                shuffles_used: shufflesUsed,
                mode,
              },
            });
            if (result) {
              sdk.hud.showSummary({
                score: totalScore,
                formattedScore: totalScore.toLocaleString(),
                isNewBest: result.isNewBest,
                outcome: 'win',
                rank: result.rank,
                totalPlayers: result.totalPlayers,
                xpGained: result.xpGained,
                unlockedAchievements: result.unlockedAchievements,
                runId: result.runId,
                metrics: [
                  { label: t('hud.time'), value: formatClock(totalElapsedSec) },
                  { label: t('hud.shuffles'), value: shufflesUsed },
                ],
              });
              return;
            }
          }
        } catch {
          // fall through to local summary
        }
        sdk.hud.showSummary({
          score: totalScore,
          formattedScore: totalScore.toLocaleString(),
          isNewBest: false,
          outcome: 'win',
          metrics: [
            { label: t('hud.time'), value: formatClock(totalElapsedSec) },
            { label: t('hud.shuffles'), value: shufflesUsed },
          ],
        });
      };
      void finishRun();
    },
    [mode, sdk, shufflesUsed, t, tiles.length],
  );

  const handleTileClick = useCallback(
    (tile: BoardTile) => {
      if (phase !== 'playing' || paused || tile.removed) return;
      if (!freeIds.has(tile.id)) {
        sdk.audio.playCue?.('error');
        sdk.haptics.vibrate('error');
        sdk.hud.toast(t('status.blockedToast'), 'warning');
        return;
      }

      if (selectedId === tile.id) {
        setSelectedId(null);
        return;
      }

      if (!selectedId) {
        setSelectedId(tile.id);
        sdk.audio.playCue?.('click');
        sdk.haptics.vibrate('tap');
        return;
      }

      const first = tiles.find((item) => item.id === selectedId);
      if (!first || first.removed) {
        setSelectedId(tile.id);
        return;
      }

      if (doFacesMatch(first.face, tile.face)) {
        const now = Date.now();
        const nextCombo = now - lastMatchAtRef.current <= 6000 ? Math.min(5, combo + 1) : 1;
        lastMatchAtRef.current = now;
        const points = 100 * nextCombo;
        const nextScore = score + points;

        const nextTiles = tiles.map((item) =>
          item.id === first.id || item.id === tile.id ? { ...item, removed: true } : item,
        );

        setTiles(nextTiles);
        setSelectedId(null);
        setHintInfo(null);
        setCombo(nextCombo);
        setScore(nextScore);
        setHistory((prev) => [...prev, [first.id, tile.id, points]]);
        sdk.audio.playCue?.('score');
        sdk.haptics.vibrate('tap');

        if (nextCombo >= 2) {
          sdk.hud.toast(t('status.comboToast', { multiplier: nextCombo, points }), 'success');
        }

        const remaining = nextTiles.filter((item) => !item.removed).length;
        if (remaining === 0) {
          const totalSec = Math.max(1, Math.floor((Date.now() - startTimeRef.current) / 1000));
          handleVictory(nextScore, totalSec);
        }
      } else {
        setMismatchIds([first.id, tile.id]);
        setSelectedId(null);
        setCombo(1);
        sdk.audio.playCue?.('error');
        sdk.haptics.vibrate('error');
        sdk.hud.toast(t('status.mismatchToast'), 'warning');
        window.setTimeout(() => setMismatchIds(null), 420);
      }
    },
    [combo, freeIds, handleVictory, paused, phase, score, sdk, selectedId, t, tiles],
  );

  const handleUndo = useCallback(() => {
    if (phase !== 'playing' || paused || history.length === 0) return;
    const last = history[history.length - 1];
    if (!last) return;
    const [idA, idB, points] = last;
    setTiles((prev) =>
      prev.map((tile) => (tile.id === idA || tile.id === idB ? { ...tile, removed: false } : tile)),
    );
    setScore((prev) => Math.max(0, prev - points));
    setHistory((prev) => prev.slice(0, -1));
    setSelectedId(null);
    setHintInfo(null);
    setCombo(1);
    sdk.audio.playCue?.('click');
    sdk.hud.toast(t('status.undoToast'), 'info');
  }, [history, paused, phase, sdk, t]);

  const handleShuffle = useCallback(() => {
    if (phase !== 'playing' || paused || activeTiles.length < 2) return;
    const nextCount = shufflesUsed + 1;
    setTiles((prev) => reshuffleRemainingSolvable(prev, `${seedRef.current}:s${nextCount}`));
    setShufflesUsed(nextCount);
    setSelectedId(null);
    setHintInfo(null);
    setCombo(1);
    sdk.audio.playCue?.('click');
    sdk.hud.toast(t('status.shuffledToast'), 'info');
  }, [activeTiles.length, paused, phase, sdk, shufflesUsed, t]);

  const handleApplyHint = useCallback((): boolean => {
    if (phase !== 'playing' || paused) return false;
    const best = findBestHintPair(tiles);
    if (!best) {
      sdk.hud.toast(t('hint.noneAvailable'), 'warning');
      return false;
    }
    setHintInfo(best);
    setSelectedId(best.tileAId);
    sdk.audio.playCue?.('score');
    return true;
  }, [paused, phase, sdk, t, tiles]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || paused) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.code === 'Escape') {
        setSelectedId(null);
        setShowRules(false);
      } else if (e.code === 'KeyZ') {
        handleUndo();
      } else if (e.code === 'KeyR') {
        setSeedNonce((n) => n + 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleUndo, paused]);

  const hintBannerText = useMemo(() => {
    if (!hintInfo) return null;
    if (hintInfo.reason === 'unblocks') {
      return t('hint.unblocks', { count: hintInfo.unblockedCount });
    }
    if (hintInfo.reason === 'upperLayer') {
      return t('hint.upperLayer', { layer: hintInfo.maxZ + 1 });
    }
    return t('hint.edgePair');
  }, [hintInfo, t]);

  const tileWidthPct = (2 / bounds.widthUnits) * 100;
  const tileHeightPct = (2 / bounds.heightUnits) * 100;
  const aspectRatio = `${bounds.widthUnits * 0.82} / ${bounds.heightUnits}`;

  return (
    <div className="mx-auto flex min-h-full w-full max-w-5xl flex-col gap-3 px-2 py-3 sm:px-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border/70 bg-card/90 px-3 py-2 shadow-sm">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={history.length === 0 || phase !== 'playing'}
            onClick={handleUndo}
            className="inline-flex items-center gap-1.5 rounded-xl border border-border/70 bg-background px-3 py-1.5 text-xs font-semibold text-foreground transition hover:bg-muted disabled:opacity-40"
          >
            <Undo2 className="size-3.5" aria-hidden="true" />
            <span>{t('actions.undo')}</span>
          </button>

          <button
            type="button"
            disabled={phase !== 'playing' || activeTiles.length < 2}
            onClick={handleShuffle}
            className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-1.5 text-xs font-semibold text-amber-700 transition hover:bg-amber-500/20 disabled:opacity-40 dark:text-amber-300"
          >
            <Shuffle className="size-3.5" aria-hidden="true" />
            <span>{t('actions.shuffle')}</span>
          </button>

          <HintButton
            budget={hintBudget}
            locale={sdk.env.locale}
            onHint={handleApplyHint}
            canApply={() => phase === 'playing' && availablePairs.length > 0}
            disabled={phase !== 'playing' || availablePairs.length === 0}
            label={t('actions.hint')}
          />
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowRules(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-border/70 bg-background px-3 py-1.5 text-xs font-semibold text-foreground transition hover:bg-muted"
          >
            <BookOpen className="size-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">{t('actions.rules')}</span>
          </button>
          <button
            type="button"
            onClick={() => setSeedNonce((n) => n + 1)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-border/70 bg-background px-3 py-1.5 text-xs font-semibold text-foreground transition hover:bg-muted"
          >
            <RotateCcw className="size-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">{t('actions.restart')}</span>
          </button>
        </div>
      </div>

      {/* Hint banner */}
      {hintBannerText ? (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-500/12 px-3 py-2 text-xs font-semibold text-amber-800 dark:text-amber-200">
          <span className="flex items-center gap-1.5">
            <Sparkles className="size-3.5 shrink-0" aria-hidden="true" />
            {hintBannerText}
          </span>
          <button
            type="button"
            onClick={() => setHintInfo(null)}
            aria-label={t('actions.close')}
            className="rounded-md p-0.5 hover:bg-amber-500/20"
          >
            <X className="size-3.5" aria-hidden="true" />
          </button>
        </div>
      ) : null}

      {/* No moves banner */}
      {phase === 'playing' && activeTiles.length > 0 && availablePairs.length === 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs">
          <div>
            <p className="font-bold text-rose-700 dark:text-rose-300">{t('status.noMovesTitle')}</p>
            <p className="text-muted-foreground">{t('status.noMovesBody')}</p>
          </div>
          <button
            type="button"
            onClick={handleShuffle}
            className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-bold text-white shadow-sm hover:bg-amber-500"
          >
            <Shuffle className="size-3.5" aria-hidden="true" />
            <span>{t('actions.shuffle')}</span>
          </button>
        </div>
      ) : null}

      {/* Victory Banner */}
      {phase === 'won' ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-500/35 bg-emerald-500/12 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <Trophy className="size-5 text-amber-500" aria-hidden="true" />
            <div>
              <p className="text-sm font-bold text-foreground">{t('status.clearedTitle')}</p>
              <p className="text-xs text-muted-foreground">
                {t('status.clearedBody', {
                  time: formatClock(elapsedSec),
                  score: score.toLocaleString(),
                })}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSeedNonce((n) => n + 1)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-500"
          >
            <RotateCcw className="size-3.5" aria-hidden="true" />
            <span>{t('actions.playAgain')}</span>
          </button>
        </div>
      ) : null}

      {/* 3D Layered Mahjong Board */}
      <div className="flex flex-1 items-center justify-center rounded-3xl border border-emerald-900/25 bg-gradient-to-br from-emerald-950 via-teal-950 to-slate-950 p-3 shadow-inner sm:p-6">
        <div className="relative w-full max-w-[780px]" style={{ aspectRatio }}>
          {tiles.map((tile) => {
            if (tile.removed) return null;
            const isFree = freeIds.has(tile.id);
            const isSelected = selectedId === tile.id;
            const isHinted =
              hintInfo !== null && (hintInfo.tileAId === tile.id || hintInfo.tileBId === tile.id);
            const isMismatch =
              mismatchIds !== null && (mismatchIds[0] === tile.id || mismatchIds[1] === tile.id);

            const leftPct = ((tile.x - bounds.minX) / bounds.widthUnits) * 100;
            const topPct = ((tile.y - bounds.minY) / bounds.heightUnits) * 100;
            const zOffsetPx = tile.z * 5;
            const zIndex = tile.z * 100 + tile.y * 5 + tile.x;

            return (
              <button
                key={tile.id}
                type="button"
                onClick={() => handleTileClick(tile)}
                aria-label={`${tile.face.cornerLabel}`}
                style={{
                  left: `${leftPct}%`,
                  top: `${topPct}%`,
                  width: `${tileWidthPct}%`,
                  height: `${tileHeightPct}%`,
                  zIndex: isSelected ? zIndex + 50 : zIndex,
                  transform: `translate(${-zOffsetPx}px, ${-zOffsetPx}px)${isSelected ? ' translateY(-4px) scale(1.04)' : ''}`,
                }}
                className={`group absolute rounded-[8px] border transition-all duration-150 select-none ${
                  isSelected
                    ? 'border-amber-400 bg-amber-50 ring-2 ring-amber-400 shadow-[0_6px_0_#b45309,0_10px_18px_rgba(0,0,0,0.45)]'
                    : isHinted
                      ? 'border-emerald-400 bg-emerald-50 ring-2 ring-emerald-400 animate-pulse shadow-[0_5px_0_#047857,0_8px_16px_rgba(16,185,129,0.45)]'
                      : isMismatch
                        ? 'border-rose-500 bg-rose-50 ring-2 ring-rose-500 shadow-[0_4px_0_#be123c]'
                        : isFree
                          ? 'border-amber-200/90 bg-gradient-to-b from-[#fffdf7] to-[#f3ebd8] shadow-[0_4px_0_#c7b897,0_6px_12px_rgba(0,0,0,0.35)] hover:brightness-105 cursor-pointer'
                          : 'border-stone-400/70 bg-gradient-to-b from-[#d9d2c2] to-[#c4bba8] opacity-80 shadow-[0_4px_0_#8f8572,0_5px_10px_rgba(0,0,0,0.3)] cursor-not-allowed'
                }`}
              >
                <span
                  className={`pointer-events-none absolute left-1 top-0.5 text-[9px] font-black leading-none sm:text-[11px] ${getSuitCornerColor(tile.face.suit)}`}
                >
                  {tile.face.cornerLabel}
                </span>
                <div className="h-full w-full p-1 pt-2 sm:p-1.5 sm:pt-2.5">
                  <MahjongTileArt face={tile.face} />
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Rules Modal */}
      {showRules ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t('rules.title')}
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowRules(false);
          }}
          onKeyDown={(e) => {
            if (e.code === 'Escape') setShowRules(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-md space-y-3 rounded-2xl border border-border bg-card p-5 shadow-xl">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-foreground">{t('rules.title')}</h2>
              <button
                type="button"
                onClick={() => setShowRules(false)}
                aria-label={t('actions.close')}
                className="rounded-lg p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            </div>
            <ul className="space-y-2 text-xs leading-relaxed text-muted-foreground">
              <li>• {t('rules.goal')}</li>
              <li>• {t('rules.freeRule')}</li>
              <li>• {t('rules.specialRule')}</li>
              <li>• {t('rules.comboRule')}</li>
              <li>• {t('rules.shortcuts')}</li>
            </ul>
          </div>
        </div>
      ) : null}
    </div>
  );
}
