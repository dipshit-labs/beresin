import { cn } from 'cn'
import Image from 'next/image'

export interface BrandMarkProps {
  className?: string
  inverted?: boolean
  priority?: boolean
  size?: 'sm' | 'md' | 'lg'
  variant?: 'wordmark' | 'logo'
}

const MARK_DIMENSIONS: Record<
  NonNullable<BrandMarkProps['size']>,
  { badge: string; height: number; text: string; width: number }
> = {
  lg: {
    badge: 'size-10',
    height: 26,
    text: 'text-[1.55rem]',
    width: 28,
  },
  md: {
    badge: 'size-9',
    height: 22,
    text: 'text-[1.35rem]',
    width: 24,
  },
  sm: {
    badge: 'size-7.5',
    height: 18,
    text: 'text-[1.15rem]',
    width: 20,
  },
}

export function BrandMark({
  className,
  inverted = false,
  priority = false,
  size = 'md',
  variant = 'wordmark',
}: BrandMarkProps) {
  const dimensions = MARK_DIMENSIONS[size]
  const markImage = (
    <span
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-full',
        inverted ? 'bg-canvas p-1' : undefined,
        inverted && dimensions.badge,
      )}
    >
      <Image
        alt={variant === 'logo' ? 'Logo Beresin' : ''}
        aria-hidden={variant === 'logo' ? undefined : true}
        className="block shrink-0"
        height={dimensions.height}
        priority={priority}
        src="/brand/beresin-mark.svg"
        width={dimensions.width}
      />
    </span>
  )

  if (variant === 'logo') {
    return <span className={cn('inline-flex shrink-0 items-center', className)}>{markImage}</span>
  }

  return (
    <span
      className={cn(
        'font-display inline-flex shrink-0 items-center gap-2 leading-none font-bold tracking-[-0.04em]',
        inverted ? 'text-canvas' : 'text-ink-primary',
        dimensions.text,
        className,
      )}
    >
      {markImage}
      <span>beresin</span>
    </span>
  )
}
