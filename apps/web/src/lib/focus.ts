const TABBABLE_SELECTOR = [
  'a[href]:not([tabindex^="-"])',
  'button:not([disabled]):not([tabindex^="-"])',
  'textarea:not([disabled]):not([tabindex^="-"])',
  'input:not([disabled]):not([type="hidden"]):not([tabindex^="-"])',
  'select:not([disabled]):not([tabindex^="-"])',
  '[tabindex]:not([tabindex^="-"])',
].join(', ')

function isElementVisibleForTabbing(element: HTMLElement): boolean {
  if (element.hasAttribute('hidden') || element.getAttribute('aria-hidden') === 'true') {
    return false
  }
  if (element.closest('[inert], [hidden]')) {
    return false
  }
  return element.tabIndex >= 0
}

/**
 * Mengembalikan daftar elemen yang benar-benar dapat dijangkau dengan tombol Tab di dalam kontainer
 * modal/drawer, mengecualikan elemen bertabindex negatif atau tersembunyi.
 */
export function getTabbableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(TABBABLE_SELECTOR)).filter(
    isElementVisibleForTabbing,
  )
}
