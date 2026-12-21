import { createMemoryHistory, RouterProvider } from '@tanstack/react-router';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppProviders } from '@/app/providers';
import { createAppQueryClient } from '@/app/query-client';
import { createAppRouter } from '@/app/router';
import * as apiModule from '@/lib/api';
import { useLocaleStore } from '@/stores/locale-store';
import { useThemeStore } from '@/stores/theme-store';

describe('HomePage & AppShell integration', () => {
  beforeEach(() => {
    localStorage.clear();
    useLocaleStore.setState({ locale: 'en' });
    useThemeStore.setState({ theme: 'dark' });
    vi.spyOn(apiModule, 'fetchHealth').mockResolvedValue({
      status: 'ok',
      postgres: 'ok',
      valkey: 'ok',
      version: '0.1.0-test',
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders live /api/v1/health status, toggles EN/RU locale and Dark/Light/System theme', async () => {
    const user = userEvent.setup();
    const router = createAppRouter(createMemoryHistory({ initialEntries: ['/'] }));
    const queryClient = createAppQueryClient();

    render(
      <AppProviders queryClient={queryClient}>
        <RouterProvider router={router} />
      </AppProviders>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('health-overall-status')).toHaveTextContent('Operational');
    });
    expect(screen.getByText('Version 0.1.0-test')).toBeInTheDocument();
    expect(screen.getByText('Deterministic Rust/WASM Arcade')).toBeInTheDocument();

    // Switch EN -> RU
    const localeToggle = screen.getByTestId('locale-toggle');
    expect(localeToggle).toHaveTextContent('EN');
    await user.click(localeToggle);

    expect(localeToggle).toHaveTextContent('RU');
    expect(document.documentElement.lang).toBe('ru');
    expect(screen.getByText('Детерминированная Rust/WASM-аркада')).toBeInTheDocument();
    expect(screen.getByTestId('health-overall-status')).toHaveTextContent('Работает');

    // Cycle theme: dark -> light -> system
    const themeToggle = screen.getByTestId('theme-toggle');
    expect(document.documentElement.classList.contains('dark')).toBe(true);

    await user.click(themeToggle);
    expect(useThemeStore.getState().theme).toBe('light');
    expect(document.documentElement.classList.contains('light')).toBe(true);

    await user.click(themeToggle);
    expect(useThemeStore.getState().theme).toBe('system');

    // Interactive WASM smoke roll form submission
    const seedInput = screen.getByLabelText('Детерминированный сид');
    await user.clear(seedInput);
    await user.type(seedInput, 'interactive-seed-42');
    await user.click(screen.getByRole('button', { name: 'Выполнить бросок' }));

    await waitFor(() => {
      expect(screen.getByTestId('wasm-result-summary')).toHaveTextContent('interactive-seed-42');
    });
  });
});
