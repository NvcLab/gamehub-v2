(() => {
  try {
    const raw = localStorage.getItem('gamehub-theme');
    const parsed = raw ? JSON.parse(raw) : null;
    const pref = parsed?.state?.theme ?? 'dark';
    const resolved =
      pref === 'system'
        ? window.matchMedia('(prefers-color-scheme: dark)').matches
          ? 'dark'
          : 'light'
        : pref;
    const root = document.documentElement;
    root.classList.remove('dark', 'light');
    root.classList.add(resolved === 'light' ? 'light' : 'dark');
    root.dataset.theme = resolved === 'light' ? 'light' : 'dark';
  } catch {
    document.documentElement.classList.add('dark');
    document.documentElement.dataset.theme = 'dark';
  }
})();
