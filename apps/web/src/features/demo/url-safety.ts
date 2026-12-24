function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) {
      return true
    }
  }
  return false
}

/**
 * Validate and normalize an application navigation URL (such as `demoVerificationUrl`,
 * `commissionUrl`, or `clientUrl`).
 *
 * Strictly rejects unsafe schemes (`javascript:`, `data:`, `vbscript:`), protocol-relative URLs
 * (`//...`), backslashes, control characters, and unexpected third-party origins. Only internal
 * relative paths (`/...`) or absolute `http(s)` URLs matching the current app origin are allowed.
 */
export function resolveSafeAppUrl(raw: string, expectedOrigin?: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed || hasControlChar(trimmed) || trimmed.includes('\\')) {
    return null
  }

  if (trimmed.startsWith('/')) {
    if (trimmed.startsWith('//')) {
      return null
    }
    return trimmed
  }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return null
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return null
  }

  const origin =
    expectedOrigin ??
    (typeof globalThis.window !== 'undefined' ? globalThis.window.location.origin : null)
  if (!origin || parsed.origin !== origin) {
    return null
  }

  return `${parsed.pathname}${parsed.search}${parsed.hash}`
}

export function isSafeInternalOrHttpUrl(raw: string, expectedOrigin?: string): boolean {
  return resolveSafeAppUrl(raw, expectedOrigin) !== null
}
