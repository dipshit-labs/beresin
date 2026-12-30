'use client'

import type { CachedProjectUploadEntry } from './project-helpers'
import type { ApiTransport, Project, Review, WorkVersion, WorkVersionComment } from '@/lib/api'

import { cn } from 'cn'
import { CheckCircle2, ClipboardCheck, FileUp, MessageSquare, Send, Sparkles } from 'lucide-react'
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
  FileDropzone,
  Textarea,
  useToast,
} from '@/components/ui'
import { isApiError, normalizeApiError } from '@/lib/api'
import { formatDateTimeWib } from '@/lib/format'

import { PrivateFileList } from './private-file-list'
import {
  isUncertainSubmissionError,
  reconcileUncertainProjectSubmission,
  REVIEW_STATUS_LABELS,
  uploadProjectFilesWithCache,
} from './project-helpers'

export interface ProjectWorkVersionsSectionProps {
  readonly api: ApiTransport
  readonly onCommentAdded: (workVersionId: string, comment: WorkVersionComment) => void
  readonly onDownloadFile?: (url: string, fileName: string) => void
  readonly onReviewRequested: (workVersionId: string, review: Review) => void
  readonly onUnauthorized: () => void | Promise<void>
  readonly onWorkVersionCreated: (workVersion: WorkVersion) => void
  readonly project: Project
  readonly readOnly: boolean
}

function ReviewStatusChip({ status }: { readonly status: Review['status'] }) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium',
        status === 'Approved'
          ? 'border-feedback-success-border bg-feedback-success-bg text-feedback-success-fg'
          : status === 'Changes Requested'
            ? 'border-feedback-warning-border bg-feedback-warning-bg text-feedback-warning-fg'
            : 'border-brand-primary-border bg-brand-primary-soft text-brand-primary',
      )}
    >
      {REVIEW_STATUS_LABELS[status]}
    </span>
  )
}

