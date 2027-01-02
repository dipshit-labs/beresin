'use client'

import type {
  LexicalBlockNode,
  LexicalListItemNode,
  LexicalTermsDocument,
  TextFormatBitmask,
} from '@/lib/api/service-authoring-v2'

import { cn } from 'cn'
import { ArrowDown, ArrowUp, Link2, List, ListOrdered, Plus, Trash2, Type } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { Alert, Button, Dialog, Select, Textarea, TextInput } from '@/components/ui'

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
  readonly listStart: number
  readonly text: string
  readonly textFormat: TextFormatBitmask
}

const BLOCK_KIND_OPTIONS = [
  { label: 'Paragraf', value: 'paragraph' },
  { label: 'Subjudul H2', value: 'h2' },
  { label: 'Subjudul H3', value: 'h3' },
  { label: 'Subjudul H4', value: 'h4' },
  { label: 'Daftar poin', value: 'bullet' },
  { label: 'Daftar bernomor', value: 'number' },
] as const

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
        listStart: 1,
        text: serializeInlineNodesToMarkup(block.children),
        textFormat,
      }
    }
    if (block.type === 'heading') {
      return {
        blockId: block.blockId,
        items: [],
        kind: block.tag,
        listStart: 1,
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
      listStart: block.listType === 'number' ? block.start : 1,
      text: items.map(item => item.text).join('\n'),
      textFormat,
    }
  })
}

