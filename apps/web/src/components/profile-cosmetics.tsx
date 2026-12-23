import {
  Award,
  Crown,
  Flame,
  Gamepad2,
  Gem,
  type LucideIcon,
  Medal,
  Moon,
  Shield,
  Sparkles,
  Star,
  Swords,
  Trophy,
  Zap,
} from 'lucide-react';
import type { CSSProperties, ReactNode } from 'react';
import { cn } from '@/lib/utils';

export type CosmeticKind = 'frame' | 'background' | 'title' | 'badge';
export type CosmeticRarity = 'common' | 'rare' | 'epic' | 'legendary';
export type CosmeticFrameShape = 'circle' | 'rounded' | 'hex' | 'diamond';
export type CosmeticAnimation = 'none' | 'pulse' | 'spin' | 'shimmer';
export type CosmeticPattern = 'none' | 'grid' | 'stars' | 'blocks' | 'wave';

export interface CosmeticStyleConfig {
  readonly primaryColor?: string;
  readonly secondaryColor?: string;
  readonly shape?: CosmeticFrameShape;
  readonly animation?: CosmeticAnimation;
  readonly pattern?: CosmeticPattern;
  readonly icon?: string;
  readonly glow?: boolean;
}

export interface CosmeticItemDto {
  readonly id: string;
  readonly kind: CosmeticKind;
  readonly rarity: CosmeticRarity;
  readonly name_ru: string;
  readonly name_en: string;
  readonly description_ru: string;
  readonly description_en: string;
  readonly style_json: CosmeticStyleConfig;
  readonly is_default: boolean;
  readonly sort_order: number;
  readonly created_at?: string;
  readonly updated_at?: string;
}

export const COSMETIC_ICON_MAP: Readonly<Record<string, LucideIcon>> = {
  Award,
  Crown,
  Flame,
  Gamepad2,
  Gem,
  Medal,
  Moon,
  Shield,
  Sparkles,
  Star,
  Swords,
  Trophy,
  Zap,
};

export const COSMETIC_ICON_NAMES = Object.keys(COSMETIC_ICON_MAP);

export function resolveCosmeticIcon(name?: string | null): LucideIcon {
  if (!name) {
    return Sparkles;
  }
  return COSMETIC_ICON_MAP[name] ?? Sparkles;
}

export function getCosmeticLocalizedName(
  item: Pick<CosmeticItemDto, 'name_ru' | 'name_en'>,
  locale: 'en' | 'ru',
): string {
  return locale === 'ru' ? item.name_ru || item.name_en : item.name_en || item.name_ru;
}

export function getCosmeticLocalizedDescription(
  item: Pick<CosmeticItemDto, 'description_ru' | 'description_en'>,
  locale: 'en' | 'ru',
): string {
  return locale === 'ru'
    ? item.description_ru || item.description_en
    : item.description_en || item.description_ru;
}

export function getRarityAccentColors(rarity: CosmeticRarity): {
  readonly primary: string;
  readonly secondary: string;
  readonly badgeClass: string;
} {
  switch (rarity) {
    case 'legendary':
      return {
        primary: '#f59e0b',
        secondary: '#f43f5e',
        badgeClass: 'border-amber-400/60 bg-amber-500/15 text-amber-300',
      };
    case 'epic':
      return {
        primary: '#8b5cf6',
        secondary: '#ec4899',
        badgeClass: 'border-violet-400/60 bg-violet-500/15 text-violet-300',
      };
    case 'rare':
      return {
        primary: '#06b6d4',
        secondary: '#3b82f6',
        badgeClass: 'border-sky-400/60 bg-sky-500/15 text-sky-300',
      };
    default:
      return {
        primary: '#64748b',
        secondary: '#94a3b8',
        badgeClass: 'border-border bg-elevated/80 text-foreground',
      };
  }
}

function getShapeClipStyle(shape: CosmeticFrameShape): {
  readonly radiusClass: string;
  readonly clipPath?: string;
} {
  switch (shape) {
    case 'circle':
      return { radiusClass: 'rounded-full' };
    case 'hex':
      return {
        radiusClass: 'rounded-none',
        clipPath: 'polygon(25% 4%, 75% 4%, 98% 50%, 75% 96%, 25% 96%, 2% 50%)',
      };
    case 'diamond':
      return {
        radiusClass: 'rounded-none',
        clipPath: 'polygon(50% 2%, 98% 50%, 50% 98%, 2% 50%)',
      };
    default:
      return { radiusClass: 'rounded-2xl' };
  }
}

