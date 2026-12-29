'use strict'

/**
 * M01.1 Design Reference Interactive Prototype (Option A: Gallery Carousel + Compact Price/Terms &
 * CTA) Standalone zero-build reference aligned with:
 *
 * - HTTP v2 contract (PR #104, commit f73447b)
 * - M04 #74 & M04.2 #123 Designer-configured priced choices & add-ons (no fixed commercial fee)
 * - PR #124 in-context casual Indonesian copy review
 * - Beresin visual system (DESIGN.md & ../beresin-design)
 * - @base-ui/react headless primitives (Dialog, AlertDialog, Tabs, Select, Checkbox, Menu, Toast)
 *
 * All prototype scenario & edge-case simulation triggers are isolated inside the collapsed
 * Prototype Inspector Drawer (bottom-right "Prototipe ▾" / Alt+P).
 */

const ARTIST_SERVICES_PATH = '/designers/nadia-pratama'
const SERVICE_PATH = '/designers/nadia-pratama/services/poster-konser-a3'
const BRIEF_PATH = `${SERVICE_PATH}/brief`
const UNAUTHORIZED_COMMISSION_PATH = '/commissions/9f8e7d6c-5b4a-4321-8765-abcdef123456'

const SAFE_RETURN_RE =
  /^\/(?:dashboard|designers\/(?=[a-z0-9-]{1,80}(?:\/|$))[a-z0-9]+(?:-[a-z0-9]+)*(?:\/services\/(?=[a-z0-9-]{1,80}(?:\/|$))[a-z0-9]+(?:-[a-z0-9]+)*(?:\/brief)?)?|commissions\/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}|workspace(?:\/(?:inbox(?:\/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})?|projects(?:\/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})?|services|settings))?)$/

const UNAUTH_RETURN_RE =
  /^\/(?:dashboard|designers\/(?=[a-z0-9-]{1,80}(?:\/|$))[a-z0-9]+(?:-[a-z0-9]+)*(?:\/services\/(?=[a-z0-9-]{1,80}(?:\/|$))[a-z0-9]+(?:-[a-z0-9]+)*(?:\/brief)?)?)$/

const ALLOWED_MIME = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp'])
const MAX_FILE_BYTES = 10_000_000
const MAX_ATTACHMENTS = 5

const BASE_PRICE = 550_000
const BASE_DAYS = 5

const SLIDES = [
  {
    alt: 'Poster konser akustik Panggung Sela ukuran A3 300 DPI bergaya cetak risograf',
    caption: 'Poster Konser A3 · Kolektif Panggung Sela, Bandung',
    src: './assets/service-poster-konser.svg',
  },
  {
    alt: 'Detail cetak CMYK 300 DPI dengan panduan bleed 3mm dan palet warna',
    caption: 'Detail pisah warna CMYK · bleed 3mm & swatch cetak',
    src: './assets/artwork-detail-cmyk.svg',
  },
  {
    alt: 'Contoh karya editorial sampul zine musik indie Pita Suara edisi 4',
    caption: 'Referensi gaya tipografi & warna · Zine Pita Suara',
    src: './assets/service-zine-musik.svg',
  },
]

// Designer-configured required single-choice group (M04 #74: percentage on Base Price only, rounded half-up per unit)
const FORMAT_CHOICES = [
  {
    id: 'a3',
    bps: 0,
    extraDays: 0,
    label: 'Ukuran A3 (297 × 420 mm)',
    sub: 'Masuk harga dasar · 5 hari kerja',
  },
  {
    id: 'a2',
    bps: 2000,
    extraDays: 1,
    label: 'Ukuran A2 pameran',
    sub: '+20% dari harga dasar (+Rp110.000) · +1 hari kerja',
  },
]

// Designer-configured optional multi-choice add-ons (M04 #74: fixed unit amounts, quantity bounds, extra days only when enabled)
const OPTIONAL_ADDONS = [
  {
    id: 'cmyk',
    extraDays: 1,
    label: 'File siap cetak CMYK + bleed 3mm',
    maxQty: 1,
    unitPrice: 100_000,
  },
  {
    id: 'story',
    extraDays: 0,
    label: 'Adaptasi rasio cerita 9:16',
    maxQty: 3,
    unitPrice: 75_000,
  },
]

const ARTIST_SERVICES = [
  {
    id: 'poster-konser-a3',
    basePrice: 550_000,
    current: true,
    days: 5,
    status: 'Buka slot',
    thumb: './assets/service-poster-konser.svg',
    title: 'Poster Konser A3 · 300 DPI',
  },
  {
    id: 'sampul-zine-indie',
    basePrice: 420_000,
    current: false,
    days: 4,
    status: 'Buka slot',
    thumb: './assets/service-zine-musik.svg',
    title: 'Sampul Zine Musik Indie · PDF cetak',
  },
  {
    id: 'paket-stiker-12',
    basePrice: 340_000,
    current: false,
    days: 3,
    status: 'Slot penuh sementara',
    thumb: './assets/artwork-detail-cmyk.svg',
    title: 'Paket Stiker Ekspresi 12 Pose',
  },
]

const rupiahFmt = new Intl.NumberFormat('id-ID')
function formatRp(amount) {
  return `Rp${rupiahFmt.format(amount)}`
}

