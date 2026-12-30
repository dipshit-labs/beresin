---
version: alpha
colors:
  canvas: '#fcfbf7'
  paper: '#f4f2eb'
  white: '#ffffff'
  ink: '#123e35'
  pine: '#14604b'
  mist: '#e1efe6'
  mist-soft: '#eff7f1'
  mist-scroll: '#f3f8f5'
  mist-sidebar: '#f7faf8'
  butter: '#ffe895'
  butter-soft: '#fff9e2'
  pink: '#ffd7c6'
  pink-soft: '#fff2eb'
  mint: '#c2eed2'
  mint-soft: '#eaf8ef'
  coral: '#ee926c'
  primary: '{colors.pine}'
  secondary: '{colors.mist}'
  tertiary: '{colors.coral}'
  neutral: '{colors.paper}'
  surface: '{colors.canvas}'
  on-surface: '{colors.ink}'
  error: '{colors.pink}'
  focus-ring: '{colors.pine}'
  focus-ring-ink: '{colors.butter}'
  selection-bg: '{colors.butter}'
typography:
  headline-display-lg:
    fontFamily: Nunito
    fontSize: 5.05rem
    fontWeight: 700
    lineHeight: 1.06
    letterSpacing: '-0.042em'
  headline-display-sm:
    fontFamily: Nunito
    fontSize: 2.35rem
    fontWeight: 700
    lineHeight: 1.06
    letterSpacing: '-0.042em'
  headline-lg:
    fontFamily: Nunito
    fontSize: 3.6rem
    fontWeight: 700
    lineHeight: 1.1
    letterSpacing: '-0.032em'
  headline-sm:
    fontFamily: Nunito
    fontSize: 2.15rem
    fontWeight: 700
    lineHeight: 1.1
    letterSpacing: '-0.032em'
  headline-md:
    fontFamily: Nunito
    fontSize: 2rem
    fontWeight: 700
    lineHeight: 1.14
    letterSpacing: '-0.028em'
  headline-price-lg:
    fontFamily: Nunito
    fontSize: 3.2rem
    fontWeight: 700
    lineHeight: 1
    letterSpacing: '-0.025em'
    fontFeature: '"tnum" 1'
  headline-price-sm:
    fontFamily: Nunito
    fontSize: 2.45rem
    fontWeight: 700
    lineHeight: 1
    letterSpacing: '-0.025em'
    fontFeature: '"tnum" 1'
  body-lg:
    fontFamily: Figtree
    fontSize: 1.125rem
    fontWeight: 400
    lineHeight: 1.6
  body-md:
    fontFamily: Figtree
    fontSize: 1rem
    fontWeight: 400
    lineHeight: 1.6
  body-sm:
    fontFamily: Figtree
    fontSize: 0.875rem
    fontWeight: 400
    lineHeight: 1.5
  label-lg:
    fontFamily: Figtree
    fontSize: 1rem
    fontWeight: 500
    lineHeight: 1.25
  label-md:
    fontFamily: Figtree
    fontSize: 0.95rem
    fontWeight: 500
    lineHeight: 1.2
  label-sm:
    fontFamily: Figtree
    fontSize: 0.8125rem
    fontWeight: 600
    lineHeight: 1.2
spacing:
  xs: 8px
  sm: 12px
  md: 16px
  lg: 24px
  xl: 32px
  2xl: 48px
  3xl: 64px
  container-max: 1180px
  nav-max: 1060px
rounded:
  none: 0px
  sm: 12px
  md: 16px
  lg: 28px
  xl: 32px
  2xl: 36px
  full: 9999px
motion:
  state-change:
    duration: 160ms
    delay: 0ms
    timingFunction: 'cubic-bezier(0.19, 1, 0.22, 1)'
  accordion-fold:
    duration: 280ms
    delay: 0ms
    timingFunction: 'cubic-bezier(0.19, 1, 0.22, 1)'
  nav-toggle:
    duration: 300ms
    delay: 0ms
    timingFunction: ease-out
  nav-link-underline:
    duration: 420ms
    delay: 0ms
    timingFunction: 'cubic-bezier(0.19, 1, 0.22, 1)'
  underline-draw:
    duration: 680ms
    delay: 960ms
    timingFunction: 'cubic-bezier(0.19, 1, 0.22, 1)'
  surface-enter:
    duration: 550ms
    delay: 0ms
    timingFunction: 'cubic-bezier(0.19, 1, 0.22, 1)'
  surface-exit:
    duration: 150ms
    delay: 0ms
    timingFunction: 'cubic-bezier(0.2, 0, 0, 1)'
  cat-blink:
    duration: 4400ms
    delay: 0ms
    timingFunction: ease-in-out
  cat-blink-slow:
    duration: 4800ms
    delay: 0ms
    timingFunction: ease-in-out
