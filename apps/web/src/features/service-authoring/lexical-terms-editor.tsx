'use client'

import type {
  LexicalBlockNode,
  LexicalListItemNode,
  LexicalTermsDocument,
  TextFormatBitmask,
} from '@/lib/api/service-authoring-v2'

import { Dialog as BaseDialog } from '@base-ui/react/dialog'
import { ArrowDown, ArrowUp, Link2, List, ListOrdered, Plus, Trash2, Type, X } from 'lucide-react'
import { useState } from 'react'

import {
  containsForbiddenExpression,
  createBlockUuid,
  DYNAMIC_FIELD_CATALOG,
  isValidSafeHttpsUrl,
  makeHeadingBlock,
  makeListBlock,
  makeListItem,
  makeParagraphBlock,
  makeTextNode,
  parseMarkupToInlineNodes,
  replaceForbiddenExpressionsWithField,
  serializeInlineNodesToMarkup,
  stripForbiddenExpressionsFromText,
  TEXT_FORMAT_BOLD,
  TEXT_FORMAT_ITALIC,
  TEXT_FORMAT_UNDERLINE,
  validateLexicalTermsDocument,
} from './lexical-terms'

interface ListItemDraft {
  readonly blockId: string
  readonly text: string
}

interface BlockDraftView {
  readonly blockId: string
  readonly items: readonly ListItemDraft[]
  readonly kind: 'paragraph' | 'h2' | 'h3' | 'h4' | 'bullet' | 'number'
  readonly text: string
  readonly textFormat: TextFormatBitmask
}

function getBlockPrimaryFormat(block: LexicalBlockNode): TextFormatBitmask {
  const inline = block.type === 'list' ? block.children[0]?.children : block.children
  if (!inline) return 0
  for (const node of inline) {
    if (node.type === 'text') {
      return node.format
    }
  }
  return 0
}

function documentToBlockDrafts(doc: LexicalTermsDocument): BlockDraftView[] {
  return doc.root.children.map(block => {
    const textFormat = getBlockPrimaryFormat(block)
    if (block.type === 'paragraph') {
      return {
        blockId: block.blockId,
        items: [],
        kind: 'paragraph',
        text: serializeInlineNodesToMarkup(block.children),
        textFormat,
      }
    }
    if (block.type === 'heading') {
      return {
        blockId: block.blockId,
        items: [],
        kind: block.tag,
        text: serializeInlineNodesToMarkup(block.children),
        textFormat,
      }
    }
    const items: ListItemDraft[] = block.children.map(item => ({
      blockId: item.blockId,
      text: serializeInlineNodesToMarkup(item.children),
    }))
    return {
      blockId: items[0]?.blockId ?? createBlockUuid(),
      items,
      kind: block.listType === 'number' ? 'number' : 'bullet',
      text: items.map(item => item.text).join('\n'),
      textFormat,
    }
  })
}

function buildListItemFromDraft(
  item: ListItemDraft,
  index: number,
  textFormat: TextFormatBitmask,
  prevItem?: LexicalListItemNode,
): LexicalListItemNode {
  const children = parseMarkupToInlineNodes(item.text, textFormat)
  const base = makeListItem(
    index + 1,
    children.length > 0 ? children : [makeTextNode('', textFormat)],
    item.blockId,
  )
  if (!prevItem) return base
  return {
    ...base,
    direction: prevItem.direction,
    format: prevItem.format,
    indent: prevItem.indent,
  }
}

