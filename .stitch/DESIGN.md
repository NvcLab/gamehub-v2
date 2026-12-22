# Design System: GameHub v2 — Modern Arcade Clean-Contrast
**Project ID:** `5906398659979314296`
**Design System Asset:** `assets/14323463415553376550`
**Stitch URL:** `https://stitch.withgoogle.com/projects/5906398659979314296`

## 1. Visual Theme & Atmosphere
Crisp, high-contrast, quiet-chrome arcade interface inspired by precision handheld hardware and tournament scoreboards. Matte surfaces keep navigation and framing calm so visual richness stays inside game canvases, per-game accent rails, and live scores. Both Dark (default) and Light themes follow identical layout geometry, spacing rhythm, and contrast rules without gradient washes, neon glows, or emoji decoration.

## 2. Color Palette & Roles

### Dark Theme (Default)
- **Deep Obsidian (`#09090B`):** Primary application canvas across all desktop and mobile pages.
- **Matte Graphite (`#111115`):** Cards, 56px desktop topbar, 48px mobile topbar, 60px mobile bottom tab bar, 44px game HUD, and side drawers.
- **Dark Slate (`#18181F`):** Elevated controls, active navigation steps, inputs, keycaps, and hover states.
- **Quiet Hairline (`rgba(255, 255, 255, 0.08)`):** 1px borders and dividers replacing drop shadows.
- **Chalk White (`#FAFAFA`):** Primary text and high-contrast primary action buttons (with Deep Obsidian text).
- **Zinc Secondary (`#A1A1AA`):** Labels, timestamps, and secondary metadata.
- **Electric Indigo (`#4F46E5`):** Platform accent for active tab indicators, Daily Challenge timers, and XP progress bars.

### Light Theme
- **Cool Alabaster Slate (`#F8FAFC`):** Primary daylight application canvas.
- **Pure Matte White (`#FFFFFF`):** Cards, navigation bars, HUD, and modals with 1px hairline border (`rgba(15, 23, 42, 0.09)`) and soft neutral shadow (`0 1px 2px rgba(15, 23, 42, 0.04)`).
- **Soft Slate (`#F1F5F9`):** Inputs, keycaps, and secondary button fills.
- **Deep Ink (`#09090B`):** Primary text and primary buttons (with Pure Matte White text).
- **Slate Zinc (`#52525B`):** Secondary labels and muted metadata.
- **Electric Indigo (`#4F46E5`):** Shared platform accent.

### Per-Game Accents (Signature 3px Left Rail)
Strictly scoped to game catalog cards, Daily tiles, achievement showcase rails, and the 44px active game HUD:
- **Snake:** Emerald (`#10B981` dark / `#059669` light)
- **2048:** Amber (`#F59E0B` dark / `#D97706` light)
- **Tetris:** Violet (`#8B5CF6` dark / `#7C3AED` light)
- **Tic-Tac-Toe / Gomoku:** Indigo (`#6366F1` dark / `#4F46E5` light)
- Additional WCAG-AA slots: Rose (`#F43F5E`), Cyan (`#06B6D4`), Orange (`#F97316`), Sky (`#0EA5E9`).

## 3. Typography Rules
- **Headlines:** Space Grotesk in sentence case (weight 500–600, tight tracking `-0.02em` on large headings only). No heavy 700–900 headings or tracked uppercase labels.
- **Body & UI:** Inter (weight 400–500) for readable descriptions, tables, and form controls.
- **Figures, Timers & Keycaps:** JetBrains Mono with `font-variant-numeric: tabular-nums` for scores, Sprint timers, Glicko-2 ratings, XP counters, ranks (`#14 of 320`), room codes (`ARC-482`), Match IDs, and physical keycaps (`F`, `Esc`, `Ctrl K`).

## 4. Component Stylings
- **Buttons:** Subtly rounded (8px), 1px hairline borders, explicit `transition-colors` feedback.
- **Cards:** Gently rounded (12px), flat surface step with 1px hairline border and signature 3px vertical left `--game-accent` rail on game/achievement items.
- **Keycaps:** 6px-rounded monospaced `<kbd>` badges with bottom 2px bezel feel.
- **Icons:** 16–18px Lucide line icons (1.5px stroke) tinted to text role; no emoji icons.

## 5. Layout Principles (Desktop, Mobile Web & Telegram Mini App)
- **Spatial Grid:** Strict 4px scale; centered `max-w-7xl` (1280px) desktop container with 24px desktop / 16px mobile margins. Zero horizontal overflow at 360px, 390px, and 1440px.
- **Desktop App Shell:** Compact 56px topbar with 5 nav links (`Games`, `Daily`, `Lobby`, `Top`, `Friends`), search keycap, notification bell, EN/RU toggle, theme switcher, and compact profile chip.
- **Mobile / Telegram Mini App Shell:** Minimal 48px topbar honoring `--tg-safe-top` / `--tg-content-safe-top`, plus a fixed 60px 5-tab bottom bar (`Games`, `Daily`, `Lobby`, `Top`, `Profile`) with `44x44px` minimum touch targets.
- **Immersive Game Stage (`/games/$slug`):** Hides main navigation completely; renders a collapsible 44px top HUD and reserves `calc(100dvh - 44px)` for the playable canvas and mobile touch tray (`touch-action: none`).
- **PvP Room (`<RoomShell />`):** 75% playable board / 25% collapsible chat & players rail on desktop; stacked opponent strip, full-width square board, player strip, and expandable chat drawer on mobile.
- **Admin Control Center (`/admin`):** Fixed 240px left vertical rail with 7 role-gated tabs, central data queue, and 420px right-hand isolated WASM Replay Inspector drawer.

## 6. Scalable Multi-Game Discovery (50–100+ Games)
Validated across 4 additional Stitch screens (Desktop Dark `9fda37564c19450e8a3e87a4e8d76386`, Desktop Light `a412350c25064eb8b6a246ac6c472b58`, Mobile Dark `db198b1f1089493aab4827f4056efc57`, Mobile Light `2274538a377d4bd6bd8d71db851802fc`):
- **Global Command Palette (`Ctrl K` / `⌘K`):** Topbar search trigger opens instant bilingual (EN/RU) jump search across games, modes, tags, and hub sections.
- **Compact Split Action Strip:** Tight above-the-fold hub header paired with a live Daily Challenge spotlight and UTC midnight countdown (`HH:MM:SS`).
- **Personal Shelves:** Horizontal snap-scroll mobile / 4-column desktop rows for **Continue playing** and **Pinned favorites**, rendered only when populated.
- **High-Density Catalog Browser:** Scrollable genre tabs with live monospaced counts, capability toggles (`Daily`, `Cloud saves`, `PvP`, `Solo`, `Favorites`), Sort selector (`Featured`, `Playable first`, `Recently played`, `A–Z`), Desktop `Grid` / `Compact List` density switch, and 16-item client pagination (`Show more`).