components:
  button-primary:
    backgroundColor: '{colors.pine}'
    textColor: '{colors.white}'
    typography: '{typography.label-lg}'
    rounded: '{rounded.full}'
    padding: 14px
  button-primary-hover:
    backgroundColor: '{colors.ink}'
    textColor: '{colors.white}'
    rounded: '{rounded.full}'
  button-secondary:
    backgroundColor: '{colors.paper}'
    textColor: '{colors.ink}'
    typography: '{typography.label-lg}'
    rounded: '{rounded.full}'
    padding: 14px
  button-ink:
    backgroundColor: '{colors.ink}'
    textColor: '{colors.canvas}'
    typography: '{typography.label-lg}'
    rounded: '{rounded.full}'
    padding: 14px
  nav-pill:
    backgroundColor: '{colors.canvas}'
    textColor: '{colors.ink}'
    rounded: '{rounded.full}'
    padding: 10px
  nav-cta:
    backgroundColor: '{colors.mist}'
    textColor: '{colors.ink}'
    typography: '{typography.label-md}'
    rounded: '{rounded.full}'
    padding: 10px
  role-badge-butter:
    backgroundColor: '{colors.butter}'
    textColor: '{colors.ink}'
    rounded: '{rounded.full}'
  role-badge-pink:
    backgroundColor: '{colors.pink}'
    textColor: '{colors.ink}'
    rounded: '{rounded.full}'
  role-badge-mint:
    backgroundColor: '{colors.mint}'
    textColor: '{colors.ink}'
    rounded: '{rounded.full}'
  panel:
    backgroundColor: '{colors.canvas}'
    textColor: '{colors.ink}'
    rounded: '{rounded.lg}'
    padding: 24px
  bento-tile:
    backgroundColor: '{colors.white}'
    textColor: '{colors.ink}'
    rounded: '{rounded.xl}'
    padding: 24px
  pricing-card:
    backgroundColor: '{colors.canvas}'
    textColor: '{colors.ink}'
    rounded: '{rounded.2xl}'
    padding: 32px
  footer-ink:
    backgroundColor: '{colors.ink}'
    textColor: '{colors.canvas}'
    padding: 48px
---

## Overview

Beresin is a playful yet minimal studio workspace for Indonesian creative freelancers, including designers, illustrators, creators, and animators. The product takes tedious client back-and-forth off their desk so they can stay focused on creative work ("Kamu berkarya. Kami beresin.").

The visual identity uses warm off-white paper surfaces, deep forest ink, and flat pastel accents instead of a dark-mode SaaS dashboard, brutalist layout, AI chatbot, or image generator. UI primitives come from `@base-ui/react`, styling uses Tailwind CSS v4 `@theme` tokens, single-color UI icons use `lucide-react`, and brand illustrations use flat two-tone custom SVGs depicting creative tools and cats.

Follow the installed `better-*` skills as the governing guidelines when building or reviewing UI alongside this spec:

- `better-interface` for full screen, flow, or interface audits.
- `better-accessibility` for keyboard, focus, ARIA, forms, zoom, and motion compliance.
- `better-colors` for palette tokens and contrast checks.
- `better-layout` for grouping, alignment, responsive structure, and translation room.
- `better-motion` for animation choreography, timing, easing, and reduced motion.
- `better-typography` for type scale, spacing, wrapping, truncation, and punctuation.
- `better-ui` for surfaces, radii, shadows, optical alignment, and icon states.
- `better-writing` for interface copy, labels, errors, empty states, and confirmations.

## Colors

Apply `better-colors` for contrast checks and semantic token usage. Warm off-white `canvas` (`#fcfbf7`) grounds every page, paired with deep forest green `ink` (`#123e35`) for readable text, dark buttons, and the sticky footer. Forest pine `pine` (`#14604b`) marks primary actions, text links, and keyboard focus rings on light backgrounds.

Pastel accents carry distinct jobs without turning noisy:

- `paper` (`#f4f2eb`) fills secondary buttons and soft nested panels.
- `white` (`#ffffff`) elevates interactive bento cards and form inputs against `canvas`.
- `mist` (`#e1efe6`) tints calm studio sections and nav buttons; lighter tints `mist-soft` (`#eff7f1`), `mist-scroll` (`#f3f8f5`), and `mist-sidebar` (`#f7faf8`) pace scroll transitions and schematic workspace panels.
- `butter` (`#ffe895`) highlights text selections, role badges, and studio notes, with `butter-soft` (`#fff9e2`) for floating artifact cards.
- `pink` (`#ffd7c6`) marks warm peach accents, invalid form field tints, and role or illustration fills, with `pink-soft` (`#fff2eb`) for subtle pill tags.
- `mint` (`#c2eed2`) signals confirmations and fresh studio accents, with `mint-soft` (`#eaf8ef`) for floating confirmation cards.
- `coral` (`#ee926c`) draws the hand-drawn hero underline and small playful accents such as hearts, sparkles, and yarn.