function resolveLegacyFrameStyle(frameId?: string | null): CosmeticStyleConfig | null {
  if (!frameId) {
    return null;
  }
  const lower = frameId.toLowerCase();
  if (lower.includes('emerald') || lower.includes('snake') || lower.includes('level_5')) {
    return {
      primaryColor: '#10b981',
      secondaryColor: '#34d399',
      shape: 'rounded',
      animation: 'pulse',
      glow: true,
    };
  }
  if (
    lower.includes('amber') ||
    lower.includes('gold') ||
    lower.includes('2048') ||
    lower.includes('level_15')
  ) {
    return {
      primaryColor: '#f59e0b',
      secondaryColor: '#fde047',
      shape: 'hex',
      animation: 'spin',
      glow: true,
    };
  }
  if (lower.includes('rose') || lower.includes('crimson')) {
    return {
      primaryColor: '#f43f5e',
      secondaryColor: '#fb7185',
      shape: 'rounded',
      animation: 'pulse',
      glow: true,
    };
  }
  if (lower.includes('cyan') || lower.includes('sky') || lower.includes('neon')) {
    return {
      primaryColor: '#06b6d4',
      secondaryColor: '#8b5cf6',
      shape: 'rounded',
      animation: 'shimmer',
      glow: true,
    };
  }
  return {
    primaryColor: '#6366f1',
    secondaryColor: '#818cf8',
    shape: 'rounded',
    animation: 'none',
    glow: false,
  };
}

export interface AvatarWithFrameProps {
  readonly avatarUrl?: string | null;
  readonly displayName: string;
  readonly initials: string;
  readonly frame?: CosmeticItemDto | null;
  readonly styleOverride?: CosmeticStyleConfig | null;
  readonly fallbackFrameId?: string | null;
  readonly levelBadge?: string;
  readonly size?: 'sm' | 'md' | 'lg';
  readonly initialsTestId?: string;
  readonly className?: string;
}

const AVATAR_SIZE_MAP = {
  sm: { outer: 'size-11', pad: 'p-[2px]', text: 'text-xs' },
  md: { outer: 'size-16', pad: 'p-[3px]', text: 'text-xl' },
  lg: { outer: 'size-20', pad: 'p-[3.5px]', text: 'text-2xl' },
} as const;

