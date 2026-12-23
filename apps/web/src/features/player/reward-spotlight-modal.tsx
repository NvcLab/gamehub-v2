import {
  Calendar,
  CheckCircle2,
  Compass,
  ExternalLink,
  Palette,
  Send,
  Sparkles,
  Swords,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';

export interface SpotlightItem {
  readonly id: string;
  readonly accent: string;
  readonly badgeRu: string;
  readonly badgeEn: string;
  readonly titleRu: string;
  readonly titleEn: string;
  readonly bodyRu: string;
  readonly bodyEn: string;
  readonly ctaRu: string;
  readonly ctaEn: string;
  readonly href: string;
  readonly external?: boolean;
  readonly icon: 'pvp' | 'daily' | 'cosmetics' | 'tma' | 'explore';
}

const FIRST_PARTY_SPOTLIGHTS: readonly SpotlightItem[] = [
  {
    id: 'pvp-party-pack',
    accent: 'from-violet-600 via-indigo-600 to-sky-500',
    badgeRu: 'Новинка GameHub',
    badgeEn: 'New in GameHub',
    titleRu: 'Компанейские игры и PvP-арена',
    titleEn: 'Party Games & PvP Arena',
    bodyRu:
      'Собери друзей в одной комнате: Бункер, Мафия, Шпион, Крокодил, Дурак, Морской бой и Змейка Дуэль работают прямо в браузере и Telegram.',
    bodyEn:
      'Play live with friends in one room: Bunker, Mafia, Spy, Crocodile, Durak, Battleship, and Snake Duel right in your browser or Telegram.',
    ctaRu: 'Открыть лобби',
    ctaEn: 'Open Lobby',
    href: '/lobby',
    icon: 'pvp',
  },
  {
    id: 'daily-streak',
    accent: 'from-amber-500 via-orange-500 to-rose-500',
    badgeRu: 'Испытание дня',
    badgeEn: 'Daily Challenge',
    titleRu: 'Общий расклад дня и серия побед',
    titleEn: 'Shared Daily Seed & Win Streak',
    bodyRu:
      'Каждый день обновляется единый сид для всех игроков. Заходи в «Ежедневное», продлевай серию и забирай бонусный опыт.',
    bodyEn:
      'A fresh shared seed drops every day for everyone. Complete the daily run to extend your streak and earn bonus XP.',
    ctaRu: 'К испытаниям',
    ctaEn: 'View Daily',
    href: '/daily',
    icon: 'daily',
  },
  {
    id: 'profile-cosmetics',
    accent: 'from-emerald-500 via-teal-500 to-cyan-500',
    badgeRu: 'Коллекция профиля',
    badgeEn: 'Profile Collection',
    titleRu: '48+ рамок, фонов и значков',
    titleEn: '48+ Frames, Backgrounds & Badges',
    bodyRu:
      'Открывай редкие оформления профиля за достижения и уровни — настраивай витрину в личном кабинете.',
    bodyEn:
      'Unlock rare profile frames, backgrounds, and badges by earning achievements and leveling up.',
    ctaRu: 'Настроить профиль',
    ctaEn: 'Customize Profile',
    href: '/profile',
    icon: 'cosmetics',
  },
  {
    id: 'telegram-mini-app',
    accent: 'from-sky-500 via-blue-600 to-indigo-600',
    badgeRu: 'Всегда под рукой',
    badgeEn: 'Always With You',
    titleRu: 'Единый аккаунт NvcLab ID',
    titleEn: 'Single NvcLab ID Account',
    bodyRu:
      'Рекорды, достижения и сохранения автоматически синхронизируются между телефоном, ПК и Telegram Mini App.',
    bodyEn:
      'High scores, achievements, and cloud saves stay synced across phone, desktop, and Telegram Mini App.',
    ctaRu: 'Кабинет NvcLab ID',
    ctaEn: 'NvcLab ID Account',
    href: 'https://id.nvclab.com/profile',
    external: true,
    icon: 'tma',
  },
  {
    id: 'catalog-discover',
    accent: 'from-fuchsia-600 via-purple-600 to-indigo-600',
    badgeRu: 'Каталог игр',
    badgeEn: 'Game Catalog',
    titleRu: 'От классики до головоломок',
    titleEn: 'From Classics to Brain Teasers',
    bodyRu:
      '20 игр в одном месте: аркады с повторами, карточные партии, логические сетки и игры для шумных компаний.',
    bodyEn:
      '20 games in one hub: replay-verified arcades, card classics, logic grids, and party games for groups.',
    ctaRu: 'Смотреть каталог',
    ctaEn: 'Browse Catalog',
    href: '/',
    icon: 'explore',
  },
];

const COUNTDOWN_SECONDS = 5;

export interface RewardSpotlightModalProps {
  readonly open: boolean;
  readonly locale: 'ru' | 'en';
  readonly rotationIndex: number;
  readonly onComplete: () => void;
  readonly onDismiss: () => void;
}

function SpotlightIcon({ kind }: { readonly kind: SpotlightItem['icon'] }) {
  switch (kind) {
    case 'pvp':
      return <Swords className="size-6 text-white" aria-hidden="true" />;
    case 'daily':
      return <Calendar className="size-6 text-white" aria-hidden="true" />;
    case 'cosmetics':
      return <Palette className="size-6 text-white" aria-hidden="true" />;
    case 'tma':
      return <Send className="size-6 text-white" aria-hidden="true" />;
    default:
      return <Compass className="size-6 text-white" aria-hidden="true" />;
  }
}

/**
 * First-party rewarded spotlight showcase modal.
 * Served entirely from the same-origin app bundle with neutral DOM/CSS naming
 * so content blockers never interfere with in-game bonus hints.
 */
export function RewardSpotlightModal({
  open,
  locale,
  rotationIndex,
  onComplete,
  onDismiss,
}: RewardSpotlightModalProps) {
  const [secondsLeft, setSecondsLeft] = useState(COUNTDOWN_SECONDS);

  useEffect(() => {
    if (!open) return;
    setSecondsLeft(COUNTDOWN_SECONDS);
    const timer = window.setInterval(() => {
      setSecondsLeft((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [open]);

  if (!open) return null;

  const isRu = locale === 'ru';
  const item =
    FIRST_PARTY_SPOTLIGHTS[Math.abs(rotationIndex) % FIRST_PARTY_SPOTLIGHTS.length] ??
    FIRST_PARTY_SPOTLIGHTS[0];
  if (!item) return null;

  const progressPct = Math.min(
    100,
    Math.round(((COUNTDOWN_SECONDS - secondsLeft) / COUNTDOWN_SECONDS) * 100),
  );
  const ready = secondsLeft === 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isRu ? 'Бонусная подсказка' : 'Bonus Hint'}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
    >
      <div className="w-full max-w-md overflow-hidden rounded-3xl border border-border/80 bg-card shadow-2xl">
        {/* Top showcase hero */}
        <div className={`relative bg-gradient-to-br ${item.accent} p-5 text-white`}>
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/20 px-2.5 py-1 text-[11px] font-bold tracking-wide backdrop-blur-xs">
              <Sparkles className="size-3.5" aria-hidden="true" />
              {isRu ? item.badgeRu : item.badgeEn}
            </span>
            <button
              type="button"
              onClick={onDismiss}
              aria-label={isRu ? 'Закрыть' : 'Close'}
              className="rounded-full bg-black/20 p-1.5 text-white/90 transition hover:bg-black/35"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          </div>

          <div className="mt-4 flex items-start gap-3.5">
            <div className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-white/20 shadow-inner backdrop-blur-xs">
              <SpotlightIcon kind={item.icon} />
            </div>
            <div className="space-y-1">
              <h3 className="text-lg font-extrabold leading-tight">
                {isRu ? item.titleRu : item.titleEn}
              </h3>
              <p className="text-xs leading-relaxed text-white/90">
                {isRu ? item.bodyRu : item.bodyEn}
              </p>
            </div>
          </div>

          <div className="mt-4">
            <a
              href={item.href}
              target={item.external ? '_blank' : undefined}
              rel={item.external ? 'noopener noreferrer' : undefined}
              onClick={() => {
                if (!item.external) {
                  onDismiss();
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-white/20 px-3 py-1.5 text-xs font-bold text-white transition hover:bg-white/30"
            >
              <span>{isRu ? item.ctaRu : item.ctaEn}</span>
              {item.external ? <ExternalLink className="size-3.5" aria-hidden="true" /> : null}
            </a>
          </div>
        </div>

        {/* Countdown & claim footer */}
        <div className="space-y-3 p-4">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs font-semibold">
              <span className="text-muted-foreground">
                {ready
                  ? isRu
                    ? 'Подсказка готова!'
                    : 'Your hint is ready!'
                  : isRu
                    ? `Подсказка откроется через ${secondsLeft} с...`
                    : `Hint unlocks in ${secondsLeft}s...`}
              </span>
              <span className="tabular-nums text-foreground">{progressPct}%</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-indigo-500 transition-all duration-700 ease-out"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onDismiss}
              className="rounded-xl border border-border/80 bg-background px-3.5 py-2 text-xs font-semibold text-muted-foreground transition hover:bg-muted hover:text-foreground"
            >
              {isRu ? 'Отмена' : 'Cancel'}
            </button>
            <button
              type="button"
              disabled={!ready}
              onClick={onComplete}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <CheckCircle2 className="size-4" aria-hidden="true" />
              <span>{isRu ? 'Получить подсказку' : 'Claim Hint'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
