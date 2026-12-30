import type { Metadata } from 'next'

import { Figtree, Nunito } from 'next/font/google'

import { ToastProvider } from '@/components/ui/toast'

import './globals.css'

const nunito = Nunito({
  display: 'swap',
  subsets: ['latin'],
  variable: '--nunito',
  weight: ['600', '700', '800'],
})

const figtree = Figtree({
  display: 'swap',
  subsets: ['latin'],
  variable: '--figtree',
  weight: ['400', '500', '600', '700'],
})

export const metadata: Metadata = {
  description:
    'Satu tempat untuk menyusun kebutuhan, menyepakati aturan, dan memantau progres proyek dari permintaan masuk hingga selesai.',
  title: {
    default: 'Beresin. Kamu berkarya. Kami beresin.',
    template: '%s, Beresin',
  },
}

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html className={`${nunito.variable} ${figtree.variable} h-full antialiased`} lang="id">
      <body className="bg-surface-canvas text-ink-primary flex min-h-full flex-col">
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  )
}