Focus rings stay high-contrast on every background: `3px solid #14604b` with `4px` offset and a `4px` white halo on light sections, and `3px solid #ffe895` with `4px` offset and a `4px` `#123e35` halo inside `.surface-ink`.

## Typography

Apply `better-typography` for type scale, spacing, wrapping, truncation, and punctuation. Fonts load through `next/font/google` in `layout.tsx` using CSS variables `--nunito` and `--figtree`:

- Display headings and the lowercase `beresin` wordmark use **Nunito** weight `700`, with tight negative tracking (`-0.028em` to `-0.042em`), line height `1.06` to `1.18`, and `text-wrap: balance`.
- Body copy, buttons, navigation links, and labels use **Figtree** weights `400`, `500`, and `600`, with `text-wrap: pretty` on paragraphs.
- Hero `<h1>` scales with `clamp(2.75rem, 5.8vw, 5.05rem)` on desktop and `clamp(2.35rem, 10.2vw, 3.8rem)` at `max-width: 760px`.
- Section `.headline` scales with `clamp(2.15rem, 4.2vw, 3.6rem)` and tracking `-0.032em`.
- Rupiah amounts always use `tabular-nums` and `Intl.NumberFormat("id-ID")`, formatted without a space after `Rp` (for example `Rp79.000` and `Rp450.000`).

## Layout

Apply `better-layout` for grouping, alignment, reading order, and responsive structure, and `better-accessibility` for landmarks, focus flow, and zoom behavior. Content wraps inside `.wrap` (`width: min(1180px, 100% - clamp(32px, 8vw, 128px))`), centered horizontally with generous vertical breathing room between bands. `body` sets `overflow-x: clip` and `overflow-wrap: anywhere` to prevent horizontal scroll while keeping `position: sticky` working.

The marketing page follows a clear narrative cadence:

1. **Floating pill header**: Fixed centered pill (`max-width: 1060px`), rounded full from the very top of the page. On scroll down past `y = 72` (`delta > 6`), it hides via `transform: translateY` only; scrolling up (`delta < -6`) or opening the mobile menu reveals it immediately.
2. **Centered hero**: Single CTA (`Lihat cara kerja`), zero eyebrow badge above the headline, and a subtitle focused strictly on creative mindset. Beresin enters in `#alur` rather than in the hero subtitle.
3. **Scroll-locked 4-beat flow (`#alur`)**: An outer `h-[440svh]` runway wraps a `sticky top-0 h-svh` stage across four beats. Beat 1 introduces `Kenalin, Beresin.` with 5 story badges. Beat 2 flies the badges into an editorial sentence. Beat 3 shows `Semua brief siap kerja, tinggal [ 🐱 Terima order ]` over a warm dot-grid backdrop with creative project and file artifacts. Beat 4 morphs the same `[ 🐱 Terima order ]` pill into a large schematic `WorkspaceMockup` showing only `Inbox` and `[ Terima order ]` as text labels.
4. **Interactive bento grid (`#fitur`)**: Playful, focused previews for services toggling, revision tracking, and deterministic pricing calculation powered by `@base-ui/react` and Motion.
5. **Minimal pricing section (`#harga`)**: One plan inside a 2-column horizontal card (`Rp79.000` / `per bulan` and CTA on the left; `Sudah termasuk` and 4 concise sparkle lines on the right) over a flat two-tone studio background.
6. **FAQ and closing CTA**: Full-viewport FAQ using Base UI `Accordion` with smooth height folds, followed by a full-viewport single-CTA closing section.
7. **Sticky reveal footer**: Dark `bg-ink` `.surface-ink` footer sitting at `sticky bottom-0 z-0` behind the `z-10` `#content` wrapper, crowned by an oversized clipped lowercase `beresin` watermark wordmark.

## Elevation & Depth

Apply `better-ui` for surface separation, border radii, shadows, optical alignment, and icon states. Depth comes from soft forest-tinted shadows layered with whisper-thin `ink` borders instead of harsh gray drop shadows:

