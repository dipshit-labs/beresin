export interface MailpitMessageSummary {
  readonly ID: string
  readonly Subject: string
  readonly To: readonly { readonly Address: string }[]
}

export interface MailpitMessageDetail {
  readonly ID: string
  readonly Subject: string
  readonly Text: string
}

export interface CapturedAuthEmailLink {
  readonly hasQueryToken: boolean
  readonly messageId: string
  readonly path: string
  readonly returnTo: string | null
  readonly subject: string
  readonly url: string
}

const URL_PATTERN = /https?:\/\/[^\s<>"]+/g

function stripTrailingSlashes(url: string): string {
  return url.trim().replace(/\/+$/, '')
}

export function resolveMailpitBaseUrl(): string {
  return stripTrailingSlashes(process.env.E2E_MAILPIT_URL ?? 'http://127.0.0.1:8025')
}

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(5000),
  })
  if (!response.ok) {
    throw new Error(`Mailpit request to ${url} failed with HTTP ${response.status}`)
  }
  return (await response.json()) as T
}

function extractMatchingLink(
  detail: MailpitMessageDetail,
  expectedPath: '/auth/email-verification' | '/auth/password-reset',
): CapturedAuthEmailLink | null {
  const urls = detail.Text.match(URL_PATTERN) ?? []
  for (const candidate of urls) {
    const parsed = new URL(candidate)
    if (parsed.pathname !== expectedPath) {
      continue
    }
    const fragment = new URLSearchParams(parsed.hash.replace(/^#/, ''))
    const fragmentToken = fragment.get('token')?.trim() ?? ''
    const hasQueryToken = parsed.searchParams.has('token')
    if (fragmentToken.length > 0 || hasQueryToken) {
      return {
        hasQueryToken,
        messageId: detail.ID,
        path: parsed.pathname,
        returnTo: fragment.get('returnTo'),
        subject: detail.Subject,
        url: candidate,
      }
    }
  }
  return null
}

async function findMatchingMessage(
  mailpitUrl: string,
  recipient: string,
  expectedPath: '/auth/email-verification' | '/auth/password-reset',
  seenMessageIds: ReadonlySet<string> | undefined,
): Promise<CapturedAuthEmailLink | null> {
  const list = await fetchJson<{ readonly messages?: readonly MailpitMessageSummary[] }>(
    `${mailpitUrl}/api/v1/messages?limit=50`,
  )
  const messages = list.messages ?? []
  for (const msg of messages) {
    if (seenMessageIds?.has(msg.ID)) {
      continue
    }
    const matchesRecipient = msg.To.some(addr => addr.Address.trim().toLowerCase() === recipient)
    if (!matchesRecipient) {
      continue
    }
    const detail = await fetchJson<MailpitMessageDetail>(
      `${mailpitUrl}/api/v1/message/${encodeURIComponent(msg.ID)}`,
    )
    const found = extractMatchingLink(detail, expectedPath)
    if (found) {
      return found
    }
  }
  return null
}

export async function waitForAuthEmailLink(options: {
  readonly expectedPath: '/auth/email-verification' | '/auth/password-reset'
  readonly mailpitUrl?: string
  readonly recipient: string
  readonly seenMessageIds?: ReadonlySet<string>
  readonly timeoutMs?: number
}): Promise<CapturedAuthEmailLink> {
  const mailpitUrl = stripTrailingSlashes(options.mailpitUrl ?? resolveMailpitBaseUrl())
  const deadline = Date.now() + (options.timeoutMs ?? 15_000)
  const normalizedRecipient = options.recipient.trim().toLowerCase()

  while (Date.now() < deadline) {
    const match = await findMatchingMessage(
      mailpitUrl,
      normalizedRecipient,
      options.expectedPath,
      options.seenMessageIds,
    )
    if (match) {
      return match
    }
    await new Promise(resolve => {
      setTimeout(resolve, 250)
    })
  }

  throw new Error(
    `Timed out waiting for controlled mail (${options.expectedPath}) to ${normalizedRecipient} at ${mailpitUrl}.`,
  )
}