function buildListItemFromDraft(
  item: ListItemDraft,
  listValue: number,
  textFormat: TextFormatBitmask,
  prevItem?: LexicalListItemNode,
): LexicalListItemNode {
  const children = parseMarkupToInlineNodes(item.text, textFormat, prevItem?.children)
  const base = makeListItem(
    listValue,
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

function buildListBlockFromDraft(
  draft: BlockDraftView,
  kind: 'bullet' | 'number',
  previousBlock?: LexicalBlockNode,
): LexicalBlockNode {
  const prevItems = previousBlock?.type === 'list' ? previousBlock.children : []
  const prevById = new Map(prevItems.map(item => [item.blockId, item]))
  const draftItems =
    draft.items.length > 0 ? draft.items : [{ blockId: draft.blockId, text: draft.text }]
  const start =
    kind === 'number' && previousBlock?.type === 'list' && previousBlock.listType === 'number'
      ? previousBlock.start
      : 1
  const items = draftItems.map((item, index) => {
    const prevItem = prevById.get(item.blockId)
    const nextValue = prevItem?.value ?? start + index
    return buildListItemFromDraft(item, nextValue, draft.textFormat, prevItem)
  })
  const listBlock = makeListBlock(kind, items)
  if (previousBlock?.type !== 'list' || listBlock.type !== 'list') {
    return listBlock
  }
  return {
    ...listBlock,
    direction: previousBlock.direction,
    format: previousBlock.format,
    indent: previousBlock.indent,
    start: listBlock.listType === 'bullet' ? 1 : previousBlock.start,
  } as LexicalBlockNode
}

function buildBlockFromDraft(
  draft: BlockDraftView,
  previousBlock?: LexicalBlockNode,
): LexicalBlockNode {
  if (draft.kind === 'bullet' || draft.kind === 'number') {
    return buildListBlockFromDraft(draft, draft.kind, previousBlock)
  }

  const prevInline =
    previousBlock && previousBlock.type !== 'list' ? previousBlock.children : undefined
  const children = parseMarkupToInlineNodes(draft.text, draft.textFormat, prevInline)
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
            <span
              aria-hidden="true"
              className="text-ink-muted mt-2.5 flex w-6 shrink-0 items-center justify-end text-xs font-medium tabular-nums"
            >
              {block.kind === 'number' ? (
                `${block.listStart + itemIndex}.`
              ) : (
                <span className="bg-ink-muted inline-block size-1.5 rounded-full" />
              )}
            </span>
            <div className="min-w-0 flex-1">
              <label className="sr-only" htmlFor={itemId}>
                Butir {itemIndex + 1} pada blok ketentuan ke-{blockIndex + 1}
              </label>
              <Textarea
                aria-describedby={hasError ? `${idPrefix}-terms-alert` : undefined}
                aria-invalid={hasError ? true : undefined}
                className="min-h-11 resize-y py-2 text-sm"
                disabled={disabled}
                id={itemId}
                placeholder="Tulis isi butir ketentuan di sini."
                rows={1}
                value={item.text}
                onChange={event => onUpdateItem(itemIndex, event.target.value)}
                onFocus={() => onFocusItem(itemIndex)}
              />
            </div>
            <Button
              aria-label={`Hapus butir ${itemIndex + 1} pada blok ${blockIndex + 1}`}
              className="text-feedback-danger-fg mt-0.5 min-h-9 min-w-9 px-2"
              disabled={disabled || block.items.length <= 1}
              size="sm"
              variant="outline"
              onClick={() => onRemoveItem(itemIndex)}
            >
              <Trash2 aria-hidden="true" className="size-3.5" />
            </Button>
          </div>
        )
      })}
      <Button
        disabled={disabled}
        leftIcon={<Plus aria-hidden="true" className="size-3.5" />}
        size="sm"
        variant="outline"
        onClick={onAddItem}
      >
        Tambah butir
      </Button>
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
  readonly linkError: { readonly field: 'label' | 'url'; readonly message: string } | null
  readonly linkLabel: string
  readonly linkUrl: string
  readonly open: boolean
  readonly onInsert: () => void
  readonly onLabelChange: (value: string) => void
  readonly onOpenChange: (open: boolean) => void
  readonly onUrlChange: (value: string) => void
}) {
  const labelInputRef = useRef<HTMLInputElement>(null)
  const urlInputRef = useRef<HTMLInputElement>(null)
  const [errorFocusCount, setErrorFocusCount] = useState(0)

  useEffect(() => {
    if (errorFocusCount === 0 || !linkError) return
    if (linkError.field === 'label') {
      labelInputRef.current?.focus()
    } else {
      urlInputRef.current?.focus()
    }
  }, [errorFocusCount, linkError])

  function handleInsertClick() {
    onInsert()
    setErrorFocusCount(count => count + 1)
  }

  return (
    <Dialog
      description="Tautan harus memakai protokol https:// tanpa kredensial dan otomatis dibuka aman."
      open={open}
      size="sm"
      title="Sisipkan tautan HTTPS aman"
      onClose={() => onOpenChange(false)}
      footer={
        <>
          <Button size="sm" variant="outline" onClick={() => onOpenChange(false)}>
            Batal
          </Button>
          <Button size="sm" variant="primary" onClick={handleInsertClick}>
            Sisipkan tautan
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <TextInput
          ref={labelInputRef}
          error={linkError?.field === 'label' ? linkError.message : undefined}
          id={`${idPrefix}-link-label`}
          label="Teks tautan"
          placeholder="Panduan lisensi cetak"
          type="text"
          value={linkLabel}
          onChange={event => onLabelChange(event.target.value)}
        />
        <TextInput
          ref={urlInputRef}
          error={linkError?.field === 'url' ? linkError.message : undefined}
          id={`${idPrefix}-link-url`}
          label="Alamat HTTPS"
          placeholder="https://beresin.example/lisensi"
          type="url"
          value={linkUrl}
          onChange={event => onUrlChange(event.target.value)}
        />
      </div>
    </Dialog>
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
  const [linkError, setLinkError] = useState<{
    readonly field: 'label' | 'url'
    readonly message: string
  } | null>(null)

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
      setLinkError({ field: 'label', message: 'Isi label tautan terlebih dahulu.' })
      return
    }
    if (trimmedLabel.includes(']') || containsForbiddenExpression(trimmedLabel)) {
      setLinkError({
        field: 'label',
        message: 'Label tautan tidak boleh berisi tanda "]" atau sintaks ekspresi mentah.',
      })
      return
    }
    if (!isValidSafeHttpsUrl(trimmedUrl)) {
      setLinkError({
        field: 'url',
        message: 'Gunakan tautan https:// yang valid tanpa spasi atau kredensial.',
      })
      return
    }
    const formattedUrl =
      trimmedUrl.includes('(') ||
      trimmedUrl.includes(')') ||
      trimmedUrl.includes('<') ||
      trimmedUrl.includes('>')
        ? `<${trimmedUrl.replace(/([\\>])/g, '\\$1')}>`
        : trimmedUrl
    appendToActiveTarget(`[${trimmedLabel}](${formattedUrl})`)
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
      const existingBlock = document.root.children[idx]
      if (draft.kind === 'bullet' || draft.kind === 'number') {
        if (existingBlock?.type === 'list') {
          let listChanged = false
          const nextItems = draft.items.map((item, itemIdx) => {
            const existingItem = existingBlock.children[itemIdx]
            if (!containsForbiddenExpression(item.text) && existingItem) {
              return existingItem
            }
            listChanged = true
            const nextValue = existingItem?.value ?? existingBlock.start + itemIdx
            return buildListItemFromDraft(
              { ...item, text: cleanText(item.text, mode) },
              nextValue,
              draft.textFormat,
              existingItem,
            )
          })
          if (!listChanged) return existingBlock
          return {
            ...existingBlock,
            children: nextItems,
          }
        }
        const cleanedItems = draft.items.map(item => ({
          ...item,
          text: containsForbiddenExpression(item.text) ? cleanText(item.text, mode) : item.text,
        }))
        return buildBlockFromDraft({ ...draft, items: cleanedItems }, existingBlock)
      }
      if (existingBlock && !containsForbiddenExpression(draft.text)) {
        return existingBlock
      }
      return buildBlockFromDraft({ ...draft, text: cleanText(draft.text, mode) }, existingBlock)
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
        className="border-border-subtle bg-surface-work flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2"
        role="toolbar"
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            aria-pressed={isBold}
            disabled={disabled}
            size="sm"
            variant="outline"
            onClick={() => toggleFormatBit(TEXT_FORMAT_BOLD)}
            className={cn(
              isBold &&
                'border-brand-primary bg-brand-primary-soft text-brand-primary hover:bg-brand-primary-soft',
            )}
          >
            Tebal
          </Button>
          <Button
            aria-pressed={isItalic}
            disabled={disabled}
            size="sm"
            variant="outline"
            onClick={() => toggleFormatBit(TEXT_FORMAT_ITALIC)}
            className={cn(
              isItalic &&
                'border-brand-primary bg-brand-primary-soft text-brand-primary hover:bg-brand-primary-soft',
            )}
          >
            Miring
          </Button>
          <Button
            aria-pressed={isUnderline}
            disabled={disabled}
            size="sm"
            variant="outline"
            onClick={() => toggleFormatBit(TEXT_FORMAT_UNDERLINE)}
            className={cn(
              isUnderline &&
                'border-brand-primary bg-brand-primary-soft text-brand-primary hover:bg-brand-primary-soft',
            )}
          >
            Garis bawah
          </Button>
          <Button
            disabled={disabled}
            leftIcon={<Link2 aria-hidden="true" className="size-3.5 shrink-0" />}
            size="sm"
            variant="outline"
            onClick={() => {
              setLinkError(null)
              setLinkDialogOpen(true)
            }}
          >
            Tautan HTTPS
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            disabled={disabled}
            leftIcon={<Plus aria-hidden="true" className="size-3.5 shrink-0" />}
            size="sm"
            variant="outline"
            onClick={() => addBlock('paragraph')}
          >
            Paragraf
          </Button>
          <Button
            disabled={disabled}
            leftIcon={<Type aria-hidden="true" className="size-3.5 shrink-0" />}
            size="sm"
            variant="outline"
            onClick={() => addBlock('h2')}
          >
            Subjudul
          </Button>
          <Button
            disabled={disabled}
            leftIcon={<List aria-hidden="true" className="size-3.5 shrink-0" />}
            size="sm"
            variant="outline"
            onClick={() => addBlock('bullet')}
          >
            Poin
          </Button>
          <Button
            disabled={disabled}
            leftIcon={<ListOrdered aria-hidden="true" className="size-3.5 shrink-0" />}
            size="sm"
            variant="outline"
            onClick={() => addBlock('number')}
          >
            Bernomor
          </Button>
        </div>
      </div>

      <div className="space-y-1.5">
        <p className="text-ink-secondary text-xs font-semibold">
          Sisipkan 5 field dinamis resmi (otomatis mengikuti revisi layanan)
        </p>
        <div className="flex flex-wrap gap-1.5">
          {DYNAMIC_FIELD_CATALOG.map(item => (
            <Button
              key={item.key}
              className="border-brand-primary-border bg-brand-primary-soft text-brand-primary hover:bg-mist min-h-8 rounded-full px-3 py-1 text-xs"
              disabled={disabled}
              size="sm"
              title={item.sampleHint}
              variant="outline"
              onClick={() => appendToActiveTarget(`[[field:${item.key}]]`)}
            >
              + {item.label}
            </Button>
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
              className={cn(
                'bg-surface-card rounded-xl border p-3 transition-colors duration-150',
                isSelected ? 'border-brand-primary' : 'border-border-subtle',
              )}
            >
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-end gap-2">
                  <div className="w-44">
                    <Select
                      className="min-h-8 py-1 text-xs font-medium"
                      disabled={disabled}
                      id={`${textareaId}-kind`}
                      label={`Jenis blok ${index + 1}`}
                      options={BLOCK_KIND_OPTIONS}
                      value={block.kind}
                      onValueChange={val => {
                        if (!val) return
                        updateBlockDraft(index, {
                          kind: val as BlockDraftView['kind'],
                        })
                      }}
                    />
                  </div>
                </div>

                <div className="flex items-center gap-1">
                  <Button
                    aria-label={`Pindahkan blok ${index + 1} ke atas`}
                    className="min-h-8 min-w-8 px-2"
                    disabled={disabled || index === 0}
                    size="sm"
                    variant="outline"
                    onClick={() => moveBlock(index, -1)}
                  >
                    <ArrowUp aria-hidden="true" className="size-3.5" />
                  </Button>
                  <Button
                    aria-label={`Pindahkan blok ${index + 1} ke bawah`}
                    className="min-h-8 min-w-8 px-2"
                    disabled={disabled || index === blockDrafts.length - 1}
                    size="sm"
                    variant="outline"
                    onClick={() => moveBlock(index, 1)}
                  >
                    <ArrowDown aria-hidden="true" className="size-3.5" />
                  </Button>
                  <Button
                    aria-label={`Hapus blok ${index + 1}`}
                    className="text-feedback-danger-fg min-h-8 min-w-8 px-2"
                    disabled={disabled || blockDrafts.length <= 1}
                    size="sm"
                    variant="outline"
                    onClick={() => removeBlock(index)}
                  >
                    <Trash2 aria-hidden="true" className="size-3.5" />
                  </Button>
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
                <div>
                  <label className="sr-only" htmlFor={textareaId}>
                    Isi blok ketentuan ke-{index + 1}
                  </label>
                  <Textarea
                    aria-describedby={activeErrorMessage ? `${idPrefix}-terms-alert` : undefined}
                    aria-invalid={activeErrorMessage ? true : undefined}
                    className="min-h-20 resize-y text-sm"
                    disabled={disabled}
                    id={textareaId}
                    placeholder="Tulis ketentuan layanan untuk klien. Gunakan tombol 5 field dinamis di atas."
                    rows={2}
                    value={block.text}
                    onChange={event => updateBlockDraft(index, { text: event.target.value })}
                    onFocus={() => setActiveBlockIndex(index)}
                  />
                </div>
              )}
            </div>
          )
        })}
      </div>

      {activeErrorMessage ? (
        <Alert
          description={activeErrorMessage}
          id={`${idPrefix}-terms-alert`}
          role="status"
          title="Dokumen ketentuan perlu diperbaiki"
          variant="danger"
          action={
            showExpressionQuickFix ? (
              <div className="flex flex-wrap gap-2">
                <Button
                  disabled={disabled}
                  size="sm"
                  variant="outline"
                  onClick={() => handleQuickFix('remove')}
                >
                  Hapus ekspresi tidak didukung
                </Button>
                <Button
                  disabled={disabled}
                  size="sm"
                  variant="outline"
                  onClick={() => handleQuickFix('replace')}
                >
                  Ganti ke Estimasi hari kerja
                </Button>
              </div>
            ) : undefined
          }
        />
      ) : null}

      <p className="text-ink-muted text-xs leading-relaxed text-pretty">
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
