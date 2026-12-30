'use client'

import type { ReactNode } from 'react'

import type {
  PublicResolvedLexicalTermsDocument,
  ResolvedLexicalBlockNode,
  ResolvedLexicalInlineNode,
  ResolvedLexicalTermsDocument,
} from '@/lib/api/service-authoring-v2'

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
    content = <strong className="font-semibold text-(--m04-ink-primary)">{content}</strong>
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
          className="m04-tabular rounded-[4px] bg-(--m04-accent-soft) px-1 py-0.5 font-medium text-(--m04-ink-primary)"
        >
          {node.renderedText}
        </span>
      )
    }
    // Safe HTTPS link node
    return (
      <a
        key={key}
        className="font-medium text-(--m04-accent) underline underline-offset-2 hover:text-(--m04-accent-hover)"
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
            <span key={cKey} className="m04-tabular font-medium">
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
      <p key={key} className="text-sm leading-relaxed text-(--m04-ink-secondary)">
        {renderInlineNodes(block.children, key)}
      </p>
    )
  }

  if (block.type === 'heading') {
    const className =
      block.tag === 'h2'
        ? 'text-base font-semibold text-(--m04-ink-primary)'
        : block.tag === 'h3'
          ? 'text-sm font-semibold text-(--m04-ink-primary)'
          : 'text-xs font-semibold tracking-wide uppercase text-(--m04-ink-secondary)'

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
        className="list-decimal space-y-1.5 pl-5 text-sm leading-relaxed text-(--m04-ink-secondary)"
        start={block.start}
      >
        {block.children.map(item => (
          <li key={item.blockId}>{renderInlineNodes(item.children, `${key}-${item.blockId}`)}</li>
        ))}
      </ol>
    )
  }

  return (
    <ul
      key={key}
      className="list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-(--m04-ink-secondary)"
    >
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
    return <p className="text-sm text-(--m04-ink-muted)">Ketentuan layanan belum tersedia.</p>
  }

  return (
    <div className={className ? `space-y-2.5 ${className}` : 'space-y-2.5'}>
      {document.root.children.map((block, index) => renderBlock(block, index))}
    </div>
  )
}