function buildBlockFromDraft(
  draft: BlockDraftView,
  previousBlock?: LexicalBlockNode,
): LexicalBlockNode {
  if (draft.kind === 'bullet' || draft.kind === 'number') {
    const prevItems = previousBlock?.type === 'list' ? previousBlock.children : []
    const prevById = new Map(prevItems.map(item => [item.blockId, item]))
    const draftItems =
      draft.items.length > 0 ? draft.items : [{ blockId: draft.blockId, text: draft.text }]
    const items = draftItems.map((item, index) =>
      buildListItemFromDraft(item, index, draft.textFormat, prevById.get(item.blockId)),
    )
    const listBlock = makeListBlock(draft.kind, items)
    if (previousBlock?.type === 'list' && listBlock.type === 'list') {
      if (listBlock.listType === 'bullet') {
        return {
          ...listBlock,
          direction: previousBlock.direction,
          format: previousBlock.format,
          indent: previousBlock.indent,
          start: 1,
        }
      }
      return {
        ...listBlock,
        direction: previousBlock.direction,
        format: previousBlock.format,
        indent: previousBlock.indent,
        start: previousBlock.start,
      }
    }
    return listBlock
  }

  const children = parseMarkupToInlineNodes(draft.text, draft.textFormat)
  const safeChildren = children.length > 0 ? children : [makeTextNode('', draft.textFormat)]
  const base =
    draft.kind === 'h2' || draft.kind === 'h3' || draft.kind === 'h4'
      ? makeHeadingBlock(draft.kind, safeChildren, draft.blockId)
      : makeParagraphBlock(safeChildren, draft.blockId)

  if (previousBlock && previousBlock.type !== 'list') {
    return {
      ...base,
      direction: previousBlock.direction,
      format: previousBlock.format,
      indent: previousBlock.indent,
    }
  }
  return base
}

function appendTokenToText(text: string, token: string): string {
  const sep = text.length > 0 && !text.endsWith(' ') && !text.endsWith('\n') ? ' ' : ''
  return `${text}${sep}${token}`
}

function hasAnyExpressionError(
  blockDrafts: readonly BlockDraftView[],
  validationCode: string | undefined,
): boolean {
  if (validationCode === 'unsupported_dynamic_field') return true
  for (const draft of blockDrafts) {
    if (draft.kind === 'bullet' || draft.kind === 'number') {
      if (draft.items.some(item => containsForbiddenExpression(item.text))) return true
    } else if (containsForbiddenExpression(draft.text)) {
      return true
    }
  }
  return false
}

function ListItemsFieldGroup({
  block,
  blockIndex,
  disabled,
  hasError,
  idPrefix,
  onAddItem,
  onFocusItem,
  onRemoveItem,
  onUpdateItem,
}: {
  readonly block: BlockDraftView
  readonly blockIndex: number
  readonly disabled: boolean
  readonly hasError: boolean
  readonly idPrefix: string
  readonly onAddItem: () => void
  readonly onFocusItem: (itemIndex: number) => void
  readonly onRemoveItem: (itemIndex: number) => void
  readonly onUpdateItem: (itemIndex: number, nextText: string) => void
}) {
  return (
    <div className="space-y-2">
      {block.items.map((item, itemIndex) => {
        const itemId = `${idPrefix}-block-${blockIndex}-item-${itemIndex}`
        return (
          <div key={item.blockId} className="flex items-start gap-2">
            <span className="m04-tabular mt-2.5 w-5 shrink-0 text-right text-xs font-medium text-(--m04-ink-muted)">
              {block.kind === 'number' ? `${itemIndex + 1}.` : '•'}
            </span>
            <div className="min-w-0 flex-1">
              <label className="sr-only" htmlFor={itemId}>
                Butir {itemIndex + 1} pada blok ketentuan ke-{blockIndex + 1}
              </label>
              <textarea
                aria-describedby={hasError ? `${idPrefix}-terms-alert` : undefined}
                aria-invalid={hasError ? 'true' : undefined}
                className="m04-input min-h-12 resize-y font-sans text-sm"
                disabled={disabled}
                id={itemId}
                placeholder="Tulis isi butir ketentuan di sini."
                rows={1}
                value={item.text}
                onChange={event => onUpdateItem(itemIndex, event.target.value)}
                onFocus={() => onFocusItem(itemIndex)}
              />
            </div>
            <button
              aria-label={`Hapus butir ${itemIndex + 1} pada blok ${blockIndex + 1}`}
              className="m04-btn mt-0.5 min-h-9 min-w-9 px-2 py-1 text-xs text-(--m04-danger-fg)"
              disabled={disabled || block.items.length <= 1}
              type="button"
              onClick={() => onRemoveItem(itemIndex)}
            >
              <Trash2 aria-hidden="true" className="size-3.5" />
            </button>
          </div>
        )
      })}
      <button
        className="m04-btn min-h-8 px-2.5 py-1 text-xs"
        disabled={disabled}
        type="button"
        onClick={onAddItem}
      >
        <Plus aria-hidden="true" className="size-3.5" />
        <span>Tambah butir</span>
      </button>
    </div>
  )
}