function formatSize(bytes) {
  if (bytes >= 1_000_000) {
    return `${(bytes / 1_000_000).toFixed(1).replace('.', ',')} MB`
  }
  return `${Math.max(1, Math.round(bytes / 1000))} KB`
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function computeBpsAmount(basePrice, bps) {
  if (!bps) return 0
  return Math.floor((basePrice * bps + 5000) / 10_000)
}

const ICONS = {
  info: '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>',
  lock: '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>',
  mail: '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16"><rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/></svg>',
  menu: '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="17" height="17"><line x1="4" x2="20" y1="6" y2="6"/><line x1="4" x2="20" y1="12" y2="12"/><line x1="4" x2="20" y1="18" y2="18"/></svg>',
  alert:
    '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16"><circle cx="12" cy="12" r="10"/><line x1="12" x2="12" y1="8" y2="12"/><line x1="12" x2="12.01" y1="16" y2="16"/></svg>',
  arrowLeft:
    '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16"><path d="m12 19-7-7 7-7"/><path d="M19 12H5"/></svg>',
  arrowRight:
    '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>',
  check:
    '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" width="15" height="15"><path d="M20 6 9 17l-5-5"/></svg>',
  chevronDown:
    '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="15" height="15"><path d="m6 9 6 6 6-6"/></svg>',
  google:
    '<svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16"><path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1Z"/><path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23Z"/><path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84Z"/><path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53Z"/></svg>',
  upload:
    '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" x2="12" y1="3" y2="15"/></svg>',
}

// ============================================================================
// Seeded Fictional State
// ============================================================================

function createInitialState() {
  return {
    activeModal: null,
    authError: '',
    authPrefillEmail: '',
    authTab: 'login',
    contextMenuOpen: false,
    returnFallbackNotice: '',
    returnTo: BRIEF_PATH,
    route: SERVICE_PATH,
    session: null,
    slideIndex: 0,
    surface: 'public',
    toasts: [],
    view: 'public-service',
    accessDenied: {
      requestedPath: UNAUTHORIZED_COMMISSION_PATH,
    },
    accounts: {
      clientUnverified: {
        name: 'Tania Kusuma',
        accountId: 'acc-tania-02',
        activeContext: 'client',
        email: 'tania.kusuma@ruangbaca.id',
        emailVerified: false,
        methods: ['password'],
        workspaceId: null,
        workspaceName: null,
      },
      clientVerified: {
        name: 'Raka Mahendra',
        accountId: 'acc-raka-01',
        activeContext: 'client',
        email: 'raka.mahendra@studio.id',
        emailVerified: true,
        methods: ['password'],
        workspaceId: null,
        workspaceName: null,
      },
      designerOwner: {
        name: 'Nadia Pratama',
        accountId: 'acc-nadia-03',
        activeContext: 'workspace',
        email: 'nadia@garisteduh.id',
        emailVerified: true,
        methods: ['google'],
        workspaceId: 'ws-garis-teduh',
        workspaceName: 'Studio Garis Teduh',
      },
    },
    brief: {
      addOnQty: { cmyk: 0, story: 0 },
      budget: '750000',
      errors: {},
      formatChoice: 'a3',
      preferredDeadline: '2027-02-14',
      returnedFromAuth: false,
      submittedReceipt: null,
      submitting: false,
      attachments: [
        {
          id: 'att-1',
          name: 'moodboard-panggung.pdf',
          type: 'application/pdf',
          minutesLeft: 28,
          size: 2_420_000,
          status: 'valid',
        },
        {
          id: 'att-2',
          name: 'sketsa-panggung.png',
          type: 'image/png',
          minutesLeft: 28,
          size: 1_840_000,
          status: 'valid',
        },
      ],
      description:
        'Poster konser akustik halaman belakang ukuran A3 300 DPI untuk acara Kolektif Panggung Sela di Bandung. Warna hangat dengan daftar empat penampil.',
    },
    commissions: {
      'acc-tania-02': [],
      'acc-nadia-03': [
        {
          id: '5c8b2a19-1d4e-4c77-a210-3f9e7b1c4d55',
          chipClass: 'chip-neutral',
          designer: 'Dira Wijaya',
          status: 'Dalam tinjauan',
          title: 'Kemasan Keramik Lokal · Dieline AI',
          updated: 'Versi kerja 2 siap dicek',
        },
      ],
      'acc-raka-01': [
        {
          id: '7a1c4d20-3b5e-4f8a-9c12-6e4b8a2f1d09',
          chipClass: 'chip-warning',
          designer: 'Nadia Pratama',
          status: 'Menunggu Proposal',
          title: 'Sampul Zine Musik Indie · PDF cetak',
          updated: 'Hari ini, 09.15 WIB',
        },
        {
          id: '2d9e1b44-8a7c-4e11-b305-9f1c6d3a8e21',
          chipClass: 'chip-success',
          designer: 'Bagas Kirana',
          status: 'Sedang dikerjakan',
          title: 'Paket Stiker Ekspresi 12 Pose',
          updated: 'Estimasi selesai 28 Jan 2027',
        },
      ],
    },
    linking: {
      currentMethod: 'password',
      currentProofIssued: false,
      errorMessage: '',
      expiresSeconds: 300,
      intentId: null,
      successMessage: '',
      targetChallengeSent: false,
      targetMethod: 'google',
      targetProofIssued: false,
    },
    reset: {
      email: 'raka.mahendra@studio.id',
      errorMessage: '',
      resolvedReturn: null,
      step: 'request',
    },
    verify: {
      cooldown: 0,
      email: 'tania.kusuma@ruangbaca.id',
      errorMessage: '',
      sessionActiveOnConfirm: true,
      statusMessage: '',
      verifiedDone: false,
    },
    workspaceInbox: [
      {
        id: '7a1c4d20-3b5e-4f8a-9c12-6e4b8a2f1d09',
        amount: 420_000,
        chipClass: 'chip-success',
        client: 'Raka Mahendra',
        status: 'Draft siap ditinjau',
        title: 'Sampul Zine Musik Indie · PDF cetak',
      },
      {
        id: '8e4b1c30-2a9d-4f01-8c77-1b5e9a3d2f60',
        amount: 360_000,
        chipClass: 'chip-warning',
        client: 'Bima Setiawan',
        status: 'Perlu klarifikasi',
        title: 'Ilustrasi Chibi 3 Pose · PNG 2048px',
      },
    ],
  }
}

let state = createInitialState()
let cooldownTimer = null
let linkingTimer = null
let lastFocusedEl = null
let toastCounter = 0

if (new URLSearchParams(window.location.search).get('capture') === 'clean') {
  document.body.dataset.capture = 'clean'
}

// ============================================================================
// SafeReturnPath & M04 #74 Pricing Helpers
// ============================================================================

function resolveSafeReturnPath(candidate, sessionObj) {
  const fallback = { fallbackApplied: true, path: '/dashboard' }
  if (!candidate || typeof candidate !== 'string') return fallback
  const trimmed = candidate.trim()

  if (!sessionObj) {
    return UNAUTH_RETURN_RE.test(trimmed) ? { fallbackApplied: false, path: trimmed } : fallback
  }

  if (!SAFE_RETURN_RE.test(trimmed)) return fallback
  if (trimmed.startsWith('/workspace') && !sessionObj.workspaceId) return fallback

  if (trimmed.startsWith('/commissions/')) {
    const commissionId = trimmed.replace('/commissions/', '')
    const owned = (state.commissions[sessionObj.accountId] || []).some(c => c.id === commissionId)
    const inWs = sessionObj.workspaceId && state.workspaceInbox.some(c => c.id === commissionId)
    if (!owned && !inWs) return fallback
  }

  return { fallbackApplied: false, path: trimmed }
}

function isServiceOwner(sessionObj) {
  return Boolean(sessionObj && sessionObj.workspaceId === 'ws-garis-teduh')
}

function calculateEstimate() {
  const formatObj = FORMAT_CHOICES.find(c => c.id === state.brief.formatChoice) || FORMAT_CHOICES[0]
  const formatFee = computeBpsAmount(BASE_PRICE, formatObj.bps)
  let addOnFee = 0
  let extraDays = formatObj.extraDays

  for (const item of OPTIONAL_ADDONS) {
    const qty = state.brief.addOnQty[item.id] || 0
    if (qty > 0) {
      addOnFee += item.unitPrice * qty
      extraDays += item.extraDays * qty
    }
  }

  return {
    addOnFee,
    baseFee: BASE_PRICE,
    days: BASE_DAYS + extraDays,
    formatFee,
    formatLabel: formatObj.label,
    total: BASE_PRICE + formatFee + addOnFee,
  }
}

// ============================================================================
// Announcements & Toasts
// ============================================================================

function announce(regionId, message) {
  const el = document.getElementById(regionId)
  if (!el) return
  el.textContent = ''
  window.setTimeout(() => {
    el.textContent = message
  }, 20)
}

function announceStatus(message) {
  announce('live-status', message)
}

function announceAlert(message) {
  announce('live-alert', message)
}

function pushToast({ description = '', sticky = false, title, variant = 'info' }) {
  const id = `toast-${++toastCounter}`
  state.toasts = [{ id, description, sticky, title, variant }, ...state.toasts].slice(0, 3)
  renderToasts()
  announceStatus(`${title}. ${description}`.trim())
  if (!sticky && variant !== 'danger') {
    window.setTimeout(dismissToast, 4800, id)
  }
}

function dismissToast(id) {
  state.toasts = state.toasts.filter(t => t.id !== id)
  renderToasts()
}

function renderToasts() {
  const viewport = document.getElementById('toast-viewport')
  if (!viewport) return
  viewport.innerHTML = state.toasts
    .map(
      t => `
      <div class="toast-item" data-variant="${escapeHtml(t.variant)}" role="${t.variant === 'danger' ? 'alert' : 'status'}">
        <span aria-hidden="true">${t.variant === 'danger' ? ICONS.alert : t.variant === 'success' ? ICONS.check : ICONS.info}</span>
        <div class="toast-body">
          <div class="toast-title">${escapeHtml(t.title)}</div>
          ${t.description ? `<div class="toast-desc">${escapeHtml(t.description)}</div>` : ''}
        </div>
        <button type="button" class="toast-dismiss" data-dismiss-toast="${escapeHtml(t.id)}" aria-label="Tutup notifikasi">
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="14" height="14"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>
        </button>
      </div>`,
    )
    .join('')
}

// ============================================================================
// Navigation
// ============================================================================

const VIEW_META = {
  'access-denied': {
    route: UNAUTHORIZED_COMMISSION_PATH,
    surface: 'work',
    title: 'Halaman tidak bisa dibuka | Beresin',
  },
  'account-security': {
    route: '/account/security',
    surface: 'work',
    title: 'Keamanan akun | Beresin',
  },
  'artist-services': {
    route: ARTIST_SERVICES_PATH,
    surface: 'public',
    title: 'Services Nadia Pratama | Beresin',
  },
  auth: {
    route: '/masuk',
    surface: 'work',
    title: 'Login ke Beresin | Beresin',
  },
  'brief-form': {
    route: BRIEF_PATH,
    surface: 'public',
    title: 'Tulis brief · Poster Konser A3 | Beresin',
  },
  'brief-receipt': {
    route: '/commissions/4b2e8a10-6c1d-4a92-8f3e-1a2b3c4d5e6f',
    surface: 'work',
    title: 'Brief terkirim | Beresin',
  },
  'client-dashboard': {
    route: '/dashboard',
    surface: 'work',
    title: 'Dashboard Klien | Beresin',
  },
  'designer-workspace': {
    route: '/workspace',
    surface: 'work',
    title: 'Workspace · Studio Garis Teduh | Beresin',
  },
  'password-reset': {
    route: '/lupa-kata-sandi',
    surface: 'work',
    title: 'Atur ulang kata sandi | Beresin',
  },
  'public-service': {
    route: SERVICE_PATH,
    surface: 'public',
    title: 'Poster Konser A3 · 300 DPI | Beresin',
  },
  'session-expired': {
    route: '/sesi-berakhir',
    surface: 'work',
    title: 'Sesi habis | Beresin',
  },
  'verify-pending': {
    route: '/verifikasi-email',
    surface: 'work',
    title: 'Verifikasi email | Beresin',
  },
}

function syncLinkingDirections() {
  if (!state.session) return
  const hasPassword = state.session.methods.includes('password')
  const hasGoogle = state.session.methods.includes('google')
  if (hasPassword && !hasGoogle) {
    state.linking.currentMethod = 'password'
    state.linking.targetMethod = 'google'
  } else if (hasGoogle && !hasPassword) {
    state.linking.currentMethod = 'google'
    state.linking.targetMethod = 'password'
  }
}

function navigate(view, options = {}) {
  closeContextMenu(false)
  const meta = VIEW_META[view] || VIEW_META['public-service']
  state.view = view
  state.surface = meta.surface
  state.route = options.route || meta.route
  if (view === 'access-denied' && options.route) {
    state.accessDenied.requestedPath = options.route
  }
  if (view === 'client-dashboard' && state.session) {
    state.session.activeContext = 'client'
  }
  if (view === 'designer-workspace' && state.session && state.session.workspaceId) {
    state.session.activeContext = 'workspace'
  }
  if (view === 'account-security' && state.session) {
    syncLinkingDirections()
  }

  document.body.dataset.surface = state.surface
  document.title = meta.title
  render()

  if (!options.skipFocus) {
    const heading = document.getElementById('view-heading')
    if (heading) {
      heading.focus({ preventScroll: false })
    } else {
      document.getElementById('main-content')?.focus()
    }
  }
  window.scrollTo({ behavior: 'auto', top: 0 })
}

function navigateToResolvedPath(resolvedPath) {
  if (resolvedPath === BRIEF_PATH) {
    state.brief.returnedFromAuth = Boolean(state.session)
    navigate('brief-form')
    return
  }
  if (resolvedPath === SERVICE_PATH) {
    navigate('public-service')
    return
  }
  if (resolvedPath === ARTIST_SERVICES_PATH) {
    navigate('artist-services')
    return
  }
  if (resolvedPath.startsWith('/workspace')) {
    navigate(state.session?.workspaceId ? 'designer-workspace' : 'client-dashboard', {
      route: resolvedPath,
    })
    return
  }
  if (resolvedPath === UNAUTHORIZED_COMMISSION_PATH) {
    navigate('access-denied', { route: resolvedPath })
    return
  }
  navigate('client-dashboard')
}

// ============================================================================
// Modal Focus Trap & Background Inert (Base UI Dialog / AlertDialog 1:1)
// ============================================================================

const MODAL_MAP = {
  inspector: {
    backdropId: 'inspector-drawer-backdrop',
    popupId: 'inspector-drawer',
  },
  interrupt: {
    backdropId: 'interrupt-dialog-backdrop',
    popupId: 'interrupt-dialog',
  },
  'mobile-menu': {
    backdropId: 'mobile-menu-backdrop',
    popupId: 'mobile-menu-dialog',
  },
  signout: {
    backdropId: 'signout-dialog-backdrop',
    popupId: 'signout-dialog',
  },
}

function setBackgroundInert(isInert) {
  ;['site-header', 'main-content', 'inspector-trigger'].forEach(id => {
    const el = document.getElementById(id)
    if (el) el.inert = isInert
  })
}

function getFocusableElements(container) {
  return Array.from(
    container.querySelectorAll(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  ).filter(el => el.offsetParent !== null)
}

function renderMobileMenuBody() {
  const nav = document.getElementById('mobile-menu-body')
  const s = state.session
  if (!nav) return
  if (!s) {
    nav.innerHTML = `
      <button type="button" class="btn btn-outline btn-block" data-nav="artist-services">Services Nadia Pratama</button>
      <button type="button" class="btn btn-primary btn-block" data-action="open-login-header">Login</button>`
    return
  }
  const wsBtn = s.workspaceId
    ? `<button type="button" class="btn btn-outline btn-block" data-switch-context="workspace">Workspace · ${escapeHtml(s.workspaceName)}</button>`
    : ''
  nav.innerHTML = `
    <p class="text-xs muted">Login sebagai <strong>${escapeHtml(s.name)}</strong> (${escapeHtml(s.email)})</p>
    ${wsBtn}
    <button type="button" class="btn btn-outline btn-block" data-switch-context="client">Dashboard Klien</button>
    <button type="button" class="btn btn-outline btn-block" data-nav="artist-services">Services Nadia Pratama</button>
    <button type="button" class="btn btn-outline btn-block" data-nav="account-security">Keamanan &amp; cara login</button>
    <button type="button" class="btn btn-danger btn-block" data-action="open-signout">Keluar</button>`
}

function openModal(type, triggerEl) {
  lastFocusedEl = triggerEl || document.activeElement
  state.activeModal = type
  setBackgroundInert(true)

  const entry = MODAL_MAP[type]
  if (!entry) return

  if (type === 'interrupt') {
    const validCount = state.brief.attachments.filter(a => a.status === 'valid').length
    const expiredCount = state.brief.attachments.filter(a => a.status === 'expired').length
    document.getElementById('interrupt-dialog-body').innerHTML = `
      <div class="notice notice-info">
        ${ICONS.info}
        <div class="notice-body">
          <div class="notice-title">Draft briefmu tetap aman</div>
          <p class="text-sm">
            Jawaban dan <span class="tabular-nums">${validCount}</span> file valid tetap tersimpan${expiredCount > 0 ? ` (${expiredCount} file kedaluwarsa bisa diunggah ulang nanti)` : ''}.
          </p>
        </div>
      </div>
      <p class="text-sm muted">
        Setelah login, kamu kembali ke halaman brief ini. Brief baru terkirim setelah kamu klik kirim.
      </p>`
  } else if (type === 'mobile-menu') {
    renderMobileMenuBody()
  } else if (type === 'inspector') {
    renderInspectorDrawer()
    document.getElementById('inspector-trigger')?.setAttribute('aria-expanded', 'true')
  }

  document.getElementById(entry.backdropId).hidden = false
  if (type === 'interrupt') {
    document.getElementById('interrupt-continue-btn')?.focus()
  } else if (type === 'signout') {
    document.getElementById('signout-cancel-btn')?.focus()
  } else {
    const popup = document.getElementById(entry.popupId)
    getFocusableElements(popup)[0]?.focus()
  }
}

function closeModal(restoreFocus = true) {
  if (!state.activeModal) return
  Object.values(MODAL_MAP).forEach(entry => {
    const el = document.getElementById(entry.backdropId)
    if (el) el.hidden = true
  })
  document.getElementById('inspector-trigger')?.setAttribute('aria-expanded', 'false')
  state.activeModal = null
  setBackgroundInert(false)

  if (restoreFocus && lastFocusedEl && typeof lastFocusedEl.focus === 'function') {
    lastFocusedEl.focus()
  }
  lastFocusedEl = null
}

// ============================================================================
// Context Switcher Menu (Base UI Menu 1:1)
// ============================================================================

function toggleContextMenu() {
  state.contextMenuOpen = !state.contextMenuOpen
  const popup = document.getElementById('context-menu-popup')
  const trigger = document.getElementById('context-menu-trigger')
  if (!popup || !trigger) return
  popup.hidden = !state.contextMenuOpen
  trigger.setAttribute('aria-expanded', String(state.contextMenuOpen))
  if (state.contextMenuOpen) {
    const activeItem =
      popup.querySelector('[aria-checked="true"]') || popup.querySelector('[role="menuitemradio"]')
    activeItem?.focus()
  }
}

function closeContextMenu(returnFocus = true) {
  if (!state.contextMenuOpen) return
  state.contextMenuOpen = false
  const popup = document.getElementById('context-menu-popup')
  const trigger = document.getElementById('context-menu-trigger')
  if (popup) popup.hidden = true
  if (trigger) {
    trigger.setAttribute('aria-expanded', 'false')
    if (returnFocus) trigger.focus()
  }
}

// ============================================================================
// Timers
// ============================================================================

function startVerifyCooldown(seconds = 60) {
  state.verify.cooldown = seconds
  if (cooldownTimer) window.clearInterval(cooldownTimer)
  cooldownTimer = window.setInterval(() => {
    if (state.verify.cooldown <= 1) {
      state.verify.cooldown = 0
      window.clearInterval(cooldownTimer)
      cooldownTimer = null
    } else {
      state.verify.cooldown -= 1
    }
    const btn = document.getElementById('resend-verify-btn')
    if (btn && state.view === 'verify-pending') {
      btn.disabled = state.verify.cooldown > 0
      btn.textContent =
        state.verify.cooldown > 0
          ? `Kirim ulang dalam ${state.verify.cooldown} dtk`
          : 'Kirim ulang link verifikasi'
    }
  }, 1000)
}

function startLinkingCountdown() {
  state.linking.expiresSeconds = 300
  if (linkingTimer) window.clearInterval(linkingTimer)
  linkingTimer = window.setInterval(() => {
    if (!state.linking.intentId) {
      window.clearInterval(linkingTimer)
      linkingTimer = null
      return
    }
    if (state.linking.expiresSeconds <= 1) {
      state.linking.expiresSeconds = 0
      state.linking.intentId = null
      state.linking.currentProofIssued = false
      state.linking.targetChallengeSent = false
      state.linking.targetProofIssued = false
      state.linking.errorMessage =
        'Waktu penautan 5 menit sudah habis. Mulai ulang penautan untuk verifikasi lagi.'
      window.clearInterval(linkingTimer)
      linkingTimer = null
      if (state.view === 'account-security') render()
    } else {
      state.linking.expiresSeconds -= 1
      const timerEl = document.getElementById('link-intent-countdown')
      if (timerEl) {
        const m = String(Math.floor(state.linking.expiresSeconds / 60)).padStart(2, '0')
        const s = String(state.linking.expiresSeconds % 60).padStart(2, '0')
        timerEl.textContent = `${m}:${s}`
      }
    }
  }, 1000)
}

// ============================================================================
// Single-Row Topbar (Public Editorial vs Daily Work App Bar)
// ============================================================================

function renderContextSwitcher(s) {
  const isWs = s.activeContext === 'workspace'
  const isClient = s.activeContext === 'client'
  return `
    <span class="topbar-divider" aria-hidden="true"></span>
    <div class="menu-wrap">
      <button
        type="button"
        id="context-menu-trigger"
        class="context-trigger"
        data-context="${isWs ? 'workspace' : 'client'}"
        aria-haspopup="menu"
        aria-expanded="${String(state.contextMenuOpen)}"
        aria-controls="context-menu-popup"
      >
        <span class="context-monogram" aria-hidden="true">${isWs ? 'S' : 'K'}</span>
        <span class="context-trigger-label">${isWs ? escapeHtml(s.workspaceName) : 'Dashboard Klien'}</span>
        ${ICONS.chevronDown}
      </button>
      <div id="context-menu-popup" class="menu-popup" role="menu" aria-label="Pindah konteks akun" ${state.contextMenuOpen ? '' : 'hidden'}>
        <div class="menu-section-label">Pindah konteks tanpa login ulang</div>
        <button
          type="button"
          class="menu-item"
          role="menuitemradio"
          aria-checked="${String(isWs)}"
          data-switch-context="workspace"
        >
          <span class="menu-item-text">
            <span class="menu-item-title">${escapeHtml(s.workspaceName)}</span>
            <span class="menu-item-desc">Workspace desainer · Inbox &amp; service</span>
          </span>
          ${isWs ? ICONS.check : ''}
        </button>
        <button
          type="button"
          class="menu-item"
          role="menuitemradio"
          aria-checked="${String(isClient)}"
          data-switch-context="client"
        >
          <span class="menu-item-text">
            <span class="menu-item-title">Dashboard Klien</span>
            <span class="menu-item-desc">Komisi yang kamu kirim ke desainer lain</span>
          </span>
          ${isClient ? ICONS.check : ''}
        </button>
        <div class="menu-divider" role="separator"></div>
        <button type="button" class="menu-item" role="menuitem" data-nav="account-security">
          <span class="menu-item-text">
            <span class="menu-item-title">Keamanan &amp; cara login</span>
          </span>
        </button>
        <button type="button" class="menu-item" role="menuitem" data-action="open-signout">
          <span class="menu-item-text">
            <span class="menu-item-title">Keluar</span>
          </span>
        </button>
      </div>
    </div>`
}

function renderPublicRouteControl() {
  if (state.view === 'artist-services') {
    return `
      <span class="topbar-divider" aria-hidden="true"></span>
      <button type="button" class="topbar-route-btn" data-nav="public-service">
        <span class="route-label-full">← Kembali ke Poster Konser A3</span>
        <span class="route-label-short">← Kembali ke service</span>
      </button>`
  }
  if (state.view === 'public-service' || state.view === 'brief-form') {
    return `
      <span class="topbar-divider" aria-hidden="true"></span>
      <button type="button" class="topbar-route-btn" data-nav="artist-services">
        <span class="route-label-full">← Semua service Nadia Pratama</span>
        <span class="route-label-short">← Semua service</span>
      </button>`
  }
  return ''
}

function renderHeaderRight(s) {
  if (!s) {
    if (state.view === 'auth') return ''
    return `
      <nav class="row-wrap" aria-label="Navigasi utama">
        <button type="button" class="btn btn-outline btn-sm" data-action="open-login-header">Login</button>
      </nav>`
  }
  const dashNav = s.workspaceId
    ? ''
    : `<button type="button" class="nav-item-btn" data-nav="client-dashboard" ${state.view === 'client-dashboard' ? 'aria-current="page"' : ''}>Dashboard</button>`
  const hasLeftRoute = !s.workspaceId && state.surface === 'public'
  const servicesTarget = state.view === 'artist-services' ? 'public-service' : 'artist-services'
  const servicesLabel = state.view === 'artist-services' ? 'Poster Konser A3' : 'Services Nadia'
  const servicesNav = hasLeftRoute
    ? ''
    : `<button type="button" class="nav-item-btn" data-nav="${servicesTarget}">${servicesLabel}</button>`
  return `
    <nav class="topbar-nav-desktop" aria-label="Navigasi utama">
      ${dashNav}
      ${servicesNav}
      <button type="button" class="nav-item-btn" data-nav="account-security" ${state.view === 'account-security' ? 'aria-current="page"' : ''}>Keamanan</button>
      <button type="button" class="btn btn-outline btn-sm" data-action="open-signout">Keluar</button>
    </nav>
    <button type="button" class="mobile-menu-trigger" id="mobile-menu-btn" aria-haspopup="dialog" aria-controls="mobile-menu-dialog" aria-label="Buka menu navigasi">
      ${ICONS.menu}
      <span>Menu</span>
    </button>`
}

function renderHeader() {
  const header = document.getElementById('site-header')
  const s = state.session
  const leftContext = s?.workspaceId ? renderContextSwitcher(s) : renderPublicRouteControl()

  header.innerHTML = `
    <div class="topbar-inner">
      <div class="topbar-left">
        <a href="#public-service" class="brand-link" data-nav="public-service" aria-label="Beresin, ke Poster Konser A3">
          <img class="brand-mark" src="./assets/beresin-mark.svg" alt="" width="24" height="22" />
          <span>beresin</span>
        </a>
        ${leftContext}
      </div>
      ${renderHeaderRight(s)}
    </div>`
}

// ============================================================================
// Shared M04 #74 Choices Block (Synced between Service Page & Brief Form)
// ============================================================================

function renderChoicesBlock(disabledAttr = '') {
  const formatRows = FORMAT_CHOICES.map(
    choice => `
      <div class="choice-row">
        <label>
          <input type="radio" name="formatChoice" value="${choice.id}" ${state.brief.formatChoice === choice.id ? 'checked' : ''} ${disabledAttr} />
          <span>
            <span class="choice-title">${escapeHtml(choice.label)}</span>
            <span class="choice-sub">${escapeHtml(choice.sub)}</span>
          </span>
        </label>
      </div>`,
  ).join('')

  const addOnRows = OPTIONAL_ADDONS.map(item => {
    const qty = state.brief.addOnQty[item.id] || 0
    const daysText = item.extraDays > 0 ? ` · +${item.extraDays} hari kerja` : ''
    const qtyControl =
      item.maxQty > 1 && qty > 0
        ? `
          <div class="qty-stepper" aria-label="Jumlah ${escapeHtml(item.label)}">
            <button type="button" class="qty-btn" data-qty-dec="${item.id}" ${disabledAttr} aria-label="Kurangi jumlah">−</button>
            <span class="qty-val tabular-nums">${qty}</span>
            <button type="button" class="qty-btn" data-qty-inc="${item.id}" ${disabledAttr || qty >= item.maxQty ? 'disabled' : ''} aria-label="Tambah jumlah">+</button>
          </div>`
        : ''

    return `
      <div class="choice-row">
        <label>
          <input type="checkbox" data-addon-toggle="${item.id}" ${qty > 0 ? 'checked' : ''} ${disabledAttr} />
          <span>
            <span class="choice-title">${escapeHtml(item.label)}</span>
            <span class="choice-sub tabular-nums">+${formatRp(item.unitPrice)}${item.maxQty > 1 ? ` / versi (maks. ${item.maxQty})` : ''}${daysText}</span>
          </span>
        </label>
        ${qtyControl}
      </div>`
  }).join('')

  return `
    <fieldset class="choice-group">
      <legend class="choice-legend">Ukuran &amp; format cetak (wajib pilih 1)</legend>
      <div class="choice-list">${formatRows}</div>
    </fieldset>
    <fieldset class="choice-group">
      <legend class="choice-legend">Add-on opsional</legend>
      <div class="choice-list">${addOnRows}</div>
    </fieldset>`
}

// ============================================================================
// Views Rendering (100% Clean Product Surfaces — Zero Debug Chrome)
// ============================================================================

function renderPublicService() {
  const owner = isServiceOwner(state.session)
  const estimate = calculateEstimate()
  const slide = SLIDES[state.slideIndex]
  const thumbs = SLIDES.map(
    (s, idx) => `
      <button type="button" class="thumb-btn" data-slide="${idx}" aria-current="${String(idx === state.slideIndex)}" aria-label="Lihat karya ${idx + 1}: ${escapeHtml(s.caption)}">
        <img src="${s.src}" alt="" width="640" height="480" />
      </button>`,
  ).join('')

  const ownerNotice = owner
    ? `
      <div class="notice notice-warning" role="status" style="margin-bottom: 20px;">
        ${ICONS.info}
        <div class="notice-body">
          <div class="notice-title">Pratinjau service milikmu</div>
          <p class="text-sm">Ini halaman service milikmu sendiri. Kamu tidak bisa mengirim brief ke workspace sendiri.</p>
          <div class="notice-actions">
            <button type="button" class="btn btn-primary btn-sm" data-nav="designer-workspace">Buka workspace</button>
            <button type="button" class="btn btn-outline btn-sm" data-nav="brief-form">Lihat pratinjau form</button>
          </div>
        </div>
      </div>`
    : ''

  const ctaBlock = owner
    ? `
      <div class="stack-xs">
        <button type="button" class="btn btn-primary btn-lg btn-block" disabled aria-disabled="true">Kirim nonaktif untuk pemilik</button>
        <button type="button" class="btn btn-outline btn-block" data-nav="designer-workspace">Kembali ke workspace</button>
      </div>`
    : `
      <div class="stack-xs">
        <button type="button" class="btn btn-primary btn-lg btn-block" id="service-write-brief-btn" data-nav="brief-form">
          <span>Tulis brief</span>
          ${ICONS.arrowRight}
        </button>
        <p class="text-xs muted" style="text-align: center;">
          Login dulu untuk kirim brief.
        </p>
      </div>`

  return `
    <div class="wrap stack-lg">
      ${ownerNotice}
      <div class="opt-a-top">
        <section aria-label="Galeri karya service">
          <div class="carousel-stage">
            <img src="${slide.src}" alt="${escapeHtml(slide.alt)}" width="640" height="480" />
          </div>
          <div class="carousel-controls">
            <span class="carousel-caption">${escapeHtml(slide.caption)}</span>
            <div class="carousel-nav-btns">
              <span class="text-xs muted tabular-nums">${state.slideIndex + 1} / ${SLIDES.length}</span>
              <button type="button" class="icon-btn" id="carousel-prev" aria-label="Karya sebelumnya">←</button>
              <button type="button" class="icon-btn" id="carousel-next" aria-label="Karya berikutnya">→</button>
            </div>
          </div>
          <div class="carousel-thumbs" role="group" aria-label="Pilih frame karya">
            ${thumbs}
          </div>
        </section>

        <aside class="opt-a-panel" aria-labelledby="view-heading">
          <div class="designer-byline">
            <div class="designer-identity">
              <span class="designer-avatar" aria-hidden="true">NP</span>
              <span class="designer-line"><strong>Nadia Pratama</strong> · Studio Garis Teduh</span>
            </div>
            <span class="chip chip-success"><span class="status-dot" aria-hidden="true"></span>Buka slot</span>
          </div>

          <div class="stack-xs">
            <h1 id="view-heading" tabindex="-1" style="font-size: 1.7rem; line-height: 1.12;">Poster Konser A3 · 300 DPI</h1>
            <p class="text-sm muted">Poster konser, gigs, atau acara komunitas siap cetak A3 dengan tipografi judul kustom.</p>
          </div>

          <div class="price-block">
            <div class="price-kicker">Estimasi sementara</div>
            <div class="price-amount tabular-nums" id="live-estimate-total">${formatRp(estimate.total)}</div>
            <p class="price-sub tabular-nums">Estimasi ${estimate.days} hari kerja · bukan Quote final</p>
          </div>

          ${renderChoicesBlock(owner ? 'disabled' : '')}

          ${ctaBlock}
        </aside>
      </div>

      <section class="editorial-terms" style="margin-top: 0;" aria-label="Ketentuan service">
        <div class="editorial-term">
          <h2>Revisi</h2>
          <p>Termasuk 2 kali revisi minor setelah sketsa awal disetujui.</p>
        </div>
        <div class="editorial-term">
          <h2>File &amp; hak pakai</h2>
          <p>Hasil akhir PDF cetak dan PNG 300 DPI. Hak pakai serta kebutuhan khusus disepakati saat Nadia kirim Quote final.</p>
        </div>
        <div class="editorial-term">
          <h2>Bukan booking langsung</h2>
          <p>Kirim brief belum mengunci jadwal. Proyek berjalan setelah kamu menyetujui Proposal dari Nadia.</p>
        </div>
      </section>
    </div>`
}

function renderArtistServices() {
  const rows = ARTIST_SERVICES.map(
    svc => `
      <div class="service-item-row">
        <div class="service-item-left">
          <img class="service-item-thumb" src="${svc.thumb}" alt="" width="72" height="54" />
          <div class="stack-xs" style="gap: 2px;">
            <strong class="text-sm">${escapeHtml(svc.title)}</strong>
            <span class="text-xs muted tabular-nums">Mulai ${formatRp(svc.basePrice)} · ${svc.days} hari kerja</span>
          </div>
        </div>
        <div class="service-item-right">
          <span class="chip ${svc.status === 'Buka slot' ? 'chip-success' : 'chip-neutral'}">${escapeHtml(svc.status)}</span>
          ${
            svc.current
              ? '<button type="button" class="btn btn-primary btn-sm" data-nav="public-service">Buka detail</button>'
              : '<button type="button" class="btn btn-outline btn-sm" disabled aria-disabled="true">Belum dibuka</button>'
          }
        </div>
      </div>`,
  ).join('')

  return `
    <div class="wrap-editorial stack-md">
      <div class="stack-xs">
        <div class="designer-identity">
          <span class="designer-avatar" aria-hidden="true">NP</span>
          <span class="designer-line">Studio Garis Teduh</span>
        </div>
        <h1 id="view-heading" tabindex="-1" style="font-size: 1.85rem;">Services Nadia Pratama</h1>
        <p class="text-sm muted">Pilih service untuk lihat karya, estimasi sementara, dan mulai tulis brief.</p>
      </div>
      <section class="services-list" aria-label="Daftar service Nadia Pratama">${rows}</section>
    </div>`
}

function renderBriefTopNotice(owner, unverified, expiredCount, validCount) {
  if (owner) {
    return `
      <div class="notice notice-warning" role="status">
        ${ICONS.info}
        <div class="notice-body">
          <div class="notice-title">Pratinjau form (baca saja)</div>
          <p class="text-sm">Kamu melihat form service milikmu sendiri. Pengiriman dinonaktifkan untuk pemilik.</p>
        </div>
      </div>`
  }
  if (unverified) {
    return `
      <div class="notice notice-warning" role="status">
        ${ICONS.mail}
        <div class="notice-body">
          <div class="notice-title">Verifikasi email dulu sebelum kirim</div>
          <p class="text-sm">Draft tetap bisa kamu edit. Verifikasi email <strong>${escapeHtml(state.session.email)}</strong> dulu supaya brief bisa dikirim.</p>
          <div class="notice-actions">
            <button type="button" class="btn btn-primary btn-sm" data-nav="verify-pending">Buka verifikasi</button>
          </div>
        </div>
      </div>`
  }
  if (!state.brief.returnedFromAuth || !state.session) return ''
  const tone = expiredCount > 0 ? 'notice-warning' : 'notice-success'
  const icon = expiredCount > 0 ? ICONS.alert : ICONS.check
  const desc =
    expiredCount > 0
      ? `Draft dan ${validCount} file valid tetap aman. Unggah ulang ${expiredCount} file yang kedaluwarsa, lalu klik Kirim brief.`
      : `Draft dan ${validCount} filemu tetap aman. Cek lagi lalu klik Kirim brief.`
  return `
    <div class="notice ${tone}" role="status">
      ${icon}
      <div class="notice-body">
        <div class="notice-title">Login sebagai ${escapeHtml(state.session.name)}</div>
        <p class="text-sm">${desc}</p>
      </div>
    </div>`
}

function renderBriefAttachmentRow(file, idx, owner) {
  const isExpired = file.status === 'expired'
  const statusText = isExpired
    ? `<span class="chip chip-danger">Kedaluwarsa</span>`
    : `<span class="chip chip-success">Siap · ${file.minutesLeft} mnt</span>`
  const errLine = isExpired
    ? `<p class="field-error" id="att-err-${idx}" role="alert">${ICONS.alert}<span>File ini kedaluwarsa. Unggah ulang file ini saja supaya brief bisa dikirim.</span></p>`
    : ''
  const reuploadBtn =
    isExpired && !owner
      ? `<button type="button" class="btn btn-primary btn-sm" data-reupload-id="${escapeHtml(file.id)}">Unggah ulang</button>`
      : ''
  const removeBtn = owner
    ? ''
    : `<button type="button" class="btn btn-ghost btn-sm" data-remove-attachment="${escapeHtml(file.id)}" aria-label="Hapus ${escapeHtml(file.name)}">Hapus</button>`

  return `
    <li class="attachment-row" data-status="${file.status}" id="attachment-row-${idx}">
      <div class="attachment-info">
        <div class="attachment-name">${escapeHtml(file.name)}</div>
        <div class="attachment-meta tabular-nums">
          <span>${formatSize(file.size)}</span>
          ${statusText}
        </div>
        ${errLine}
      </div>
      <div class="attachment-actions">
        ${reuploadBtn}
        ${removeBtn}
      </div>
    </li>`
}

function renderBriefSummaryRail(estimate, validCount, expiredCount) {
  const formatLine =
    estimate.formatFee > 0
      ? `<div class="summary-row"><span class="muted">${escapeHtml(estimate.formatLabel)}</span><span class="tabular-nums">+${formatRp(estimate.formatFee)}</span></div>`
      : ''
  const addOnLine =
    estimate.addOnFee > 0
      ? `<div class="summary-row"><span class="muted">Add-on pilihan</span><span class="tabular-nums">+${formatRp(estimate.addOnFee)}</span></div>`
      : ''
  const fileNote =
    expiredCount > 0
      ? `${validCount} file siap, ${expiredCount} perlu unggah ulang.`
      : `${validCount} file siap ikut dikirim.`

  return `
    <aside class="brief-summary-rail" aria-label="Ringkasan estimasi sementara">
      <div class="stack-xs">
        <div class="text-xs muted">Ringkasan service</div>
        <strong style="font-size: 0.95rem;">Poster Konser A3 · 300 DPI</strong>
        <span class="text-xs muted">Nadia Pratama · Studio Garis Teduh</span>
      </div>
      <div class="stack-xs" style="padding-top: 10px; border-top: 1px solid var(--border-hairline);">
        <div class="summary-row"><span class="muted">Harga dasar</span><span class="tabular-nums">${formatRp(estimate.baseFee)}</span></div>
        ${formatLine}
        ${addOnLine}
      </div>
      <div class="summary-total">
        <span class="text-sm muted">Estimasi sementara</span>
        <strong class="tabular-nums" id="brief-estimate-total">${formatRp(estimate.total)}</strong>
      </div>
      <div class="text-xs muted tabular-nums">
        Estimasi ${estimate.days} hari kerja · bukan Quote final. ${fileNote}
      </div>
    </aside>`
}

function renderBriefBudgetAndDeadline(disabledAttr, err) {
  const budgetErrHtml = err.budget
    ? `<p class="field-error" id="brief-budget-err" role="alert">${ICONS.alert}<span>${escapeHtml(err.budget)}</span></p>`
    : ''
  return `
    <div class="field-row-2">
      <div class="field">
        <label class="field-label" for="brief-deadline">Tenggat pilihan</label>
        <input id="brief-deadline" name="preferredDeadline" type="date" class="input tabular-nums" value="${escapeHtml(state.brief.preferredDeadline)}" ${disabledAttr} />
      </div>
      <div class="field">
        <label class="field-label" for="brief-budget">Kisaran anggaran</label>
        <div class="input-prefix-group" data-invalid="${err.budget ? 'true' : 'false'}">
          <span class="input-prefix" aria-hidden="true">Rp</span>
          <input
            id="brief-budget"
            name="budget"
            type="text"
            inputmode="numeric"
            class="input tabular-nums"
            value="${escapeHtml(state.brief.budget)}"
            ${disabledAttr}
            placeholder="750000"
            aria-invalid="${err.budget ? 'true' : 'false'}"
            aria-describedby="${err.budget ? 'brief-budget-err' : 'brief-budget-hint'}"
          />
        </div>
        <p class="field-hint" id="brief-budget-hint">Opsional, angka rupiah utuh.</p>
        ${budgetErrHtml}
      </div>
    </div>`
}

function getBriefSubmitUi(owner) {
  if (owner) {
    return {
      footerNote: 'Mode pratinjau tidak membuat brief baru.',
      submitLabel: 'Pratinjau nonaktif',
    }
  }
  return {
    submitLabel: state.brief.submitting ? 'Mengirim brief…' : 'Kirim brief',
    footerNote: state.session
      ? 'Brief baru terkirim setelah kamu klik kirim.'
      : 'Login dulu untuk kirim brief. Draft tetap tersimpan.',
  }
}

function renderBriefForm() {
  const owner = isServiceOwner(state.session)
  const unverified = Boolean(state.session && !state.session.emailVerified)
  const estimate = calculateEstimate()
  const expiredCount = state.brief.attachments.filter(a => a.status === 'expired').length
  const validCount = state.brief.attachments.filter(a => a.status === 'valid').length
  const err = state.brief.errors
  const disabledAttr = owner ? 'disabled' : ''
  const rowsHtml = state.brief.attachments
    .map((file, idx) => renderBriefAttachmentRow(file, idx, owner))
    .join('')
  const { footerNote, submitLabel } = getBriefSubmitUi(owner)
  const filePickerBlock = owner
    ? ''
    : `
      <div style="margin-top: 10px;">
        <input id="brief-file-input" type="file" accept="image/png,image/jpeg,image/webp,application/pdf" class="sr-only" />
        <button type="button" class="btn btn-outline btn-sm" id="add-file-trigger">
          ${ICONS.upload}
          <span>Tambah lampiran</span>
        </button>
      </div>`

  return `
    <div class="wrap-brief stack-md">
      <div>
        <button type="button" class="return-link" data-nav="public-service">
          ${ICONS.arrowLeft}
          <span>Kembali ke detail service</span>
        </button>
      </div>

      ${renderBriefTopNotice(owner, unverified, expiredCount, validCount)}

      <div class="brief-layout">
        <section class="surface-panel stack-md" aria-labelledby="view-heading">
          <div class="stack-xs">
            <h1 id="view-heading" tabindex="-1" style="font-size: clamp(1.45rem, 2.4vw, 1.85rem);">Tulis brief</h1>
            <p class="text-sm muted">Ceritakan kebutuhan karyamu supaya Nadia bisa menyiapkan Proposal dan Quote final.</p>
          </div>

          <form id="brief-form" class="form-stack" novalidate>
            <div class="field">
              <label class="field-label" for="brief-description">Ceritakan kebutuhan karyamu <span class="field-required" aria-hidden="true">*</span></label>
              <p class="field-hint" id="brief-description-hint">Tulis acara, ukuran, nuansa visual, dan teks utama di poster.</p>
              <textarea
                id="brief-description"
                name="description"
                class="textarea"
                required
                ${disabledAttr}
                aria-describedby="brief-description-hint${err.description ? ' brief-description-err' : ''}"
                aria-invalid="${err.description ? 'true' : 'false'}"
                placeholder="Poster konser akustik ukuran A3 300 DPI dengan daftar penampil."
              >${escapeHtml(state.brief.description)}</textarea>
              ${err.description ? `<p class="field-error" id="brief-description-err" role="alert">${ICONS.alert}<span>${escapeHtml(err.description)}</span></p>` : ''}
            </div>

            ${renderChoicesBlock(disabledAttr)}

            ${renderBriefBudgetAndDeadline(disabledAttr, err)}

            <div class="field">
              <div class="row-between">
                <label class="field-label" for="brief-file-input">Lampiran referensi</label>
                <span class="text-xs muted tabular-nums">${state.brief.attachments.length} / ${MAX_ATTACHMENTS} file</span>
              </div>
              <p class="field-hint">PNG, JPG, WebP, atau PDF maks. 10 MB per file. Tautan file aktif 30 menit.</p>
              ${err.attachments ? `<p class="field-error" id="brief-attachments-err" role="alert">${ICONS.alert}<span>${escapeHtml(err.attachments)}</span></p>` : ''}
              <ul class="attachment-list" aria-label="Daftar lampiran referensi">
                ${rowsHtml || '<li class="attachment-row text-sm muted">Belum ada lampiran.</li>'}
              </ul>
              ${filePickerBlock}
            </div>

            <div class="row-between" style="padding-top: 14px; border-top: 1px solid var(--border-hairline);">
              <span class="text-xs muted">${footerNote}</span>
              <button
                type="submit"
                id="brief-submit-btn"
                class="btn btn-primary btn-lg brief-submit-btn"
                ${owner ? 'disabled' : ''}
                aria-busy="${state.brief.submitting ? 'true' : 'false'}"
                aria-disabled="${owner || state.brief.submitting ? 'true' : 'false'}"
              >
                ${submitLabel}
              </button>
            </div>
          </form>
        </section>

        ${renderBriefSummaryRail(estimate, validCount, expiredCount)}
      </div>
    </div>`
}

function renderBriefReceipt() {
  return `
    <div class="wrap-auth stack-md">
      <section class="auth-card" aria-labelledby="view-heading">
        <div class="auth-card-body">
          <span class="chip chip-success" style="align-self: flex-start;"><span class="status-dot" aria-hidden="true"></span>Brief terkirim</span>
          <h1 id="view-heading" tabindex="-1" style="font-size: 1.5rem;">Briefmu sudah diterima Nadia Pratama</h1>
          <p class="text-sm muted">
            Jadwal kerja belum terkunci. Nadia akan mengirim Proposal beserta Quote final dan tanggal selesai di Dashboard Klien.
          </p>
          <div class="stack-xs" style="padding-top: 6px;">
            <button type="button" class="btn btn-primary btn-block" data-nav="client-dashboard">Buka Dashboard Klien</button>
            <button type="button" class="btn btn-outline btn-block" data-nav="public-service">Kembali ke detail service</button>
          </div>
        </div>
      </section>
    </div>`
}

function getAuthCopy(isRegister) {
  if (isRegister) {
    return {
      defaultEmail: 'tania.kusuma@ruangbaca.id',
      forgotBtn: '',
      googleLabel: 'Daftar dengan Google',
      heading: 'Daftar akun Beresin',
      pwAutocomplete: 'new-password',
      pwDescribedBy: 'aria-describedby="auth-password-hint"',
      submitLabel: 'Daftar dengan email',
      subtitle: 'Satu akun langsung siap dipakai memantau pesanan.',
      tabId: 'tab-register',
      pwHint:
        '<p class="field-hint" id="auth-password-hint">Minimal 12 karakter, bukan spasi saja.</p>',
    }
  }
  return {
    defaultEmail: 'raka.mahendra@studio.id',
    googleLabel: 'Login dengan Google',
    heading: 'Login ke Beresin',
    pwAutocomplete: 'current-password',
    pwDescribedBy: '',
    pwHint: '',
    submitLabel: 'Login',
    subtitle: 'Login dengan Google atau email dan kata sandi.',
    tabId: 'tab-login',
    forgotBtn:
      '<button type="button" class="btn btn-ghost btn-sm" style="min-height: 28px; padding: 2px 6px;" data-action="open-forgot">Lupa kata sandi?</button>',
  }
}

function renderAuth() {
  const isRegister = state.authTab === 'register'
  const copy = getAuthCopy(isRegister)
  const hasBriefReturn = state.returnTo === BRIEF_PATH
  const validCount = state.brief.attachments.filter(a => a.status === 'valid').length
  const draftStrip = hasBriefReturn
    ? `
      <div class="auth-draft-strip">
        <div class="auth-draft-strip-title">
          <span>Poster Konser A3 · 300 DPI</span>
          <span class="tabular-nums">${validCount} file aman</span>
        </div>
        <div class="auth-draft-strip-sub">Draft tersimpan. Brief baru terkirim setelah kamu klik kirim.</div>
      </div>`
    : ''
  const fallbackNotice = state.returnFallbackNotice
    ? `<div class="notice notice-info" role="status">${ICONS.info}<div class="notice-body"><p class="text-sm">${escapeHtml(state.returnFallbackNotice)}</p></div></div>`
    : ''
  const errorNotice = state.authError
    ? `<div class="notice notice-danger" role="alert">${ICONS.alert}<div class="notice-body"><p class="text-sm">${escapeHtml(state.authError)}</p></div></div>`
    : ''

  return `
    <div class="wrap-auth stack-sm">
      <div>
        <button type="button" class="return-link" data-nav="${hasBriefReturn ? 'brief-form' : 'public-service'}">
          ${ICONS.arrowLeft}
          <span>${hasBriefReturn ? 'Kembali ke brief' : 'Kembali ke detail service'}</span>
        </button>
      </div>

      ${fallbackNotice}

      <section class="auth-card" aria-labelledby="view-heading">
        ${draftStrip}
        <div class="auth-card-body">
          <div class="stack-xs">
            <h1 id="view-heading" tabindex="-1" style="font-size: 1.5rem;">${copy.heading}</h1>
            <p class="text-sm muted">${copy.subtitle}</p>
          </div>

          <div class="segmented-tabs" role="tablist" aria-label="Pilih login atau daftar">
            <button type="button" id="tab-login" class="tab-trigger" role="tab" aria-selected="${String(!isRegister)}" aria-controls="panel-auth-form" tabindex="${!isRegister ? '0' : '-1'}" data-auth-tab="login">Login</button>
            <button type="button" id="tab-register" class="tab-trigger" role="tab" aria-selected="${String(isRegister)}" aria-controls="panel-auth-form" tabindex="${isRegister ? '0' : '-1'}" data-auth-tab="register">Daftar</button>
          </div>

          <div id="panel-auth-form" role="tabpanel" aria-labelledby="${copy.tabId}" class="stack-sm">
            ${errorNotice}

            <button type="button" class="btn btn-google btn-block" id="google-auth-btn">
              ${ICONS.google}
              <span>${copy.googleLabel}</span>
            </button>

            <div class="or-divider" aria-hidden="true">atau</div>

            <form id="auth-email-form" class="form-stack" style="gap: 14px;" novalidate>
              <div class="field">
                <label class="field-label" for="auth-email">Email</label>
                <input
                  id="auth-email"
                  name="email"
                  type="email"
                  autocomplete="email"
                  class="input"
                  required
                  value="${escapeHtml(state.authPrefillEmail || copy.defaultEmail)}"
                  placeholder="nama@domain.id"
                />
                <p class="field-error" id="auth-email-err" hidden></p>
              </div>

              <div class="field">
                <div class="row-between">
                  <label class="field-label" for="auth-password">Kata sandi</label>
                  ${copy.forgotBtn}
                </div>
                ${copy.pwHint}
                <input
                  id="auth-password"
                  name="password"
                  type="password"
                  autocomplete="${copy.pwAutocomplete}"
                  class="input"
                  required
                  value="beresin-aman-2027"
                  ${copy.pwDescribedBy}
                />
                <p class="field-error" id="auth-password-err" hidden></p>
              </div>

              <button type="submit" class="btn btn-primary btn-lg btn-block" id="auth-submit-btn">
                ${copy.submitLabel}
              </button>
            </form>
          </div>
        </div>
      </section>
    </div>`
}

function renderVerifyPending() {
  const v = state.verify
  const hasBriefReturn = state.returnTo === BRIEF_PATH

  if (v.verifiedDone) {
    const bodyCopy = v.sessionActiveOnConfirm
      ? 'Emailmu sudah terverifikasi. Lanjut ke briefmu—brief baru terkirim setelah kamu klik kirim.'
      : 'Emailmu sudah terverifikasi. Karena link verifikasi 24 jam tidak meloginkanmu secara otomatis, login dulu untuk melanjutkan.'
    const cta = v.sessionActiveOnConfirm
      ? `<button type="button" class="btn btn-primary btn-block" data-action="continue-after-verify">${hasBriefReturn ? 'Kembali ke brief' : 'Buka Dashboard Klien'}</button>`
      : '<button type="button" class="btn btn-primary btn-block" data-action="fresh-signin-after-verify">Login ke akun</button>'

    return `
      <div class="wrap-auth">
        <section class="auth-card" aria-labelledby="view-heading">
          <div class="auth-card-body">
            <span class="chip chip-success" style="align-self: flex-start;"><span class="status-dot" aria-hidden="true"></span>Email terverifikasi</span>
            <h1 id="view-heading" tabindex="-1" style="font-size: 1.45rem;">Verifikasi selesai</h1>
            <p class="text-sm muted">${bodyCopy}</p>
            ${cta}
          </div>
        </section>
      </div>`
  }

  return `
    <div class="wrap-auth stack-sm">
      <div>
        <button type="button" class="return-link" data-nav="${hasBriefReturn ? 'brief-form' : 'public-service'}">
          ${ICONS.arrowLeft}
          <span>${hasBriefReturn ? 'Kembali edit draft brief' : 'Kembali ke detail service'}</span>
        </button>
      </div>

      <section class="auth-card" aria-labelledby="view-heading">
        <div class="auth-card-body">
          <span class="chip chip-warning" style="align-self: flex-start;">Menunggu verifikasi</span>
          <h1 id="view-heading" tabindex="-1" style="font-size: 1.45rem;">Cek email untuk verifikasi akun</h1>
          <p class="text-sm muted">
            Kami mengirim link verifikasi sekali pakai ke <strong>${escapeHtml(v.email)}</strong> yang berlaku 24 jam.
          </p>
          <p class="text-xs muted">
            Membuka link verifikasi tidak otomatis meloginkanmu. Draft brief dan file valid tetap tersimpan.
          </p>
          ${v.statusMessage ? `<div class="notice notice-success" role="status">${ICONS.check}<div class="notice-body"><p class="text-sm">${escapeHtml(v.statusMessage)}</p></div></div>` : ''}
          ${v.errorMessage ? `<div class="notice notice-danger" role="alert">${ICONS.alert}<div class="notice-body"><p class="text-sm">${escapeHtml(v.errorMessage)}</p></div></div>` : ''}

          <div class="stack-xs">
            <button type="button" id="resend-verify-btn" class="btn btn-primary btn-block tabular-nums" ${v.cooldown > 0 ? 'disabled' : ''}>
              ${v.cooldown > 0 ? `Kirim ulang dalam ${v.cooldown} dtk` : 'Kirim ulang link verifikasi'}
            </button>
            <button type="button" class="btn btn-outline btn-block" data-nav="auth">Ganti akun atau login ulang</button>
          </div>
        </div>
      </section>
    </div>`
}

function renderPasswordReset() {
  const r = state.reset
  if (r.step === 'request') {
    return `
      <div class="wrap-auth stack-sm">
        <div>
          <button type="button" class="return-link" data-nav="auth">${ICONS.arrowLeft}<span>Kembali ke login</span></button>
        </div>
        <section class="auth-card" aria-labelledby="view-heading">
          <div class="auth-card-body">
            <h1 id="view-heading" tabindex="-1" style="font-size: 1.45rem;">Atur ulang kata sandi</h1>
            <p class="text-sm muted">Masukkan email akunmu untuk menerima link reset sekali pakai yang berlaku 30 menit.</p>
            <form id="reset-request-form" class="form-stack" style="gap: 14px;" novalidate>
              <div class="field">
                <label class="field-label" for="reset-email">Email</label>
                <input id="reset-email" name="email" type="email" autocomplete="email" class="input" required value="${escapeHtml(r.email)}" placeholder="nama@domain.id" />
                <p class="field-error" id="reset-email-err" hidden></p>
              </div>
              <button type="submit" class="btn btn-primary btn-block">Kirim link reset</button>
            </form>
          </div>
        </section>
      </div>`
  }

  if (r.step === 'sent') {
    return `
      <div class="wrap-auth stack-sm">
        <div>
          <button type="button" class="return-link" data-nav="auth">${ICONS.arrowLeft}<span>Kembali ke login</span></button>
        </div>
        <section class="auth-card" aria-labelledby="view-heading">
          <div class="auth-card-body">
            <span class="chip chip-success" style="align-self: flex-start;">Permintaan diterima</span>
            <h1 id="view-heading" tabindex="-1" style="font-size: 1.45rem;">Cek kotak masukmu</h1>
            <p class="text-sm muted">
              Jika <strong>${escapeHtml(r.email)}</strong> terdaftar dengan kata sandi di Beresin, link reset 30 menit sudah kami kirim.
            </p>
            <p class="text-xs muted">
              Link reset tidak meloginkanmu otomatis dan akan mencabut semua sesi aktif setelah kata sandi diganti. Draft briefmu tetap aman.
            </p>
            <button type="button" class="btn btn-outline btn-block" data-nav="auth">Kembali ke halaman login</button>
          </div>
        </section>
      </div>`
  }

  if (r.step === 'confirm') {
    return `
      <div class="wrap-auth">
        <section class="auth-card" aria-labelledby="view-heading">
          <div class="auth-card-body">
            <h1 id="view-heading" tabindex="-1" style="font-size: 1.45rem;">Buat kata sandi baru</h1>
            <p class="text-sm muted">Menyimpan kata sandi baru akan mencabut semua sesi aktif. Kamu perlu login ulang setelahnya.</p>
            ${r.errorMessage ? `<div class="notice notice-danger" role="alert">${ICONS.alert}<div class="notice-body"><p class="text-sm">${escapeHtml(r.errorMessage)}</p></div></div>` : ''}
            <form id="reset-confirm-form" class="form-stack" style="gap: 14px;" novalidate>
              <div class="field">
                <label class="field-label" for="reset-new-password">Kata sandi baru</label>
                <p class="field-hint" id="reset-pw-hint">Minimal 12 karakter, bukan spasi saja.</p>
                <input id="reset-new-password" name="newPassword" type="password" autocomplete="new-password" class="input" required aria-describedby="reset-pw-hint" />
                <p class="field-error" id="reset-pw-err" hidden></p>
              </div>
              <div class="field">
                <label class="field-label" for="reset-confirm-password">Ulangi kata sandi baru</label>
                <input id="reset-confirm-password" name="confirmPassword" type="password" autocomplete="new-password" class="input" required />
                <p class="field-error" id="reset-confirm-err" hidden></p>
              </div>
              <button type="submit" class="btn btn-primary btn-block">Simpan kata sandi baru</button>
              <button type="button" class="btn btn-ghost btn-block" data-action="restart-reset">Minta link baru</button>
            </form>
          </div>
        </section>
      </div>`
  }

  return `
    <div class="wrap-auth">
      <section class="auth-card" aria-labelledby="view-heading">
        <div class="auth-card-body">
          <span class="chip chip-success" style="align-self: flex-start;"><span class="status-dot" aria-hidden="true"></span>Kata sandi diperbarui</span>
          <h1 id="view-heading" tabindex="-1" style="font-size: 1.45rem;">Semua sesi aktif sudah dicabut</h1>
          <p class="text-sm muted">
            Link reset tidak meloginkanmu otomatis. Login ulang ke akun yang sama dengan kata sandi barumu. Draft brief dan file valid tetap aman.
          </p>
          <button type="button" class="btn btn-primary btn-block" data-action="signin-after-reset">Login ulang dengan kata sandi baru</button>
        </div>
      </section>
    </div>`
}

function renderSessionExpired() {
  return `
    <div class="wrap-auth">
      <section class="auth-card" aria-labelledby="view-heading">
        <div class="auth-card-body">
          <span class="chip chip-danger" style="align-self: flex-start;">Sesi habis</span>
          <h1 id="view-heading" tabindex="-1" style="font-size: 1.45rem;">Sesi akunmu sudah habis</h1>
          <p class="text-sm muted">
            Login ulang untuk melanjutkan. Draft brief dan file valid di browser ini tetap tersimpan.
          </p>
          <div class="stack-xs">
            <button type="button" class="btn btn-primary btn-block" data-action="reauth-from-expired">Login ulang</button>
            <button type="button" class="btn btn-outline btn-block" data-nav="public-service">Lihat detail service</button>
          </div>
        </div>
      </section>
    </div>`
}

function renderClientDashboard() {
  const s = state.session
  if (!s) return renderSessionExpired()
  const items = state.commissions[s.accountId] || []
  const hasWs = Boolean(s.workspaceId)

  const rows = items.length
    ? items
        .map(
          item => `
        <div class="list-row list-row-interactive">
          <div class="list-row-main">
            <div class="list-row-title">${escapeHtml(item.title)}</div>
            <div class="list-row-meta">${escapeHtml(item.designer)} · ${escapeHtml(item.updated)}</div>
          </div>
          <div class="list-row-right">
            <span class="chip ${escapeHtml(item.chipClass)}">${escapeHtml(item.status)}</span>
            <button type="button" class="row-detail-btn" data-open-commission="${escapeHtml(item.title)}">
              <span>Lihat detail</span>
              ${ICONS.arrowRight}
            </button>
          </div>
        </div>`,
        )
        .join('')
    : `
      <div class="list-row">
        <div class="list-row-main">
          <div class="list-row-title">Belum ada komisi</div>
          <div class="list-row-meta">Brief yang kamu kirim akan tampil di sini bersama status Proposalnya.</div>
        </div>
      </div>`

  const sideBlock = hasWs
    ? `
      <aside class="quiet-side-note">
        <h2 style="font-size: 0.95rem;">Workspace tersedia</h2>
        <p class="text-sm muted">Pindah ke <strong>${escapeHtml(s.workspaceName)}</strong> kapan saja lewat menu di bilah atas tanpa login ulang.</p>
      </aside>`
    : `
      <aside class="quiet-side-note">
        <h2 style="font-size: 0.95rem;">Akun Klien</h2>
        <p class="text-sm muted">Pantau semua pesanan lintas desainer di sini. Kalau nanti ingin buka service sendiri, kamu bisa membuat workspace kapan saja.</p>
      </aside>`

  return `
    <div class="wrap">
      <div class="page-header">
        <div>
          <h1 id="view-heading" tabindex="-1" class="page-title">Dashboard Klien</h1>
          <p class="page-subtitle">${escapeHtml(s.name)} · ${escapeHtml(s.email)}</p>
        </div>
        <button type="button" class="btn btn-primary" data-nav="public-service">Lihat Poster Konser A3</button>
      </div>

      ${
        !s.emailVerified
          ? `
        <div class="notice notice-warning" role="status" style="margin-bottom: 20px;">
          ${ICONS.mail}
          <div class="notice-body">
            <div class="notice-title">Verifikasi email belum selesai</div>
            <p class="text-sm">Verifikasi emailmu dulu supaya kamu bisa kirim brief baru.</p>
            <div class="notice-actions">
              <button type="button" class="btn btn-primary btn-sm" data-nav="verify-pending">Verifikasi email</button>
            </div>
          </div>
        </div>`
          : ''
      }

      <div class="work-columns">
        <section aria-label="Daftar komisi">
          <div class="section-head">
            <h2 class="section-title">Komisi milikmu</h2>
            <span class="text-xs muted tabular-nums">${items.length} aktif</span>
          </div>
          <div class="hairline-panel">${rows}</div>
        </section>

        ${sideBlock}
      </div>
    </div>`
}

function renderDesignerWorkspace() {
  const s = state.session
  if (!s || !s.workspaceId) return renderClientDashboard()

  return `
    <div class="wrap">
      <div class="page-header">
        <div>
          <h1 id="view-heading" tabindex="-1" class="page-title">Workspace · ${escapeHtml(s.workspaceName)}</h1>
          <p class="page-subtitle tabular-nums">${state.workspaceInbox.length} brief menunggu tindakan · 1 service aktif</p>
        </div>
        <button type="button" class="btn btn-primary" data-nav="public-service">Pratinjau service</button>
      </div>

      <div class="work-columns">
        <section aria-label="Inbox brief masuk">
          <div class="section-head">
            <h2 class="section-title">Inbox brief</h2>
            <span class="text-xs muted tabular-nums">${state.workspaceInbox.length} terbuka</span>
          </div>
          <div class="hairline-panel">
            ${state.workspaceInbox
              .map(
                item => `
              <div class="list-row list-row-interactive">
                <div class="list-row-main">
                  <div class="list-row-title">${escapeHtml(item.title)}</div>
                  <div class="list-row-meta">Klien: ${escapeHtml(item.client)}</div>
                </div>
                <div class="list-row-right">
                  <span class="chip ${escapeHtml(item.chipClass)}">${escapeHtml(item.status)}</span>
                  <span class="amount-cell tabular-nums">${formatRp(item.amount)}</span>
                </div>
              </div>`,
              )
              .join('')}
          </div>
        </section>

        <aside aria-label="Service aktif">
          <div class="section-head">
            <h2 class="section-title">Service aktif</h2>
          </div>
          <div class="quiet-side-note">
            <div class="row-between">
              <strong style="font-size: 0.9375rem;">Poster Konser A3 · 300 DPI</strong>
              <span class="chip chip-success"><span class="status-dot" aria-hidden="true"></span>Buka slot</span>
            </div>
            <p class="text-xs muted tabular-nums">Mulai ${formatRp(BASE_PRICE)} · ${BASE_DAYS} hari kerja</p>
            <div style="margin-top: 4px;">
              <button type="button" class="btn btn-outline btn-sm" data-nav="public-service">Buka pratinjau</button>
            </div>
          </div>
        </aside>
      </div>
    </div>`
}

function renderCurrentProofStep(l) {
  if (l.currentProofIssued) {
    return '<p class="text-xs muted">Cara login saat ini sudah terverifikasi.</p>'
  }
  if (l.currentMethod === 'password') {
    return `
      <form id="proof-current-pw-form" class="row-wrap" novalidate>
        <label class="sr-only" for="link-current-pw">Kata sandi saat ini</label>
        <input id="link-current-pw" type="password" autocomplete="current-password" class="input" style="max-width: 260px;" value="beresin-aman-2027" required placeholder="Masukkan kata sandi saat ini" />
        <button type="submit" class="btn btn-outline btn-sm">Konfirmasi kata sandi</button>
      </form>`
  }
  return `
    <div>
      <button type="button" class="btn btn-google btn-sm" id="proof-current-google-btn">
        ${ICONS.google}
        <span>Konfirmasi ulang dengan Google</span>
      </button>
    </div>`
}

function renderTargetProofStep(l, email) {
  if (l.targetProofIssued) {
    return '<p class="text-xs muted">Cara login tujuan sudah terverifikasi.</p>'
  }
  if (l.targetMethod === 'google') {
    return `
      <div>
        <button type="button" class="btn btn-google btn-sm" id="proof-target-google-btn">
          ${ICONS.google}
          <span>Verifikasi akun Google tujuan</span>
        </button>
      </div>`
  }
  if (!l.targetChallengeSent) {
    return `
      <form id="proof-target-pw-start-form" class="row-wrap" novalidate>
        <label class="sr-only" for="link-target-email">Email tujuan</label>
        <input id="link-target-email" type="email" autocomplete="email" class="input" style="max-width: 260px;" value="${escapeHtml(email)}" required />
        <button type="submit" class="btn btn-outline btn-sm">Kirim kode verifikasi</button>
      </form>`
  }
  return `
    <form id="proof-target-pw-confirm-form" class="stack-sm" novalidate>
      <p class="text-xs muted">Kode verifikasi 5 menit sudah dikirim ke email tujuan. Masukkan kode dan buat kata sandi baru minimal 12 karakter.</p>
      <div class="field-row-2">
        <div class="field">
          <label class="field-label text-xs" for="link-challenge-code">Kode verifikasi</label>
          <input id="link-challenge-code" type="text" class="input" value="942180" required />
        </div>
        <div class="field">
          <label class="field-label text-xs" for="link-target-new-pw">Kata sandi baru</label>
          <input id="link-target-new-pw" type="password" autocomplete="new-password" class="input" value="sandi-studio-baru-2027" required />
        </div>
      </div>
      <div>
        <button type="submit" class="btn btn-outline btn-sm">Verifikasi &amp; simpan bukti</button>
      </div>
    </form>`
}

function renderLinkingStepper(s, l) {
  if (!l.intentId) return ''
  const minutes = String(Math.floor(l.expiresSeconds / 60)).padStart(2, '0')
  const seconds = String(l.expiresSeconds % 60).padStart(2, '0')
  const currentLabel = l.currentMethod === 'password' ? 'Email & Kata sandi' : 'Google'
  const targetLabel = l.targetMethod === 'google' ? 'Google' : 'Email & Kata sandi'

  return `
    <section class="settings-section" aria-label="Alur verifikasi penautan">
      <div class="section-head">
        <h2 class="section-title">Tautkan ${escapeHtml(targetLabel)} ke akun ini</h2>
        <span class="text-xs muted tabular-nums">Sisa waktu <strong id="link-intent-countdown">${minutes}:${seconds}</strong></span>
      </div>
      <div class="stepper-list">
        <div class="stepper-row" data-complete="${String(l.currentProofIssued)}">
          <div class="stepper-head">
            <span class="stepper-label"><span class="step-index">${l.currentProofIssued ? ICONS.check : '1'}</span>Konfirmasi cara login saat ini (${escapeHtml(currentLabel)})</span>
            <span class="chip ${l.currentProofIssued ? 'chip-success' : 'chip-neutral'}">${l.currentProofIssued ? 'Terverifikasi' : 'Menunggu'}</span>
          </div>
          <p class="text-xs muted">Sesi aktif saja belum cukup. Konfirmasi ulang cara login yang sudah terhubung.</p>
          ${renderCurrentProofStep(l)}
        </div>

        <div class="stepper-row" data-complete="${String(l.targetProofIssued)}">
          <div class="stepper-head">
            <span class="stepper-label"><span class="step-index">${l.targetProofIssued ? ICONS.check : '2'}</span>Verifikasi cara login tujuan (${escapeHtml(targetLabel)})</span>
            <span class="chip ${l.targetProofIssued ? 'chip-success' : 'chip-neutral'}">${l.targetProofIssued ? 'Terverifikasi' : 'Menunggu'}</span>
          </div>
          <p class="text-xs muted">Buktikan kendali atas cara login tujuan. Email yang sama tidak menautkan akun secara otomatis.</p>
          ${renderTargetProofStep(l, s.email)}
        </div>

        <div class="stepper-row" data-complete="false">
          <div class="stepper-head">
            <span class="stepper-label"><span class="step-index">3</span>Kunci penautan</span>
          </div>
          <p class="text-xs muted">Setelah kedua bukti lengkap, cara login baru dikunci ke akun ini dan sesimu diperbarui.</p>
          <div>
            <button type="button" id="confirm-link-btn" class="btn btn-primary" ${l.currentProofIssued && l.targetProofIssued ? '' : 'disabled'}>
              Kunci penautan ${escapeHtml(targetLabel)}
            </button>
          </div>
        </div>
      </div>
    </section>`
}

function renderAccountSecurity() {
  const s = state.session
  if (!s) return renderSessionExpired()
  const l = state.linking
  const hasPassword = s.methods.includes('password')
  const hasGoogle = s.methods.includes('google')
  const pwAction = hasPassword
    ? '<span class="chip chip-success">Tertaut</span>'
    : `<button type="button" class="btn btn-outline btn-sm" id="start-link-intent-btn">Tautkan Email &amp; Kata sandi</button>`
  const googleAction = hasGoogle
    ? '<span class="chip chip-success">Tertaut</span>'
    : `<button type="button" class="btn btn-outline btn-sm" id="start-link-intent-btn">Tautkan Google</button>`

  return `
    <div class="wrap-settings stack-lg">
      <div class="page-header" style="margin-bottom: 0;">
        <div>
          <h1 id="view-heading" tabindex="-1" class="page-title">Keamanan &amp; cara login</h1>
          <p class="page-subtitle">${escapeHtml(s.name)} · ${escapeHtml(s.email)}</p>
        </div>
      </div>

      ${l.successMessage ? `<div class="notice notice-success" role="status">${ICONS.check}<div class="notice-body"><p class="text-sm">${escapeHtml(l.successMessage)}</p></div></div>` : ''}
      ${l.errorMessage ? `<div class="notice notice-danger" role="alert">${ICONS.alert}<div class="notice-body"><p class="text-sm">${escapeHtml(l.errorMessage)}</p></div></div>` : ''}

      <section class="settings-section" aria-label="Cara login terhubung">
        <div class="section-head">
          <h2 class="section-title">Cara login terhubung</h2>
        </div>
        <div class="hairline-panel">
          <div class="list-row">
            <div class="list-row-main">
              <div class="list-row-title">Email &amp; Kata sandi</div>
              <div class="list-row-meta">Login memakai alamat email terverifikasi dan kata sandi akun.</div>
            </div>
            <div class="list-row-right">${pwAction}</div>
          </div>
          <div class="list-row">
            <div class="list-row-main">
              <div class="list-row-title">Google</div>
              <div class="list-row-meta">Login cepat memakai akun Google yang tertaut.</div>
            </div>
            <div class="list-row-right">${googleAction}</div>
          </div>
        </div>
      </section>

      ${renderLinkingStepper(s, l)}
    </div>`
}

function renderAccessDenied() {
  const s = state.session
  const actions = s
    ? `
      <div class="stack-xs">
        <button type="button" class="btn btn-primary btn-block" data-nav="client-dashboard">Kembali ke Dashboard Klien</button>
        ${s.workspaceId ? '<button type="button" class="btn btn-outline btn-block" data-nav="designer-workspace">Buka workspace</button>' : ''}
      </div>`
    : `
      <div class="stack-xs">
        <button type="button" class="btn btn-primary btn-block" data-action="signin-from-denied">Login ke akun</button>
        <button type="button" class="btn btn-outline btn-block" data-nav="public-service">Kembali ke detail service</button>
      </div>`

  return `
    <div class="wrap-auth">
      <section class="auth-card" aria-labelledby="view-heading">
        <div class="auth-card-body">
          <span class="chip chip-neutral" style="align-self: flex-start;">${ICONS.lock} Akses dibatasi</span>
          <h1 id="view-heading" tabindex="-1" style="font-size: 1.45rem;">Halaman ini tidak bisa dibuka</h1>
          <p class="text-sm muted">
            Link ini tidak tersedia untuk akun yang sedang login, atau halaman yang kamu cari sudah tidak ada.
          </p>
          ${actions}
        </div>
      </section>
    </div>`
}

// ============================================================================
// Prototype Inspector Drawer (ALL A1-C9 Scenarios & Edge-Case Triggers)
// ============================================================================

function renderInspectorDrawer() {
  const s = state.session
  const resolved = resolveSafeReturnPath(state.returnTo, s)
  const sessionDesc = s
    ? `${s.name} (${s.emailVerified ? 'verified' : 'unverified'}, ${s.workspaceId ? 'workspace' : 'no-workspace'})`
    : 'unauthenticated'

  document.getElementById('inspector-drawer-body').innerHTML = `
    <div class="inspector-meta">
      <div>Rute: <code>${escapeHtml(state.route)}</code></div>
      <div>Sesi: <code>${escapeHtml(sessionDesc)}</code></div>
      <div>SafeReturnPath: <code>${escapeHtml(resolved.path)}</code> (${resolved.fallbackApplied ? 'fallback' : 'ok'})</div>
    </div>

    <div class="inspector-group">
      <div class="inspector-group-title">A. Service Publik, Brief &amp; Entry Akun</div>
      <button type="button" class="inspector-btn" data-scenario="a1-public">
        <strong>A1. Detail Service Publik (Opsi A · Unauthenticated)</strong>
        <span>Galeri carousel + estimasi sementara M04 #74 + tulis brief.</span>
      </button>
      <button type="button" class="inspector-btn" data-scenario="a1-services">
        <strong>A1. Daftar Services Nadia Pratama</strong>
        <span>Rute kontekstual ringan ke/dari detail service (katalog penuh di M03).</span>
      </button>
      <button type="button" class="inspector-btn" data-scenario="a2-auth">
        <strong>A2. Login / Daftar Akun</strong>
        <span>Google &amp; Email/Sandi tanpa role picker, magic-link, atau auto-Workspace.</span>
      </button>
      <button type="button" class="inspector-btn" data-scenario="a3-verify">
        <strong>A3. Verifikasi Email Pending (24 jam)</strong>
        <span>Cooldown kirim ulang 60 dtk &amp; verifikasi non-login.</span>
      </button>
      <button type="button" class="inspector-btn" data-scenario="a3-reset">
        <strong>A3. Reset Kata Sandi (30 menit)</strong>
        <span>Non-login reset, cabut semua sesi aktif, wajib login ulang.</span>
      </button>
      <button type="button" class="inspector-btn" data-scenario="a3-expired">
        <strong>A3. Sesi Habis (401)</strong>
        <span>Pemulihan sesi tanpa kehilangan draft brief yang masih valid.</span>
      </button>
      <button type="button" class="inspector-btn" data-scenario="a3-unsafe-return">
        <strong>A3. SafeReturnPath Fallback (eksternal / non-allowlist)</strong>
        <span>Tujuan tidak diizinkan jatuh aman ke /dashboard.</span>
      </button>
    </div>

    <div class="inspector-group">
      <div class="inspector-group-title">B. Return ke Brief &amp; Owner Preview</div>
      <button type="button" class="inspector-btn" data-scenario="b4-partial-expired">
        <strong>B4. Kembali ke Brief (1 file kedaluwarsa)</strong>
        <span>1 file valid utuh, hanya 1 file kedaluwarsa diminta unggah ulang, kirim eksplisit.</span>
      </button>
      <button type="button" class="inspector-btn" data-scenario="b5-owner-preview">
        <strong>B5. Pratinjau Pemilik Service (Nadia)</strong>
        <span>Mode baca saja non-submitting untuk pemilik service sendiri.</span>
      </button>
    </div>

    <div class="inspector-group">
      <div class="inspector-group-title">C. Konteks Akun, Penautan &amp; Privasi URL</div>
      <button type="button" class="inspector-btn" data-scenario="c6-client-no-ws">
        <strong>C6. Klien Tanpa Workspace (/dashboard)</strong>
        <span>Dashboard Klien bersih tanpa pembuatan Workspace otomatis.</span>
      </button>
      <button type="button" class="inspector-btn" data-scenario="c7-designer-switch">
        <strong>C7. Desainer Pindah Konteks (/workspace ↔ /dashboard)</strong>
        <span>Pindah konteks via dropdown topbar tanpa login ulang.</span>
      </button>
      <button type="button" class="inspector-btn" data-scenario="c8-linking-pw-google">
        <strong>C8. Penautan Akun (Email/Sandi → Google)</strong>
        <span>Intent 5 menit + bukti kedua metode sebelum penautan dikunci.</span>
      </button>
      <button type="button" class="inspector-btn" data-scenario="c8-linking-google-pw">
        <strong>C8. Penautan Akun (Google → Email/Sandi)</strong>
        <span>Arah balik: re-auth Google + tantangan email 5 menit &amp; sandi baru.</span>
      </button>
      <button type="button" class="inspector-btn" data-scenario="c9-private-denied">
        <strong>C9. URL Privat Tidak Dapat Diakses (404)</strong>
        <span>Penolakan privasi tanpa membocorkan detail akun lain.</span>
      </button>
    </div>

    <div class="inspector-group">
      <div class="inspector-group-title">Simulasi Email &amp; Edge-Case Kontrak PR #104</div>
      <button type="button" class="inspector-btn" data-sim="verify-same-session">
        <strong>Email Verifikasi 24 jam (sessionActive: true)</strong>
        <span>Konfirmasi email saat sesi tab masih aktif, lalu kembali ke brief.</span>
      </button>
      <button type="button" class="inspector-btn" data-sim="verify-no-session">
        <strong>Email Verifikasi 24 jam (sessionActive: false)</strong>
        <span>Verifikasi tanpa login otomatis; wajib login ulang segar.</span>
      </button>
      <button type="button" class="inspector-btn" data-sim="verify-expired">
        <strong>Email Verifikasi &gt;24 jam (422 verification_token_expired)</strong>
        <span>Tampilkan error token verifikasi kedaluwarsa.</span>
      </button>
      <button type="button" class="inspector-btn" data-sim="reset-open-valid">
        <strong>Email Reset 30 menit (link valid)</strong>
        <span>Buka form kata sandi baru (mencabut semua sesi saat disimpan).</span>
      </button>
      <button type="button" class="inspector-btn" data-sim="reset-open-expired">
        <strong>Email Reset &gt;30 menit (422 password_reset_token_expired)</strong>
        <span>Tampilkan error link reset kedaluwarsa.</span>
      </button>
      <button type="button" class="inspector-btn" data-sim="auth-google-conflict">
        <strong>Google OAuth 409 account_link_required</strong>
        <span>Email Google cocok akun sandi; tolak auto-link tanpa bocorkan data.</span>
      </button>
      <button type="button" class="inspector-btn" data-sim="auth-designer-google">
        <strong>Login Google sebagai Desainer (Nadia)</strong>
        <span>Autentikasi Google ke akun pemilik Studio Garis Teduh.</span>
      </button>
      <button type="button" class="inspector-btn" data-sim="brief-add-sample">
        <strong>Brief: Tambah file contoh (referensi-warna.webp)</strong>
        <span>Simulasi reservasi klaim lampiran 30 menit baru.</span>
      </button>
      <button type="button" class="inspector-btn" data-sim="brief-expire-one">
        <strong>Brief: Kedaluwarsakan 1 lampiran</strong>
        <span>Simulasi klaim 30 menit habis pada satu file saja.</span>
      </button>
      <button type="button" class="inspector-btn" data-sim="link-conflict">
        <strong>Penautan: 409 method_link_conflict</strong>
        <span>Metode tujuan sudah tertaut ke akun lain (tanpa kebocoran).</span>
      </button>
      <button type="button" class="inspector-btn" data-sim="link-invalid-proof">
        <strong>Penautan: 403 invalid_link_proof</strong>
        <span>Bukti kedaluwarsa/terpakai; reset intent 5 menit.</span>
      </button>
      <button type="button" class="inspector-btn" data-sim="expire-session-security">
        <strong>Sesi habis di /account/security (fallback /dashboard)</strong>
        <span>Buktikan /account/security belum masuk SafeReturnPath.</span>
      </button>
    </div>`
}

// ============================================================================
// Master Render
// ============================================================================

const VIEW_RENDERERS = {
  'access-denied': renderAccessDenied,
  'account-security': renderAccountSecurity,
  'artist-services': renderArtistServices,
  auth: renderAuth,
  'brief-form': renderBriefForm,
  'brief-receipt': renderBriefReceipt,
  'client-dashboard': renderClientDashboard,
  'designer-workspace': renderDesignerWorkspace,
  'password-reset': renderPasswordReset,
  'public-service': renderPublicService,
  'session-expired': renderSessionExpired,
  'verify-pending': renderVerifyPending,
}

function render() {
  renderHeader()
  const main = document.getElementById('main-content')
  if (!main) return
  const renderer = VIEW_RENDERERS[state.view] || renderPublicService
  main.innerHTML = renderer()
  renderToasts()
}

// ============================================================================
// Form Validation & Business Transitions
// ============================================================================

function syncBriefInputsFromDom() {
  const desc = document.getElementById('brief-description')
  const deadline = document.getElementById('brief-deadline')
  const budget = document.getElementById('brief-budget')
  if (desc) state.brief.description = desc.value
  if (deadline) state.brief.preferredDeadline = deadline.value
  if (budget) state.brief.budget = budget.value
}

function handleBriefSubmit(event) {
  event.preventDefault()
  if (isServiceOwner(state.session) || state.brief.submitting) return
  syncBriefInputsFromDom()

  const errors = {}
  if (!state.brief.description.trim() || state.brief.description.trim().length < 20) {
    errors.description =
      'Tulis deskripsi proyek minimal 20 karakter supaya desainer paham kebutuhanmu.'
  }
  if (state.brief.budget.trim() && !/^\d+$/.test(state.brief.budget.trim())) {
    errors.budget = 'Masukkan angka rupiah utuh tanpa huruf atau tanda baca, misalnya 750000.'
  }
  const firstExpiredIndex = state.brief.attachments.findIndex(a => a.status === 'expired')
  if (state.session?.emailVerified && firstExpiredIndex !== -1) {
    errors.attachments = 'Masih ada file yang kedaluwarsa. Unggah ulang file yang ditandai.'
  }

  state.brief.errors = errors
  if (Object.keys(errors).length > 0) {
    render()
    announceAlert('Periksa bagian brief yang ditandai sebelum mengirim.')
    if (errors.description) document.getElementById('brief-description')?.focus()
    else if (errors.budget) document.getElementById('brief-budget')?.focus()
    else if (firstExpiredIndex !== -1) {
      document.querySelector(`#attachment-row-${firstExpiredIndex} [data-reupload-id]`)?.focus()
    }
    return
  }

  if (!state.session) {
    state.returnTo = BRIEF_PATH
    openModal('interrupt', document.getElementById('brief-submit-btn'))
    return
  }

  if (!state.session.emailVerified) {
    state.returnTo = BRIEF_PATH
    state.verify.email = state.session.email
    state.verify.verifiedDone = false
    navigate('verify-pending')
    return
  }

  state.brief.submitting = true
  render()
  announceStatus('Sedang mengirim briefmu ke Nadia Pratama.')

  window.setTimeout(() => {
    state.brief.submitting = false
    const receipt = {
      briefVersion: 1,
      commissionId: '4b2e8a10-6c1d-4a92-8f3e-1a2b3c4d5e6f',
      commissionUrl: '/commissions/4b2e8a10-6c1d-4a92-8f3e-1a2b3c4d5e6f',
    }
    state.brief.submittedReceipt = receipt
    const list = state.commissions[state.session.accountId] || []
    if (!list.some(item => item.id === receipt.commissionId)) {
      list.unshift({
        id: receipt.commissionId,
        chipClass: 'chip-warning',
        designer: 'Nadia Pratama',
        status: 'Brief terkirim',
        title: 'Poster Konser A3 · 300 DPI',
        updated: 'Baru saja dikirim',
      })
      state.commissions[state.session.accountId] = list
    }
    pushToast({
      description: 'Briefmu sudah tercatat untuk Nadia Pratama.',
      title: 'Brief terkirim',
      variant: 'success',
    })
    navigate('brief-receipt')
  }, 360)
}

function handleAuthFormSubmit(event) {
  event.preventDefault()
  const emailInput = document.getElementById('auth-email')
  const pwInput = document.getElementById('auth-password')
  const emailErr = document.getElementById('auth-email-err')
  const pwErr = document.getElementById('auth-password-err')

  const email = emailInput.value.trim().toLowerCase()
  const pw = pwInput.value

  emailErr.hidden = true
  pwErr.hidden = true
  emailInput.setAttribute('aria-invalid', 'false')
  pwInput.setAttribute('aria-invalid', 'false')

  if (!email || !email.includes('@')) {
    emailErr.textContent = 'Masukkan alamat email yang valid, misalnya nama@domain.id.'
    emailErr.hidden = false
    emailInput.setAttribute('aria-invalid', 'true')
    emailInput.focus()
    return
  }

  if (state.authTab === 'register') {
    if (pw.trim().length < 12) {
      pwErr.textContent = 'Gunakan kata sandi minimal 12 karakter, bukan spasi saja.'
      pwErr.hidden = false
      pwInput.setAttribute('aria-invalid', 'true')
      pwInput.focus()
      return
    }
    const acc = { ...state.accounts.clientUnverified, email, emailVerified: false }
    state.accounts.clientUnverified = acc
    state.session = acc
    state.verify.email = email
    state.verify.verifiedDone = false
    state.verify.errorMessage = ''
    state.verify.statusMessage = 'Link verifikasi 24 jam sudah dikirim ke emailmu.'
    state.authError = ''
    startVerifyCooldown(60)
    navigate('verify-pending')
    return
  }

  if (!pw) {
    pwErr.textContent = 'Masukkan kata sandimu untuk login.'
    pwErr.hidden = false
    pwInput.setAttribute('aria-invalid', 'true')
    pwInput.focus()
    return
  }

  if (
    email === state.accounts.designerOwner.email &&
    !state.accounts.designerOwner.methods.includes('password')
  ) {
    state.authError =
      'Email atau kata sandi tidak cocok. Kalau akunmu memakai Google, login lewat Google.'
    render()
    announceAlert(state.authError)
    return
  }

  state.session =
    email === state.accounts.designerOwner.email
      ? state.accounts.designerOwner
      : email === state.accounts.clientUnverified.email
        ? state.accounts.clientUnverified
        : state.accounts.clientVerified
  state.authError = ''
  state.returnFallbackNotice = ''

  const resolved = resolveSafeReturnPath(state.returnTo, state.session)
  if (!state.session.emailVerified && resolved.path === BRIEF_PATH) {
    state.verify.email = state.session.email
    state.verify.verifiedDone = false
    navigate('verify-pending')
    return
  }
  navigateToResolvedPath(resolved.path)
}

function handleGoogleAuth(mode = 'default') {
  if (mode === 'conflict') {
    state.authError =
      'Email Google ini sudah terdaftar pada akun yang ada. Login dengan cara awalmu dulu, lalu tautkan Google dari halaman Keamanan.'
    navigate('auth')
    announceAlert(state.authError)
    return
  }
  if (mode === 'designer') {
    state.session = state.accounts.designerOwner
    state.authError = ''
    navigateToResolvedPath(resolveSafeReturnPath(state.returnTo, state.session).path)
    return
  }
  const hasGoogle = state.accounts.clientVerified.methods.includes('google')
  state.session = {
    ...state.accounts.clientVerified,
    methods: hasGoogle ? state.accounts.clientVerified.methods : ['google'],
  }
  state.authError = ''
  navigateToResolvedPath(resolveSafeReturnPath(state.returnTo, state.session).path)
}

// ============================================================================
// Scenario Presets & Edge-Case Simulations (Called from Inspector Drawer)
// ============================================================================

const SCENARIO_HANDLERS = {
  'a1-public': () => {
    state.session = null
    state.returnTo = BRIEF_PATH
    state.slideIndex = 0
    state.brief.formatChoice = 'a3'
    state.brief.addOnQty = { cmyk: 0, story: 0 }
    state.brief.attachments.forEach(a => {
      a.status = 'valid'
      a.minutesLeft = 28
    })
    navigate('public-service')
  },
  'a1-services': () => {
    state.session = null
    state.returnTo = SERVICE_PATH
    navigate('artist-services')
  },
  'a2-auth': () => {
    state.session = null
    state.authTab = 'login'
    state.returnTo = BRIEF_PATH
    navigate('auth')
  },
  'a3-expired': () => {
    state.session = null
    state.returnTo = BRIEF_PATH
    navigate('session-expired')
  },
  'a3-reset': () => {
    state.session = null
    state.returnTo = BRIEF_PATH
    state.reset.step = 'request'
    state.reset.errorMessage = ''
    navigate('password-reset')
  },
  'a3-unsafe-return': () => {
    state.session = null
    state.returnTo = 'https://eksternal.contoh/palsu'
    state.returnFallbackNotice =
      'Tujuan kembali sebelumnya tidak bisa digunakan sehingga setelah login kamu diarahkan ke Dashboard Klien.'
    state.authTab = 'login'
    navigate('auth')
  },
  'a3-verify': () => {
    state.session = { ...state.accounts.clientUnverified, emailVerified: false }
    state.returnTo = BRIEF_PATH
    state.verify.email = state.session.email
    state.verify.verifiedDone = false
    state.verify.errorMessage = ''
    state.verify.statusMessage = ''
    state.verify.cooldown = 0
    navigate('verify-pending')
  },
  'b4-partial-expired': () => {
    state.session = state.accounts.clientVerified
    state.returnTo = BRIEF_PATH
    state.brief.returnedFromAuth = true
    state.brief.formatChoice = 'a3'
    state.brief.addOnQty = { cmyk: 1, story: 0 }
    state.brief.attachments = [
      {
        id: 'att-1',
        name: 'moodboard-panggung.pdf',
        type: 'application/pdf',
        minutesLeft: 24,
        size: 2_420_000,
        status: 'valid',
      },
      {
        id: 'att-2',
        name: 'sketsa-panggung.png',
        type: 'image/png',
        minutesLeft: 0,
        size: 1_840_000,
        status: 'expired',
      },
    ]
    navigate('brief-form')
  },
  'b5-owner-preview': () => {
    state.session = state.accounts.designerOwner
    state.session.activeContext = 'workspace'
    navigate('public-service')
  },
  'c6-client-no-ws': () => {
    state.session = state.accounts.clientVerified
    navigate('client-dashboard')
  },
  'c7-designer-switch': () => {
    state.session = state.accounts.designerOwner
    state.session.activeContext = 'workspace'
    navigate('designer-workspace')
  },
  'c8-linking-google-pw': () => {
    state.accounts.designerOwner.methods = ['google']
    state.session = state.accounts.designerOwner
    state.linking = {
      currentMethod: 'google',
      currentProofIssued: false,
      errorMessage: '',
      expiresSeconds: 300,
      intentId: 'intent-5m-9082',
      successMessage: '',
      targetChallengeSent: false,
      targetMethod: 'password',
      targetProofIssued: false,
    }
    startLinkingCountdown()
    navigate('account-security')
  },
  'c8-linking-pw-google': () => {
    state.accounts.clientVerified.methods = ['password']
    state.session = state.accounts.clientVerified
    state.linking = {
      currentMethod: 'password',
      currentProofIssued: false,
      errorMessage: '',
      expiresSeconds: 300,
      intentId: 'intent-5m-9081',
      successMessage: '',
      targetChallengeSent: false,
      targetMethod: 'google',
      targetProofIssued: false,
    }
    startLinkingCountdown()
    navigate('account-security')
  },
  'c9-private-denied': () => {
    state.session = state.accounts.clientVerified
    navigate('access-denied', { route: UNAUTHORIZED_COMMISSION_PATH })
  },
}

function runScenario(id) {
  closeModal(false)
  state.toasts = []
  state.authError = ''
  state.returnFallbackNotice = ''
  state.brief.errors = {}
  state.brief.returnedFromAuth = false
  const fn = SCENARIO_HANDLERS[id]
  if (fn) fn()
}

const SIM_HANDLERS = {
  'auth-designer-google': () => handleGoogleAuth('designer'),
  'auth-google-conflict': () => handleGoogleAuth('conflict'),
  'brief-add-sample': () => {
    if (state.brief.attachments.length >= MAX_ATTACHMENTS) {
      state.brief.errors.attachments = 'Maksimal 5 file per brief sudah tercapai.'
    } else {
      state.brief.attachments.push({
        id: `att-${Date.now()}`,
        name: 'referensi-warna.webp',
        type: 'image/webp',
        minutesLeft: 30,
        size: 940_000,
        status: 'valid',
      })
      delete state.brief.errors.attachments
    }
    navigate('brief-form')
  },
  'brief-expire-one': () => {
    const revIdx = [...state.brief.attachments].reverse().findIndex(a => a.status === 'valid')
    if (revIdx !== -1) {
      const idx = state.brief.attachments.length - 1 - revIdx
      state.brief.attachments[idx].status = 'expired'
      state.brief.attachments[idx].minutesLeft = 0
    }
    navigate('brief-form')
  },
  'expire-session-security': () => {
    state.session = null
    state.returnTo = '/account/security'
    navigate('session-expired')
  },
  'link-conflict': () => {
    if (!state.session) state.session = state.accounts.clientVerified
    state.linking.errorMessage =
      'Cara login tujuan tidak bisa ditautkan ke akun ini. Tidak ada data akun lain yang dibuka atau dipindahkan.'
    navigate('account-security')
    announceAlert(state.linking.errorMessage)
  },
  'link-invalid-proof': () => {
    if (!state.session) state.session = state.accounts.clientVerified
    state.linking.intentId = null
    state.linking.currentProofIssued = false
    state.linking.targetChallengeSent = false
    state.linking.targetProofIssued = false
    state.linking.errorMessage =
      'Bukti penautan tidak valid atau sudah habis waktunya. Mulai ulang penautan untuk verifikasi lagi.'
    navigate('account-security')
    announceAlert(state.linking.errorMessage)
  },
  'reset-open-expired': () => {
    state.reset.step = 'confirm'
    state.reset.errorMessage = 'Link reset sudah melewati batas 30 menit. Minta link baru.'
    navigate('password-reset')
    announceAlert(state.reset.errorMessage)
  },
  'reset-open-valid': () => {
    state.reset.step = 'confirm'
    state.reset.errorMessage = ''
    navigate('password-reset')
    document.getElementById('reset-new-password')?.focus()
  },
  'verify-expired': () => {
    state.verify.verifiedDone = false
    state.verify.statusMessage = ''
    state.verify.errorMessage =
      'Link verifikasi sudah melewati batas 24 jam. Kirim ulang link baru.'
    navigate('verify-pending')
    announceAlert(state.verify.errorMessage)
  },
  'verify-no-session': () => {
    state.accounts.clientUnverified.emailVerified = true
    state.verify.verifiedDone = true
    state.verify.sessionActiveOnConfirm = false
    state.verify.errorMessage = ''
    state.session = null
    navigate('verify-pending')
  },
  'verify-same-session': () => {
    state.accounts.clientUnverified.emailVerified = true
    state.verify.verifiedDone = true
    state.verify.sessionActiveOnConfirm = true
    state.verify.errorMessage = ''
    if (!state.session) state.session = state.accounts.clientUnverified
    state.session.emailVerified = true
    navigate('verify-pending')
  },
}

// ============================================================================
// Event Delegation (Click, Submit, Change, Keyboard)
// ============================================================================

function updateSlide(delta) {
  state.slideIndex = (state.slideIndex + delta + SLIDES.length) % SLIDES.length
  render()
  announceStatus(`Menampilkan karya ${state.slideIndex + 1} dari ${SLIDES.length}.`)
}

const CLICK_BY_ID = {
  'add-file-trigger': () => document.getElementById('brief-file-input')?.click(),
  'carousel-next': () => updateSlide(1),
  'carousel-prev': () => updateSlide(-1),
  'confirm-link-btn': () => {
    if (!state.linking.currentProofIssued || !state.linking.targetProofIssued) return
    if (!state.session.methods.includes(state.linking.targetMethod)) {
      state.session.methods.push(state.linking.targetMethod)
    }
    state.linking.intentId = null
    state.linking.currentProofIssued = false
    state.linking.targetChallengeSent = false
    state.linking.targetProofIssued = false
    state.linking.errorMessage = ''
    state.linking.successMessage = 'Cara login berhasil ditautkan dan sesimu sudah diperbarui.'
    render()
    pushToast({
      description: 'Kedua cara login sekarang membuka akun yang sama.',
      title: 'Cara login ditautkan',
      variant: 'success',
    })
  },
  'context-menu-trigger': () => toggleContextMenu(),
  'google-auth-btn': () => handleGoogleAuth('default'),
  'inspector-reset-btn': () => {
    state = createInitialState()
    closeModal(false)
    navigate('public-service')
    pushToast({ description: 'Kembali ke kondisi awal.', title: 'Simulasi diatur ulang' })
  },
  'inspector-trigger': target => openModal('inspector', target),
  'interrupt-continue-btn': () => {
    closeModal(false)
    state.authTab = 'login'
    state.returnTo = BRIEF_PATH
    navigate('auth')
  },
  'mobile-menu-btn': target => openModal('mobile-menu', target),
  'proof-current-google-btn': () => {
    state.linking.currentProofIssued = true
    state.linking.errorMessage = ''
    render()
    announceStatus('Google saat ini terverifikasi.')
  },
  'proof-target-google-btn': () => {
    state.linking.targetProofIssued = true
    state.linking.errorMessage = ''
    render()
    announceStatus('Akun Google tujuan terverifikasi.')
  },
  'resend-verify-btn': () => {
    state.verify.errorMessage = ''
    state.verify.statusMessage = 'Link verifikasi 24 jam baru sudah dikirim.'
    startVerifyCooldown(60)
    render()
    announceStatus(state.verify.statusMessage)
  },
  'signout-confirm-btn': () => {
    closeModal(false)
    state.session = null
    state.linking.intentId = null
    pushToast({
      description: 'Sesi akun di browser ini sudah dicabut.',
      title: 'Kamu sudah keluar',
      variant: 'info',
    })
    navigate('public-service')
  },
  'start-link-intent-btn': () => {
    state.linking.intentId = 'intent-5m-9081'
    state.linking.currentProofIssued = false
    state.linking.targetChallengeSent = false
    state.linking.targetProofIssued = false
    state.linking.errorMessage = ''
    state.linking.successMessage = ''
    startLinkingCountdown()
    render()
    announceStatus('Sesi penautan 5 menit dimulai.')
  },
}

const CLICK_BY_ACTION = {
  'continue-after-verify': () =>
    navigateToResolvedPath(resolveSafeReturnPath(state.returnTo, state.session).path),
  'fresh-signin-after-verify': () => {
    state.authTab = 'login'
    state.authPrefillEmail = state.verify.email
    navigate('auth')
  },
  'open-forgot': () => {
    state.reset.step = 'request'
    state.reset.errorMessage = ''
    navigate('password-reset')
  },
  'open-login-header': () => {
    closeModal(false)
    state.returnTo = state.view === 'brief-form' ? BRIEF_PATH : '/dashboard'
    state.authTab = 'login'
    navigate('auth')
  },
  'open-signout': target => {
    closeContextMenu(false)
    closeModal(false)
    openModal('signout', target)
  },
  'reauth-from-expired': () => {
    state.authTab = 'login'
    const resolved = resolveSafeReturnPath(state.returnTo, null)
    if (resolved.fallbackApplied) state.returnTo = '/dashboard'
    navigate('auth')
  },
  'restart-reset': () => {
    state.reset.step = 'request'
    state.reset.errorMessage = ''
    navigate('password-reset')
  },
  'signin-after-reset': () => {
    state.authTab = 'login'
    state.authPrefillEmail = state.reset.email
    navigate('auth')
  },
  'signin-from-denied': () => {
    state.returnTo = UNAUTHORIZED_COMMISSION_PATH
    state.authTab = 'login'
    navigate('auth')
  },
}

function switchAccountContext(nextCtx) {
  closeContextMenu(false)
  closeModal(false)
  if (!state.session) return
  state.session.activeContext = nextCtx
  const goWs = nextCtx === 'workspace' && state.session.workspaceId
  navigate(goWs ? 'designer-workspace' : 'client-dashboard')
  announceStatus(goWs ? 'Berpindah ke Workspace Desainer.' : 'Berpindah ke Dashboard Klien.')
}

function handleDataAttrClick(event, target) {
  if (target.hasAttribute('data-close-modal')) {
    closeModal(true)
    return true
  }
  if (target.hasAttribute('data-nav')) {
    event.preventDefault()
    closeModal(false)
    if (state.view === 'brief-form') syncBriefInputsFromDom()
    navigate(target.getAttribute('data-nav'))
    return true
  }
  if (target.hasAttribute('data-switch-context')) {
    switchAccountContext(target.getAttribute('data-switch-context'))
    return true
  }
  if (target.hasAttribute('data-auth-tab')) {
    state.authTab = target.getAttribute('data-auth-tab')
    state.authError = ''
    render()
    document.getElementById(state.authTab === 'login' ? 'tab-login' : 'tab-register')?.focus()
    return true
  }
  if (target.hasAttribute('data-slide')) {
    state.slideIndex = Number(target.getAttribute('data-slide'))
    render()
    announceStatus(`Menampilkan karya ${state.slideIndex + 1} dari ${SLIDES.length}.`)
    return true
  }
  if (target.hasAttribute('data-scenario')) {
    runScenario(target.getAttribute('data-scenario'))
    return true
  }
  if (target.hasAttribute('data-sim')) {
    closeModal(false)
    SIM_HANDLERS[target.getAttribute('data-sim')]?.()
    return true
  }
  return false
}

function handleQtyClick(target) {
  if (target.hasAttribute('data-qty-inc')) {
    if (state.view === 'brief-form') syncBriefInputsFromDom()
    const id = target.getAttribute('data-qty-inc')
    const spec = OPTIONAL_ADDONS.find(a => a.id === id)
    if (spec && (state.brief.addOnQty[id] || 0) < spec.maxQty) {
      state.brief.addOnQty[id] = (state.brief.addOnQty[id] || 0) + 1
      render()
    }
    return true
  }
  if (target.hasAttribute('data-qty-dec')) {
    if (state.view === 'brief-form') syncBriefInputsFromDom()
    const id = target.getAttribute('data-qty-dec')
    state.brief.addOnQty[id] = Math.max(0, (state.brief.addOnQty[id] || 0) - 1)
    render()
    return true
  }
  return false
}

function handleBriefAndListClick(target) {
  if (handleQtyClick(target)) return true
  if (target.hasAttribute('data-dismiss-toast')) {
    dismissToast(target.getAttribute('data-dismiss-toast'))
    return true
  }
  if (target.hasAttribute('data-open-commission')) {
    const title = target.getAttribute('data-open-commission')
    pushToast({
      description: 'Halaman detail komisi privat dibuka di tahap berikutnya.',
      title: `Komisi: ${title}`,
      variant: 'info',
    })
    return true
  }
  if (target.hasAttribute('data-reupload-id')) {
    syncBriefInputsFromDom()
    const item = state.brief.attachments.find(a => a.id === target.getAttribute('data-reupload-id'))
    if (item) {
      item.status = 'valid'
      item.minutesLeft = 30
      delete state.brief.errors.attachments
      render()
      pushToast({
        description: `${item.name} diperbarui. File lain tetap utuh.`,
        title: 'Lampiran diperbarui',
        variant: 'success',
      })
    }
    return true
  }
  if (target.hasAttribute('data-remove-attachment')) {
    syncBriefInputsFromDom()
    const id = target.getAttribute('data-remove-attachment')
    const removed = state.brief.attachments.find(a => a.id === id)
    state.brief.attachments = state.brief.attachments.filter(a => a.id !== id)
    delete state.brief.errors.attachments
    render()
    if (removed) announceStatus(`Lampiran ${removed.name} dihapus.`)
    return true
  }
  return false
}

document.addEventListener('click', event => {
  const target = event.target.closest('button, a')
  if (!target) {
    if (state.contextMenuOpen && !event.target.closest('.menu-wrap')) closeContextMenu(false)
    return
  }
  if (handleDataAttrClick(event, target) || handleBriefAndListClick(target)) return
  const byId = CLICK_BY_ID[target.id]
  if (byId) {
    byId(target)
    return
  }
  const byAction = CLICK_BY_ACTION[target.getAttribute('data-action')]
  if (byAction) byAction(target)
})

Object.values(MODAL_MAP).forEach(({ backdropId }) => {
  document.getElementById(backdropId)?.addEventListener('click', event => {
    if (event.target.id === backdropId) closeModal(true)
  })
})

const FORM_SUBMIT_HANDLERS = {
  'auth-email-form': handleAuthFormSubmit,
  'brief-form': handleBriefSubmit,
  'proof-current-pw-form': event => {
    event.preventDefault()
    if (!document.getElementById('link-current-pw')?.value) {
      state.linking.errorMessage = 'Masukkan kata sandi saat ini untuk melanjutkan.'
      render()
      return
    }
    state.linking.currentProofIssued = true
    state.linking.errorMessage = ''
    render()
    announceStatus('Kata sandi saat ini terverifikasi.')
  },
  'proof-target-pw-confirm-form': event => {
    event.preventDefault()
    const pw = document.getElementById('link-target-new-pw')?.value || ''
    if (pw.trim().length < 12) {
      state.linking.errorMessage = 'Gunakan kata sandi baru minimal 12 karakter.'
      render()
      announceAlert(state.linking.errorMessage)
      return
    }
    state.linking.targetProofIssued = true
    state.linking.errorMessage = ''
    render()
    announceStatus('Cara login kata sandi tujuan terverifikasi.')
  },
  'proof-target-pw-start-form': event => {
    event.preventDefault()
    state.linking.targetChallengeSent = true
    state.linking.errorMessage = ''
    render()
    announceStatus('Kode verifikasi 5 menit sudah dikirim ke email tujuan.')
  },
  'reset-confirm-form': event => {
    event.preventDefault()
    const pwEl = document.getElementById('reset-new-password')
    const confirmEl = document.getElementById('reset-confirm-password')
    const pwErr = document.getElementById('reset-pw-err')
    const confirmErr = document.getElementById('reset-confirm-err')
    pwErr.hidden = true
    confirmErr.hidden = true
    pwEl.setAttribute('aria-invalid', 'false')
    confirmEl.setAttribute('aria-invalid', 'false')

    if (pwEl.value.trim().length < 12) {
      pwErr.textContent = 'Gunakan kata sandi baru minimal 12 karakter, bukan spasi saja.'
      pwErr.hidden = false
      pwEl.setAttribute('aria-invalid', 'true')
      pwEl.focus()
      return
    }
    if (pwEl.value !== confirmEl.value) {
      confirmErr.textContent = 'Ulangi kata sandi yang sama persis.'
      confirmErr.hidden = false
      confirmEl.setAttribute('aria-invalid', 'true')
      confirmEl.focus()
      return
    }
    state.session = null
    state.reset.resolvedReturn = resolveSafeReturnPath(state.returnTo, null)
    state.reset.step = 'done'
    state.reset.errorMessage = ''
    navigate('password-reset')
  },
  'reset-request-form': event => {
    event.preventDefault()
    const input = document.getElementById('reset-email')
    const errEl = document.getElementById('reset-email-err')
    const val = input.value.trim().toLowerCase()
    if (!val || !val.includes('@')) {
      errEl.textContent = 'Masukkan alamat email yang valid.'
      errEl.hidden = false
      input.setAttribute('aria-invalid', 'true')
      input.focus()
      return
    }
    state.reset.email = val
    state.reset.step = 'sent'
    state.reset.errorMessage = ''
    navigate('password-reset')
  },
}

document.addEventListener('submit', event => {
  FORM_SUBMIT_HANDLERS[event.target.id]?.(event)
})

document.addEventListener('change', event => {
  const el = event.target
  if (el.name === 'formatChoice') {
    if (state.view === 'brief-form') syncBriefInputsFromDom()
    state.brief.formatChoice = el.value
    render()
    return
  }
  if (el.hasAttribute('data-addon-toggle')) {
    if (state.view === 'brief-form') syncBriefInputsFromDom()
    const id = el.getAttribute('data-addon-toggle')
    state.brief.addOnQty[id] = el.checked ? 1 : 0
    render()
    return
  }
  if (el.id === 'brief-file-input' && el.files && el.files.length > 0) {
    syncBriefInputsFromDom()
    const file = el.files[0]
    if (state.brief.attachments.length >= MAX_ATTACHMENTS) {
      state.brief.errors.attachments = 'Maksimal 5 file per brief.'
    } else if (!ALLOWED_MIME.has(file.type)) {
      state.brief.errors.attachments = 'Format file harus PNG, JPG, WebP, atau PDF.'
    } else if (file.size < 1 || file.size > MAX_FILE_BYTES) {
      state.brief.errors.attachments = 'Ukuran setiap file harus 1 byte sampai 10 MB.'
    } else {
      state.brief.attachments.push({
        id: `att-${Date.now()}`,
        name: file.name,
        type: file.type,
        minutesLeft: 30,
        size: file.size,
        status: 'valid',
      })
      delete state.brief.errors.attachments
      announceStatus(`Lampiran ${file.name} ditambahkan.`)
    }
    el.value = ''
    render()
  }
})

function handleModalFocusTrap(event) {
  const entry = MODAL_MAP[state.activeModal]
  const popup = entry ? document.getElementById(entry.popupId) : null
  if (!popup) return
  const focusables = getFocusableElements(popup)
  if (focusables.length === 0) return
  const first = focusables[0]
  const last = focusables.at(-1)
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first.focus()
  }
}

function handleContextMenuKeydown(event) {
  const items = Array.from(
    document.querySelectorAll(
      '#context-menu-popup [role="menuitemradio"], #context-menu-popup [role="menuitem"]',
    ),
  )
  const idx = items.indexOf(document.activeElement)
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    items[(idx + 1) % items.length]?.focus()
  } else if (event.key === 'ArrowUp') {
    event.preventDefault()
    items[(idx - 1 + items.length) % items.length]?.focus()
  } else if (event.key === 'Home') {
    event.preventDefault()
    items[0]?.focus()
  } else if (event.key === 'End') {
    event.preventDefault()
    items.at(-1)?.focus()
  }
}

