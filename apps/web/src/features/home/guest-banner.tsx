import { Link, useRouter } from '@tanstack/react-router';
import { LogIn, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { isTelegramMiniApp } from '@/lib/telegram';
import { useAuthStore } from '@/stores/auth-store';
import { useI18n } from '@/stores/locale-store';
import { usePreferencesStore } from '@/stores/preferences-store';

export function GuestBanner() {
  const router = useRouter();
  const { t } = useI18n();
  const authMode = useAuthStore((state) => state.mode);
  const login = useAuthStore((state) => state.login);
  const guestBannerDismissed = usePreferencesStore((state) => state.guestBannerDismissed);
  const dismissGuestBanner = usePreferencesStore((state) => state.dismissGuestBanner);

  if (authMode !== 'guest' || isTelegramMiniApp() || guestBannerDismissed) {
    return null;
  }

  return (
    <aside
      aria-label={t('guestBanner.badge')}
      data-testid="guest-signin-banner"
      className="relative rounded-xl border border-border bg-surface px-4 py-4 sm:px-5"
    >
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="space-y-1 pr-10 lg:pr-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs text-muted-foreground">
              {t('guestBanner.badge')}
            </span>
          </div>

          <p className="text-sm font-medium text-foreground sm:text-base">
            {t('guestBanner.title')}
          </p>
          <p className="text-xs text-muted-foreground sm:text-sm leading-relaxed">
            {t('guestBanner.description')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0 lg:pr-10">
          <Button
            size="sm"
            onClick={() => {
              void login(router.state.location.href || '/');
            }}
            data-testid="guest-banner-signin"
          >
            <LogIn className="size-4" aria-hidden="true" />
            <span>{t('guestBanner.cta')}</span>
          </Button>

          <Button variant="ghost" size="sm" asChild>
            <Link to="/profile">{t('guestBanner.profileLink')}</Link>
          </Button>
        </div>
      </div>

      <Button
        variant="ghost"
        size="icon"
        onClick={dismissGuestBanner}
        aria-label={t('guestBanner.dismissAria')}
        data-testid="guest-banner-dismiss"
        className="absolute top-3 right-3 size-8 text-muted-foreground hover:text-foreground"
      >
        <X className="size-4" aria-hidden="true" />
      </Button>
    </aside>
  );
}
