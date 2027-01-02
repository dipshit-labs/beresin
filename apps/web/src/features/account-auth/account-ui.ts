import { cn } from 'cn'

export const ACCOUNT_HEADING_CLASS =
  'font-display text-ink-primary text-2xl leading-[1.15] font-bold tracking-[-0.025em] text-balance focus:outline-none'

export const ACCOUNT_PRIMARY_LINK_CLASS =
  'border-transparent bg-brand-primary text-brand-primary-foreground hover:bg-brand-primary-hover active:bg-brand-primary-active focus-visible:outline-ring-focus inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border px-4 py-2 text-sm font-medium whitespace-nowrap no-underline shadow-xs transition-colors focus-visible:outline-3 focus-visible:outline-offset-2'

export const ACCOUNT_OUTLINE_LINK_CLASS =
  'border-border-strong bg-surface-card text-ink-primary hover:bg-surface-hover active:bg-surface-muted focus-visible:outline-ring-focus inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border px-4 py-2 text-sm font-medium whitespace-nowrap no-underline shadow-xs transition-colors focus-visible:outline-3 focus-visible:outline-offset-2'

export const ACCOUNT_BACK_LINK_CLASS =
  'text-ink-secondary hover:text-ink-primary focus-visible:outline-ring-focus inline-flex items-center gap-1.5 rounded-md py-1 text-sm font-medium no-underline focus-visible:outline-3 focus-visible:outline-offset-2'

export type AccountBadgeTone = 'danger' | 'neutral' | 'success' | 'warning'

const BADGE_TONE_CLASSES: Record<AccountBadgeTone, string> = {
  danger: 'border-feedback-danger-border/40 bg-feedback-danger-bg text-feedback-danger-fg',
  neutral: 'border-border-subtle bg-surface-subtle text-ink-secondary',
  success: 'border-feedback-success-border bg-feedback-success-bg text-feedback-success-fg',
  warning: 'border-feedback-warning-border/40 bg-feedback-warning-bg text-feedback-warning-fg',
}

export function accountBadgeClass(tone: AccountBadgeTone, className?: string): string {
  return cn(
    'inline-flex items-center gap-1.5 self-start rounded-full border px-2.5 py-1 text-xs leading-tight font-semibold',
    BADGE_TONE_CLASSES[tone],
    className,
  )
}
