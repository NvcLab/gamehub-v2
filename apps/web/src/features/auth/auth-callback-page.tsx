import { Link, useRouter } from '@tanstack/react-router';
import { AlertCircle, ArrowLeft, Loader2, LogIn } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { useAuthStore } from '@/stores/auth-store';
import { useI18n } from '@/stores/locale-store';

export function AuthCallbackPage() {
  const { t } = useI18n();
  const router = useRouter();
  const handleOidcCallback = useAuthStore((state) => state.handleOidcCallback);
  const loginWithOidc = useAuthStore((state) => state.loginWithOidc);
  const processedRef = useRef(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (processedRef.current) {
      return;
    }
    processedRef.current = true;

    const search =
      router.state.location.searchStr ||
      (typeof window !== 'undefined' ? window.location.search : '');

    void handleOidcCallback(search)
      .then((returnTo) => {
        const target = returnTo.startsWith('/') ? returnTo : '/';
        router.history.replace(target);
      })
      .catch((err: unknown) => {
        setErrorMessage(err instanceof Error ? err.message : t('auth.callback.genericError'));
      });
  }, [handleOidcCallback, router, t]);

  if (!errorMessage) {
    return (
      <div className="mx-auto max-w-md py-12" data-testid="auth-callback-loading">
        <Card>
          <CardHeader className="items-center text-center">
            <Loader2 className="size-8 animate-spin text-primary" aria-hidden="true" />
            <CardTitle className="text-lg">{t('auth.callback.loading')}</CardTitle>
            <CardDescription>{t('auth.callback.subtitle')}</CardDescription>
          </CardHeader>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-md py-12" data-testid="auth-callback-error">
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2 text-destructive">
            <AlertCircle className="size-5 shrink-0" aria-hidden="true" />
            <CardTitle className="text-lg">{t('auth.callback.errorTitle')}</CardTitle>
          </div>
          <CardDescription>{errorMessage}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          <Button
            size="sm"
            onClick={() => {
              void loginWithOidc('/');
            }}
          >
            <LogIn className="size-4" aria-hidden="true" />
            <span>{t('auth.callback.retry')}</span>
          </Button>
          <Button variant="outline" size="sm" asChild>
            <Link to="/">
              <ArrowLeft className="size-4" aria-hidden="true" />
              <span>{t('placeholder.backHome')}</span>
            </Link>
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
