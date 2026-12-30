'use client'

import type {
  ApiTransport,
  Project,
  Review,
  ReviewDecision,
  WorkVersion,
  WorkVersionComment,
} from '@/lib/api'

import { cn } from 'cn'
import { Check, ClipboardCheck, FileCheck2, MessageSquare, RefreshCw, Send } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import {
  Alert,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  Textarea,
  useToast,
} from '@/components/ui'
import { PrivateFileList } from '@/features/workspace/projects/private-file-list'
import { REVIEW_STATUS_LABELS } from '@/features/workspace/projects/project-helpers'
import { isApiError, normalizeApiError } from '@/lib/api'
import { formatDateTimeWib } from '@/lib/format'

export interface GuestWorkVersionsSectionProps {
  readonly api: ApiTransport
  readonly commissionId: string
  readonly onCommentAdded: (workVersionId: string, comment: WorkVersionComment) => void
  readonly onConflictReload: () => void | Promise<void>
  readonly onDownloadFile?: (url: string, fileName: string) => void
  readonly onProjectUpdated: (project: Project) => void
  readonly onUnauthorized: () => void
  readonly project: Project
}

function ResolvedReviewItem({ review }: { readonly review: Review }) {
  return (
    <li className="border-border-subtle bg-surface-card space-y-1.5 rounded-lg border p-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span
          className={cn(
            'inline-flex rounded-full border px-2 py-0.5 font-medium',
            review.status === 'Approved'
              ? 'border-feedback-success-border bg-feedback-success-bg text-feedback-success-fg'
              : review.status === 'Changes Requested'
                ? 'border-feedback-warning-border bg-feedback-warning-bg text-feedback-warning-fg'
                : 'border-brand-primary-border bg-brand-primary-soft text-brand-primary',
          )}
        >
          {REVIEW_STATUS_LABELS[review.status]}
        </span>
        <span className="text-ink-muted">
          Diminta {formatDateTimeWib(review.requestedAt, { style: 'medium' })}
        </span>
      </div>
      {review.decisionNote ? (
        <p className="text-ink-primary leading-relaxed whitespace-pre-line">
          <span className="text-ink-muted font-medium">Catatan Anda: </span>
          {review.decisionNote}
        </p>
      ) : null}
    </li>
  )
}