- `.panel`: `0 1px 2px #123e3508, 0 18px 46px -18px #123e351c, 0 0 0 1px #123e350a`.
- `.bento-tile`: `0 1px 2px #123e3508, 0 16px 40px -22px #123e3518, 0 0 0 1px #123e3509`.
- Floating navbar pill: `0 4px 20px -10px rgba(18, 62, 53, 0.12)` with `border-ink/8`, `bg-canvas/88`, and `backdrop-blur-md`.
- Pricing card: `0 28px 70px -28px rgba(9, 36, 29, 0.58)` with `border-ink/10`.
- Page `#content` curtain over sticky footer: `0 28px 60px -20px rgba(9, 36, 29, 0.45)`.

## Shapes

Rounded corners reinforce the friendly stationery feel across every layer:

- Buttons, nav container, inline role pills, and tags use full pills (`9999px`).
- Nested floating cards and sidebar containers use `16px` (`rounded-2xl`), while mobile menu links use `12px` (`rounded-xl`).
- Panels use `28px`, bento tiles use `32px`, and the primary pricing card uses `36px`.
- Brand illustrations stay strictly flat two-tone vector graphics depicting creative tools and cats: palette, stylus or pen nib, sketchbook, yarn ball, cat paw print, envelope, and color swatches. Clouds never appear anywhere in the visual system.

## Motion & Micro-interaction

Apply `better-motion` for animation intent, timing, easing, and reduced motion. Smooth scrolling uses Lenis paired with Motion physics constants:

- Easing curves: `EXPO_OUT = [0.19, 1, 0.22, 1]` and `EASE_OUT = [0.2, 0, 0, 1]`.
- Springs: `SPRING_SNAPPY` (`duration: 0.3, bounce: 0`), `SPRING_TAB` (`duration: 0.4, bounce: 0`), `SPRING_SOFT` (`duration: 0.48, bounce: 0`), and `SPRING_SCROLL` (`stiffness: 120, damping: 24, mass: 0.45`).
- Press feedback: `PRESS_SCALE = 0.96` on `:active`, subtle `scale: 1.025` on hover only under `@media (hover: hover)`.
- Hero role pill: Cycles `Desainer`, `Ilustrator`, `Kreator`, `Animator` every `4000ms` using pre-measured label widths so surrounding words never jump. The adjacent `HeroRoleCat` swaps costume `320ms` after the text changes.
- Hero coral underline: Draws over `680ms` with a `960ms` delay after initial render.
- Floating header hide and reveal: Uses `transform: translateY` only (`300ms ease-out`), keeping opacity locked at `1`.
- Accordion panels (`.fold`): Animate `--accordion-panel-height` over `280ms` using `EXPO_OUT`.
- Cat eye blink (`.cat-eye`, `.cat-eye-slow`): Applies `transform-box: fill-box` and `transform-origin: center` so `scaleY(0.08)` blinks each eye in place.
- Reduced motion: `@media (prefers-reduced-motion: reduce)` disables all transitions, animations, smooth scroll, and button hover/active scaling, and scroll-locked choreography falls back to a calm stacked static layout.

## Voice & Content Strategy

Write product and marketing copy in everyday Bahasa Indonesia. Address the reader as `kamu`. Use the words the person on this screen would use to describe their work. Keep a familiar English term when it reads more naturally than a translation. A term familiar to a creative professional may need a plain explanation for a first-time client.

Use specs and the glossary to understand what the product does. Choose labels for the action or decision the reader faces. Explain a rule through its effect on their work, including any limit, cost or commitment that matters before they act. Leave out implementation details and text that only repeats the controls.

Apply `better-writing` to labels, errors, empty states and confirmations.

Follow these prose and copywriting rules across UI copy, headings, labels, and docs:

