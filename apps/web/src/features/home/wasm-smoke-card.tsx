import { zodResolver } from '@hookform/resolvers/zod';
import { Cpu, Dices } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { type SmokeRollResult, smokeRoll } from '@/lib/wasm';
import { useI18n } from '@/stores/locale-store';

const smokeRollSchema = z.object({
  seed: z.string().trim().min(1),
  max: z.number().int().min(1).max(1_000_000),
});

type SmokeRollFormValues = z.infer<typeof smokeRollSchema>;

const DEFAULT_SEED = 'gamehub-v2-smoke';
const DEFAULT_MAX = 100;

export function WasmSmokeCard() {
  const { t } = useI18n();
  const [result, setResult] = useState<SmokeRollResult | null>(null);
  const [isRolling, setIsRolling] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<SmokeRollFormValues>({
    resolver: zodResolver(smokeRollSchema),
    defaultValues: {
      seed: DEFAULT_SEED,
      max: DEFAULT_MAX,
    },
  });

  useEffect(() => {
    let active = true;
    void smokeRoll(DEFAULT_SEED, DEFAULT_MAX).then((initialResult) => {
      if (active) {
        setResult(initialResult);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const onSubmit = async (values: SmokeRollFormValues) => {
    setIsRolling(true);
    try {
      const nextResult = await smokeRoll(values.seed, values.max);
      setResult(nextResult);
    } finally {
      setIsRolling(false);
    }
  };

  return (
    <Card className="flex flex-col justify-between">
      <CardHeader className="flex flex-row items-start justify-between gap-3">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <Cpu className="size-4 text-primary" aria-hidden="true" />
            <CardTitle>{t('wasm.title')}</CardTitle>
          </div>
          <CardDescription>{t('wasm.description')}</CardDescription>
        </div>

        <Badge
          variant={result?.mode === 'wasm' ? 'success' : 'secondary'}
          data-testid="wasm-mode-badge"
          className="shrink-0"
        >
          {result?.mode === 'wasm' ? t('wasm.mode.wasm') : t('wasm.mode.fallback')}
        </Badge>
      </CardHeader>

      <CardContent className="space-y-4">
        <form onSubmit={handleSubmit(onSubmit)} className="grid grid-cols-1 gap-3 sm:grid-cols-12">
          <div className="sm:col-span-6 space-y-1.5">
            <label htmlFor="wasm-seed" className="block text-xs font-medium text-muted-foreground">
              {t('wasm.seedLabel')}
            </label>
            <Input
              id="wasm-seed"
              placeholder={t('wasm.seedPlaceholder')}
              {...register('seed')}
              aria-invalid={Boolean(errors.seed)}
            />
            {errors.seed ? (
              <p className="text-xs text-destructive">{t('wasm.validation.seedRequired')}</p>
            ) : null}
          </div>

          <div className="sm:col-span-3 space-y-1.5">
            <label htmlFor="wasm-max" className="block text-xs font-medium text-muted-foreground">
              {t('wasm.maxLabel')}
            </label>
            <Input
              id="wasm-max"
              type="number"
              min={1}
              max={1_000_000}
              className="font-mono tabular-nums"
              {...register('max', { valueAsNumber: true })}
              aria-invalid={Boolean(errors.max)}
            />
            {errors.max ? (
              <p className="text-xs text-destructive">{t('wasm.validation.maxRange')}</p>
            ) : null}
          </div>

          <div className="sm:col-span-3 flex items-end">
            <Button type="submit" className="w-full" disabled={isRolling}>
              <Dices className="size-4" aria-hidden="true" />
              <span>{t('wasm.rollButton')}</span>
            </Button>
          </div>
        </form>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-canvas/70 px-4 py-3">
          <div className="space-y-0.5 min-w-0">
            <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              {t('wasm.resultLabel')}
            </p>
            <p
              className="text-xs text-muted-foreground break-all"
              data-testid="wasm-result-summary"
            >
              {result
                ? t('wasm.resultSummary', {
                    seed: result.seed,
                    max: result.max,
                    value: result.value,
                  })
                : '—'}
            </p>
          </div>

          <div
            className="font-mono text-3xl font-bold tracking-tight text-primary tabular-nums"
            data-testid="wasm-result-value"
          >
            {result ? result.value : '—'}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
