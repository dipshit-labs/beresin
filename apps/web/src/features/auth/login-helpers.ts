export function resolveSafeNextPath(rawNext: string | null | undefined): string {
  if (!rawNext) {
    return '/workspace/services'
  }
  const trimmed = rawNext.trim()
  if (trimmed.startsWith('/workspace') && !trimmed.startsWith('//')) {
    return trimmed
  }
  return '/workspace/services'
}
