# Design System — GoodAIList Daily Radar

> Stage 2 & Stage 3 (`ui-design-pipeline` + `hallmark` + `unslop`)

## 1. Color & Typography Tokens (`:root` Dark Default + `[data-theme="light"]`)

```css
:root {
  color-scheme: dark;

  /* Typography */
  --font-sans: "Inter", "Segoe UI", system-ui, -apple-system, sans-serif;
  --font-mono: "JetBrains Mono", "Cascadia Mono", ui-monospace, SFMono-Regular, monospace;

  /* Graphite Neutral Ramp — Dark Mode (Default) */
  --bg-canvas: #0f0f10;
  --bg-surface: #141415;
  --bg-card: #19191b;
  --bg-raised: #232325;
  --bg-hover: #27272a;

  /* Hairlines & Focus */
  --border-hairline: rgba(237, 237, 237, 0.08);
  --border-strong: rgba(237, 237, 237, 0.14);

  /* Text Roles */
  --text-primary: #ededed;
  --text-secondary: #a1a1a6;
  --text-muted: #85858b;

  /* Single Accent (Bespoke Technical Cobalt) */
  --accent: #4a7dfc;
  --accent-text: #749eff;
  --accent-subtle: rgba(74, 125, 252, 0.14);
  --accent-border: rgba(74, 125, 252, 0.34);
  --accent-contrast: #ffffff;

  /* Primary Button (Off-white on dark for deliberate calm contrast) */
  --btn-primary-bg: #ededed;
  --btn-primary-text: #0f0f10;
  --btn-primary-hover: #d8d8dc;

  /* Semantic Colors (Toned down to sit inside graphite ramp) */
  --sem-positive: #4cc38a;
  --sem-positive-bg: rgba(76, 195, 138, 0.12);
  --sem-positive-border: rgba(76, 195, 138, 0.28);

  --sem-warning: #e5a93c;
  --sem-warning-bg: rgba(229, 169, 60, 0.12);
  --sem-warning-border: rgba(229, 169, 60, 0.28);

  --sem-danger: #e5484d;
  --sem-danger-bg: rgba(229, 72, 77, 0.12);
  --sem-danger-border: rgba(229, 72, 77, 0.28);

  /* Radii (Nested: inner = outer - padding) */
  --radius-sm: 4px;
  --radius-md: 8px;
  --radius-lg: 12px;

  /* Spacing (4px base unit) */
  --space-1: 4px;
  --space-2: 8px;
  --space-3: 12px;
  --space-4: 16px;
  --space-5: 20px;
  --space-6: 24px;
  --space-8: 32px;

  /* Motion */
  --ease-out: cubic-bezier(0.22, 1, 0.36, 1);
  --dur-fast: 140ms;
  --dur-med: 200ms;
}

[data-theme="light"] {
  color-scheme: light;

  --bg-canvas: #f4f4f5;
  --bg-surface: #fafafa;
  --bg-card: #ffffff;
  --bg-raised: #f0f0f2;
  --bg-hover: #e6e6ea;

  --border-hairline: rgba(23, 23, 23, 0.09);
  --border-strong: rgba(23, 23, 23, 0.16);

  --text-primary: #171717;
  --text-secondary: #525252;
  --text-muted: #737373;

  --accent: #2457d6;
  --accent-text: #1c46b5;
  --accent-subtle: rgba(36, 87, 214, 0.10);
  --accent-border: rgba(36, 87, 214, 0.28);
  --accent-contrast: #ffffff;

  --btn-primary-bg: #171717;
  --btn-primary-text: #fafafa;
  --btn-primary-hover: #2d2d30;

  --sem-positive: #15803d;
  --sem-positive-bg: rgba(22, 163, 74, 0.10);
  --sem-positive-border: rgba(22, 163, 74, 0.26);

  --sem-warning: #b45309;
  --sem-warning-bg: rgba(217, 119, 6, 0.10);
  --sem-warning-border: rgba(217, 119, 6, 0.26);

  --sem-danger: #dc2626;
  --sem-danger-bg: rgba(220, 38, 38, 0.10);
  --sem-danger-border: rgba(220, 38, 38, 0.26);
}
```

## 2. Type Scale

| Role | Size | Line height | Weight | Tracking | Notes |
| --- | --- | --- | --- | --- | --- |
| Keycaps, table meta, counts | 12px | 16px | 400 / 500 | 0 | `font-variant-numeric: tabular-nums` |
| Captions, filter chips, badges | 13px | 18px | 400 / 500 | 0 | Sentence case only |
| Body copy, list repo titles | 14px | 22px | 400 / 500 | 0 | Primary reading text |
| Section headings (`1..7`) | 16px | 24px | 600 | -0.01em | Sentence case, no icons before text |
| Detail repo heading | 20px | 28px | 600 | -0.015em | `overflow-wrap: break-word` |
| Fit score hero figure | 24px | 28px | 600 | -0.02em | Mono + `tabular-nums` |

## 3. Spacing & Layout Scale
- Base grid: `4px` (`4, 8, 12, 16, 20, 24, 32`).
- Top header height: `52px`; Filter strip height: `44px`; Sticky action bar: `52px`.
- Split-pane proportions on desktop (`>= 1024px`): Left list `40%` (min `340px`, max `520px`), Right reader `60%` (fluid, reading measure max `76ch` centered cleanly inside pane).
- Icons: `lucide-react` exclusively, `16px` (`w-4 h-4`), `strokeWidth={1.5}`.

## 4. Motion Table (Stage 3 — All <= 220ms)

| Element | Trigger | Duration | Easing | Properties | Reason |
| --- | --- | --- | --- | --- | --- |
| Buttons, tabs, repo rows | Hover / active | `140ms` | `cubic-bezier(0.22, 1, 0.36, 1)` | `background-color`, `border-color`, `color` | Immediate tactile feedback on dense list selection |
| Analysis history accordion | Toggle click | `200ms` | `cubic-bezier(0.22, 1, 0.36, 1)` | `opacity`, `transform` | Clarifies reveal of past snapshots without layout jump |
| Copy toast / feedback | Copy click | `160ms` | `cubic-bezier(0.22, 1, 0.36, 1)` | `opacity`, `transform` | Confirms clipboard action quietly |
| Keyboard focus ring | `:focus-visible` | `0ms` | instant | `outline` | Instant keyboard navigation legibility |

Reduced motion rule:
```css
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
    scroll-behavior: auto !important;
  }
}
```

## 5. Hard Floor Forbidden List
- No purple-to-blue gradients, no gradient headline text, no glowing orbs/blobs.
- No card-inside-card clutter (use hairline dividers inside the reader pane instead of nested bordered cards).
- No `transition: all`, no animating `width`, `height`, `top`, `left`.
- No eyebrows, no uppercase tracked labels (`letter-spacing: 0.08em; text-transform: uppercase`) — sentence case everywhere.
- No emoji used as UI icons.
- No decorative pulsing or pinging status dots (`animate-pulse`, `animate-ping`).
- No `overflow-x: hidden` or `100vw` on `html`/`body` (use `overflow-x: clip`).