- Use active voice and name the actor unless it does not matter.
- Put one idea in each sentence. Split any sentence the reader has to reread.
- Pick one name for each thing and repeat it instead of rotating synonyms.
- Say what the product does with concrete mechanisms or numbers. Cut generic claims that could fit any other product.
- Use plain words and cut filler (write "use" instead of "utilize" or "leverage", cut "in order to", "it is important to note that", trailing "-ing" filler phrases, vague attributions, forced triads, fake "from X to Y" ranges, and "not just X, but Y").
- Cut AI vocabulary (`additionally`, `crucial`, `delve`, `enhance`, `foster`, `landscape`, `pivotal`, `showcase`, `testament`, `underscore`, `vibrant`), abstract metaphor nouns (`substrate`, `wedge`, `vector`, `nexus`, `primitive`, `harness`, `surface`, `scaffolding`, `paradigm`, `ratchet`, `north star`, `flywheel`), decorative emojis, and figurative code descriptions.
- Use sentence case headings and straight quotes.
- Separate clauses with periods or commas instead of em dashes, en dashes, or hyphens used as dashes.
- Place colons only before a list or an example, never mid-sentence as a connector.
- Avoid bold labels followed by a colon that restate the line. A bold lead-in ending in a period that adds new detail works when needed.
- When a broad label hides what the reader needs to do, name the specific task.
- Keep live surfaces free of prototype chrome, debug notes, or scroll-instruction labels.
- Never use middle-dot separators, U+00B7, or lookalike decorative bullets in product-authored UI, metadata, examples, or prototypes. Prefer labels, layout, or ordinary punctuation such as commas and periods. Preserve user-entered data as submitted.
- Describe every commission, file, and quote using varied, grounded Indonesian creative work:
  - `Poster Konser A3, 300 DPI`, `Ilustrasi Chibi 3 Pose, PNG 2048px`, `Sampul Zine Musik Indie, PDF cetak`, `Paket Stiker Ekspresi 12 Pose`, `Kemasan Keramik Lokal, Dieline AI`, `moodboard.pdf`, `aset-brand.zip`, `sketsa-awal.png`.
- Never use recycled generic placeholder names (`Kopi Senja`, `Kedai Kopi`, `Kedai Rani`, `Toko Roti Pagi`, `Kebun Kota`, `Teh Sore`, `Acme`, `John Doe`).

## Components

- **Logo**: Courier cat mark inside a circular badge with generous ear clearance beside the lowercase `beresin` Nunito Bold wordmark. Supports an inverted light mode for the `bg-ink` footer.
- **HeroRoleCat**: Inline circular badge synced to the cycling hero role (`desainer`, `ilustrator`, `kreator`, `animator`) with costume and tool props.
- **PeekingCat**: Courier cat supporting 3 moods (`default`, `happy`, `starry`). On desktop pricing cards, `happy` (waving) peeks from the left edge and `starry` peeks from the right edge on hover or `focus-within`; default mood perches above FAQ or closing CTAs.
- **StoryBadge**: 5 flat two-tone circular icons (`brief`, `spark`, `price`, `slot`, `cat`) rendered without `.cat-eye` blink classes so small badges stay crisp during motion.
- **Buttons (`.press`)**: Pill-shaped actions built on `@base-ui/react` `Button` or Next `Link`, available in `pine` primary (hover `ink`), `paper` secondary, `mist` nav CTA (hover `mint`), and `ink` dark variants.
- **Pricing card**: 2-column horizontal `bg-canvas` `rounded-[36px]` card with `Rp79.000` / `per bulan` and primary CTA on the left, `Sudah termasuk` and 4 concise sparkle bullets on the right, and dual-side `PeekingCat` reveals on desktop.
- **WorkspaceMockup**: Calm, low-fidelity schematic view inside `#alur` showing only `Inbox` and `[ Terima order ]` as readable labels, paired with clean neutral placeholder bars and zero noisy metrics.
- **Headless interactive primitives**: Use `@base-ui/react` `Accordion`, `Dialog`, `Tabs`, `Field`, and `Switch` styled with `@theme` tokens and Motion transitions.
- **Shared UI system.** Reuse and adapt existing components in `apps/web/src/components/ui` before adding new ones. Keep form labels, descriptions, error links, and keyboard focus accessible, and separate independently validated inputs such as location and timezone. See [docs/FRONTEND_STANDARDS.md](docs/FRONTEND_STANDARDS.md) for class-name joining, state, proxy, localization, and testing standards.

## Do's and Don'ts

- **Do** build layouts with calm warm surfaces (`canvas`, `paper`, `mist`) and deep `ink` text so contrast stays strong and readable.
- **Do** pair every icon and illustration with the flat two-tone creative-tool and cat language (`palette`, `stylus`, `sketchbook`, `yarn`, `paw`, `envelope`, `swatch`).
- **Do** keep UI mockups calm and schematic, letting real creative project artifacts and file names carry the story.
- **Do** set `transform-box: fill-box; transform-origin: center;` on every blinking SVG eye element and honor `prefers-reduced-motion`.
- **Don't** add clouds, dark-mode SaaS glow gradients, AI-chatbot bubbles, or image-generator prompt boxes.
- **Don't** add eyebrow badges above the hero headline, pulsing live dots, decorative status pills, gradient avatar circles, or scroll-progress bars.
- **Don't** fade header opacity on scroll or let cycling inline pills shift surrounding words.
- **Don't** reuse cliché fixture names (`Kopi Senja`, `Kedai Kopi`, `Kedai Rani`, `Toko Roti Pagi`, `Kebun Kota`, `Teh Sore`, `Acme`, `John Doe`).
