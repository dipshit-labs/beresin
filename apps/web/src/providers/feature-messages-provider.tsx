'use client'

import type { AbstractIntlMessages } from 'next-intl'
import type { ReactNode } from 'react'

import { NextIntlClientProvider, useMessages } from 'next-intl'
import { useMemo } from 'react'

import { APP_LOCALE, APP_TIMEZONE } from './locale'

export interface FeatureMessagesProviderProps {
  readonly children: ReactNode
  readonly messages: AbstractIntlMessages
}

function isMessageObject(value: unknown): value is AbstractIntlMessages {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function mergeMessages(
  base: AbstractIntlMessages,
  override: AbstractIntlMessages,
): AbstractIntlMessages {
  const merged: Record<string, AbstractIntlMessages | string> = { ...base }
  for (const [key, value] of Object.entries(override)) {
    const existing = merged[key]
    if (isMessageObject(existing) && isMessageObject(value)) {
      merged[key] = mergeMessages(existing, value)
    } else {
      merged[key] = value
    }
  }
  return merged
}

/**
 * Deep-merges a feature's own Indonesian message namespace into `next-intl` without requiring every
 * feature to edit one shared monolithic message file.
 */
export function FeatureMessagesProvider({ children, messages }: FeatureMessagesProviderProps) {
  const parentMessages = useMessages()
  const mergedMessages = useMemo<AbstractIntlMessages>(
    () => mergeMessages(parentMessages, messages),
    [messages, parentMessages],
  )

  return (
    <NextIntlClientProvider locale={APP_LOCALE} messages={mergedMessages} timeZone={APP_TIMEZONE}>
      {children}
    </NextIntlClientProvider>
  )
}
