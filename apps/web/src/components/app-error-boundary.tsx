import { RotateCcw } from 'lucide-react';
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { captureClientError } from '@/lib/telemetry';

interface Props {
  readonly children: ReactNode;
}

interface State {
  readonly hasError: boolean;
}

export class AppErrorBoundary extends Component<Props, State> {
  override state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    captureClientError(error, {
      componentStack: info.componentStack ?? '',
    });
  }

  override render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const isRu = document.documentElement.lang === 'ru';
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-6 text-foreground">
        <div className="w-full max-w-md space-y-4 rounded-2xl border border-border bg-card p-6 text-center shadow-md">
          <h1 className="text-lg font-bold">
            {isRu ? 'Что-то пошло не так' : 'Something went wrong'}
          </h1>
          <p className="text-sm text-muted-foreground">
            {isRu
              ? 'Попробуйте обновить страницу — ваш прогресс и аккаунт в безопасности.'
              : 'Try reloading the page — your progress and account are safe.'}
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500"
          >
            <RotateCcw className="size-4" aria-hidden="true" />
            {isRu ? 'Обновить страницу' : 'Reload page'}
          </button>
        </div>
      </div>
    );
  }
}
