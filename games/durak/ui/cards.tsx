import { BookOpen, Sparkles, X } from 'lucide-react';
import enLocale from '../locales/en.json';
import ruLocale from '../locales/ru.json';

export type DurakSuit = 'S' | 'H' | 'D' | 'C';
export type DurakModeId = 'podkidnoy' | 'perevodnoy';

export interface DurakCard {
  readonly id: string;
  readonly suit: DurakSuit;
  readonly rank: number;
  readonly label: string;
}

export interface DurakTablePair {
  readonly attack: DurakCard;
  readonly defense: DurakCard | null;
}

export type DurakCopy = typeof enLocale;

export function getDurakCopy(locale: 'en' | 'ru'): DurakCopy {
  return locale === 'ru' ? ruLocale : enLocale;
}

export function formatDurakTemplate(
  template: string,
  params: Record<string, string | number>,
): string {
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, key: string) =>
    key in params ? String(params[key]) : '',
  );
}

export function isRedSuit(suit: DurakSuit): boolean {
  return suit === 'H' || suit === 'D';
}

export function canCardBeat(
  defenderCard: DurakCard,
  attackCard: DurakCard,
  trumpSuit: DurakSuit,
): boolean {
  if (defenderCard.suit === attackCard.suit) {
    return defenderCard.rank > attackCard.rank;
  }
  return defenderCard.suit === trumpSuit;
}

export function SuitSvg({
  suit,
  className = 'size-4',
}: {
  readonly suit: DurakSuit;
  readonly className?: string;
}) {
  switch (suit) {
    case 'S':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" className={className} fill="currentColor">
          <path d="M12 2C9.5 6.2 4 9.6 4 14a4.5 4.5 0 0 0 7.1 3.7L10 21h4l-1.1-3.3A4.5 4.5 0 0 0 20 14c0-4.4-5.5-7.8-8-12Z" />
        </svg>
      );
    case 'H':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" className={className} fill="currentColor">
          <path d="M12 21.2 4.6 14C2.4 11.8 2.4 8.2 4.6 6a5.1 5.1 0 0 1 7.4.3A5.1 5.1 0 0 1 19.4 6c2.2 2.2 2.2 5.8 0 8L12 21.2Z" />
        </svg>
      );
    case 'D':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" className={className} fill="currentColor">
          <path d="M12 2 20 12 12 22 4 12 12 2Z" />
        </svg>
      );
    case 'C':
      return (
        <svg viewBox="0 0 24 24" aria-hidden="true" className={className} fill="currentColor">
          <path d="M12 3a4 4 0 0 0-3.4 6.1A4 4 0 1 0 9.7 16.5L9 21h6l-.7-4.5a4 4 0 1 0 1.1-7.4A4 4 0 0 0 12 3Z" />
        </svg>
      );
  }
}

function CourtOrPipCenter({
  rank,
  suit,
  red,
  compact,
}: {
  readonly rank: number;
  readonly suit: DurakSuit;
  readonly red: boolean;
  readonly compact: boolean;
}) {
  const accent = red ? '#e11d48' : '#1e293b';
  const gold = '#d97706';

  // Ace: ornate framed medallion
  if (rank === 14) {
    return (
      <div className="relative flex items-center justify-center">
        <svg
          viewBox="0 0 48 48"
          aria-hidden="true"
          className={compact ? 'size-8 sm:size-9' : 'size-11 sm:size-12'}
        >
          <circle
            cx="24"
            cy="24"
            r="20"
            fill="none"
            stroke={gold}
            strokeWidth="1.5"
            strokeDasharray="3 2"
            opacity="0.7"
          />
          <circle
            cx="24"
            cy="24"
            r="16"
            fill={red ? '#fff1f2' : '#f1f5f9'}
            stroke={accent}
            strokeWidth="1.2"
            opacity="0.8"
          />
        </svg>
        <SuitSvg
          suit={suit}
          className={`absolute ${compact ? 'size-4 sm:size-5' : 'size-6 sm:size-7'}`}
        />
      </div>
    );
  }

  // Court cards: Jack (11), Queen (12), King (13)
  if (rank >= 11 && rank <= 13) {
    return (
      <div
        className={`relative flex flex-col items-center justify-center rounded-md border ${
          red
            ? 'border-rose-300/70 bg-gradient-to-b from-rose-50 via-amber-50/60 to-rose-50'
            : 'border-slate-300/80 bg-gradient-to-b from-slate-100 via-amber-50/50 to-slate-100'
        } ${compact ? 'h-9 w-9' : 'h-12 w-11 sm:h-14 sm:w-13'}`}
      >
        <svg viewBox="0 0 40 40" aria-hidden="true" className="h-full w-full p-0.5">
          {rank === 13 ? (
            <>
              <path
                d="M8 22 L11 11 L17 17 L20 9 L23 17 L29 11 L32 22 Z"
                fill={gold}
                stroke="#92400e"
                strokeWidth="1.2"
              />
              <rect x="8" y="23" width="24" height="4" rx="1.5" fill={accent} />
              <circle cx="20" cy="32" r="2.5" fill={accent} />
            </>
          ) : rank === 12 ? (
            <>
              <path
                d="M10 21 L13 12 L20 17 L27 12 L30 21 Z"
                fill={gold}
                stroke="#92400e"
                strokeWidth="1.2"
              />
              <circle cx="13" cy="11" r="2" fill={accent} />
              <circle cx="20" cy="9" r="2.3" fill={accent} />
              <circle cx="27" cy="11" r="2" fill={accent} />
              <path
                d="M13 26 Q20 33 27 26"
                fill="none"
                stroke={accent}
                strokeWidth="2.2"
                strokeLinecap="round"
              />
            </>
          ) : (
            <>
              <path
                d="M12 11 H28 V21 C28 27 20 32 20 32 C20 32 12 27 12 21 Z"
                fill={accent}
                fillOpacity="0.14"
                stroke={accent}
                strokeWidth="1.8"
              />
              <path
                d="M20 14 V27 M15 19 H25"
                stroke={gold}
                strokeWidth="2.2"
                strokeLinecap="round"
              />
            </>
          )}
        </svg>
      </div>
    );
  }

  return <SuitSvg suit={suit} className={compact ? 'size-5 sm:size-6' : 'size-7 sm:size-8'} />;
}