export function AvatarWithFrame({
  avatarUrl,
  displayName,
  initials,
  frame,
  styleOverride,
  fallbackFrameId,
  levelBadge,
  size = 'md',
  initialsTestId,
  className,
}: AvatarWithFrameProps) {
  const effectiveStyle =
    styleOverride ?? frame?.style_json ?? resolveLegacyFrameStyle(fallbackFrameId);
  const hasCustomFrame = Boolean(effectiveStyle);
  const primary = effectiveStyle?.primaryColor ?? '#6366f1';
  const secondary = effectiveStyle?.secondaryColor ?? primary;
  const shape: CosmeticFrameShape = effectiveStyle?.shape ?? 'rounded';
  const animation: CosmeticAnimation = effectiveStyle?.animation ?? 'none';
  const glow = effectiveStyle?.glow ?? false;

  const { radiusClass, clipPath } = getShapeClipStyle(shape);
  const dims = AVATAR_SIZE_MAP[size];
  const frameIdAttr = frame?.id ?? fallbackFrameId ?? 'default';

  const outerStyle: CSSProperties = {
    clipPath,
    background: hasCustomFrame
      ? `linear-gradient(135deg, ${primary}, ${secondary})`
      : 'hsl(var(--primary) / 0.45)',
    boxShadow:
      glow && hasCustomFrame && !clipPath
        ? `0 0 18px ${primary}66, 0 0 6px ${secondary}55`
        : undefined,
  };

  const glowFilterStyle: CSSProperties | undefined =
    glow && hasCustomFrame && clipPath
      ? { filter: `drop-shadow(0 0 10px ${primary}88)` }
      : undefined;

  return (
    <div className={cn('relative inline-flex shrink-0', className)} style={glowFilterStyle}>
      <div
        data-frame={frameIdAttr}
        className={cn(
          'relative overflow-hidden',
          dims.outer,
          dims.pad,
          radiusClass,
          animation === 'pulse' && 'animate-pulse motion-reduce:animate-none',
        )}
        style={outerStyle}
      >
        {hasCustomFrame && animation === 'spin' ? (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -inset-4 animate-spin motion-reduce:animate-none"
            style={{
              animationDuration: '6s',
              background: `conic-gradient(from 0deg, ${primary}, ${secondary}, ${primary}33, ${secondary}, ${primary})`,
            }}
          />
        ) : null}

        {hasCustomFrame && animation === 'shimmer' ? (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 animate-pulse motion-reduce:animate-none"
            style={{
              background: `linear-gradient(120deg, transparent 10%, ${secondary}cc 50%, transparent 90%)`,
            }}
          />
        ) : null}

        <div
          className={cn(
            'relative z-10 flex h-full w-full items-center justify-center overflow-hidden bg-surface',
            radiusClass,
          )}
          style={{ clipPath }}
        >
          {avatarUrl ? (
            <img
              src={avatarUrl}
              alt={displayName}
              referrerPolicy="no-referrer"
              className="h-full w-full object-cover"
            />
          ) : (
            <div
              data-testid={initialsTestId}
              className={cn(
                'flex h-full w-full items-center justify-center bg-primary/15 font-mono font-bold text-primary',
                dims.text,
              )}
            >
              {initials}
            </div>
          )}
        </div>
      </div>

      {levelBadge ? (
        <span className="absolute -bottom-1.5 -right-1.5 z-20 rounded-full border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] font-bold text-foreground shadow-sm tabular-nums">
          {levelBadge}
        </span>
      ) : null}
    </div>
  );
}

export interface ProfileBannerBackgroundProps {
  readonly background?: CosmeticItemDto | null;
  readonly styleOverride?: CosmeticStyleConfig | null;
  readonly className?: string;
  readonly children?: ReactNode;
}

function renderPatternOverlay(
  pattern: CosmeticPattern,
  primary: string,
  secondary: string,
): ReactNode {
  if (pattern === 'grid') {
    return (
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-30"
        style={{
          backgroundImage: `linear-gradient(to right, ${secondary}66 1px, transparent 1px), linear-gradient(to bottom, ${secondary}66 1px, transparent 1px)`,
          backgroundSize: '24px 24px',
        }}
      />
    );
  }
  if (pattern === 'stars') {
    return (
      <svg
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 h-full w-full opacity-55"
        preserveAspectRatio="none"
        viewBox="0 0 400 160"
      >
        <circle cx="32" cy="28" r="1.6" fill="#ffffff" />
        <circle cx="88" cy="64" r="1.1" fill={secondary} />
        <circle cx="145" cy="22" r="2" fill="#ffffff" />
        <circle cx="210" cy="48" r="1.4" fill={secondary} />
        <circle cx="268" cy="18" r="1.8" fill="#ffffff" />
        <circle cx="320" cy="70" r="1.2" fill={secondary} />
        <circle cx="366" cy="34" r="2.1" fill="#ffffff" />
        <circle cx="62" cy="118" r="1.3" fill={secondary} />
        <circle cx="176" cy="126" r="1.7" fill="#ffffff" />
        <circle cx="294" cy="114" r="1.5" fill={secondary} />
        <circle cx="352" cy="130" r="1.2" fill="#ffffff" />
      </svg>
    );
  }
  if (pattern === 'blocks') {
    return (
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-25"
        style={{
          backgroundImage: `repeating-linear-gradient(45deg, ${primary}55 0, ${primary}55 12px, transparent 12px, transparent 24px), repeating-linear-gradient(-45deg, ${secondary}44 0, ${secondary}44 12px, transparent 12px, transparent 24px)`,
        }}
      />
    );
  }
  if (pattern === 'wave') {
    return (
      <svg
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 h-full w-full opacity-35"
        preserveAspectRatio="none"
        viewBox="0 0 600 180"
      >
        <path
          d="M0 110 Q 150 55 300 110 T 600 110 L 600 180 L 0 180 Z"
          fill={secondary}
          fillOpacity="0.45"
        />
        <path
          d="M0 140 Q 150 95 300 140 T 600 140 L 600 180 L 0 180 Z"
          fill={primary}
          fillOpacity="0.55"
        />
      </svg>
    );
  }
  return null;
}