function GuestReviewPanel({
  api,
  commissionId,
  includedRevisions,
  onConflictReload,
  onProjectUpdated,
  onUnauthorized,
  readOnly,
  review,
  usedRevisions,
  versionNumber,
}: {
  readonly api: ApiTransport
  readonly commissionId: string
  readonly includedRevisions: number
  readonly readOnly: boolean
  readonly review: Review
  readonly usedRevisions: number
  readonly versionNumber: number
  readonly onConflictReload: () => void | Promise<void>
  readonly onProjectUpdated: (project: Project) => void
  readonly onUnauthorized: () => void
}) {
  const { toast } = useToast()
  const [note, setNote] = useState('')
  const [noteError, setNoteError] = useState<string | null>(null)
  const [noteErrorFocusRequest, setNoteErrorFocusRequest] = useState(0)
  const [pendingDecision, setPendingDecision] = useState<ReviewDecision | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<{
    readonly isConflict: boolean
    readonly message: string
    readonly title: string
  } | null>(null)

  const reviewNoteRef = useRef<HTMLTextAreaElement>(null)
  const lockRef = useRef(false)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    if (noteErrorFocusRequest > 0 && noteError && !submitting) {
      reviewNoteRef.current?.focus()
    }
  }, [noteErrorFocusRequest, noteError, submitting])

  if (review.status !== 'Pending' || readOnly) {
    return <ResolvedReviewItem review={review} />
  }

  function handleChooseDecision(decision: ReviewDecision) {
    if (!note.trim()) {
      setNoteError(
        decision === 'requestChanges'
          ? 'Tuliskan catatan perubahan yang dibutuhkan sebelum meminta revisi.'
          : 'Tuliskan catatan singkat persetujuan Anda (wajib sesuai aturan tinjauan formal).',
      )
      setNoteErrorFocusRequest(count => count + 1)
      return
    }
    setNoteError(null)
    setSubmitError(null)
    setPendingDecision(decision)
  }

  async function handleConfirmDecision() {
    if (!pendingDecision || lockRef.current) {
      return
    }
    const chosen = pendingDecision
    const trimmedNote = note.trim()
    if (!trimmedNote) {
      setPendingDecision(null)
      setNoteError('Catatan tinjauan wajib diisi.')
      setNoteErrorFocusRequest(count => count + 1)
      return
    }

    lockRef.current = true
    setSubmitting(true)
    setSubmitError(null)

    try {
      const updatedProject = await api.decideProjectReview(commissionId, review.id, {
        decision: chosen,
        note: trimmedNote,
      })
      if (!mountedRef.current) {
        return
      }
      setPendingDecision(null)
      setNote('')
      onProjectUpdated(updatedProject)
      toast({
        title: chosen === 'approve' ? 'Versi karya disetujui' : 'Permintaan revisi tercatat',
        variant: 'success',
        description:
          chosen === 'approve'
            ? `Persetujuan Versi #${versionNumber} dicatat tanpa menambah hitungan revisi.`
            : `Revisi terpakai kini ${updatedProject.usedRevisions}/${updatedProject.currentTerms.includedRevisions}.`,
      })
    } catch (error) {
      if (!mountedRef.current) {
        return
      }
      if (isApiError(error) && (error.status === 401 || error.status === 403)) {
        onUnauthorized()
        return
      }
      const normalized = normalizeApiError(error, 'review')
      setSubmitError({
        isConflict: isApiError(error) && error.status === 409,
        message: normalized.message,
        title: normalized.title,
      })
      setPendingDecision(null)
    } finally {
      lockRef.current = false
      if (mountedRef.current) {
        setSubmitting(false)
      }
    }
  }

  const willReachLimit = usedRevisions + 1 >= includedRevisions

  return (
    <li className="border-brand-primary-border bg-brand-primary-soft/35 space-y-3 rounded-xl border p-3.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-brand-primary flex items-center gap-1.5 font-semibold">
          <ClipboardCheck aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
          <span>Tinjauan Formal Menunggu Keputusan Anda</span>
        </span>
        <span className="text-ink-muted tabular-nums">
          Revisi saat ini: {usedRevisions}/{includedRevisions}
        </span>
      </div>

      {submitError ? (
        <Alert
          description={submitError.message}
          title={submitError.title}
          variant="danger"
          onDismiss={() => setSubmitError(null)}
          action={
            submitError.isConflict ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => void onConflictReload()}
                leftIcon={
                  <RefreshCw aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
                }
              >
                Muat ulang
              </Button>
            ) : undefined
          }
        />
      ) : null}

      <Textarea
        ref={reviewNoteRef}
        required
        disabled={submitting}
        error={noteError ?? undefined}
        hint="Memilih Minta perubahan akan menambah hitungan revisi terpakai. Memilih Setujui tidak menambah revisi dan tidak menyelesaikan proyek."
        id={`guest-review-note-${review.id}`}
        label={`Catatan keputusan tinjauan Versi #${versionNumber}`}
        placeholder="Tuliskan umpan balik atau daftar perubahan yang Anda inginkan…"
        rows={3}
        value={note}
        onChange={event => {
          setNote(event.target.value)
          if (noteError) {
            setNoteError(null)
          }
        }}
      />

      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button
          disabled={submitting}
          size="sm"
          variant="outline"
          onClick={() => handleChooseDecision('requestChanges')}
        >
          Minta perubahan
        </Button>
        <Button
          disabled={submitting}
          leftIcon={<Check aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />}
          size="sm"
          variant="primary"
          onClick={() => handleChooseDecision('approve')}
        >
          Setujui versi ini
        </Button>
      </div>

      <ConfirmDialog
        cancelLabel="Batal"
        confirmVariant="primary"
        loading={submitting}
        open={pendingDecision !== null}
        onClose={() => setPendingDecision(null)}
        onConfirm={() => void handleConfirmDecision()}
        confirmLabel={
          pendingDecision === 'approve' ? 'Ya, setujui versi ini' : 'Ya, kirim permintaan perubahan'
        }
        description={
          pendingDecision === 'approve'
            ? 'Persetujuan ini mencatat bahwa versi karya sudah sesuai tanpa menambah hitungan revisi. Proyek baru selesai setelah Anda menerima penyerahan akhir.'
            : willReachLimit
              ? `Keputusan ini menambah hitungan revisi menjadi ${usedRevisions + 1}/${includedRevisions} (mencapai batas revisi termasuk). Desainer dapat menyarankan Penawaran Perubahan bila diperlukan penyesuaian lanjutan.`
              : `Keputusan ini akan menambah hitungan revisi terpakai menjadi ${usedRevisions + 1}/${includedRevisions} dan mengirim catatan Anda ke desainer.`
        }
        title={
          pendingDecision === 'approve'
            ? `Setujui Versi #${versionNumber}?`
            : `Minta perubahan untuk Versi #${versionNumber}?`
        }
      />
    </li>
  )
}