function SafeLinkDialog({
  idPrefix,
  linkError,
  linkLabel,
  linkUrl,
  onInsert,
  onLabelChange,
  onOpenChange,
  onUrlChange,
  open,
}: {
  readonly idPrefix: string
  readonly linkError: string | null
  readonly linkLabel: string
  readonly linkUrl: string
  readonly open: boolean
  readonly onInsert: () => void
  readonly onLabelChange: (value: string) => void
  readonly onOpenChange: (open: boolean) => void
  readonly onUrlChange: (value: string) => void
}) {
  return (
    <BaseDialog.Root open={open} onOpenChange={onOpenChange}>
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className="fixed inset-0 z-50 bg-(--m04-overlay) backdrop-blur-[1px]" />
        <BaseDialog.Viewport className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <BaseDialog.Popup className="m04-sheet w-full max-w-md p-5 shadow-xl focus:outline-none">
            <div className="mb-3 flex items-center justify-between gap-2">
              <BaseDialog.Title className="text-base font-semibold text-(--m04-ink-primary)">
                Sisipkan tautan HTTPS aman
              </BaseDialog.Title>
              <BaseDialog.Close
                aria-label="Tutup dialog tautan"
                className="m04-btn min-h-8 min-w-8 px-2 py-1"
              >
                <X aria-hidden="true" className="size-4" />
              </BaseDialog.Close>
            </div>
            <BaseDialog.Description className="mb-4 text-sm text-(--m04-ink-secondary)">
              Tautan harus memakai protokol https:// tanpa kredensial dan otomatis dibuka aman.
            </BaseDialog.Description>
            <div className="space-y-3">
              <div>
                <label
                  className="mb-1 block text-xs font-semibold text-(--m04-ink-primary)"
                  htmlFor={`${idPrefix}-link-label`}
                >
                  Teks tautan
                </label>
                <input
                  className="m04-input"
                  id={`${idPrefix}-link-label`}
                  placeholder="Panduan lisensi cetak"
                  type="text"
                  value={linkLabel}
                  onChange={event => onLabelChange(event.target.value)}
                />
              </div>
              <div>
                <label
                  className="mb-1 block text-xs font-semibold text-(--m04-ink-primary)"
                  htmlFor={`${idPrefix}-link-url`}
                >
                  Alamat HTTPS
                </label>
                <input
                  className="m04-input"
                  id={`${idPrefix}-link-url`}
                  placeholder="https://beresin.example/lisensi"
                  type="url"
                  value={linkUrl}
                  onChange={event => onUrlChange(event.target.value)}
                />
              </div>
              {linkError ? (
                <p className="text-xs font-medium text-(--m04-danger-fg)" role="alert">
                  {linkError}
                </p>
              ) : null}
              <div className="flex justify-end gap-2 pt-2">
                <BaseDialog.Close className="m04-btn">Batal</BaseDialog.Close>
                <button className="m04-btn m04-btn-primary" type="button" onClick={onInsert}>
                  Sisipkan tautan
                </button>
              </div>
            </div>
          </BaseDialog.Popup>
        </BaseDialog.Viewport>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  )
}

export interface LexicalTermsEditorProps {
  readonly disabled?: boolean
  readonly document: LexicalTermsDocument
  readonly idPrefix: string
  readonly onChange: (next: LexicalTermsDocument) => void
  readonly serverError?: string | null
}

