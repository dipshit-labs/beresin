import type { Metadata } from 'next'

import { Geist, Geist_Mono } from 'next/font/google'

import { ToastProvider } from '@/components/ui/toast'

import './globals.css'

const geistSans = Geist({
  subsets: ['latin'],
  variable: '--font-geist-sans',
})

const geistMono = Geist_Mono({
  subsets: ['latin'],
  variable: '--font-geist-mono',
})

export const metadata: Metadata = {
  description:
    'Satu tempat untuk menyusun kebutuhan, menyepakati aturan, dan memantau progres proyek dari pesanan masuk hingga selesai.',
  title: {
    default: 'Beresin — Urusannya beres. Fokusmu berkarya.',
    template: '%s · Beresin',
  },
}

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`} lang="id">
      <body className="bg-surface-canvas text-ink-primary flex min-h-full flex-col">
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  )
}
