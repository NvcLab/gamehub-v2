import { describe, expect, it } from 'vitest';
import { applyMove, chooseAiMove, createInitialSnapshot, replayMoves } from '../engine-bridge';

describe('tic-tac-toe & gomoku engine-bridge', () => {
  it('detects 3x3 horizontal win and stops further moves', () => {
    let state = createInitialSnapshot('classic_3x3');
    for (const idx of [0, 3, 1, 4, 2]) {
      const next = applyMove(state, idx);
      expect(next).not.toBeNull();
      if (next) state = next;
    }
    expect(state.status).toEqual({ kind: 'won', winner: 'X', line: [0, 1, 2] });
    expect(applyMove(state, 8)).toBeNull();
  });

  it('3x3 hard AI always draws against itself', () => {
    let state = createInitialSnapshot('classic_3x3');
    while (state.status.kind === 'in_progress') {
      const mv = chooseAiMove(state, 'hard', 'seed-unbeatable');
      expect(mv).not.toBeNull();
      if (mv === null) break;
      const next = applyMove(state, mv);
      expect(next).not.toBeNull();
      if (next) state = next;
    }
    expect(state.status.kind).toBe('draw');
  });

  it('detects 9x9 four-in-a-row win and blocks opponent threats', () => {
    let state = createInitialSnapshot('medium_9x9');
    expect(state.size).toBe(9);
    expect(state.winLength).toBe(4);
    const sequence = [4 * 9 + 2, 0, 4 * 9 + 3, 1, 4 * 9 + 4];
    for (const idx of sequence) {
      const next = applyMove(state, idx);
      expect(next).not.toBeNull();
      if (next) state = next;
    }
    const blockMove = chooseAiMove(state, 'hard', '9x9-block');
    expect([4 * 9 + 1, 4 * 9 + 5]).toContain(blockMove);
    const winState = replayMoves('medium_9x9', [...sequence, 2, 4 * 9 + 5]);
    expect(winState.status.kind).toBe('won');
    if (winState.status.kind === 'won') {
      expect(winState.status.line).toHaveLength(4);
    }
  });

  it('detects 15x15 gomoku five-in-a-row win and blocks opponent threats', () => {
    let state = createInitialSnapshot('gomoku_15x15');
    // X builds 4 in a row on row 7 (cols 5..8), O plays row 0 (cols 0..2).
    const sequence = [7 * 15 + 5, 0, 7 * 15 + 6, 1, 7 * 15 + 7, 2, 7 * 15 + 8];
    for (const idx of sequence) {
      const next = applyMove(state, idx);
      expect(next).not.toBeNull();
      if (next) state = next;
    }
    const blockMove = chooseAiMove(state, 'hard', 'gomoku-block');
    expect([7 * 15 + 4, 7 * 15 + 9]).toContain(blockMove);

    const replayed = replayMoves('gomoku_15x15', [...sequence, 3, 7 * 15 + 9]);
    expect(replayed.status.kind).toBe('won');
    if (replayed.status.kind === 'won') {
      expect(replayed.status.winner).toBe('X');
      expect(replayed.status.line).toHaveLength(5);
    }
  });
});