export function PlayingCard({
  card,
  trumpSuit,
  selected = false,
  playable = false,
  disabled = false,
  compact = false,
  onClick,
  ariaLabel,
}: {
  readonly card: DurakCard;
  readonly trumpSuit: DurakSuit;
  readonly selected?: boolean;
  readonly playable?: boolean;
  readonly disabled?: boolean;
  readonly compact?: boolean;
  readonly onClick?: () => void;
  readonly ariaLabel?: string;
}) {
  const red = isRedSuit(card.suit);
  const isTrump = card.suit === trumpSuit;

  const sizeClass = compact
    ? 'h-[82px] w-[58px] rounded-lg px-1.5 py-1 sm:h-[96px] sm:w-[68px]'
    : 'h-[104px] w-[72px] rounded-xl px-2 py-1.5 sm:h-[120px] sm:w-[84px]';

  const interactiveClass = onClick
    ? disabled
      ? 'cursor-not-allowed opacity-60'
      : selected
        ? 'cursor-pointer -translate-y-4 ring-2 ring-amber-300 shadow-[0_12px_28px_rgba(251,191,36,0.35)]'
        : playable
          ? 'cursor-pointer hover:-translate-y-3 active:-translate-y-2 ring-2 ring-emerald-300/80 shadow-[0_8px_22px_rgba(16,185,129,0.28)]'
          : 'cursor-pointer hover:-translate-y-1.5 opacity-85'
    : '';

  const trumpRing = isTrump
    ? 'border-amber-400/90 bg-gradient-to-b from-amber-50 via-white to-amber-50/90 shadow-[0_0_16px_rgba(251,191,36,0.28)]'
    : 'border-slate-300/90 bg-gradient-to-b from-white via-slate-50 to-slate-100 shadow-md';

  const content = (
    <>
      <div
        className={`flex flex-col items-start leading-none ${
          red ? 'text-rose-600' : 'text-slate-900'
        }`}
      >
        <span
          className={
            compact ? 'text-xs font-extrabold sm:text-sm' : 'text-sm font-extrabold sm:text-base'
          }
        >
          {card.label}
        </span>
        <SuitSvg
          suit={card.suit}
          className={compact ? 'mt-0.5 size-2.5 sm:size-3' : 'mt-0.5 size-3.5'}
        />
      </div>

      <div
        className={`flex flex-1 items-center justify-center ${
          red ? 'text-rose-600' : 'text-slate-900'
        }`}
      >
        <CourtOrPipCenter rank={card.rank} suit={card.suit} red={red} compact={compact} />
      </div>

      <div
        className={`flex items-end justify-between leading-none ${
          red ? 'text-rose-600' : 'text-slate-900'
        }`}
      >
        {isTrump ? (
          <Sparkles className="size-3 text-amber-500" aria-hidden="true" />
        ) : (
          <span className="size-3" aria-hidden="true" />
        )}
        <div className="flex rotate-180 flex-col items-start">
          <span
            className={
              compact ? 'text-[10px] font-bold sm:text-xs' : 'text-xs font-bold sm:text-sm'
            }
          >
            {card.label}
          </span>
        </div>
      </div>
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        aria-label={ariaLabel ?? `${card.label}${card.suit}`}
        className={`relative flex shrink-0 select-none flex-col justify-between border text-left transition-all duration-150 ${sizeClass} ${trumpRing} ${interactiveClass}`}
      >
        {content}
      </button>
    );
  }

  return (
    <div
      className={`relative flex shrink-0 select-none flex-col justify-between border ${sizeClass} ${trumpRing}`}
    >
      {content}
    </div>
  );
}

