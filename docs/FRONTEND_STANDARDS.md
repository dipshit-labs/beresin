# Frontend standards

Use this guide alongside `DESIGN.md` and the installed `better-*` skills (`better-interface`, `better-accessibility`, `better-colors`, `better-layout`, `better-motion`, `better-typography`, `better-ui`, `better-writing`) when implementing or reviewing UI in `apps/web`. Tokens, fonts, mascot variants, and full voice rules live in `DESIGN.md`.

## Application, state, and infrastructure

Reuse existing components in `apps/web/src/components/ui`, built on `@base-ui/react` and Tailwind CSS v4, before creating new ones. Favor existing library features over custom glue. Introduce a dependency only when a real consumer needs it, and do not mandate speculative infrastructure.

- **Fonts and class names.** Load shared `Nunito` and `Figtree` fonts once through `next/font/google`. Use npm `cn` from `https://github.com/shadcn-ui/cn` for class-name joining instead of a homemade joiner.
- **Local and shared state.** Use local React state by default. Use Zustand only when state is truly shared across distant components.
- **Forms, accessibility, and validation.** Use TanStack Form for complex forms. Require accessible labels, descriptions, error links, and keyboard focus across shared controls. Add schema validation, such as Zod, when useful. Split independently validated inputs into separate controls, such as separate location and timezone fields.
- **Server and URL state.** Use TanStack Query for interactive server state. Use `nuqs` for shareable URL state.
- **Auth, transport, and return paths.** Route auth and services through one tested HTTP v2 proxy with shared transport and providers. Keep tokens and safe return handling explicit.
- **Localization.** Use `next-intl` with feature-scoped messages in Indonesian only, locale `id`.
- **Restricted terms.** Evaluate Lexical for restricted-term editing or highlighting before building custom rich-text code.

## Anti-AI-slop UI hygiene

Keep every screen calm, literal, and grounded in creative studio work.

- Replace pulsing "live" dots, fake online indicators, and decorative status pills with plain text or clean layout separation.
- Replace gradient avatar circles and abstract SaaS blobs with flat two-tone creative-tool illustrations, real project thumbnails, or neutral schematic shapes.
- Keep the hero clear of eyebrow badges above the headline. Start directly with the primary heading, one mindset-focused subtitle, and one CTA.
- Show product previews as calm, low-fidelity schematic mockups. On the landing story flow, show only `Inbox` and `[ Terima order ]` as readable labels instead of crowding the frame with fake chat logs, charts, or feature-callout stickers.
- Leave prototype controls, scroll progress bars, and "scroll down" hints off live pages.
- Avoid dark-mode SaaS neon gradients, AI-chatbot bubble threads, and image-generator prompt boxes.

## SVG, motion, and scroll choreography

Test dynamic interactions in motion rather than relying on static CSS guesses.

- Set `transform-box: fill-box; transform-origin: center;` on every SVG eye group using `.cat-eye` or `.cat-eye-slow`. Without both properties, `scaleY(0.08)` collapses the eyes toward the SVG origin `(0, 0)`.
- Omit `.cat-eye` blink classes from tiny `StoryBadge` icons so small strokes stay steady while flying across scroll beats.
- Hide and reveal the fixed floating pill navbar with `transform: translateY` only. Keep opacity at `1` so the backdrop blur never flickers or smears over page sections.
- Pre-measure every label inside cycling inline pills (such as the hero role pill) using an invisible off-flow measurer before animating container width, so neighboring words never jump mid-sentence.
- Morph shared elements across scroll beats (such as `[ 🐱 Terima order ]` gliding into `WorkspaceMockup`) using measured container rects and continuous scroll progress. Avoid abrupt fade-out and fade-in cuts that break spatial continuity.
- Reserve generous vertical runway and explicit scroll holds inside sticky scroll stages so each beat has room to settle before advancing.
- Respect `prefers-reduced-motion: reduce` everywhere: disable looping keyframes, swap animated morphs for static stacked states, and drop button hover/active scaling.
- Use `overflow-x: clip` on `body` instead of `overflow-x: hidden`, because `hidden` breaks `position: sticky` on the story runway and reveal footer.

## Copywriting and placeholder hygiene

Follow the voice, language, and prose policy in [../DESIGN.md#voice--content-strategy](../DESIGN.md#voice--content-strategy) for every screen, label, error message, and sample card.

Before handoff, review the rendered copy of changed UI in context with `better-writing` across every relevant state, including default, loading, empty, error, confirmation, and success:

- Use language familiar to the reader on that screen.
- Make the next action and its consequence clear without reading a spec.
- Keep one consistent term for each concept across the flow.
- Show how to recover from every error.
- Trim redundant text, and preserve meaningful limits.

For placeholders, attachments, and currency:

- Never use recycled LLM fixture names: `Kopi Senja`, `Kedai Kopi`, `Kedai Rani`, `Toko Roti Pagi`, `Kebun Kota`, `Teh Sore`, `Acme`, `John Doe`.
- Rotate realistic commission categories and specs:
  - Poster and print: `Poster Konser A3, 300 DPI`, `Sampul Zine Musik Indie, PDF cetak`.
  - Illustration and stickers: `Ilustrasi Chibi 3 Pose, PNG 2048px`, `Paket Stiker Ekspresi 12 Pose`.
  - Packaging and identity: `Kemasan Keramik Lokal, Dieline AI`, `Panduan Warna Label Sabun, PDF`.
  - Realistic creative attachments: `moodboard.pdf`, `aset-brand.zip`, `sketsa-awal.png`, `revisi-palet.fig`.
- Format every Rupiah value with `Intl.NumberFormat("id-ID")` and `tabular-nums`, with no space after `Rp` (for example `Rp79.000`, `Rp450.000`).

## Visual and responsive verification

Run `better-interface` (and `better-accessibility` for keyboard, focus, and WCAG 2.2 checks) alongside real browser screenshots across both motion states and breakpoints before calling UI work done.

- Inspect settled states and intermediate animated or scroll states (mid-transition role swap, each `#alur` beat, pricing card left/right peeking cat hover, and mobile menu open). Do not judge motion choreography from a single initial capture or a fixed `450ms` delay.
- Check four widths: `1440px`, `1024px`, `768px`, and `320px`.
- Verify zero horizontal overflow at every width, readable text contrast on both `canvas` and `ink` surfaces, and adequate clearance so anchored content and floating elements never collide with the fixed pill navbar.
- Toggle `prefers-reduced-motion: reduce` and confirm the hero, story flow, pricing card, and FAQ remain complete and legible without motion.
- Check console errors and failed font loads (`Nunito` and `Figtree`) in the browser.
- Use Playwright polling against Mailpit when verifying transactional email flows.
