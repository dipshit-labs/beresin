import Image from 'next/image'

import { cn } from '@/lib/cn'

export interface BrandMarkProps {
  className?: string
  priority?: boolean
  size?: 'sm' | 'md' | 'lg'
  variant?: 'wordmark' | 'logo'
}

const WORDMARK_DIMENSIONS: Record<
  NonNullable<BrandMarkProps['size']>,
  { height: number; width: number }
> = {
  lg: { height: 34, width: 129 },
  md: { height: 28, width: 106 },
  sm: { height: 22, width: 83 },
}

const LOGO_DIMENSIONS: Record<NonNullable<BrandMarkProps['size']>, number> = {
  lg: 44,
  md: 36,
  sm: 28,
}

export function BrandMark({
  className,
  priority = false,
  size = 'md',
  variant = 'wordmark',
}: BrandMarkProps) {
  if (variant === 'logo') {
    const dimension = LOGO_DIMENSIONS[size]
    return (
      <span className={cn('inline-flex shrink-0 items-center', className)}>
        <Image
          alt="Logo Beresin"
          className="dark:hidden"
          height={dimension}
          priority={priority}
          src="/brand/logo-light.svg"
          width={dimension}
        />
        <Image
          alt="Logo Beresin"
          className="hidden dark:block"
          height={dimension}
          priority={priority}
          src="/brand/logo-dark.svg"
          width={dimension}
        />
      </span>
    )
  }

  const { height, width } = WORDMARK_DIMENSIONS[size]
  return (
    <span className={cn('inline-flex shrink-0 items-center', className)}>
      <Image
        alt="Beresin"
        className="dark:hidden"
        height={height}
        priority={priority}
        src="/brand/wordmark-light.svg"
        width={width}
      />
      <Image
        alt="Beresin"
        className="hidden dark:block"
        height={height}
        priority={priority}
        src="/brand/wordmark-dark.svg"
        width={width}
      />
    </span>
  )
}
