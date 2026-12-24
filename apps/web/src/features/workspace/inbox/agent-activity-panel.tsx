'use client'

import type { AgentRun, ToolCall } from '@/lib/api'

import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Loader2,
  RefreshCw,
  Sparkles,
  XCircle,
} from 'lucide-react'

import {
  AgentStatusBadge,
  Alert,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui'
import { formatMoneyAmount } from '@/lib/catalog-helpers'
import { formatDateId } from '@/lib/format'

import {
  formatDurationMs,
  formatToolInputSummary,
  formatToolOutputSummary,
  WARNING_CODE_LABELS,
} from './inbox-helpers'

export interface AgentActivityPanelProps {
  readonly analysis: AgentRun | null
  readonly applyingCandidate: boolean
  readonly busy: boolean
  readonly canRerun: boolean
  readonly candidateDismissed: boolean
  readonly hasExistingDraft: boolean
  readonly isPolling: boolean
  readonly onApplyCandidate: () => void
  readonly onKeepCurrentDraft: () => void
  readonly onRerunClick: () => void
  readonly onRetryPolling: () => void
  readonly pollingError: { readonly message: string; readonly title: string } | null
  readonly rerunning: boolean
}

function ToolCallRow({ toolCall }: { readonly toolCall: ToolCall }) {
  const succeeded = toolCall.status === 'Succeeded'
  // Explicitly pick only contract-sanitized fields; never render hidden/unexpected reasoning fields.
  const inputSummaryText = formatToolInputSummary(toolCall.inputSummary)
  const outputSummaryText = formatToolOutputSummary(toolCall.outputSummary)

  return (
    <li className="border-border-subtle bg-surface-subtle/35 rounded-xl border p-3.5 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <code className="bg-surface-card border-border-subtle text-ink-primary rounded-md border px-2 py-0.5 font-mono text-xs font-semibold">
            {toolCall.toolName}
          </code>
          <span
            className={
              succeeded
                ? 'border-feedback-success-border bg-feedback-success-bg text-feedback-success-fg inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium'
                : 'border-feedback-danger-border bg-feedback-danger-bg text-feedback-danger-fg inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium'
            }
          >
            {succeeded ? (
              <CheckCircle2 aria-hidden="true" className="size-3 shrink-0" strokeWidth={2} />
            ) : (
              <XCircle aria-hidden="true" className="size-3 shrink-0" strokeWidth={2} />
            )}
            <span>{succeeded ? 'Berhasil' : 'Gagal'}</span>
          </span>
        </div>

        <span className="text-ink-muted inline-flex items-center gap-1 font-mono text-xs tabular-nums">
          <Clock aria-hidden="true" className="size-3 shrink-0" strokeWidth={1.75} />
          <span>{formatDurationMs(toolCall.durationMs)}</span>
        </span>
      </div>

      <dl className="mt-2.5 grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
        <div>
          <dt className="text-ink-muted">Ringkasan input</dt>
          <dd className="text-ink-primary mt-0.5 font-medium">{inputSummaryText}</dd>
        </div>
        <div>
          <dt className="text-ink-muted">Ringkasan hasil</dt>
          <dd className="text-ink-primary mt-0.5 font-medium">{outputSummaryText}</dd>
        </div>
      </dl>

      {toolCall.warningCodes.length > 0 ? (
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {toolCall.warningCodes.map(code => (
            <span
              key={code}
              className="border-feedback-warning-border bg-feedback-warning-bg text-feedback-warning-fg inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium"
            >
              <AlertTriangle aria-hidden="true" className="size-3 shrink-0" strokeWidth={1.75} />
              <span>{WARNING_CODE_LABELS[code]}</span>
            </span>
          ))}
        </div>
      ) : null}
    </li>
  )
}

export function AgentActivityPanel({
  analysis,
  applyingCandidate,
  busy,
  canRerun,
  candidateDismissed,
  hasExistingDraft,
  isPolling,
  onApplyCandidate,
  onKeepCurrentDraft,
  onRerunClick,
  onRetryPolling,
  pollingError,
  rerunning,
}: AgentActivityPanelProps) {
  const showCandidateBanner =
    Boolean(analysis?.candidate) &&
    !analysis?.invalidated &&
    analysis?.status === 'Completed' &&
    hasExistingDraft &&
    !candidateDismissed

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Activity
                aria-hidden="true"
                className="text-brand-primary size-4.5 shrink-0"
                strokeWidth={1.75}
              />
              <CardTitle>Aktivitas Commission Agent</CardTitle>
              {analysis ? (
                <AgentStatusBadge
                  invalidated={analysis.invalidated}
                  size="sm"
                  status={analysis.status}
                />
              ) : null}
            </div>
            <CardDescription>
              Daftar panggilan tool baca-saja yang dijalankan agen. Penalaran internal model tidak
              pernah ditampilkan.
            </CardDescription>
          </div>

          {canRerun ? (
            <Button
              disabled={busy}
              loading={rerunning}
              size="sm"
              variant="outline"
              onClick={onRerunClick}
              leftIcon={
                <RefreshCw aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
              }
            >
              Analisis ulang
            </Button>
          ) : null}
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {isPolling ? (
          <div
            aria-live="polite"
            className="border-status-agent-running-border bg-status-agent-running-bg text-status-agent-running-fg flex items-center gap-2.5 rounded-xl border border-dashed px-3.5 py-2.5 text-xs font-medium"
            role="status"
          >
            <Loader2 aria-hidden="true" className="size-4 shrink-0 animate-spin" strokeWidth={2} />
            <span>
              Memantau progres analisis Commission Agent secara otomatis setiap 2 detik… Suntingan
              Draf Anda tetap aman.
            </span>
          </div>
        ) : null}

        {pollingError ? (
          <Alert
            description={pollingError.message}
            title={pollingError.title}
            variant="warning"
            action={
              <Button
                size="sm"
                variant="outline"
                onClick={onRetryPolling}
                leftIcon={
                  <RefreshCw aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
                }
              >
                Coba lagi
              </Button>
            }
          />
        ) : null}

        {analysis?.status === 'Failed' ? (
          <Alert
            title="Analisis Commission Agent gagal"
            variant="danger"
            action={
              canRerun ? (
                <Button
                  disabled={busy}
                  loading={rerunning}
                  size="sm"
                  variant="outline"
                  onClick={onRerunClick}
                  leftIcon={
                    <RefreshCw
                      aria-hidden="true"
                      className="size-3.5 shrink-0"
                      strokeWidth={1.75}
                    />
                  }
                >
                  Analisis ulang
                </Button>
              ) : undefined
            }
            description={
              analysis.failure?.message ??
              'Analisis tidak dapat diselesaikan otomatis. Anda tetap dapat meninjau brief, menyusun Draf manual, atau menjalankan analisis ulang.'
            }
          />
        ) : null}

        {showCandidateBanner && analysis?.candidate ? (
          <Alert
            title="Rekomendasi analisis baru tersedia"
            variant="info"
            action={
              <div className="flex flex-wrap gap-2">
                <Button
                  disabled={busy}
                  loading={applyingCandidate}
                  size="sm"
                  variant="primary"
                  onClick={onApplyCandidate}
                  leftIcon={
                    <Sparkles aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
                  }
                >
                  Terapkan rekomendasi baru
                </Button>
                <Button disabled={busy} size="sm" variant="outline" onClick={onKeepCurrentDraft}>
                  Pertahankan Draf saat ini
                </Button>
              </div>
            }
            description={`Analisis ulang selesai tanpa menimpa Draf Anda saat ini. Ringkasan baru: ${analysis.candidate.recommendation.summary}${
              analysis.candidate.quote.totalAmount !== null
                ? ` · Estimasi total ${formatMoneyAmount(analysis.candidate.quote.totalAmount, analysis.candidate.quote.currency)}`
                : ' · Harga belum terselesaikan'
            } · Usulan kirim ${formatDateId(analysis.candidate.schedule.proposedDeliveryDate)}.`}
          />
        ) : null}

        {!analysis || analysis.toolCalls.length === 0 ? (
          <p className="border-border-subtle bg-surface-subtle/35 text-ink-muted rounded-xl border border-dashed p-4 text-xs">
            {isPolling
              ? 'Menunggu Commission Agent mencatat panggilan tool pertama…'
              : 'Belum ada log panggilan tool yang tercatat pada eksekusi ini.'}
          </p>
        ) : (
          <ol aria-label="Log panggilan tool Commission Agent" className="space-y-2.5">
            {analysis.toolCalls.map(toolCall => (
              <ToolCallRow key={toolCall.toolCallId} toolCall={toolCall} />
            ))}
          </ol>
        )}
      </CardContent>
    </Card>
  )
}
