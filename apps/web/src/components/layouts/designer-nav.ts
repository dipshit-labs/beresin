export type DesignerNavSection = 'inbox' | 'projects' | 'services' | 'settings'

export interface DesignerNavItemConfig {
  readonly badgeCount?: number
  readonly description: string
  readonly href: string
  readonly id: DesignerNavSection
  readonly label: string
}

export const DEFAULT_DESIGNER_NAV_ITEMS: readonly DesignerNavItemConfig[] = [
  {
    id: 'inbox',
    description: 'Permintaan masuk, analisis agen, dan draf proposal',
    href: '/workspace/inbox',
    label: 'Kotak Masuk',
  },
  {
    id: 'projects',
    description: 'Proyek aktif, milestone, tinjauan, dan penyerahan akhir',
    href: '/workspace/projects',
    label: 'Pelacak Proyek',
  },
  {
    id: 'services',
    description: 'Katalog layanan, harga, dan aturan layanan',
    href: '/workspace/services',
    label: 'Layanan',
  },
  {
    id: 'settings',
    description: 'Jam kerja, kapasitas, dan status penerimaan',
    href: '/workspace/settings',
    label: 'Pengaturan',
  },
]
