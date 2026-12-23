import type { Metadata } from 'next'

import { DesignSystemShowcase } from '@/features/design-system/design-system-showcase'

export const metadata: Metadata = {
  title: 'Sistem Desain',
  description:
    'Pratinjau internal token desain, status badge, komponen UI inti, dan layout shell Beresin.',
}

export default function DesignSystemPage() {
  return <DesignSystemShowcase />
}
