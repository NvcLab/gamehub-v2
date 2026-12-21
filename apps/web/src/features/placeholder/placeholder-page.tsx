import { Link } from '@tanstack/react-router';
import { ArrowLeft, type LucideIcon } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { type LocaleKey, useI18n } from '@/stores/locale-store';

export interface PlaceholderPageProps {
  readonly titleKey: LocaleKey;
  readonly descriptionKey: LocaleKey;
  readonly icon: LucideIcon;
}

export function PlaceholderPage({ titleKey, descriptionKey, icon: Icon }: PlaceholderPageProps) {
  const { t } = useI18n();

  return (
    <div className="mx-auto max-w-xl py-8">
      <Card>
        <CardHeader className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <span className="flex size-11 items-center justify-center rounded-xl border border-primary/30 bg-primary/10 text-primary">
              <Icon className="size-5" aria-hidden="true" />
            </span>
            <Badge variant="secondary">{t('placeholder.badge')}</Badge>
          </div>
          <div className="space-y-1.5">
            <CardTitle className="text-2xl">{t(titleKey)}</CardTitle>
            <CardDescription>{t(descriptionKey)}</CardDescription>
          </div>
        </CardHeader>

        <CardContent>
          <Button asChild variant="outline">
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
