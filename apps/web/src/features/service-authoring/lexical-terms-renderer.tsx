'use client'

import type { ReactNode } from 'react'

import type {
  PublicResolvedLexicalTermsDocument,
  ResolvedLexicalBlockNode,
  ResolvedLexicalInlineNode,
  ResolvedLexicalTermsDocument,
} from '@/lib/api/service-authoring-v2'

import { cn } from 'cn'
import { Fragment } from 'react'

import { TEXT_FORMAT_BOLD, TEXT_FORMAT_ITALIC, TEXT_FORMAT_UNDERLINE } from './lexical-terms'

function applyTextFormat(text: string, format: number): ReactNode {
  let content: ReactNode = text
  if ((format & TEXT_FORMAT_UNDERLINE) !== 0) {
    content = <span className="underline underline-offset-2">{content}</span>
  }
  if ((format & TEXT_FORMAT_ITALIC) !== 0) {
    content = <em>{content}</em>
  }
  if ((format & TEXT_FORMAT_BOLD) !== 0) {
    content = <strong className="text-ink-primary font-semibold">{content}</strong>
  }
  return content
}

function renderInlineNodes(
  nodes: readonly ResolvedLexicalInlineNode[],
  keyPrefix: string,
): ReactNode {
  return nodes.map((node, idx) => {
    const key = `${keyPrefix}-${idx}`
    if (node.type === 'text') {
      return <Fragment key={key}>{applyTextFormat(node.text, node.format)}</Fragment>
    }
    if (node.type === 'linebreak') {
      return <br key={key} />
    }
    if (node.type === 'resolved-dynamic-field') {
      return (
        <span
          key={key}
          className="bg-brand-primary-soft text-ink-primary rounded-sm px-1 py-0.5 font-medium tabular-nums"
        >
          {node.renderedText}
        </span>
      )
    }
    return (
      <a
        key={key}
        className="text-brand-primary hover:text-brand-primary-hover font-medium underline underline-offset-2"
        href={node.url}
        rel={node.rel}
        target={node.target ?? undefined}
        title={node.title ?? undefined}
      >
        {node.children.map((child, cIdx) => {
          const cKey = `${key}-c-${cIdx}`
          if (child.type === 'text') {
            return <Fragment key={cKey}>{applyTextFormat(child.text, child.format)}</Fragment>
          }
          return (
            <span key={cKey} className="font-medium tabular-nums">
              {child.renderedText}
            </span>
          )
        })}
      </a>
    )
  })
}

function renderBlock(block: ResolvedLexicalBlockNode, index: number): ReactNode {
  const key = `block-${index}`
  if (block.type === 'paragraph') {
    return (
      <p key={key} className="text-ink-secondary text-sm leading-relaxed text-pretty">
        {renderInlineNodes(block.children, key)}
      </p>
    )
  }

  if (block.type === 'heading') {
    const className =
      block.tag === 'h2'
        ? 'font-display text-ink-primary text-base font-bold tracking-[-0.02em]'
        : block.tag === 'h3'
          ? 'text-ink-primary text-sm font-semibold'
          : 'text-ink-secondary text-xs font-semibold tracking-wide uppercase'

    if (block.tag === 'h2') {
      return (
        <h3 key={key} className={className}>
          {renderInlineNodes(block.children, key)}
        </h3>
      )
    }
    if (block.tag === 'h3') {
      return (
        <h4 key={key} className={className}>
          {renderInlineNodes(block.children, key)}
        </h4>
      )
    }
    return (
      <h5 key={key} className={className}>
        {renderInlineNodes(block.children, key)}
      </h5>
    )
  }

  if (block.listType === 'number') {
    return (
      <ol
        key={key}
        className="text-ink-secondary list-decimal space-y-1.5 pl-5 text-sm leading-relaxed"
        start={block.start}
      >
        {block.children.map(item => (
          <li key={item.blockId}>{renderInlineNodes(item.children, `${key}-${item.blockId}`)}</li>
        ))}
      </ol>
    )
  }

  return (
    <ul key={key} className="text-ink-secondary list-disc space-y-1.5 pl-5 text-sm leading-relaxed">
      {block.children.map(item => (
        <li key={item.blockId}>{renderInlineNodes(item.children, `${key}-${item.blockId}`)}</li>
      ))}
    </ul>
  )
}

export interface LexicalTermsRendererProps {
  readonly className?: string
  readonly document: ResolvedLexicalTermsDocument | PublicResolvedLexicalTermsDocument
}

/**
 * Safely renders a resolved Lexical terms document without ever exposing `blockId`,
 * `sourcePolicyRef`, or raw HTML strings in the DOM.
 */
export function LexicalTermsRenderer({ className, document }: LexicalTermsRendererProps) {
  if (document.root.children.length === 0) {
    return <p className="text-ink-muted text-sm">Ketentuan layanan belum tersedia.</p>
  }

  return (
    <div className={cn('space-y-2.5', className)}>
      {document.root.children.map((block, index) => renderBlock(block, index))}
    </div>
  )
}
