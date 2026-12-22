import { Link } from '@tanstack/react-router';
import { Flame, Swords } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { GuestBanner } from '@/features/home/guest-banner';
import { MvpGamesGrid } from '@/features/home/mvp-games-grid';
import { PlatformStatusStrip } from '@/features/home/platform-status-strip';
import { useI18n } from '@/stores/locale-store';

export function HomePage() {
  const { t } = useI18n();

  return (
    <div className="space-y-6 sm:space-y-8">
      <GuestBanner />

      <section className="rounded-2xl border border-border bg-surface p-6 sm:p-8">
        <div className="flex flex-col gap-5 max-w-2xl">
          <p className="text-xs font-medium text-muted-foreground">{t('hero.badge')}</p>

          <div className="space-y-2">
            <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-4xl">
              {t('hero.title')}
            </h1>
            <p className="text-sm text-muted-foreground sm:text-base leading-relaxed">
              {t('hero.subtitle')}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Button asChild size="lg">
              <Link to="/daily">
                <Flame className="size-4" aria-hidden="true" />
                <span>{t('hero.ctaPlay')}</span>
              </Link>
            </Button>

            <Button asChild variant="outline" size="lg">
              <Link to="/lobby">
                <Swords className="size-4" aria-hidden="true" />
                <span>{t('hero.ctaLobby')}</span>
              </Link>
            </Button>
          </div>
        </div>
      </section>

      <MvpGamesGrid />

      <PlatformStatusStrip />
    </div>
  );
}
