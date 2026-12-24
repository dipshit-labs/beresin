'use client'

import type { DraftFormState } from './inbox-helpers'
import type { Draft, Recommendation } from '@/lib/api'

import { useState } from 'react'

import { Tabs, TabsList, TabsTrigger } from '@/components/ui'

import { DraftEditorPanel } from './draft-editor-panel'
import { RecommendationSnapshotCard } from './recommendation-snapshot-card'

export interface CommissionDraftWorkspaceProps {
  readonly busy: boolean
  readonly draft?: Draft
  readonly editorRevision: number
  readonly fieldErrors: Readonly<Record<string, string>>
  readonly form: DraftFormState
  readonly formError: {
    readonly code: string
    readonly message: string
    readonly title: string
  } | null
  readonly isDirty: boolean
  readonly onDismissFormError: () => void
  readonly onFieldErrorsChange: (next: Record<string, string>) => void
  readonly onFormChange: (next: DraftFormState) => void
  readonly onReloadCommission: () => void
  readonly onSave: () => void
  readonly readOnly: boolean
  readonly saving: boolean
  readonly snapshot?: Recommendation
  readonly workspaceCurrency: string
}

export function CommissionDraftWorkspace({
  busy,
  draft,
  editorRevision,
  fieldErrors,
  form,
  formError,
  isDirty,
  onDismissFormError,
  onFieldErrorsChange,
  onFormChange,
  onReloadCommission,
  onSave,
  readOnly,
  saving,
  snapshot,
  workspaceCurrency,
}: CommissionDraftWorkspaceProps) {
  const [mobileTab, setMobileTab] = useState<'draft' | 'snapshot'>('draft')

  return (
    <section aria-label="Perbandingan Rekomendasi AI dan Editor Draf" className="space-y-4">
      <div className="lg:hidden">
        <Tabs value={mobileTab} onValueChange={next => setMobileTab(next as 'draft' | 'snapshot')}>
          <TabsList aria-label="Pilih tampilan Draf atau Rekomendasi AI">
            <TabsTrigger value="draft">Editor Draf</TabsTrigger>
            <TabsTrigger value="snapshot">Rekomendasi AI</TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 lg:items-start">
        <div className={mobileTab === 'snapshot' ? 'block' : 'hidden lg:block'}>
          <RecommendationSnapshotCard snapshot={snapshot} />
        </div>
        <div className={mobileTab === 'draft' ? 'block' : 'hidden lg:block'}>
          <DraftEditorPanel
            busy={busy}
            draft={draft}
            editorRevision={editorRevision}
            fieldErrors={fieldErrors}
            form={form}
            formError={formError}
            isDirty={isDirty}
            readOnly={readOnly}
            saving={saving}
            workspaceCurrency={workspaceCurrency}
            onDismissFormError={onDismissFormError}
            onFieldErrorsChange={onFieldErrorsChange}
            onFormChange={onFormChange}
            onReloadCommission={onReloadCommission}
            onSave={onSave}
          />
        </div>
      </div>
    </section>
  )
}
