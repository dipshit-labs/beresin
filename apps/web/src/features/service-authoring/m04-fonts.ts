import localFont from 'next/font/local'

export const m04Nunito = localFont({
  display: 'swap',
  fallback: ['ui-rounded', 'Segoe UI', 'system-ui', 'sans-serif'],
  src: '../../assets/fonts/nunito-latin.woff2',
  variable: '--font-m04-display',
  weight: '400 800',
})

export const m04Figtree = localFont({
  display: 'swap',
  fallback: ['Segoe UI', 'system-ui', '-apple-system', 'sans-serif'],
  src: '../../assets/fonts/figtree-latin.woff2',
  variable: '--font-m04-sans',
  weight: '400 700',
})
