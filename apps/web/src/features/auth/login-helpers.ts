export function resolveSafeNextPath(rawNext: string | null | undefined): string {
  if (!rawNext) {
    return '/workspace/services'
  }
  const trimmed = rawNext.trim()
  const pathOnly = trimmed.split(/[?#]/, 1)[0] ?? ''
  const segments = pathOnly.split('/')

  if (
    (pathOnly === '/workspace' || pathOnly.startsWith('/workspace/')) &&
    !segments.some(segment => segment === '.' || segment === '..')
  ) {
    return trimmed
  }
  return '/workspace/services'
}
