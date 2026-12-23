import type { Metadata } from 'next'

import { WorkspaceSettingsView } from '@/features/workspace/settings/workspace-settings-view'

export const metadata: Metadata = {
  title: 'Pengaturan Ruang Kerja',
  description:
    'Kelola mata uang, penerimaan global, jam kerja, kapasitas, dan aturan layanan bawaan.',
}

export default function WorkspaceSettingsPage() {
  return <WorkspaceSettingsView />
}
