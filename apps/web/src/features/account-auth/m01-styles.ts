/**
 * Tailwind CSS v4 theme-backed utility tokens aligned with approved reference #93 (04da86c): 90%
 * warm neutrals + deep ink, 8% pine green accent, 2% WCAG AA semantic status tones.
 */
export const M01_STYLES = {
  card: 'rounded-xl border border-warm-ink/11 bg-white shadow-sm',
  backLink:
    'inline-flex min-h-9 items-center gap-1.5 rounded-md p-1 text-sm font-medium text-warm-ink-secondary no-underline hover:text-warm-ink hover:underline',
  btnOutline:
    'inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-lg border border-warm-ink/25 bg-white px-4 py-2.5 text-[0.9375rem] font-semibold text-warm-ink no-underline transition-[background-color,border-color,transform] duration-150 ease-out hover:bg-warm-hover motion-safe:active:scale-[0.96] disabled:cursor-not-allowed disabled:opacity-55 disabled:active:scale-100',
  btnPrimary:
    'inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-lg border border-transparent bg-warm-pine px-4 py-2.5 text-[0.9375rem] font-semibold text-white no-underline transition-[background-color,transform] duration-150 ease-out hover:bg-warm-pine-hover motion-safe:active:scale-[0.96] disabled:cursor-not-allowed disabled:opacity-55 disabled:active:scale-100',
  chipDanger:
    'inline-flex items-center gap-1.5 rounded-full border border-warm-danger-border/38 bg-warm-danger-bg px-2.5 py-1 text-[0.8125rem] leading-tight font-semibold text-warm-danger-fg',
  chipNeutral:
    'inline-flex items-center gap-1.5 rounded-full border border-warm-ink/11 bg-warm-subtle px-2.5 py-1 text-[0.8125rem] leading-tight font-semibold text-warm-ink-secondary',
  chipSuccess:
    'inline-flex items-center gap-1.5 rounded-full border border-warm-pine/28 bg-warm-success-bg px-2.5 py-1 text-[0.8125rem] leading-tight font-semibold text-warm-success-fg',
  chipWarning:
    'inline-flex items-center gap-1.5 rounded-full border border-warm-warning-border/36 bg-warm-warning-bg px-2.5 py-1 text-[0.8125rem] leading-tight font-semibold text-warm-warning-fg',
  displayHeading:
    'font-display font-bold tracking-[-0.025em] leading-[1.15] text-warm-ink text-balance',
  input:
    'min-h-11 w-full rounded-lg border border-warm-ink/30 bg-white px-3 py-2.5 text-base leading-snug text-warm-ink placeholder:text-warm-ink-muted transition-[border-color,box-shadow] duration-150 ease-out focus-visible:border-warm-pine focus-visible:ring-3 focus-visible:ring-warm-pine/15 aria-invalid:border-warm-danger-fg aria-invalid:bg-warm-danger-surface sm:text-[0.9375rem]',
  noticeDanger:
    'flex items-start gap-2.5 rounded-[10px] border border-warm-danger-border/38 bg-warm-danger-bg px-3.5 py-3 text-sm leading-relaxed text-warm-danger-fg',
  noticeInfo:
    'flex items-start gap-2.5 rounded-[10px] border border-warm-pine/28 bg-warm-pine-soft px-3.5 py-3 text-sm leading-relaxed text-warm-ink',
  noticeSuccess:
    'flex items-start gap-2.5 rounded-[10px] border border-warm-pine/28 bg-warm-success-bg px-3.5 py-3 text-sm leading-relaxed text-warm-success-fg',
  noticeWarning:
    'flex items-start gap-2.5 rounded-[10px] border border-warm-warning-border/36 bg-warm-warning-bg px-3.5 py-3 text-sm leading-relaxed text-warm-warning-fg',
  skipLink:
    'fixed -top-24 start-4 z-50 rounded-lg bg-warm-ink px-4 py-2.5 text-sm font-semibold text-white no-underline focus-visible:top-3',
} as const