function WorkVersionCardItem({
  api,
  commissionId,
  onCommentAdded,
  onDownloadFile,
  onRequestReviewClick,
  onUnauthorized,
  projectId,
  readOnly,
  requestingReviewId,
  version,
}: {
  readonly api: ApiTransport
  readonly commissionId: string
  readonly projectId: string
  readonly readOnly: boolean
  readonly requestingReviewId: string | null
  readonly version: WorkVersion
  readonly onCommentAdded: (workVersionId: string, comment: WorkVersionComment) => void
  readonly onDownloadFile?: (url: string, fileName: string) => void
  readonly onRequestReviewClick: (version: WorkVersion) => void
  readonly onUnauthorized: () => void | Promise<void>
}) {
  const { toast } = useToast()
  const [commentBody, setCommentBody] = useState('')
  const [commentError, setCommentError] = useState<string | null>(null)
  const [errorFocusRequest, setErrorFocusRequest] = useState(0)
  const [submittingComment, setSubmittingComment] = useState(false)
  const commentTextareaRef = useRef<HTMLTextAreaElement>(null)
  const submitLockRef = useRef(false)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    if (errorFocusRequest > 0 && commentError && !submittingComment) {
      commentTextareaRef.current?.focus()
    }
  }, [errorFocusRequest, commentError, submittingComment])

  const hasPendingReview = version.reviews.some(review => review.status === 'Pending')

  async function handleSubmitComment() {
    if (submitLockRef.current || readOnly) {
      return
    }
    const trimmed = commentBody.trim()
    if (!trimmed) {
      setCommentError('Tuliskan isi komentar sebelum mengirim.')
      setErrorFocusRequest(count => count + 1)
      return
    }

    setCommentError(null)
    submitLockRef.current = true
    setSubmittingComment(true)

    try {
      const created = await api.createDesignerWorkVersionComment(projectId, version.id, {
        body: trimmed,
      })
      if (!mountedRef.current) {
        return
      }
      setCommentBody('')
      onCommentAdded(version.id, created)
      toast({
        description: 'Komentar rutin terkirim tanpa mengubah hitungan revisi.',
        title: 'Komentar ditambahkan',
        variant: 'success',
      })
    } catch (error) {
      if (!mountedRef.current) {
        return
      }
      if (isApiError(error) && error.status === 401) {
        await onUnauthorized()
        if (!mountedRef.current) {
          return
        }
      }
      const normalized = normalizeApiError(error, 'project')
      setCommentError(normalized.message)
      setErrorFocusRequest(count => count + 1)
    } finally {
      submitLockRef.current = false
      if (mountedRef.current) {
        setSubmittingComment(false)
      }
    }
  }

  return (
    <li className="border-border-subtle bg-surface-card space-y-4 rounded-2xl border p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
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

        {!readOnly ? (
          <Button
            disabled={hasPendingReview || requestingReviewId !== null}
            loading={requestingReviewId === version.id}
            size="sm"
            variant="outline"
            onClick={() => onRequestReviewClick(version)}
            leftIcon={
              <ClipboardCheck aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
            }
          >
            {hasPendingReview ? 'Menunggu tinjauan' : 'Minta tinjauan formal'}
          </Button>
        ) : null}
      </div>

      {version.files.length > 0 ? (
        <PrivateFileList
          api={api}
          ariaLabel={`Berkas versi #${version.versionNumber}`}
          commissionId={commissionId}
          files={version.files}
          onDownloadFile={onDownloadFile}
          onUnauthorized={onUnauthorized}
        />
      ) : null}

      {version.reviews.length > 0 ? (
        <div className="border-border-subtle bg-surface-subtle/40 space-y-2.5 rounded-xl border p-3.5">
          <h4 className="text-ink-primary flex items-center gap-1.5 text-xs font-semibold tracking-wide uppercase">
            <CheckCircle2 aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
            <span>Tinjauan Formal ({version.reviews.length})</span>
          </h4>
          <ul className="space-y-2">
            {version.reviews.map(review => (
              <li
                key={review.id}
                className="border-border-subtle bg-surface-card space-y-1.5 rounded-lg border p-3 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <ReviewStatusChip status={review.status} />
                  <span className="text-ink-muted">
                    Diminta {formatDateTimeWib(review.requestedAt, { style: 'medium' })}
                  </span>
                </div>
                {review.decisionNote ? (
                  <p className="text-ink-primary leading-relaxed whitespace-pre-line">
                    <span className="text-ink-muted font-medium">Catatan klien: </span>
                    {review.decisionNote}
                  </p>
                ) : (
                  <p className="text-ink-secondary">
                    Menunggu klien memilih Setujui atau Minta perubahan di portal komisi privat.
                  </p>
                )}
                {review.decidedAt ? (
                  <p className="text-ink-muted">
                    Diputuskan {formatDateTimeWib(review.decidedAt, { style: 'medium' })}
                  </p>
                ) : null}
              </li>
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
            Komentar rutin tidak mengubah hitungan revisi
          </span>
        </div>

        {version.comments.length > 0 ? (
          <ul aria-label={`Komentar versi #${version.versionNumber}`} className="space-y-2">
            {version.comments.map(comment => (
              <li
                key={comment.id}
                className={cn(
                  'rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed',
                  comment.authorRole === 'designer'
                    ? 'border-brand-primary-border bg-brand-primary-soft/50 text-ink-primary'
                    : 'border-border-subtle bg-surface-subtle/60 text-ink-primary',
                )}
              >
                <div className="mb-1 flex items-center justify-between gap-2">
                  <span className="font-semibold">
                    {comment.authorRole === 'designer' ? 'Anda (Desainer)' : 'Klien'}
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
          <p className="text-ink-muted text-xs">Belum ada komentar pada versi ini.</p>
        )}

        {!readOnly ? (
          <div className="space-y-2">
            <Textarea
              ref={commentTextareaRef}
              disabled={submittingComment}
              error={commentError ?? undefined}
              id={`designer-comment-${version.id}`}
              label={`Tambah komentar untuk Versi #${version.versionNumber}`}
              placeholder="Tulis catatan diskusi rutin untuk klien…"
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

function buildWorkVersionPayload(
  trimmedNote: string,
  fileIds: readonly string[],
): { readonly fileIds?: readonly string[]; readonly note?: string } {
  if (trimmedNote && fileIds.length > 0) {
    return { fileIds, note: trimmedNote }
  }
  if (fileIds.length > 0) {
    return { fileIds }
  }
  return { note: trimmedNote }
}

export function ProjectWorkVersionsSection({
  api,
  onCommentAdded,
  onDownloadFile,
  onReviewRequested,
  onUnauthorized,
  onWorkVersionCreated,
  project,
  readOnly,
}: ProjectWorkVersionsSectionProps) {
  const { toast } = useToast()
  const [note, setNote] = useState('')
  const [selectedFiles, setSelectedFiles] = useState<File[]>([])
  const [uploadProgressLabel, setUploadProgressLabel] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [confirmReviewVersion, setConfirmReviewVersion] = useState<WorkVersion | null>(null)
  const [requestingReviewId, setRequestingReviewId] = useState<string | null>(null)
  const [reviewError, setReviewError] = useState<string | null>(null)

  const uploadCacheRef = useRef<WeakMap<File, CachedProjectUploadEntry>>(new WeakMap())
  const submitLockRef = useRef(false)
  const reviewLockRef = useRef(false)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  async function resolveUploadedFileIds(): Promise<string[]> {
    if (selectedFiles.length === 0) {
      return []
    }
    return uploadProjectFilesWithCache({
      api,
      cache: uploadCacheRef.current,
      files: selectedFiles,
      projectId: project.id,
      onProgress: label => {
        if (mountedRef.current) {
          setUploadProgressLabel(label)
        }
      },
    })
  }

  async function handleWorkVersionSubmitError(
    error: unknown,
    uploadedFileIds: readonly string[],
    existingWorkVersionIds: ReadonlySet<string>,
  ) {
    if (isApiError(error) && error.status === 401) {
      await onUnauthorized()
      if (!mountedRef.current) {
        return
      }
    }
    if (uploadedFileIds.length > 0 && isUncertainSubmissionError(error)) {
      const reconciled = await reconcileUncertainProjectSubmission({
        api,
        cache: uploadCacheRef.current,
        existingWorkVersionIds,
        fileIds: uploadedFileIds,
        files: selectedFiles,
        kind: 'work_version',
        projectId: project.id,
      })
      if (!mountedRef.current) {
        return
      }
      if (reconciled.kind === 'committed' && reconciled.workVersion) {
        setNote('')
        setSelectedFiles([])
        onWorkVersionCreated(reconciled.workVersion)
        toast({
          description: `Koneksi sempat terputus, tetapi Versi #${reconciled.workVersion.versionNumber} sudah tercatat di server.`,
          title: 'Pembaruan progres sudah tersimpan',
          variant: 'success',
        })
        return
      }
    }
    const normalized = normalizeApiError(error, 'upload')
    setFormError(normalized.message)
  }

  async function handlePostWorkVersion() {
    if (submitLockRef.current || readOnly) {
      return
    }
    const trimmedNote = note.trim()
    if (!trimmedNote && selectedFiles.length === 0) {
      setFormError('Isi catatan progres, lampirkan minimal satu berkas, atau keduanya.')
      return
    }

    setFormError(null)
    submitLockRef.current = true
    setSubmitting(true)

    const existingWorkVersionIds = new Set(project.workVersions.map(version => version.id))
    let uploadedFileIds: string[] = []
    try {
      uploadedFileIds = await resolveUploadedFileIds()
      if (!mountedRef.current) {
        return
      }
      setUploadProgressLabel('Menyimpan pembaruan progres…')

      const payload = buildWorkVersionPayload(trimmedNote, uploadedFileIds) as Parameters<
        ApiTransport['createProjectWorkVersion']
      >[1]
      const created = await api.createProjectWorkVersion(project.id, payload)
      if (!mountedRef.current) {
        return
      }

      setNote('')
      setSelectedFiles([])
      onWorkVersionCreated(created)
      toast({
        description: `Versi #${created.versionNumber} telah dibagikan ke portal klien tanpa menambah hitungan revisi.`,
        title: 'Pembaruan progres diunggah',
        variant: 'success',
      })
    } catch (error) {
      if (mountedRef.current) {
        await handleWorkVersionSubmitError(error, uploadedFileIds, existingWorkVersionIds)
      }
    } finally {
      submitLockRef.current = false
      if (mountedRef.current) {
        setSubmitting(false)
        setUploadProgressLabel(null)
      }
    }
  }

  async function handleConfirmRequestReview() {
    if (!confirmReviewVersion || reviewLockRef.current || readOnly) {
      return
    }
    const targetVersion = confirmReviewVersion
    reviewLockRef.current = true
    setReviewError(null)
    setRequestingReviewId(targetVersion.id)

    try {
      const review = await api.createProjectReview(project.id, targetVersion.id)
      if (!mountedRef.current) {
        return
      }
      setConfirmReviewVersion(null)
      onReviewRequested(targetVersion.id, review)
      toast({
        description: `Klien kini dapat memilih Setujui atau Minta perubahan pada Versi #${targetVersion.versionNumber}.`,
        title: 'Tinjauan formal diminta',
        variant: 'success',
      })
    } catch (error) {
      if (!mountedRef.current) {
        return
      }
      if (isApiError(error) && error.status === 401) {
        await onUnauthorized()
        if (!mountedRef.current) {
          return
        }
      }
      const normalized = normalizeApiError(error, 'review')
      setReviewError(normalized.message)
      setConfirmReviewVersion(null)
    } finally {
      reviewLockRef.current = false
      if (mountedRef.current) {
        setRequestingReviewId(null)
      }
    }
  }

  return (
    <Card padding="lg">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FileUp
              aria-hidden="true"
              className="text-brand-primary size-4.5 shrink-0"
              strokeWidth={1.75}
            />
            <CardTitle>Pembaruan Progres, Versi Karya, &amp; Tinjauan Formal</CardTitle>
          </div>
          <span className="text-ink-muted font-mono text-xs tabular-nums">
            {project.workVersions.length} versi karya
          </span>
        </div>
        <CardDescription>
          Unggah progres rutin (maks. 5 berkas PNG/JPG/WebP/PDF, 10 MB per berkas). Pembaruan rutin
          dan komentar diskusi tidak memerlukan persetujuan dan tidak menambah hitungan revisi.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-6">
        {!readOnly ? (
          <div className="border-border-subtle bg-surface-subtle/40 space-y-4 rounded-2xl border p-4">
            <h3 className="text-ink-primary flex items-center gap-1.5 text-sm font-semibold">
              <Sparkles aria-hidden="true" className="text-brand-primary size-4 shrink-0" />
              <span>Unggah Pembaruan Progres Baru</span>
            </h3>

            {formError ? (
              <Alert
                description={formError}
                title="Pembaruan belum dapat dikirim"
                variant="danger"
                onDismiss={() => setFormError(null)}
              />
            ) : null}

            <Textarea
              disabled={submitting}
              id="work-version-note"
              label="Catatan progres untuk klien"
              placeholder="Jelaskan perkembangan yang sudah dikerjakan pada versi ini…"
              rows={3}
              value={note}
              onChange={event => {
                setNote(event.target.value)
                if (formError) {
                  setFormError(null)
                }
              }}
            />

            <FileDropzone
              description="Seret dan lepaskan berkas progres ke sini, atau pilih dari perangkat Anda."
              disabled={submitting}
              files={selectedFiles}
              id="work-version-files"
              label="Berkas versi karya (privat)"
              onFilesChange={nextFiles => {
                setSelectedFiles(nextFiles)
                if (formError) {
                  setFormError(null)
                }
              }}
            />

            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-ink-muted text-xs">
                {uploadProgressLabel ??
                  'Berkas tersimpan privat dan dapat diunduh melalui tautan singkat terotorisasi.'}
              </p>
              <Button
                disabled={submitting}
                loading={submitting}
                loadingText={uploadProgressLabel ?? 'Mengunggah…'}
                variant="primary"
                onClick={() => void handlePostWorkVersion()}
                leftIcon={
                  <FileUp aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
                }
              >
                Bagikan versi karya
              </Button>
            </div>
          </div>
        ) : null}

        {reviewError ? (
          <Alert
            description={reviewError}
            title="Gagal meminta tinjauan formal"
            variant="danger"
            onDismiss={() => setReviewError(null)}
          />
        ) : null}

        {project.workVersions.length === 0 ? (
          <p className="border-border-subtle bg-surface-subtle/40 text-ink-muted rounded-xl border border-dashed px-4 py-6 text-center text-sm">
            Belum ada versi karya yang diunggah pada proyek ini.
          </p>
        ) : (
          <ol aria-label="Riwayat versi karya" className="space-y-4">
            {[...project.workVersions].reverse().map(version => (
              <WorkVersionCardItem
                key={version.id}
                api={api}
                commissionId={project.commissionId}
                projectId={project.id}
                readOnly={readOnly}
                requestingReviewId={requestingReviewId}
                version={version}
                onCommentAdded={onCommentAdded}
                onDownloadFile={onDownloadFile}
                onRequestReviewClick={setConfirmReviewVersion}
                onUnauthorized={onUnauthorized}
              />
            ))}
          </ol>
        )}
      </CardContent>

      <ConfirmDialog
        cancelLabel="Batal"
        confirmLabel="Kirim permintaan tinjauan"
        confirmVariant="primary"
        description="Klien akan diminta memberikan keputusan resmi Setujui atau Minta perubahan disertai catatan. Permintaan perubahan resmi menambah hitungan revisi terpakai, sedangkan persetujuan tidak menyelesaikan proyek."
        loading={requestingReviewId !== null}
        open={confirmReviewVersion !== null}
        onClose={() => setConfirmReviewVersion(null)}
        onConfirm={() => void handleConfirmRequestReview()}
        title={
          confirmReviewVersion
            ? `Minta tinjauan formal untuk Versi #${confirmReviewVersion.versionNumber}?`
            : 'Minta tinjauan formal?'
        }
      />
    </Card>
  )
}
