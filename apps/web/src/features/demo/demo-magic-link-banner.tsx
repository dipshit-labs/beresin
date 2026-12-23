'use client'

import { Check, Copy, ExternalLink, Sparkles } from 'lucide-react'
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'

import { Button } from '@/components/ui'
import { cn } from '@/lib/cn'

import { resolveSafeAppUrl } from './url-safety'

export interface DemoMagicLinkBannerProps {
  readonly className?: string
  readonly description?: string
  readonly title?: string
  readonly url: string
}

function toAbsoluteDisplayUrl(raw: string): string {
  const trimmed = raw.trim()
  if (trimmed.startsWith('/') && typeof globalThis.window !== 'undefined') {
    return `${globalThis.window.location.origin}${trimmed}`
  }
  return trimmed
}

/**
 * Subtle helper banner shown exclusively in demo mode when the API returns a newly issued
 * `demoVerificationUrl` for a Guest Client. Never fabricated in live non-demo mode.
 */
export function DemoMagicLinkBanner({
  className,
  description = 'Mode demo menampilkan tautan verifikasi sekali pakai (berlaku 15 menit) agar Anda dapat langsung membuka portal klien tanpa membuka email.',
  title = 'Tautan verifikasi mode demo tersedia',
  url,
}: DemoMagicLinkBannerProps) {
  const safePath = resolveSafeAppUrl(url)

  const [copiedPath, setCopiedPath] = useState<string | null>(null)
  const [copyFailedPath, setCopyFailedPath] = useState<string | null>(null)
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const mountedRef = useRef(true)
  const latestPathRef = useRef<string | null>(safePath)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (resetTimerRef.current) {
        clearTimeout(resetTimerRef.current)
      }
    }
  }, [])

  useEffect(() => {
    latestPathRef.current = safePath
    if (resetTimerRef.current) {
      clearTimeout(resetTimerRef.current)
      resetTimerRef.current = null
    }
  }, [safePath])

  if (!safePath) {
    return null
  }

  const copied = copiedPath === safePath
  const copyFailed = copyFailedPath === safePath

  async function handleCopy() {
    if (!safePath) {
      return
    }
    const targetPath = safePath
    setCopyFailedPath(prev => (prev === targetPath ? null : prev))
    const textToCopy = toAbsoluteDisplayUrl(targetPath)
    try {
      await navigator.clipboard.writeText(textToCopy)
      if (!mountedRef.current || latestPathRef.current !== targetPath) {
        return
      }
      setCopiedPath(targetPath)
      if (resetTimerRef.current) {
        clearTimeout(resetTimerRef.current)
      }
      resetTimerRef.current = setTimeout(() => {
        if (mountedRef.current) {
          setCopiedPath(prev => (prev === targetPath ? null : prev))
        }
      }, 2500)
    } catch {
      if (!mountedRef.current || latestPathRef.current !== targetPath) {
        return
      }
      setCopyFailedPath(targetPath)
    }
  }

  return (
    <aside
      aria-label="Tautan verifikasi mode demo"
      className={cn(
        'border-brand-accent/35 bg-brand-accent-soft/70 text-ink-primary rounded-xl border p-4 shadow-xs',
        className,
      )}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 items-start gap-2.5">
          <div className="bg-surface-card text-brand-accent-foreground border-brand-accent/30 mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg border">
            <Sparkles aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
          </div>
          <div className="min-w-0 space-y-1">
            <p className="text-brand-accent-foreground text-xs font-semibold tracking-wide uppercase">
              {title}
            </p>
            <p className="text-ink-secondary text-xs leading-relaxed text-pretty">{description}</p>
            <p className="border-brand-accent/25 bg-surface-card/85 text-ink-primary mt-2 rounded-lg border px-2.5 py-1.5 font-mono text-xs break-all select-all">
              {safePath}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2 sm:pt-0.5">
          <Button
            size="sm"
            variant="outline"
            onClick={() => void handleCopy()}
            leftIcon={
              copied ? (
                <Check aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={2} />
              ) : (
                <Copy aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
              )
            }
          >
            {copied ? 'Tautan disalin' : 'Salin tautan'}
          </Button>

          <Link
            className="bg-brand-primary text-brand-primary-foreground hover:bg-brand-primary-hover focus-visible:outline-ring-focus inline-flex min-h-8 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium shadow-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2"
            href={safePath}
            referrerPolicy="no-referrer"
          >
            <span>Buka tautan verifikasi</span>
            <ExternalLink aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
          </Link>
        </div>
      </div>

      <p aria-live="polite" className="sr-only" role="status">
        {copied
          ? 'Tautan verifikasi demo berhasil disalin ke papan klip.'
          : copyFailed
            ? 'Gagal menyalin otomatis. Salin tautan secara manual dari kotak di atas.'
            : ''}
      </p>
      {copyFailed ? (
        <p className="text-feedback-warning-fg mt-2 text-xs">
          Browser menolak salin otomatis. Silakan salin tautan di atas secara manual.
        </p>
      ) : null}
    </aside>
  )
}