export function ProfileBannerBackground({
  background,
  styleOverride,
  className,
  children,
}: ProfileBannerBackgroundProps) {
  const effectiveStyle = styleOverride ?? background?.style_json ?? null;
  const hasBanner = Boolean(effectiveStyle);
  const primary = effectiveStyle?.primaryColor ?? '#4f46e5';
  const secondary = effectiveStyle?.secondaryColor ?? '#1e293b';
  const pattern: CosmeticPattern = effectiveStyle?.pattern ?? 'none';
  const animation: CosmeticAnimation = effectiveStyle?.animation ?? 'none';
  const glow = effectiveStyle?.glow ?? false;

  return (
    <div
      data-background={background?.id ?? (styleOverride ? 'preview' : 'default')}
      className={cn('relative overflow-hidden', className)}
      style={
        hasBanner
          ? {
              background: `linear-gradient(135deg, ${primary}dd 0%, ${secondary}ee 100%)`,
            }
          : undefined
      }
    >
      {hasBanner ? (
        <>
          {renderPatternOverlay(pattern, primary, secondary)}
          {glow ? (
            <div
              aria-hidden="true"
              className={cn(
                'pointer-events-none absolute -right-12 -top-12 size-52 rounded-full blur-3xl opacity-45',
                (animation === 'pulse' || animation === 'shimmer') &&
                  'animate-pulse motion-reduce:animate-none',
              )}
              style={{ background: secondary }}
            />
          ) : null}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-gradient-to-r from-background/85 via-background/70 to-background/60"
          />
        </>
      ) : (
        <div className="h-1 w-full bg-primary" aria-hidden="true" />
      )}

      <div className="relative z-10">{children}</div>
    </div>
  );
}

export interface CosmeticTitleBadgeProps {
  readonly item?: CosmeticItemDto | null;
  readonly fallbackLabel?: string;
  readonly rarity?: CosmeticRarity;
  readonly styleOverride?: CosmeticStyleConfig | null;
  readonly locale?: 'en' | 'ru';
  readonly dataTestId?: string;
  readonly size?: 'sm' | 'md';
  readonly className?: string;
}

export function CosmeticTitleBadge({
  item,
  fallbackLabel,
  rarity,
  styleOverride,
  locale = 'en',
  dataTestId,
  size = 'sm',
  className,
}: CosmeticTitleBadgeProps) {
  const effectiveRarity: CosmeticRarity = rarity ?? item?.rarity ?? 'common';
  const effectiveStyle = styleOverride ?? item?.style_json ?? null;
  const rarityTheme = getRarityAccentColors(effectiveRarity);
  const primary = effectiveStyle?.primaryColor ?? rarityTheme.primary;
  const secondary = effectiveStyle?.secondaryColor ?? rarityTheme.secondary;
  const glow = effectiveStyle?.glow ?? false;
  const Icon = resolveCosmeticIcon(effectiveStyle?.icon);
  const label = item ? getCosmeticLocalizedName(item, locale) : (fallbackLabel ?? '');

  if (!label) {
    return null;
  }

  return (
    <span
      data-testid={dataTestId}
      data-rarity={effectiveRarity}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border font-semibold tracking-tight',
        size === 'md' ? 'px-3 py-1 text-xs' : 'px-2.5 py-0.5 text-[11px]',
        !effectiveStyle && rarityTheme.badgeClass,
        className,
      )}
      style={
        effectiveStyle
          ? {
              borderColor: `${primary}99`,
              background: `linear-gradient(135deg, ${primary}28, ${secondary}28)`,
              color: 'hsl(var(--foreground))',
              boxShadow: glow ? `0 0 12px ${primary}44` : undefined,
            }
          : undefined
      }
    >
      <Icon
        className={cn(size === 'md' ? 'size-3.5' : 'size-3', 'shrink-0')}
        style={{ color: primary }}
        aria-hidden="true"
      />
      <span>{label}</span>
    </span>
  );
}