export function LexicalTermsEditor({
  disabled = false,
  document,
  idPrefix,
  onChange,
  serverError,
}: LexicalTermsEditorProps) {
  const [activeBlockIndex, setActiveBlockIndex] = useState(0)
  const [activeItemIndex, setActiveItemIndex] = useState(0)
  const [linkDialogOpen, setLinkDialogOpen] = useState(false)
  const [linkLabel, setLinkLabel] = useState('')
  const [linkUrl, setLinkUrl] = useState('https://')
  const [linkError, setLinkError] = useState<string | null>(null)

  const blockDrafts = documentToBlockDrafts(document)
  const safeActiveIndex = Math.min(activeBlockIndex, Math.max(0, blockDrafts.length - 1))
  const validationErr = validateLexicalTermsDocument(document)
  const activeErrorMessage = validationErr?.message ?? serverError ?? null
  const showExpressionQuickFix = hasAnyExpressionError(blockDrafts, validationErr?.code)

  function emitBlocks(nextBlocks: readonly LexicalBlockNode[]) {
    onChange({
      editor: 'lexical',
      schemaVersion: 1,
      root: {
        ...document.root,
        children: nextBlocks,
      },
    })
  }

  function updateBlockDraft(index: number, patch: Partial<BlockDraftView>) {
    const current = blockDrafts[index]
    if (!current) return
    const nextKind = patch.kind ?? current.kind
    let nextItems = patch.items ?? current.items
    let nextText = patch.text ?? current.text

    if ((nextKind === 'bullet' || nextKind === 'number') && nextItems.length === 0) {
      const lines = current.text.split('\n').filter(line => line.trim().length > 0)
      nextItems =
        lines.length > 0
          ? lines.map((line, i) => ({
              blockId: i === 0 ? current.blockId : createBlockUuid(),
              text: line,
            }))
          : [{ blockId: current.blockId, text: current.text }]
    } else if (nextKind !== 'bullet' && nextKind !== 'number' && current.items.length > 0) {
      nextText = current.items.map(item => item.text).join('\n')
      nextItems = []
    }

    const merged: BlockDraftView = {
      ...current,
      ...patch,
      items: nextItems,
      kind: nextKind,
      text: nextText,
    }
    const nextBlocks = document.root.children.map((block, idx) =>
      idx === index ? buildBlockFromDraft(merged, block) : block,
    )
    emitBlocks(nextBlocks)
  }

  function appendToActiveTarget(token: string) {
    const current = blockDrafts[safeActiveIndex]
    if (!current) return
    if (current.kind === 'bullet' || current.kind === 'number') {
      const safeItem = Math.min(activeItemIndex, Math.max(0, current.items.length - 1))
      const nextItems = current.items.map((item, idx) =>
        idx === safeItem ? { ...item, text: appendTokenToText(item.text, token) } : item,
      )
      updateBlockDraft(safeActiveIndex, { items: nextItems })
      return
    }
    updateBlockDraft(safeActiveIndex, { text: appendTokenToText(current.text, token) })
  }

  function toggleFormatBit(bit: 1 | 2 | 8) {
    const current = blockDrafts[safeActiveIndex]
    if (!current) return
    const nextBitmask = (current.textFormat ^ bit) as TextFormatBitmask
    updateBlockDraft(safeActiveIndex, { textFormat: nextBitmask })
  }

  function handleInsertSafeLink() {
    const trimmedUrl = linkUrl.trim()
    const trimmedLabel = linkLabel.trim()
    if (!trimmedLabel) {
      setLinkError('Isi label tautan terlebih dahulu.')
      return
    }
    if (!isValidSafeHttpsUrl(trimmedUrl)) {
      setLinkError('Gunakan tautan https:// yang valid tanpa spasi atau kredensial.')
      return
    }
    appendToActiveTarget(`[${trimmedLabel}](${trimmedUrl})`)
    setLinkError(null)
    setLinkLabel('')
    setLinkUrl('https://')
    setLinkDialogOpen(false)
  }

  function addBlock(kind: BlockDraftView['kind']) {
    const newId = createBlockUuid()
    const newBlock =
      kind === 'bullet' || kind === 'number'
        ? makeListBlock(kind, [makeListItem(1, [makeTextNode('Poin ketentuan baru.')], newId)])
        : kind === 'h2' || kind === 'h3' || kind === 'h4'
          ? makeHeadingBlock(kind, [makeTextNode('Subjudul ketentuan')], newId)
          : makeParagraphBlock([makeTextNode('Tulis ketentuan tambahan di sini.')], newId)
    const nextBlocks = [...document.root.children, newBlock]
    emitBlocks(nextBlocks)
    setActiveBlockIndex(nextBlocks.length - 1)
    setActiveItemIndex(0)
  }

  function moveBlock(index: number, delta: -1 | 1) {
    const target = index + delta
    if (target < 0 || target >= document.root.children.length) return
    const nextBlocks = [...document.root.children]
    const [moved] = nextBlocks.splice(index, 1)
    if (!moved) return
    nextBlocks.splice(target, 0, moved)
    emitBlocks(nextBlocks)
    setActiveBlockIndex(target)
  }

  function removeBlock(index: number) {
    if (document.root.children.length <= 1) return
    const nextBlocks = document.root.children.filter((_, idx) => idx !== index)
    emitBlocks(nextBlocks)
    setActiveBlockIndex(Math.max(0, index - 1))
  }

  function cleanText(text: string, mode: 'remove' | 'replace'): string {
    return mode === 'remove'
      ? stripForbiddenExpressionsFromText(text) || 'Ketentuan layanan berlaku sesuai brief.'
      : replaceForbiddenExpressionsWithField(text, 'estimatedTurnaroundWorkingDays')
  }

  function handleQuickFix(mode: 'remove' | 'replace') {
    const nextBlocks = blockDrafts.map((draft, idx) => {
      if (draft.kind === 'bullet' || draft.kind === 'number') {
        const cleanedItems = draft.items.map(item => ({
          ...item,
          text: cleanText(item.text, mode),
        }))
        return buildBlockFromDraft({ ...draft, items: cleanedItems }, document.root.children[idx])
      }
      return buildBlockFromDraft(
        { ...draft, text: cleanText(draft.text, mode) },
        document.root.children[idx],
      )
    })
    emitBlocks(nextBlocks)
  }

  const activeDraft = blockDrafts[safeActiveIndex]
  const isBold = ((activeDraft?.textFormat ?? 0) & TEXT_FORMAT_BOLD) !== 0
  const isItalic = ((activeDraft?.textFormat ?? 0) & TEXT_FORMAT_ITALIC) !== 0
  const isUnderline = ((activeDraft?.textFormat ?? 0) & TEXT_FORMAT_UNDERLINE) !== 0

  return (
    <div className="space-y-3">
      <div
        aria-label="Alat format ketentuan layanan"
        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-(--m04-border-hairline) bg-(--m04-bg-work) p-2"
        role="toolbar"
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            aria-pressed={isBold}
            className={`m04-btn min-h-8 px-2.5 py-1 text-xs ${isBold ? 'border-(--m04-accent) bg-(--m04-accent-soft) text-(--m04-accent)' : ''}`}
            disabled={disabled}
            type="button"
            onClick={() => toggleFormatBit(TEXT_FORMAT_BOLD)}
          >
            Tebal
          </button>
          <button
            aria-pressed={isItalic}
            className={`m04-btn min-h-8 px-2.5 py-1 text-xs ${isItalic ? 'border-(--m04-accent) bg-(--m04-accent-soft) text-(--m04-accent)' : ''}`}
            disabled={disabled}
            type="button"
            onClick={() => toggleFormatBit(TEXT_FORMAT_ITALIC)}
          >
            Miring
          </button>
          <button
            aria-pressed={isUnderline}
            className={`m04-btn min-h-8 px-2.5 py-1 text-xs ${isUnderline ? 'border-(--m04-accent) bg-(--m04-accent-soft) text-(--m04-accent)' : ''}`}
            disabled={disabled}
            type="button"
            onClick={() => toggleFormatBit(TEXT_FORMAT_UNDERLINE)}
          >
            Garis bawah
          </button>
          <button
            className="m04-btn min-h-8 px-2.5 py-1 text-xs"
            disabled={disabled}
            type="button"
            onClick={() => {
              setLinkError(null)
              setLinkDialogOpen(true)
            }}
          >
            <Link2 aria-hidden="true" className="size-3.5 shrink-0" />
            <span>Tautan HTTPS</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            className="m04-btn min-h-8 px-2.5 py-1 text-xs"
            disabled={disabled}
            type="button"
            onClick={() => addBlock('paragraph')}
          >
            <Plus aria-hidden="true" className="size-3.5 shrink-0" />
            <span>Paragraf</span>
          </button>
          <button
            className="m04-btn min-h-8 px-2.5 py-1 text-xs"
            disabled={disabled}
            type="button"
            onClick={() => addBlock('h2')}
          >
            <Type aria-hidden="true" className="size-3.5 shrink-0" />
            <span>Subjudul</span>
          </button>
          <button
            className="m04-btn min-h-8 px-2.5 py-1 text-xs"
            disabled={disabled}
            type="button"
            onClick={() => addBlock('bullet')}
          >
            <List aria-hidden="true" className="size-3.5 shrink-0" />
            <span>Poin</span>
          </button>
          <button
            className="m04-btn min-h-8 px-2.5 py-1 text-xs"
            disabled={disabled}
            type="button"
            onClick={() => addBlock('number')}
          >
            <ListOrdered aria-hidden="true" className="size-3.5 shrink-0" />
            <span>Bernomor</span>
          </button>
        </div>
      </div>

      <div className="space-y-1.5">
        <p className="text-xs font-semibold text-(--m04-ink-secondary)">
          Sisipkan 5 field dinamis resmi (otomatis mengikuti revisi layanan)
        </p>
        <div className="flex flex-wrap gap-1.5">
          {DYNAMIC_FIELD_CATALOG.map(item => (
            <button
              key={item.key}
              className="m04-btn-chip"
              disabled={disabled}
              title={item.sampleHint}
              type="button"
              onClick={() => appendToActiveTarget(`[[field:${item.key}]]`)}
            >
              + {item.label}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-2.5">
        {blockDrafts.map((block, index) => {
          const isSelected = index === safeActiveIndex
          const textareaId = `${idPrefix}-block-${index}`
          const isList = block.kind === 'bullet' || block.kind === 'number'

          return (
            <div
              key={block.blockId}
              onFocus={() => setActiveBlockIndex(index)}
              className={`rounded-lg border p-3 transition-colors ${
                isSelected
                  ? 'border-(--m04-accent) bg-(--m04-bg-surface)'
                  : 'border-(--m04-border-hairline) bg-(--m04-bg-surface)'
              }`}
            >
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <label className="sr-only" htmlFor={`${textareaId}-kind`}>
                    Jenis blok ketentuan ke-{index + 1}
                  </label>
                  <select
                    className="m04-input min-h-8 w-auto py-1 text-xs font-medium"
                    disabled={disabled}
                    id={`${textareaId}-kind`}
                    value={block.kind}
                    onChange={event =>
                      updateBlockDraft(index, {
                        kind: event.target.value as BlockDraftView['kind'],
                      })
                    }
                  >
                    <option value="paragraph">Paragraf</option>
                    <option value="h2">Subjudul H2</option>
                    <option value="h3">Subjudul H3</option>
                    <option value="h4">Subjudul H4</option>
                    <option value="bullet">Daftar poin</option>
                    <option value="number">Daftar bernomor</option>
                  </select>
                  <span className="text-xs text-(--m04-ink-muted)">Blok {index + 1}</span>
                </div>

                <div className="flex items-center gap-1">
                  <button
                    aria-label={`Pindahkan blok ${index + 1} ke atas`}
                    className="m04-btn min-h-8 min-w-8 px-2 py-1 text-xs"
                    disabled={disabled || index === 0}
                    type="button"
                    onClick={() => moveBlock(index, -1)}
                  >
                    <ArrowUp aria-hidden="true" className="size-3.5" />
                  </button>
                  <button
                    aria-label={`Pindahkan blok ${index + 1} ke bawah`}
                    className="m04-btn min-h-8 min-w-8 px-2 py-1 text-xs"
                    disabled={disabled || index === blockDrafts.length - 1}
                    type="button"
                    onClick={() => moveBlock(index, 1)}
                  >
                    <ArrowDown aria-hidden="true" className="size-3.5" />
                  </button>
                  <button
                    aria-label={`Hapus blok ${index + 1}`}
                    className="m04-btn min-h-8 min-w-8 px-2 py-1 text-xs text-(--m04-danger-fg)"
                    disabled={disabled || blockDrafts.length <= 1}
                    type="button"
                    onClick={() => removeBlock(index)}
                  >
                    <Trash2 aria-hidden="true" className="size-3.5" />
                  </button>
                </div>
              </div>

              {isList ? (
                <ListItemsFieldGroup
                  block={block}
                  blockIndex={index}
                  disabled={disabled}
                  hasError={Boolean(activeErrorMessage)}
                  idPrefix={idPrefix}
                  onAddItem={() => {
                    const nextItems = [
                      ...block.items,
                      { blockId: createBlockUuid(), text: 'Butir ketentuan baru.' },
                    ]
                    updateBlockDraft(index, { items: nextItems })
                    setActiveItemIndex(nextItems.length - 1)
                  }}
                  onFocusItem={itemIndex => {
                    setActiveBlockIndex(index)
                    setActiveItemIndex(itemIndex)
                  }}
                  onRemoveItem={itemIndex => {
                    if (block.items.length <= 1) return
                    const nextItems = block.items.filter((_, idx) => idx !== itemIndex)
                    updateBlockDraft(index, { items: nextItems })
                    setActiveItemIndex(Math.max(0, itemIndex - 1))
                  }}
                  onUpdateItem={(itemIndex, nextText) => {
                    const nextItems = block.items.map((item, idx) =>
                      idx === itemIndex ? { ...item, text: nextText } : item,
                    )
                    updateBlockDraft(index, { items: nextItems })
                  }}
                />
              ) : (
                <>
                  <label className="sr-only" htmlFor={textareaId}>
                    Isi blok ketentuan ke-{index + 1}
                  </label>
                  <textarea
                    aria-describedby={activeErrorMessage ? `${idPrefix}-terms-alert` : undefined}
                    aria-invalid={activeErrorMessage ? 'true' : undefined}
                    className="m04-input min-h-20 resize-y font-sans text-sm"
                    disabled={disabled}
                    id={textareaId}
                    placeholder="Tulis ketentuan layanan untuk klien. Gunakan tombol 5 field dinamis di atas."
                    rows={2}
                    value={block.text}
                    onChange={event => updateBlockDraft(index, { text: event.target.value })}
                    onFocus={() => setActiveBlockIndex(index)}
                  />
                </>
              )}
            </div>
          )
        })}
      </div>

      {activeErrorMessage ? (
        <div
          className="space-y-2.5 rounded-lg border border-(--m04-danger-border) bg-(--m04-danger-bg) p-3 text-sm text-(--m04-danger-fg)"
          id={`${idPrefix}-terms-alert`}
          role="alert"
        >
          <p className="font-medium">{activeErrorMessage}</p>
          {showExpressionQuickFix ? (
            <div className="flex flex-wrap gap-2">
              <button
                className="m04-btn min-h-8 border-(--m04-danger-border) bg-white px-3 py-1 text-xs text-(--m04-danger-fg)"
                disabled={disabled}
                type="button"
                onClick={() => handleQuickFix('remove')}
              >
                Hapus ekspresi tidak didukung
              </button>
              <button
                className="m04-btn min-h-8 px-3 py-1 text-xs"
                disabled={disabled}
                type="button"
                onClick={() => handleQuickFix('replace')}
              >
                Ganti ke Estimasi hari kerja
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      <p className="text-xs leading-relaxed text-(--m04-ink-muted)">
        Hanya 5 field resmi di atas yang didukung. Sintaks ekspresi bebas seperti{' '}
        <code>{'{{...}}'}</code> atau <code>{'$' + '{...}'}</code> serta tautan non-HTTPS akan
        ditolak saat disimpan.
      </p>

      <SafeLinkDialog
        idPrefix={idPrefix}
        linkError={linkError}
        linkLabel={linkLabel}
        linkUrl={linkUrl}
        open={linkDialogOpen}
        onInsert={handleInsertSafeLink}
        onLabelChange={setLinkLabel}
        onOpenChange={setLinkDialogOpen}
        onUrlChange={setLinkUrl}
      />
    </div>
  )
}
