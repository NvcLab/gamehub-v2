import type { GameAccent } from '@gamehub/game-sdk';
import { Blocks, Gamepad2, Grid2x2, Hash } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { type LocaleKey, useI18n } from '@/stores/locale-store';

interface MvpGamePreview {
  readonly slug: string;
  readonly accent: GameAccent;
  readonly nameKey: LocaleKey;
  readonly taglineKey: LocaleKey;
  readonly tagsKey: LocaleKey;
  readonly icon: typeof Gamepad2;
}

const MVP_GAMES: readonly MvpGamePreview[] = [
  {
    slug: 'snake',
    accent: 'emerald',
    nameKey: 'games.snake.name',
    taglineKey: 'games.snake.tagline',
    tagsKey: 'games.snake.tags',
    icon: Gamepad2,
  },
  {
    slug: '2048',
    accent: 'amber',
    nameKey: 'games.2048.name',
    taglineKey: 'games.2048.tagline',
    tagsKey: 'games.2048.tags',
    icon: Grid2x2,
  },
  {
    slug: 'tetris',
    accent: 'violet',
    nameKey: 'games.tetris.name',
    taglineKey: 'games.tetris.tagline',
    tagsKey: 'games.tetris.tags',
    icon: Blocks,
  },
  {
    slug: 'tic-tac-toe',
    accent: 'indigo',
    nameKey: 'games.tictactoe.name',
    taglineKey: 'games.tictactoe.tagline',
    tagsKey: 'games.tictactoe.tags',
    icon: Hash,
  },
];

export function MvpGamesGrid() {
  const { t } = useI18n();

  return (
    <section aria-labelledby="mvp-games-heading" className="space-y-4">
      <div className="space-y-1">
        <h2 id="mvp-games-heading" className="text-xl font-bold tracking-tight text-foreground">
          {t('games.sectionTitle')}
        </h2>
        <p className="text-sm text-muted-foreground">{t('games.sectionSubtitle')}</p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {MVP_GAMES.map(({ slug, accent, nameKey, taglineKey, tagsKey, icon: Icon }) => (
          <Card
            key={slug}
            data-game-accent={accent}
            className="group relative overflow-hidden transition-colors hover:border-game-accent/60"
          >
            <div
              className="h-1 w-full"
              style={{ backgroundColor: 'var(--game-accent)' }}
              aria-hidden="true"
            />
            <CardHeader className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span
                  className="flex size-10 items-center justify-center rounded-lg border"
                  style={{
                    color: 'var(--game-accent)',
                    borderColor: 'color-mix(in srgb, var(--game-accent) 35%, transparent)',
                    backgroundColor: 'color-mix(in srgb, var(--game-accent) 12%, transparent)',
                  }}
                >
                  <Icon className="size-5" aria-hidden="true" />
                </span>
                <Badge variant="outline" className="font-mono text-[11px]">
                  {slug}
                </Badge>
              </div>

              <div className="space-y-1">
                <CardTitle>{t(nameKey)}</CardTitle>
                <CardDescription>{t(taglineKey)}</CardDescription>
              </div>
            </CardHeader>

            <CardContent className="flex items-center justify-between gap-2 pt-0">
              <span className="text-xs font-medium text-muted-foreground">{t(tagsKey)}</span>
              <Badge variant="secondary" className="text-[11px]">
                {t('games.status.planned')}
              </Badge>
            </CardContent>
          </Card>
        ))}
      </div>
    </section>
  );
}