export function CardBack({ compact = false }: { readonly compact?: boolean }) {
  return (
    <div
      aria-hidden="true"
      className={`shrink-0 select-none overflow-hidden rounded-lg border-2 border-amber-200/80 bg-gradient-to-br from-rose-800 via-rose-900 to-rose-950 p-1 shadow-md ${
        compact ? 'h-10 w-7 sm:h-12 sm:w-8' : 'h-[82px] w-[58px] sm:h-[96px] sm:w-[68px]'
      }`}
    >
      <div className="flex h-full w-full items-center justify-center rounded-[4px] border border-amber-300/50 bg-[repeating-linear-gradient(45deg,rgba(251,191,36,0.14)_0px,rgba(251,191,36,0.14)_2px,transparent_2px,transparent_7px),repeating-linear-gradient(-45deg,rgba(251,191,36,0.14)_0px,rgba(251,191,36,0.14)_2px,transparent_2px,transparent_7px)]">
        <div
          className={
            compact
              ? 'size-2.5 rotate-45 border border-amber-300/75 bg-rose-700/80'
              : 'size-5 rotate-45 border border-amber-300/80 bg-rose-700/80 shadow-inner'
          }
        />
      </div>
    </div>
  );
}

export function DeckAndTrump({
  deckCount,
  trumpCard,
  trumpSuit,
  discardCount,
  copy,
}: {
  readonly deckCount: number;
  readonly trumpCard: DurakCard | null;
  readonly trumpSuit: DurakSuit;
  readonly discardCount: number;
  readonly copy: DurakCopy;
}) {
  const red = isRedSuit(trumpSuit);
  return (
    <div className="flex items-center gap-3 sm:gap-4">
      <div className="relative flex items-center">
        {deckCount > 0 && trumpCard ? (
          <div className="relative flex items-center pr-6 sm:pr-8">
            <div className="z-10">
              <CardBack />
            </div>
            <div className="absolute left-5 top-1/2 -translate-y-1/2 rotate-90 sm:left-6">
              <PlayingCard card={trumpCard} trumpSuit={trumpSuit} compact />
            </div>
            <span className="absolute -bottom-2 left-2 z-20 rounded-full border border-emerald-400/40 bg-emerald-950/95 px-2 py-0.5 text-[11px] font-bold text-emerald-100 shadow">
              {deckCount}
            </span>
          </div>
        ) : (
          <div className="flex h-[82px] w-[58px] flex-col items-center justify-center rounded-lg border-2 border-dashed border-emerald-400/35 bg-emerald-950/40 sm:h-[96px] sm:w-[68px]">
            <SuitSvg
              suit={trumpSuit}
              className={`size-7 opacity-85 ${red ? 'text-rose-400' : 'text-slate-100'}`}
            />
            <span className="mt-1 text-[10px] font-semibold uppercase tracking-wide text-emerald-200/75">
              {copy.table.trump}
            </span>
          </div>
        )}
      </div>

      {discardCount > 0 ? (
        <div className="hidden flex-col items-center rounded-xl border border-emerald-400/20 bg-emerald-950/45 px-2.5 py-1.5 text-emerald-100/80 sm:flex">
          <span className="text-[10px] uppercase tracking-wider text-emerald-200/65">
            {copy.table.discard}
          </span>
          <span className="text-sm font-bold">{discardCount}</span>
        </div>
      ) : null}
    </div>
  );
}

export function DurakRulesModal({
  open,
  onClose,
  copy,
}: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly copy: DurakCopy;
}) {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="durak-rules-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
    >
      <div className="w-full max-w-md rounded-2xl border border-emerald-500/30 bg-slate-950 p-5 text-slate-100 shadow-2xl">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BookOpen className="size-5 text-amber-400" aria-hidden="true" />
            <h2 id="durak-rules-title" className="text-base font-bold text-white">
              {copy.rules.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={copy.rules.close}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-4 rounded-xl border border-amber-400/25 bg-amber-500/10 px-3 py-2.5">
          <p className="text-xs font-semibold text-amber-200">{copy.rules.hierarchyTitle}</p>
          <p className="mt-1 font-mono text-sm font-bold tracking-wide text-white">
            {copy.rules.hierarchyList}
          </p>
        </div>

        <ul className="mt-4 space-y-2 text-xs leading-relaxed text-slate-300">
          <li>• {copy.rules.point1}</li>
          <li>• {copy.rules.point2}</li>
          <li>• {copy.rules.point3}</li>
          <li>• {copy.rules.point4}</li>
          <li>• {copy.rules.point5}</li>
        </ul>

        <button
          type="button"
          onClick={onClose}
          className="mt-5 w-full rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-emerald-500"
        >
          {copy.rules.close}
        </button>
      </div>
    </div>
  );
}