function handleEscapeKey(event) {
  if (state.activeModal) {
    event.preventDefault()
    closeModal(true)
  } else if (state.contextMenuOpen) {
    event.preventDefault()
    closeContextMenu(true)
  }
}

function handleAuthTabKeydown(event) {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
  event.preventDefault()
  const nextTab = state.authTab === 'login' ? 'register' : 'login'
  state.authTab = nextTab
  state.authError = ''
  render()
  document.getElementById(nextTab === 'login' ? 'tab-login' : 'tab-register')?.focus()
}

function handleCarouselKeydown(event) {
  if (state.view !== 'public-service' || state.activeModal) return
  if (event.target.closest('input, textarea, select, [role="tab"], #context-menu-popup')) return
  if (event.key === 'ArrowRight') {
    event.preventDefault()
    updateSlide(1)
  } else if (event.key === 'ArrowLeft') {
    event.preventDefault()
    updateSlide(-1)
  }
}

document.addEventListener('keydown', event => {
  if (event.altKey && event.key.toLowerCase() === 'p') {
    event.preventDefault()
    if (state.activeModal === 'inspector') closeModal(true)
    else openModal('inspector', document.getElementById('inspector-trigger'))
    return
  }
  if (event.key === 'Escape') {
    handleEscapeKey(event)
    return
  }
  if (event.key === 'Tab' && state.activeModal) {
    handleModalFocusTrap(event)
    return
  }
  if (event.target.closest('[role="tab"]')) {
    handleAuthTabKeydown(event)
    return
  }
  if (state.contextMenuOpen && event.target.closest('#context-menu-popup')) {
    handleContextMenuKeydown(event)
    return
  }
  handleCarouselKeydown(event)
})

render()
