import {
  DANGER_LIMIT_SEC,
  DANGER_Y,
  DROP_Y,
  FLOOR_Y,
  type FruitBody,
  type FruitSpec,
  getFruitSpec,
  type HintOverlay,
  JAR_HEIGHT,
  JAR_WIDTH,
  type Particle,
  type ScorePopup,
  WALL_PADDING,
} from './fruits';

export interface RenderState {
  readonly fruits: readonly FruitBody[];
  readonly particles: readonly Particle[];
  readonly popups: readonly ScorePopup[];
  readonly aimX: number;
  readonly currentTier: number;
  readonly canDrop: boolean;
  readonly dangerTimer: number;
  readonly hintOverlay: HintOverlay | null;
  readonly shakeOffsetX: number;
  readonly shakeOffsetY: number;
  readonly isDark: boolean;
  readonly nowSec: number;
  readonly isGameOver: boolean;
}

export function drawFruit(
  ctx: CanvasRenderingContext2D,
  spec: FruitSpec,
  x: number,
  y: number,
  angle: number,
  scale = 1,
): void {
  const r = spec.radius * scale;
  if (r <= 1) return;

  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);

  // Subtle drop shadow
  ctx.beginPath();
  ctx.arc(0, 2, r, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.14)';
  ctx.fill();

  // Main glossy body gradient
  const grad = ctx.createRadialGradient(-r * 0.3, -r * 0.32, r * 0.1, 0, 0, r);
  grad.addColorStop(0, spec.fillLight);
  grad.addColorStop(0.55, spec.fill);
  grad.addColorStop(1, spec.stroke);

  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.lineWidth = Math.max(1.5, r * 0.055);
  ctx.strokeStyle = spec.stroke;
  ctx.stroke();

  // Fruit-specific surface details clipped inside circle
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, r - 1, 0, Math.PI * 2);
  ctx.clip();

  if (spec.accent === 'stripes') {
    // Watermelon dark stripes
    ctx.strokeStyle = 'rgba(20, 83, 45, 0.52)';
    ctx.lineWidth = r * 0.13;
    for (let i = -2; i <= 2; i += 1) {
      ctx.beginPath();
      ctx.moveTo(i * r * 0.36, -r);
      ctx.quadraticCurveTo(i * r * 0.48, 0, i * r * 0.36, r);
      ctx.stroke();
    }
  } else if (spec.accent === 'crosshatch') {
    // Pineapple golden diamond pattern
    ctx.strokeStyle = 'rgba(161, 98, 7, 0.28)';
    ctx.lineWidth = Math.max(1.2, r * 0.035);
    const step = r * 0.34;
    for (let d = -r * 2; d <= r * 2; d += step) {
      ctx.beginPath();
      ctx.moveTo(d, -r);
      ctx.lineTo(d + r * 1.4, r);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(d, -r);
      ctx.lineTo(d - r * 1.4, r);
      ctx.stroke();
    }
  } else if (spec.accent === 'netting') {
    // Melon delicate netting
    ctx.strokeStyle = 'rgba(240, 253, 244, 0.38)';
    ctx.lineWidth = 1.5;
    for (let i = -2; i <= 2; i += 1) {
      ctx.beginPath();
      ctx.arc(i * r * 0.42, 0, r * 0.85, -Math.PI * 0.45, Math.PI * 0.45);
      ctx.stroke();
    }
  } else if (spec.accent === 'seeds') {
    // Strawberry seeds
    ctx.fillStyle = 'rgba(254, 240, 138, 0.78)';
    const spots: readonly [number, number][] = [
      [-0.45, -0.25],
      [0.45, -0.22],
      [-0.52, 0.25],
      [0.5, 0.28],
      [0, -0.58],
      [-0.25, 0.56],
      [0.25, 0.56],
    ];
    for (const [sx, sy] of spots) {
      ctx.beginPath();
      ctx.ellipse(sx * r, sy * r, r * 0.06, r * 0.09, 0.2, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (spec.accent === 'crease') {
    // Peach soft cleft
    ctx.strokeStyle = 'rgba(190, 18, 60, 0.24)';
    ctx.lineWidth = r * 0.05;
    ctx.beginPath();
    ctx.moveTo(0, -r);
    ctx.quadraticCurveTo(r * 0.12, -r * 0.45, 0, -r * 0.12);
    ctx.stroke();
  }

  // Glossy specular highlight
  ctx.beginPath();
  ctx.ellipse(-r * 0.34, -r * 0.36, r * 0.28, r * 0.15, -0.6, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
  ctx.fill();

  ctx.restore();

  // Top stem or leafy crown
  if (spec.stemColor) {
    ctx.strokeStyle = spec.stemColor;
    ctx.lineWidth = Math.max(2, r * 0.08);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.86);
    ctx.quadraticCurveTo(r * 0.08, -r * 1.12, r * 0.16, -r * 1.16);
    ctx.stroke();
  }
  if (spec.leafColor) {
    ctx.fillStyle = spec.leafColor;
    if (spec.accent === 'crosshatch') {
      // Pineapple leafy tuft
      for (const tilt of [-0.45, 0, 0.45]) {
        ctx.save();
        ctx.translate(0, -r * 0.88);
        ctx.rotate(tilt);
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(-r * 0.11, -r * 0.28);
        ctx.lineTo(r * 0.11, -r * 0.28);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    } else {
      ctx.beginPath();
      ctx.ellipse(r * 0.18, -r * 0.96, r * 0.2, r * 0.1, -0.35, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Cute expressive face
  const eyeOffsetX = r * 0.26;
  const eyeY = -r * 0.04;
  const eyeR = Math.max(1.8, r * 0.095);

  // Rosy cheeks
  ctx.fillStyle = spec.cheek;
  ctx.globalAlpha = 0.6;
  ctx.beginPath();
  ctx.ellipse(-eyeOffsetX * 1.35, eyeY + r * 0.17, r * 0.13, r * 0.08, 0, 0, Math.PI * 2);
  ctx.ellipse(eyeOffsetX * 1.35, eyeY + r * 0.17, r * 0.13, r * 0.08, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;

  // Eyes
  ctx.fillStyle = '#1e1b4b';
  ctx.strokeStyle = '#1e1b4b';
  ctx.lineWidth = Math.max(1.5, r * 0.055);
  ctx.lineCap = 'round';

  if (spec.faceStyle === 'bliss') {
    // Curved happy closed eyes ^ ^
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(side * eyeOffsetX, eyeY + eyeR * 0.3, eyeR * 1.05, Math.PI * 1.15, Math.PI * 1.85);
      ctx.stroke();
    }
  } else {
    // Left eye
    ctx.beginPath();
    ctx.arc(-eyeOffsetX, eyeY, eyeR, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(-eyeOffsetX - eyeR * 0.28, eyeY - eyeR * 0.28, eyeR * 0.34, 0, Math.PI * 2);
    ctx.fill();

    // Right eye (wink or open)
    if (spec.faceStyle === 'wink') {
      ctx.beginPath();
      ctx.arc(eyeOffsetX, eyeY + eyeR * 0.2, eyeR * 0.95, Math.PI * 1.15, Math.PI * 1.85);
      ctx.stroke();
    } else {
      ctx.fillStyle = '#1e1b4b';
      ctx.beginPath();
      ctx.arc(eyeOffsetX, eyeY, eyeR, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(eyeOffsetX - eyeR * 0.28, eyeY - eyeR * 0.28, eyeR * 0.34, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Mouth
  const mouthY = eyeY + r * 0.16;
  ctx.strokeStyle = '#1e1b4b';
  ctx.lineWidth = Math.max(1.4, r * 0.052);
  if (spec.faceStyle === 'surprised') {
    ctx.fillStyle = '#991b1b';
    ctx.beginPath();
    ctx.ellipse(0, mouthY + r * 0.03, r * 0.11, r * 0.13, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else if (spec.faceStyle === 'happy' || spec.faceStyle === 'proud') {
    ctx.beginPath();
    ctx.arc(0, mouthY - r * 0.02, r * 0.15, 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.arc(0, mouthY - r * 0.04, r * 0.12, 0.2 * Math.PI, 0.8 * Math.PI);
    ctx.stroke();
  }

  ctx.restore();
}

export function renderJarScene(ctx: CanvasRenderingContext2D, state: RenderState): void {
  ctx.clearRect(0, 0, JAR_WIDTH, JAR_HEIGHT);

  ctx.save();
  ctx.translate(state.shakeOffsetX, state.shakeOffsetY);

  // Soft background inside jar
  const bgGrad = ctx.createLinearGradient(0, 0, 0, JAR_HEIGHT);
  if (state.isDark) {
    bgGrad.addColorStop(0, 'rgba(30, 41, 59, 0.55)');
    bgGrad.addColorStop(1, 'rgba(15, 23, 42, 0.88)');
  } else {
    bgGrad.addColorStop(0, 'rgba(255, 251, 235, 0.72)');
    bgGrad.addColorStop(1, 'rgba(254, 243, 199, 0.92)');
  }

  // Jar interior fill
  ctx.fillStyle = bgGrad;
  ctx.beginPath();
  ctx.roundRect(
    WALL_PADDING,
    DANGER_Y - 12,
    JAR_WIDTH - WALL_PADDING * 2,
    FLOOR_Y - (DANGER_Y - 12),
    [6, 6, 22, 22],
  );
  ctx.fill();

  // Danger line
  const dangerRatio = Math.min(1, state.dangerTimer / DANGER_LIMIT_SEC);
  const dangerPulse = dangerRatio > 0 ? 0.55 + 0.45 * Math.sin(state.nowSec * 12) : 0.35;
  ctx.save();
  ctx.setLineDash([7, 6]);
  ctx.lineWidth = dangerRatio > 0 ? 2.5 : 1.5;
  ctx.strokeStyle =
    dangerRatio > 0
      ? `rgba(239, 68, 68, ${dangerPulse.toFixed(2)})`
      : state.isDark
        ? 'rgba(248, 113, 113, 0.35)'
        : 'rgba(220, 38, 38, 0.32)';
  ctx.beginPath();
  ctx.moveTo(WALL_PADDING + 6, DANGER_Y);
  ctx.lineTo(JAR_WIDTH - WALL_PADDING - 6, DANGER_Y);
  ctx.stroke();
  ctx.restore();

  // Danger countdown progress bar at top of jar when active
  if (dangerRatio > 0.05) {
    const barW = (JAR_WIDTH - WALL_PADDING * 2 - 24) * dangerRatio;
    ctx.fillStyle = 'rgba(239, 68, 68, 0.85)';
    ctx.beginPath();
    ctx.roundRect(WALL_PADDING + 12, DANGER_Y - 7, barW, 4, 2);
    ctx.fill();
  }

  // Aim guide vertical dashed line + preview fruit
  if (!state.isGameOver) {
    const currentSpec = getFruitSpec(state.currentTier);
    ctx.save();
    ctx.setLineDash([5, 5]);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = state.isDark ? 'rgba(251, 191, 36, 0.4)' : 'rgba(217, 119, 6, 0.38)';
    ctx.beginPath();
    ctx.moveTo(state.aimX, DROP_Y + currentSpec.radius + 2);
    ctx.lineTo(state.aimX, FLOOR_Y - 4);
    ctx.stroke();
    ctx.restore();

    // Dropper cloud/marker at top
    ctx.save();
    ctx.fillStyle = state.isDark ? 'rgba(251, 191, 36, 0.25)' : 'rgba(245, 158, 11, 0.22)';
    ctx.beginPath();
    ctx.arc(state.aimX, DROP_Y, currentSpec.radius + 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    if (state.canDrop) {
      drawFruit(ctx, currentSpec, state.aimX, DROP_Y, 0, 1);
    }
  }

  // Draw all active fruits
  for (const fruit of state.fruits) {
    const spec = getFruitSpec(fruit.tier);
    const popScale = fruit.spawnPop > 0 ? 1 + Math.sin(fruit.spawnPop * Math.PI) * 0.16 : 1;
    drawFruit(ctx, spec, fruit.x, fruit.y, fruit.angle, popScale);
  }

  // Pulsing neon hint target ring
  if (state.hintOverlay && state.hintOverlay.ttl > 0) {
    const pulse = 0.5 + 0.5 * Math.sin(state.nowSec * 9);
    const alpha = Math.min(1, state.hintOverlay.ttl / 0.8);
    ctx.save();

    if (state.hintOverlay.targetFruitId !== null) {
      const targetFruit = state.fruits.find((f) => f.id === state.hintOverlay?.targetFruitId);
      if (targetFruit) {
        ctx.strokeStyle = `rgba(34, 211, 238, ${(0.55 + 0.45 * pulse) * alpha})`;
        ctx.lineWidth = 3.5;
        ctx.shadowColor = '#22d3ee';
        ctx.shadowBlur = 14;
        ctx.beginPath();
        ctx.arc(targetFruit.x, targetFruit.y, targetFruit.radius + 5 + pulse * 5, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    // Highlighted drop column beacon
    if (state.hintOverlay.kind !== 'shake') {
      ctx.strokeStyle = `rgba(34, 211, 238, ${(0.5 + 0.4 * pulse) * alpha})`;
      ctx.lineWidth = 2.5;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(state.hintOverlay.targetX, DROP_Y);
      ctx.lineTo(state.hintOverlay.targetX, FLOOR_Y - 8);
      ctx.stroke();
    }

    ctx.restore();
  }

  // Merge particles
  for (const p of state.particles) {
    ctx.save();
    ctx.globalAlpha = Math.max(0, p.alpha);
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Floating +score popups
  for (const popup of state.popups) {
    const progress = 1 - popup.life / popup.maxLife;
    ctx.save();
    ctx.globalAlpha = Math.max(0, 1 - progress * progress);
    ctx.font = `800 ${Math.round(16 * popup.scale)}px ui-sans-serif, system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = state.isDark ? 'rgba(15, 23, 42, 0.9)' : 'rgba(255, 255, 255, 0.95)';
    ctx.strokeText(popup.text, popup.x, popup.y);
    ctx.fillStyle = popup.color;
    ctx.fillText(popup.text, popup.x, popup.y);
    ctx.restore();
  }

  // Glass & wood jar walls (drawn on top for crisp framing)
  ctx.save();
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = state.isDark ? 'rgba(251, 191, 36, 0.55)' : 'rgba(180, 83, 9, 0.55)';
  ctx.beginPath();
  ctx.moveTo(WALL_PADDING, DANGER_Y - 16);
  ctx.lineTo(WALL_PADDING, FLOOR_Y - 18);
  ctx.quadraticCurveTo(WALL_PADDING, FLOOR_Y, WALL_PADDING + 18, FLOOR_Y);
  ctx.lineTo(JAR_WIDTH - WALL_PADDING - 18, FLOOR_Y);
  ctx.quadraticCurveTo(JAR_WIDTH - WALL_PADDING, FLOOR_Y, JAR_WIDTH - WALL_PADDING, FLOOR_Y - 18);
  ctx.lineTo(JAR_WIDTH - WALL_PADDING, DANGER_Y - 16);
  ctx.stroke();

  // Subtle glass shine on left wall
  ctx.strokeStyle = state.isDark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(255, 255, 255, 0.55)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(WALL_PADDING + 8, DANGER_Y + 12);
  ctx.lineTo(WALL_PADDING + 8, FLOOR_Y - 36);
  ctx.stroke();
  ctx.restore();

  ctx.restore();
}
