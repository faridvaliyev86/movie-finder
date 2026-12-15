# Movie Finder Design System

Netflix-inspired mobile and Google TV UI architecture. Every screen and new feature composes tokens from `tokens.css` and primitives from `components.css`.

## Architecture (4 CSS layers)
`app/src/main/assets/style.css` imports four files in order:
1. `tokens.css` - Single source of truth for colors, spacing, radii, type scale, motion, and z-index (`--nf-*`, `--sp-*`, `--r-*`, `--fs-*`).
2. `components.css` - Reusable UI primitives prefixed with `.nf-*`.
3. `screens.css` - Screen-specific layouts composed strictly from tokens and `.nf-*` classes.
4. `tv.css` - Google TV 10-foot layout, left sidebar navigation, and D-pad `.tv-focus` states (`body.is-tv`).

## Design Rules
- Never hardcode hex colors, pixel radii, or arbitrary font sizes in `screens.css` or inline styles. Always reference `--nf-*`, `--sp-*`, `--r-*`, or `--fs-*`.
- Use `#000000` (`--nf-bg`) as the OLED canvas and `#141414` / `#222222` (`--nf-surface`, `--nf-surface-2`) for surfaces.
- Use Netflix Red `#E50914` (`--nf-red`) sparingly: brand `M` mark, progress bars, scrubber thumbs, active tab top indicator, live dots, and active switches.
- Primary Play actions are always solid white with black text (`.nf-btn--white`). Secondary actions are dark surface (`.nf-btn--dark`).
- Never bury primary playback actions below metadata. On Movie/Series Details, Play and Download MUST stay above the fold right beneath the 16:9 backdrop and title/meta line.
- Render remote catalog text with `textContent`, never `innerHTML`.

## Tokens (`tokens.css`)
- **Surfaces**: `--nf-bg`, `--nf-surface`, `--nf-surface-2`, `--nf-surface-3`, `--nf-overlay`.
- **Accents**: `--nf-red` (`#e50914`), `--nf-white` (`#ffffff`), `--nf-green` (`#46d369`), `--nf-gold` (`#f5c518`), `--nf-danger` (`#f87171`).
- **Text**: `--nf-text`, `--nf-text-2`, `--nf-text-3`.
- **Spacing (4px grid)**: `--sp-1` (4px) through `--sp-8` (32px).
- **Radii**: `--r-xs` (4px), `--r-sm` (6px), `--r-md` (10px), `--r-lg` (14px), `--r-sheet` (18px), `--r-pill` (999px).
- **Type scale**: `--fs-hero`, `--fs-title`, `--fs-section`, `--fs-body`, `--fs-sub`, `--fs-meta`, `--fs-micro`.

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

## Screen Patterns (`screens.css` & `tv.css`)
- **Home**: Sticky top bar (`M` logo, Surprise, Cast, Search, Settings) -> Scope tabs (`Movies`, `TV Shows`, `My List`) -> Refine filter row (`Genre`, `Year`, `Rating`, `Hide seen`, `Reset`) -> clickable Hero Banner -> `Continue Watching` rail -> Official IMDb rails, `Picked for You`, and Genre rails.
- **Themes**: Dark (OLED Night, default) and Light (Day), controlled via `data-theme="dark"|"light"` and synced with Android system dark mode when set to `Auto`.
- **Localization**: Full English (`en`) and Russian (`ru`) UI strings in `i18n.js`, switched live via `data-i18n` + `AppI18n.t()`.
- **Search**: Dedicated screen with instant search bar, recent search pills, and 3-column poster grid.
- **Movie / Series Details** (top bar hidden): 16:9 widescreen backdrop (overlay Back, Cast, Trailer chip) -> Title + inline metadata (`IMDb ★`, year, runtime or season count, genres, quality) -> full-width white `Play` + dark `Download` -> compact stream options strip (Quality / unified Audio / CC / Season / Episode) -> synopsis + Starring/Director -> `.nf-action-bar` (`My List`, `Rate`, `Share`, `TV App`) -> red-bar `.nf-tabs` (`Episodes` | `More Like This` | `Details`).
- **History, Downloads & TV Remote**: Reuse `.nf-btn`, `.nf-progress`, `.nf-slider`, `.nf-badge`, `.nf-empty`, and `.nf-sheet`. Remote volume bar uses `−` / `Mute` / `+` buttons.
- **Bottom Navigation (Phone)**: Flat `.nf-bottom-nav` bar with 4 items (`Home`, `History`, `Downloads`, `Remote`). On Google TV, replaced by the left `.tv-sidebar`.
