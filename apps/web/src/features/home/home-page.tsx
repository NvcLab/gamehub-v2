import { Link } from '@tanstack/react-router';
import { ArrowRight, Flame, Sparkles, Swords } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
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

      <section className="relative overflow-hidden rounded-2xl border border-border bg-surface p-5 sm:p-8">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 -right-24 size-72 rounded-full bg-primary/15 blur-3xl"
        />
        <div className="relative flex flex-col gap-5 max-w-2xl">
          <Badge variant="default" className="w-fit">
            <Sparkles className="size-3.5" aria-hidden="true" />
            <span>{t('hero.badge')}</span>
          </Badge>

          <div className="space-y-2.5">
            <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-4xl">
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
                <ArrowRight className="size-4" aria-hidden="true" />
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