function GuestWorkVersionCard({
  api,
  commissionId,
  includedRevisions,
  onCommentAdded,
  onConflictReload,
  onDownloadFile,
  onProjectUpdated,
  onUnauthorized,
  readOnly,
  usedRevisions,
  version,
}: {
  readonly api: ApiTransport
  readonly commissionId: string
  readonly includedRevisions: number
  readonly readOnly: boolean
  readonly usedRevisions: number
  readonly version: WorkVersion
  readonly onCommentAdded: (workVersionId: string, comment: WorkVersionComment) => void
  readonly onConflictReload: () => void | Promise<void>
  readonly onDownloadFile?: (url: string, fileName: string) => void
  readonly onProjectUpdated: (project: Project) => void
  readonly onUnauthorized: () => void
}) {
  const { toast } = useToast()
  const [commentBody, setCommentBody] = useState('')
  const [commentError, setCommentError] = useState<string | null>(null)
  const [commentErrorFocusRequest, setCommentErrorFocusRequest] = useState(0)
  const [submittingComment, setSubmittingComment] = useState(false)

  const commentTextareaRef = useRef<HTMLTextAreaElement>(null)
  const lockRef = useRef(false)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    if (commentErrorFocusRequest > 0 && commentError && !submittingComment) {
      commentTextareaRef.current?.focus()
    }
  }, [commentErrorFocusRequest, commentError, submittingComment])

  async function handleSubmitComment() {
    if (lockRef.current || readOnly) {
      return
    }
    const trimmed = commentBody.trim()
    if (!trimmed) {
      setCommentError('Tuliskan komentar sebelum mengirim.')
      setCommentErrorFocusRequest(count => count + 1)
      return
    }

    lockRef.current = true
    setSubmittingComment(true)
    setCommentError(null)

    try {
      const created = await api.createGuestWorkVersionComment(commissionId, version.id, {
        body: trimmed,
      })
      if (!mountedRef.current) {
        return
      }
      setCommentBody('')
      onCommentAdded(version.id, created)
      toast({
        description: 'Komentar rutin terkirim tanpa mengurangi jatah revisi Anda.',
        title: 'Komentar terkirim',
        variant: 'success',
      })
    } catch (error) {
      if (!mountedRef.current) {
        return
      }
      if (isApiError(error) && (error.status === 401 || error.status === 403)) {
        onUnauthorized()
        return
      }
      const normalized = normalizeApiError(error, 'guest_portal')
      setCommentError(normalized.message)
      setCommentErrorFocusRequest(count => count + 1)
    } finally {
      lockRef.current = false
      if (mountedRef.current) {
        setSubmittingComment(false)
      }
    }
  }

  return (
    <li className="border-border-subtle bg-surface-card space-y-4 rounded-2xl border p-4">
      <div className="space-y-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="border-border-subtle bg-surface-subtle text-ink-primary rounded-md border px-2 py-0.5 font-mono text-xs font-semibold">
            Versi #{version.versionNumber}
          </span>
          <span className="text-ink-muted text-xs">
            Diunggah {formatDateTimeWib(version.createdAt)}
          </span>
        </div>
        {version.note ? (
          <p className="text-ink-primary text-sm leading-relaxed text-pretty whitespace-pre-line">
            {version.note}
          </p>
        ) : null}
      </div>

      {version.files.length > 0 ? (
        <PrivateFileList
          api={api}
          ariaLabel={`Berkas versi #${version.versionNumber}`}
          commissionId={commissionId}
          errorContext="guest_portal"
          files={version.files}
          onDownloadFile={onDownloadFile}
          onUnauthorized={onUnauthorized}
        />
      ) : null}

      {version.reviews.length > 0 ? (
        <div className="space-y-2">
          <h4 className="text-ink-primary text-xs font-semibold tracking-wide uppercase">
            Tinjauan Formal
          </h4>
          <ul className="space-y-2.5">
            {version.reviews.map(review => (
              <GuestReviewPanel
                key={review.id}
                api={api}
                commissionId={commissionId}
                includedRevisions={includedRevisions}
                readOnly={readOnly}
                review={review}
                usedRevisions={usedRevisions}
                versionNumber={version.versionNumber}
                onConflictReload={onConflictReload}
                onProjectUpdated={onProjectUpdated}
                onUnauthorized={onUnauthorized}
              />
            ))}
          </ul>
        </div>
      ) : null}

      <div className="border-border-subtle space-y-3 border-t pt-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-ink-primary flex items-center gap-1.5 text-xs font-semibold tracking-wide uppercase">
            <MessageSquare aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
            <span>Komentar Diskusi ({version.comments.length})</span>
          </h4>
          <span className="text-ink-muted text-[11px]">
            Komentar rutin tidak mengurangi jatah revisi
          </span>
        </div>

        {version.comments.length > 0 ? (
          <ul aria-label={`Komentar versi #${version.versionNumber}`} className="space-y-2">
            {version.comments.map(comment => (
              <li
                key={comment.id}
                className={cn(
                  'rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed',
                  comment.authorRole === 'client'
                    ? 'border-brand-primary-border bg-brand-primary-soft/50 text-ink-primary'
                    : 'border-border-subtle bg-surface-subtle/60 text-ink-primary',
                )}
              >
                <div className="mb-1 flex items-center justify-between gap-2">
                  <span className="font-semibold">
                    {comment.authorRole === 'client' ? 'Anda (Klien)' : 'Desainer'}
                  </span>
                  <span className="text-ink-muted text-[11px]">
                    {formatDateTimeWib(comment.createdAt, { style: 'medium' })}
                  </span>
                </div>
                <p className="whitespace-pre-line">{comment.body}</p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-ink-muted text-xs">Belum ada komentar diskusi pada versi ini.</p>
        )}

        {!readOnly ? (
          <div className="space-y-2">
            <Textarea
              ref={commentTextareaRef}
              disabled={submittingComment}
              error={commentError ?? undefined}
              id={`guest-comment-${version.id}`}
              label={`Komentar pada Versi #${version.versionNumber}`}
              placeholder="Tulis tanggapan atau pertanyaan rutin untuk desainer…"
              rows={2}
              value={commentBody}
              onChange={event => {
                setCommentBody(event.target.value)
                if (commentError) {
                  setCommentError(null)
                }
              }}
            />
            <div className="flex justify-end">
              <Button
                disabled={submittingComment}
                loading={submittingComment}
                size="sm"
                variant="outline"
                onClick={() => void handleSubmitComment()}
                leftIcon={
                  <Send aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
                }
              >
                Kirim komentar
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    </li>
  )
}

export function GuestWorkVersionsSection({
  api,
  commissionId,
  onCommentAdded,
  onConflictReload,
  onDownloadFile,
  onProjectUpdated,
  onUnauthorized,
  project,
}: GuestWorkVersionsSectionProps) {
  const isCompleted = project.status === 'Completed'

  return (
    <Card padding="lg">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FileCheck2
              aria-hidden="true"
              className="text-brand-primary size-4.5 shrink-0"
              strokeWidth={1.75}
            />
            <CardTitle>Progres, Versi Karya, &amp; Tinjauan Formal</CardTitle>
          </div>
          <span className="text-ink-muted font-mono text-xs tabular-nums">
            {project.workVersions.length} versi
          </span>
        </div>
        <CardDescription>
          Tinjau perkembangan karya dari desainer, unduh berkas privat, dan beri komentar diskusi
          tanpa mengurangi jatah revisi Anda.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-4">
        {project.workVersions.length === 0 ? (
          <p className="border-border-subtle bg-surface-subtle/40 text-ink-muted rounded-xl border border-dashed px-4 py-6 text-center text-sm">
            Desainer belum mengunggah versi karya. Pembaruan progres akan muncul di sini segera
            setelah dibagikan.
          </p>
        ) : (
          <ol aria-label="Daftar versi karya proyek" className="space-y-4">
            {[...project.workVersions].reverse().map(version => (
              <GuestWorkVersionCard
                key={version.id}
                api={api}
                commissionId={commissionId}
                includedRevisions={project.currentTerms.includedRevisions}
                readOnly={isCompleted}
                usedRevisions={project.usedRevisions}
                version={version}
                onCommentAdded={onCommentAdded}
                onConflictReload={onConflictReload}
                onDownloadFile={onDownloadFile}
                onProjectUpdated={onProjectUpdated}
                onUnauthorized={onUnauthorized}
              />
            ))}
          </ol>
        )}
      </CardContent>
    </Card>
  )
}
