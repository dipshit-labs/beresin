import localFont from 'next/font/local'

export const m01Nunito = localFont({
  display: 'swap',
  src: '../../assets/fonts/nunito-latin.woff2',
  variable: '--font-m01-display',
  weight: '400 800',
})

export const m01Figtree = localFont({
  display: 'swap',
  src: '../../assets/fonts/figtree-latin.woff2',
  variable: '--font-m01-sans',
  weight: '400 700',
})
