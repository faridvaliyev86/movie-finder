# Movie Finder Design System

Netflix-inspired mobile UI architecture. Every screen and new feature composes tokens from `tokens.css` and primitives from `components.css`.

## Architecture (3 CSS layers)
`app/src/main/assets/style.css` imports three files in order:
1. `tokens.css` - Single source of truth for colors, spacing, radii, type scale, motion, and z-index (`--nf-*`, `--sp-*`, `--r-*`, `--fs-*`).
2. `components.css` - Reusable UI primitives prefixed with `.nf-*`.
3. `screens.css` - Screen-specific layouts composed strictly from tokens and `.nf-*` classes.

## Design Rules
- Never hardcode hex colors, pixel radii, or arbitrary font sizes in `screens.css` or inline styles. Always reference `--nf-*`, `--sp-*`, `--r-*`, or `--fs-*`.
- Use `#000000` (`--nf-bg`) as the OLED canvas and `#141414` / `#222222` (`--nf-surface`, `--nf-surface-2`) for surfaces.
- Use Netflix Red `#E50914` (`--nf-red`) sparingly: brand `M` mark, progress bars, scrubber thumbs, active tab top indicator, live dots, and active switches.
- Primary Play actions are always solid white with black text (`.nf-btn--white`). Secondary actions are dark surface (`.nf-btn--dark`).
- Never bury primary playback actions below metadata. On Movie/Series Details, Play and Download MUST stay above the fold right beneath the 16:9 backdrop and title/meta line.
- Render remote catalog text with `textContent`, never `innerHTML`.

## Tokens (`tokens.css`)
- **Surfaces**: `--nf-bg` (`#000000`), `--nf-surface` (`#141414`), `--nf-surface-2` (`#222222`), `--nf-surface-3` (`#2f2f2f`), `--nf-overlay` (`rgba(0,0,0,0.78)`).
- **Accents**: `--nf-red` (`#e50914`), `--nf-white` (`#ffffff`), `--nf-green` (`#46d369`), `--nf-gold` (`#f5c518`), `--nf-danger` (`#f87171`).
- **Text**: `--nf-text` (`#ffffff`), `--nf-text-2` (`#b3b3b3`), `--nf-text-3` (`#737373`).
- **Spacing (4px grid)**: `--sp-1` (4px) through `--sp-8` (32px).
- **Radii**: `--r-xs` (4px), `--r-sm` (6px), `--r-md` (10px), `--r-lg` (14px), `--r-sheet` (18px), `--r-pill` (999px).
- **Type scale**: `--fs-hero` (26px), `--fs-title` (22px), `--fs-section` (17px), `--fs-body` (14px), `--fs-sub` (13px), `--fs-meta` (12px), `--fs-micro` (10.5px).

## Standardized Primitives (`components.css`)
- **Buttons**: `.nf-btn` + variant (`--white`, `--dark`, `--red`, `--outline`, `--danger`) + size (`--block`, `--sm`, `--xs`).
- **Icon buttons**: `.nf-icon-btn`, `.nf-icon-btn--filled`, `.nf-icon-btn--sm` (add `.connected` for active Cast icon).
- **Vertical action bar**: `.nf-action-bar` containing `.nf-action` items (icon over 11px label; add `.is-active` when toggled).
- **Pills**: `.nf-pill-row` containing `.nf-pill` or `.nf-pill--subtle` (`aria-pressed="true"` or `.is-active` highlights white with black ink).
- **Badges**: `.nf-badge` (outlined metadata like `HD` / `CC`), `.nf-badge--imdb` (gold IMDb score), `.nf-badge--match` (green match text).
- **Section tabs**: `.nf-tabs` containing `.nf-tab` buttons (`aria-selected="true"` draws the 3.5px Netflix Red top bar).
- **Poster grid**: `.nf-grid-3` containing `.nf-poster` tiles (`createPosterTile(item)` in `app.js` - reused across Home, Search, and More Like This).
- **Progress & scrubbers**: `.nf-progress` + `.nf-progress-fill`, `.nf-slider` (uses `--pct` CSS variable).
- **States & overlays**: `.nf-skeleton`, `.nf-empty`, `.nf-section` + `.nf-section-head`, `.nf-live-dot`, `.nf-sheet-backdrop` + `.nf-sheet` + `.nf-sheet-option`, `.nf-switch-row`, `.nf-toast`.

## Screen Patterns (`screens.css`)
- **Home**: Minimal sticky top bar (`M` logo, Cast, Search, Settings) -> Row 1 Scope (`Movies`, `TV Shows`, `My List`, curated `Lists ▾`, `🎲 Surprise`) -> Row 2 Refine (`Genre ▾`, `Year ▾`, `★ 8.0+ ▾`, `Sort ▾`, `Reset`, hidden on `My List`) -> portrait 3:4 Hero Billboard (`Play` + `+ My List`) -> `Continue Watching` rail -> `New Episodes` rail -> 3-column `.nf-grid-3` catalog.
- **Themes**: Dark (OLED Night, default) and Light (Day, `#f6f6f7` / `#ffffff` surfaces, high-contrast `#111111` primary Play button), controlled via `data-theme="dark"|"light"` and synced automatically with Android system dark mode when set to `Auto`.
- **Localization**: Full English (`en`) and Russian (`ru`) UI strings live in `i18n.js` and switch live via `data-i18n` + `AppI18n.t()`.
- **Search**: Dedicated screen triggered by the top-right magnifying glass, with back button, full-width dark search bar, recent search pills, and 3-column poster grid.
- **Movie / Series Details** (top bar hidden): 16:9 widescreen backdrop (overlay Back, Cast, Trailer chip) -> Title + inline metadata (`IMDb ★`, year, runtime, `HD`, `CC`) -> full-width white `Play` + dark `Download` -> 1-line compact stream options strip (Quality / Audio / CC / Season / Episode) -> collapsible synopsis + inline Starring/Director -> 4-icon `.nf-action-bar` (`My List`, `Rate`, `Share`, `Watched`) -> red-bar `.nf-tabs` (`Episodes` | `More Like This` | `Details`).
- **Downloads & TV Remote**: Reuse `.nf-btn`, `.nf-progress`, `.nf-slider`, `.nf-badge`, `.nf-empty`, and `.nf-sheet`.
- **Bottom Navigation**: Flat `#121212` `.nf-bottom-nav` bar with 4 items (`Home`, `Downloads`, `Remote`, `Browser`).
