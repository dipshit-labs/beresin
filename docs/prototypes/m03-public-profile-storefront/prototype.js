;(() => {
  const TAKEN_ACTIVE_SLUGS = new Set(['karya-bima', 'ruang-sinta', 'studio-raka'])
  const RESERVED_FORMER_SLUGS = new Set(['bima-art', 'raka-ilustrasi', 'sinta-visual'])

  const PUBLIC_TIMEZONE_OPTIONS = [
    { label: 'Tidak ditampilkan', shortLabel: '', value: '' },
    { label: 'WIB (UTC+7)', shortLabel: 'WIB', value: 'WIB' },
    { label: 'WITA (UTC+8)', shortLabel: 'WITA', value: 'WITA' },
    { label: 'WIT (UTC+9)', shortLabel: 'WIT', value: 'WIT' },
    { label: 'SGT (UTC+8, Singapura)', shortLabel: 'SGT', value: 'SGT' },
    { label: 'JST (UTC+9, Jepang)', shortLabel: 'JST', value: 'JST' },
    { label: 'UTC (UTC+0)', shortLabel: 'UTC', value: 'UTC' },
  ]

  const ICONS = {
    menu: '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16"/><path d="M4 12h16"/><path d="M4 17h16"/></svg>',
    alertCircle:
      '<svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" x2="12" y1="8" y2="12"/><line x1="12" x2="12.01" y1="16" y2="16"/></svg>',
    archive:
      '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="20" height="5" x="2" y="3" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8"/><path d="M10 12h4"/></svg>',
    arrowDown:
      '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>',
    arrowLeft:
      '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m12 19-7-7 7-7"/><path d="M19 12H5"/></svg>',
    arrowUp:
      '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m18 15-6-6-6 6"/></svg>',
    briefcase:
      '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect width="20" height="14" x="2" y="7" rx="2"/><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/></svg>',
    checkCircle:
      '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/></svg>',
    chevronLeft:
      '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>',
    chevronRight:
      '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>',
    eyeOff:
      '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49"/><path d="M14.084 14.158a3 3 0 0 1-4.242-4.242"/><path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143"/><path d="m2 2 20 20"/></svg>',
    folder:
      '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg>',
    inbox:
      '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/></svg>',
    panelLeft:
      '<svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/></svg>',
    pauseCircle:
      '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="10" x2="10" y1="15" y2="9"/><line x1="14" x2="14" y1="15" y2="9"/></svg>',
    settings:
      '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 0 1 0 4h-.09c-.66 0-1.25.4-1.51 1Z"/></svg>',
    shield:
      '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
    store:
      '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="m2 7 4.41-4.41A2 2 0 0 1 7.83 2h8.34a2 2 0 0 1 1.42.59L22 7"/><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><path d="M15 22v-4a2 2 0 0 0-2-2h-2a2 2 0 0 0-2 2v4"/><path d="M2 7h20"/><path d="M22 7v3a2 2 0 0 1-2 2a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 16 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 12 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 8 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 4 12a2 2 0 0 1-2-2V7"/></svg>',
  }

  function createInitialPortfolio() {
    return [
      {
        id: 'pf-1',
        category: 'Poster Konser A3, 300 DPI',
        image: './assets/service-poster-konser.svg',
        title: 'Poster Tur Malam Minggu',
        visible: true,
        year: '2026',
      },
      {
        id: 'pf-2',
        category: 'Sampul Zine Musik Indie, PDF cetak',
        image: './assets/service-zine-musik.svg',
        title: 'Sampul Zine Suara Lokal',
        visible: true,
        year: '2026',
      },
      {
        id: 'pf-3',
        category: 'Ilustrasi Stiker, PNG transparan',
        image: './assets/portfolio-stiker-ekspresi.svg',
        title: 'Paket Stiker Ekspresi 12 Pose',
        visible: true,
        year: '2025',
      },
      {
        id: 'pf-4',
        category: 'Kemasan dan Dieline AI, Cetak Offset',
        image: './assets/portfolio-kemasan-keramik.svg',
        title: 'Kemasan Keramik Lokal',
        visible: true,
        year: '2025',
      },
    ]
  }

  function createInitialServices() {
    return [
      {
        archived: false,
        basePrice: 500000,
        includedRevisions: 2,
        isPosterFeatured: true,
        serviceIntakeOpen: true,
        slug: 'poster-konser',
        title: 'Poster Konser A3',
        turnaroundDays: 5,
        description:
          'Ilustrasi poster ukuran A3 siap cetak 300 DPI untuk acara musik, teater, atau pameran lokal.',
        policyBullets: [
          'Termasuk 2 kali revisi minor pada tahap sketsa dan warna.',
          'File akhir PDF siap cetak CMYK 300 DPI serta PNG promosi.',
          'Estimasi pengerjaan 5 hari kerja dihitung sejak jadwal mulai disepakati.',
        ],
        publicAddons: [
          { extraDays: 1, label: 'Variasi ukuran media sosial (IG Feed dan Story)', price: 120000 },
          { extraDays: 0, label: 'Lisensi cetak ulang edisi terbatas', price: 200000 },
        ],
        samples: [
          {
            alt: 'Poster Konser A3 bergaya cetak dua warna',
            src: './assets/service-poster-konser.svg',
          },
          {
            alt: 'Detail pemisahan warna CMYK untuk poster cetak',
            src: './assets/artwork-detail-cmyk.svg',
          },
          {
            alt: 'Contoh tata letak tipografi dan ilustrasi sampul',
            src: './assets/service-zine-musik.svg',
          },
        ],
      },
      {
        archived: false,
        basePrice: 650000,
        includedRevisions: 2,
        isPosterFeatured: false,
        publicAddons: [{ extraDays: 2, label: 'Tata letak 4 halaman isi zine', price: 250000 }],
        serviceIntakeOpen: true,
        slug: 'sampul-zine',
        title: 'Sampul Zine Musik Indie',
        turnaroundDays: 7,
        description:
          'Desain sampul depan dan belakang untuk zine cetak atau rilis album independen dengan tipografi khusus.',
        policyBullets: [
          'Termasuk 2 kali revisi minor dan 1 mockup cetak.',
          'File akhir PDF cetak dengan bleed 3 mm serta PNG sampul digital.',
          'Estimasi 7 hari kerja mengikuti jam kerja studio Senin sampai Jumat.',
        ],
        samples: [
          { alt: 'Sampul Zine Musik Indie cetak', src: './assets/service-zine-musik.svg' },
          { alt: 'Detail warna cetak CMYK', src: './assets/artwork-detail-cmyk.svg' },
        ],
      },
      {
        archived: false,
        basePrice: 320000,
        includedRevisions: 1,
        isPosterFeatured: false,
        publicAddons: [{ extraDays: 1, label: 'Tambahan 4 pose ekspresi baru', price: 110000 }],
        serviceIntakeOpen: true,
        slug: 'paket-stiker',
        title: 'Paket Stiker Ekspresi 12 Pose',
        turnaroundDays: 4,
        description:
          'Satu set berisi 12 ilustrasi karakter ekspresif siap potong untuk stiker cetak atau paket chat komunitas.',
        policyBullets: [
          'Termasuk 1 kali revisi minor per batch sketsa.',
          'File akhir PNG transparan 2048 px dan lembar die-cut siap cetak.',
          'Estimasi 4 hari kerja dihitung sejak brief disetujui.',
        ],
        samples: [
          { alt: 'Paket Stiker Ekspresi 12 Pose', src: './assets/portfolio-stiker-ekspresi.svg' },
          {
            alt: 'Contoh penerapan warna karakter pada kemasan',
            src: './assets/portfolio-kemasan-keramik.svg',
          },
        ],
      },
    ]
  }

  const state = {
    confirmDialog: null,
    directArtworkIndex: 0,
    dirty: false,
    inspectorOpen: false,
    lastSavedAt: '11:20 WIB',
    lastTriggerEl: null,
    navDrawerOpen: false,
    ownerState: 'published',
    ownerTab: 'profile',
    pendingTimer: null,
    portfolio: createInitialPortfolio(),
    routeContext: null,
    selectedServiceSlug: 'poster-konser',
    services: createInitialServices(),
    sidebarExpanded: false,
    toastTimer: null,
    view: 'owner',
    visitorTab: 'services',
    workspaceScheduleTimezone: 'WIB (UTC+7)',
    errors: {
      displayName: '',
      linkErrors: {},
      portfolioYearErrors: {},
      slug: '',
    },
    profile: {
      bio: 'Ilustrator poster konser, sampul zine musik indie, dan kemasan lokal berbasis di Bandung. Fokus pada warna hangat dan garis cetak siap produksi.',
      creatorName: 'Nadia Prasetyo',
      displayName: 'Studio Nadia',
      formerSlugs: ['nadia-ilustrasi'],
      location: 'Bandung',
      publicTimezone: 'WIB',
      published: true,
      slug: 'studio-nadia',
      slugDraft: 'studio-nadia',
      specialty: 'Ilustrator cetak dan kemasan',
      workspaceIntakeOpen: true,
      policySummary:
        'Termasuk 2 kali revisi minor. File akhir siap cetak 300 DPI. Hak pakai komersial dibahas sesuai kebutuhan proyek.',
      publicLinks: [
        { id: 'lnk-1', label: 'Instagram', url: 'https://instagram.com/studionadia.id' },
        { id: 'lnk-2', label: 'Behance', url: 'https://behance.net/studionadia' },
      ],
    },
  }

  const rupFormatter = new Intl.NumberFormat('id-ID')

  function formatRupiah(amount) {
    return `Rp${rupFormatter.format(amount)}`
  }

  function escapeHtml(value) {
    return String(value)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;')
  }

  function formatDisplayUrl(rawUrl) {
    return String(rawUrl || '').replace(/^https?:\/\//i, '')
  }

  function getTimezoneShortLabel(code) {
    const found = PUBLIC_TIMEZONE_OPTIONS.find(opt => opt.value === code)
    return found ? found.shortLabel : ''
  }

  function formatVisitorIdentityLine(profile) {
    const name = profile.creatorName.trim()
    const spec = profile.specialty.trim()
    if (name && spec) return `${name}, ${spec}`
    return name || spec
  }

  function formatVisitorLocationTimezone(profile) {
    const loc = profile.location.trim()
    const tz = getTimezoneShortLabel(profile.publicTimezone)
    if (loc && tz) return `${loc}, ${tz}`
    if (loc) return loc
    if (tz) return `Zona waktu: ${tz}`
    return ''
  }

  function announce(message) {
    const live = document.getElementById('live-status')
    if (!live) return
    live.textContent = ''
    window.requestAnimationFrame(() => {
      live.textContent = message
    })
  }

  function clearToast() {
    const region = document.getElementById('toast-region')
    if (region) region.innerHTML = ''
    if (state.toastTimer) {
      window.clearTimeout(state.toastTimer)
      state.toastTimer = null
    }
  }

  function showToast(message) {
    const region = document.getElementById('toast-region')
    if (!region) return
    region.innerHTML = `<div class="toast-item" role="status">${escapeHtml(message)}</div>`
    announce(message)
    if (state.toastTimer) window.clearTimeout(state.toastTimer)
    state.toastTimer = window.setTimeout(() => {
      region.innerHTML = ''
    }, 3200)
  }

  function getPosterService() {
    return state.services.find(svc => svc.slug === 'poster-konser') || state.services[0]
  }

  function getSelectedService() {
    return state.services.find(svc => svc.slug === state.selectedServiceSlug) || getPosterService()
  }

  function getPrimaryFormerSlug() {
    return state.profile.formerSlugs[0] || 'nadia-ilustrasi'
  }

  function computeVisibilityPreset() {
    const posterSvc = getPosterService()
    if (!state.profile.published) return 'unpublished'
    if (posterSvc.archived) return 'archived'
    if (!state.profile.workspaceIntakeOpen) return 'workspace-closed'
    if (!posterSvc.serviceIntakeOpen) return 'service-closed'
    return 'published-open'
  }

  function applyVisibilityPreset(preset) {
    const posterSvc = getPosterService()
    if (preset === 'published-open') {
      state.profile.published = true
      state.profile.workspaceIntakeOpen = true
      state.services.forEach(svc => {
        svc.archived = false
        svc.serviceIntakeOpen = true
      })
    } else if (preset === 'unpublished') {
      state.profile.published = false
      state.profile.workspaceIntakeOpen = true
      posterSvc.archived = false
      posterSvc.serviceIntakeOpen = true
    } else if (preset === 'workspace-closed') {
      state.profile.published = true
      state.profile.workspaceIntakeOpen = false
      posterSvc.archived = false
      posterSvc.serviceIntakeOpen = true
    } else if (preset === 'service-closed') {
      state.profile.published = true
      state.profile.workspaceIntakeOpen = true
      posterSvc.archived = false
      posterSvc.serviceIntakeOpen = false
    } else if (preset === 'archived') {
      state.profile.published = true
      state.profile.workspaceIntakeOpen = true
      posterSvc.archived = true
      posterSvc.serviceIntakeOpen = true
    }
  }

  function validateSlugCandidate(raw) {
    const value = raw.trim().toLowerCase()
    if (!value) {
      return { error: 'Masukkan alamat profil agar tautan publik dapat dibagikan.', ok: false }
    }
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value)) {
      return {
        error: 'Gunakan huruf kecil, angka, dan tanda hubung saja (contoh: studio-nadia).',
        ok: false,
      }
    }
    if (TAKEN_ACTIVE_SLUGS.has(value)) {
      return {
        error: `Alamat "${value}" sudah dipakai studio lain. Pilih alamat lain untuk studiamu.`,
        ok: false,
      }
    }
    if (RESERVED_FORMER_SLUGS.has(value)) {
      return {
        error: `Alamat "${value}" masih dicadangkan untuk riwayat tautan studio lain dan tidak bisa diambil ulang.`,
        ok: false,
      }
    }
    return { ok: true, value }
  }

  function validatePublicUrl(raw) {
    const trimmed = raw.trim()
    if (!trimmed) return { error: 'Isi tautan publik atau hapus baris ini.', ok: false }
    if (!/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}(?:\/.*)?$/i.test(trimmed)) {
      return {
        ok: false,
        error:
          'Gunakan alamat lengkap dengan awalan https:// (contoh: https://behance.net/studionadia).',
      }
    }
    return { ok: true }
  }

  function validatePortfolioYear(raw) {
    const trimmed = String(raw || '').trim()
    if (!trimmed) return { ok: true }
    if (!/^(?:19|20)\d{2}$/.test(trimmed)) {
      return { error: 'Gunakan 4 digit tahun, misalnya 2026.', ok: false }
    }
    return { ok: true }
  }

  function validateOwnerForm() {
    const errors = { displayName: '', linkErrors: {}, portfolioYearErrors: {}, slug: '' }
    if (!state.profile.displayName.trim()) {
      errors.displayName = 'Isi nama tampil studio agar pengunjung dapat mengenalimu.'
    }
    const slugCheck = validateSlugCandidate(state.profile.slugDraft)
    if (!slugCheck.ok) {
      errors.slug = slugCheck.error
    }
    state.profile.publicLinks.forEach(link => {
      const check = validatePublicUrl(link.url)
      if (!check.ok) errors.linkErrors[link.id] = check.error
    })
    state.portfolio.forEach(item => {
      const check = validatePortfolioYear(item.year)
      if (!check.ok) errors.portfolioYearErrors[item.id] = check.error
    })
    state.errors = errors
    const hasLinkErr = Object.keys(errors.linkErrors).length > 0
    const hasYearErr = Object.keys(errors.portfolioYearErrors).length > 0
    return !errors.displayName && !errors.slug && !hasLinkErr && !hasYearErr
  }

  function focusFirstInvalidField() {
    if (state.errors.displayName) {
      const el = document.getElementById('input-display-name')
      if (el instanceof HTMLElement) el.focus()
      return
    }
    if (state.errors.slug) {
      const el = document.getElementById('input-slug')
      if (el instanceof HTMLElement) el.focus()
      return
    }
    const firstLinkId = Object.keys(state.errors.linkErrors)[0]
    if (firstLinkId) {
      const el = document.getElementById(`link-url-${firstLinkId}`)
      if (el instanceof HTMLElement) el.focus()
      return
    }
    const firstPfYearId = Object.keys(state.errors.portfolioYearErrors)[0]
    if (firstPfYearId) {
      const el = document.getElementById(`pf-year-${firstPfYearId}`)
      if (el instanceof HTMLElement) el.focus()
    }
  }

  function clearValidationErrors() {
    state.errors = { displayName: '', linkErrors: {}, portfolioYearErrors: {}, slug: '' }
  }

  function getServiceStatusInfo(svc) {
    if (svc.archived) {
      return {
        canSubmit: false,
        icon: ICONS.archive,
        label: 'Diarsipkan',
        tone: 'status-neutral',
        visitorReason:
          'Layanan ini sudah diarsipkan dan tidak menerima brief baru. Riwayat komisi sebelumnya tetap tersimpan di akun terkait.',
      }
    }
    if (!state.profile.workspaceIntakeOpen) {
      return {
        canSubmit: false,
        icon: ICONS.pauseCircle,
        label: 'Studio tutup sementara',
        tone: 'status-warning',
        visitorReason:
          'Studio sedang menutup penerimaan brief untuk semua layanan. Kamu tetap bisa melihat contoh karya dan kisaran harganya.',
      }
    }
    if (!svc.serviceIntakeOpen) {
      return {
        canSubmit: false,
        icon: ICONS.pauseCircle,
        label: 'Brief layanan ditutup',
        tone: 'status-warning',
        visitorReason:
          'Penerimaan brief untuk layanan ini sedang ditutup sementara. Layanan lain yang masih buka tetap bisa dipilih.',
      }
    }
    return {
      canSubmit: true,
      icon: ICONS.checkCircle,
      label: 'Menerima brief',
      tone: 'status-success',
      visitorReason: '',
    }
  }

  function getStudioStatusBadge() {
    if (!state.profile.published) {
      return `<span class="status-badge status-neutral">${ICONS.eyeOff}<span>Belum tayang</span></span>`
    }
    if (!state.profile.workspaceIntakeOpen) {
      return `<span class="status-badge status-warning">${ICONS.pauseCircle}<span>Brief ditutup sementara</span></span>`
    }
    return `<span class="status-badge status-success">${ICONS.checkCircle}<span>Tayang, menerima brief</span></span>`
  }

  function getVisitorStudioBadge() {
    if (!state.profile.published) {
      return `<span class="status-badge status-neutral">${ICONS.eyeOff}<span>Belum tayang</span></span>`
    }
    if (!state.profile.workspaceIntakeOpen) {
      return `<span class="status-badge status-warning">${ICONS.pauseCircle}<span>Brief ditutup sementara</span></span>`
    }
    return `<span class="open-quiet-cue">${ICONS.checkCircle}<span>Menerima brief</span></span>`
  }

  /* ========================================================================
     OWNER B RENDERERS (1 Kolom Terfokus + 4 Tab + 7 Owner States)
     ======================================================================== */
  function renderOwnerStateBanners() {
    const banners = []

    if (!state.profile.published && state.ownerState !== 'loading') {
      banners.push(`
        <div class="banner banner-neutral" role="status">
          <div class="banner-copy">
            ${ICONS.eyeOff}
            <div>
              <strong>Profil belum tayang.</strong>
              Pengunjung yang membuka alamat studiamu hanya melihat status belum tersedia sampai kamu menayangkannya.
            </div>
          </div>
          <button type="button" class="btn btn-primary btn-sm" data-action="publish-now">Tayangkan profil</button>
        </div>
      `)
    }

    if (
      state.profile.published &&
      !state.profile.workspaceIntakeOpen &&
      state.ownerState !== 'loading'
    ) {
      banners.push(`
        <div class="banner banner-warning" role="status">
          <div class="banner-copy">
            ${ICONS.pauseCircle}
            <div>
              <strong>Penerimaan brief ditutup untuk semua layanan.</strong>
              Profil dan daftar layanan tetap terlihat oleh pengunjung, tetapi tombol kirim brief dinonaktifkan.
            </div>
          </div>
          <button type="button" class="btn btn-secondary btn-sm" data-action="reopen-workspace-intake">Buka kembali</button>
        </div>
      `)
    }

    if (state.ownerState === 'pending') {
      banners.push(`
        <div class="banner banner-neutral" role="status" aria-live="polite">
          <div class="banner-copy">
            ${ICONS.shield}
            <span>Menyimpan perubahan profil publik…</span>
          </div>
        </div>
      `)
    } else if (state.ownerState === 'error') {
      banners.push(`
        <div class="banner banner-danger" role="alert">
          <div class="banner-copy">
            ${ICONS.alertCircle}
            <div>
              <strong>Perubahan belum tersimpan.</strong>
              Koneksi terputus sementara. Suntinganmu tetap aman di layar ini.
            </div>
          </div>
          <button type="button" class="btn btn-secondary btn-sm" data-action="retry-save">Coba lagi</button>
        </div>
      `)
    } else if (state.ownerState === 'save') {
      banners.push(`
        <div class="banner banner-success" role="status">
          <div class="banner-copy">
            ${ICONS.checkCircle}
            <span>Perubahan profil publik tersimpan pukul ${escapeHtml(state.lastSavedAt)}.</span>
          </div>
        </div>
      `)
    }

    return banners.join('')
  }

  function renderValidationSummary() {
    const items = []
    if (state.errors.displayName) {
      items.push({ fieldId: 'input-display-name', message: state.errors.displayName })
    }
    if (state.errors.slug) {
      items.push({ fieldId: 'input-slug', message: state.errors.slug })
    }
    Object.entries(state.errors.linkErrors).forEach(([id, message]) => {
      items.push({ fieldId: `link-url-${id}`, message })
    })
    Object.entries(state.errors.portfolioYearErrors).forEach(([id, message]) => {
      items.push({ fieldId: `pf-year-${id}`, message })
    })
    if (items.length === 0) return ''

    return `
      <div class="error-summary" role="alert" id="validation-summary">
        <div class="error-summary-title">${ICONS.alertCircle}<span>Periksa beberapa kolom sebelum menyimpan</span></div>
        <ul>${items
          .map(
            item =>
              `<li><a href="#${escapeHtml(item.fieldId)}">${escapeHtml(item.message)}</a></li>`,
          )
          .join('')}</ul>
      </div>
    `
  }

  function renderLoadingSkeleton() {
    return `
      <section class="surface-card" aria-busy="true" aria-label="Memuat pengaturan profil publik">
        <div class="surface-stack">
          <div class="skeleton-block" style="height: 20px; width: 42%;"></div>
          <div class="form-grid">
            <div class="skeleton-block" style="height: 44px;"></div>
            <div class="skeleton-block" style="height: 44px;"></div>
          </div>
          <div class="form-grid">
            <div class="skeleton-block" style="height: 44px;"></div>
            <div class="skeleton-block" style="height: 44px;"></div>
          </div>
          <div class="skeleton-block" style="height: 44px; width: 100%;"></div>
          <div class="skeleton-block" style="height: 86px; width: 100%;"></div>
        </div>
      </section>
    `
  }

  function renderPublicLinksEditor() {
    return `
      <div class="field field-full" style="margin-top: 4px;">
        <div class="section-heading" style="margin-bottom: 6px;">
          <div>
            <span class="switch-title">Tautan publik (opsional)</span>
            <p class="section-hint">Tampil di tab Tentang dan kebijakan sebagai referensi karya di luar Beresin.</p>
          </div>
          <button type="button" class="btn btn-secondary btn-sm" data-action="add-public-link">Tambah tautan</button>
        </div>

        <div class="links-editor-list">
          ${state.profile.publicLinks
            .map((link, idx) => {
              const linkErr = state.errors.linkErrors[link.id] || ''
              return `
                <div>
                  <div class="link-editor-row">
                    <div class="field-mini">
                      <label for="link-label-${escapeHtml(link.id)}">Label tautan ${idx + 1}</label>
                      <input
                        id="link-label-${escapeHtml(link.id)}"
                        type="text"
                        class="input"
                        placeholder="Contoh: Instagram"
                        value="${escapeHtml(link.label)}"
                        data-link-field="label"
                        data-link-id="${escapeHtml(link.id)}"
                      />
                    </div>
                    <div class="field-mini">
                      <label for="link-url-${escapeHtml(link.id)}">URL tautan ${idx + 1}</label>
                      <input
                        id="link-url-${escapeHtml(link.id)}"
                        type="url"
                        class="input"
                        placeholder="https://behance.net/studionadia"
                        value="${escapeHtml(link.url)}"
                        data-link-field="url"
                        data-link-id="${escapeHtml(link.id)}"
                        aria-invalid="${linkErr ? 'true' : 'false'}"
                        ${linkErr ? `aria-describedby="link-err-${escapeHtml(link.id)}"` : ''}
                      />
                    </div>
                    <button
                      type="button"
                      class="chip-btn"
                      style="align-self: end;"
                      data-remove-link="${escapeHtml(link.id)}"
                      aria-label="Hapus tautan ${escapeHtml(link.label || String(idx + 1))}"
                    >Hapus</button>
                  </div>
                  ${
                    linkErr
                      ? `<p id="link-err-${escapeHtml(link.id)}" class="field-error" style="margin-top: 4px;">${ICONS.alertCircle}<span>${escapeHtml(linkErr)}</span></p>`
                      : ''
                  }
                </div>
              `
            })
            .join('')}
        </div>
      </div>
    `
  }

  function renderTimezoneSelectOptions(selectedValue) {
    return PUBLIC_TIMEZONE_OPTIONS.map(
      opt =>
        `<option value="${escapeHtml(opt.value)}"${opt.value === selectedValue ? ' selected' : ''}>${escapeHtml(opt.label)}</option>`,
    ).join('')
  }

  function renderOwnerProfileTab() {
    const p = state.profile
    const nameErr = state.errors.displayName
    const slugErr = state.errors.slug
    const former = getPrimaryFormerSlug()
    const previewLocTz = formatVisitorLocationTimezone(p)

    return `
      ${renderValidationSummary()}
      <section class="surface-card" aria-labelledby="sec-profile-heading">
        <div class="section-heading">
          <div>
            <h2 id="sec-profile-heading">Identitas dan alamat profil publik</h2>
            <p class="section-hint">Hanya informasi yang kamu isi di sini yang tampil untuk pengunjung.</p>
          </div>
        </div>

        <div class="form-grid">
          <div class="field field-full">
            <label for="input-display-name">Nama tampil studio</label>
            <input
              id="input-display-name"
              class="input"
              type="text"
              value="${escapeHtml(p.displayName)}"
              data-field="displayName"
              autocomplete="organization"
              aria-invalid="${nameErr ? 'true' : 'false'}"
              ${nameErr ? 'aria-describedby="display-name-err"' : ''}
            />
            ${
              nameErr
                ? `<p id="display-name-err" class="field-error">${ICONS.alertCircle}<span>${escapeHtml(nameErr)}</span></p>`
                : ''
            }
          </div>

          <div class="field">
            <label for="input-creator-name">Nama kreator (opsional)</label>
            <input
              id="input-creator-name"
              class="input"
              type="text"
              value="${escapeHtml(p.creatorName)}"
              data-field="creatorName"
              placeholder="Contoh: Nadia Prasetyo"
            />
          </div>

          <div class="field">
            <label for="input-specialty">Bidang karya (opsional)</label>
            <input
              id="input-specialty"
              class="input"
              type="text"
              value="${escapeHtml(p.specialty)}"
              data-field="specialty"
              placeholder="Contoh: Ilustrator cetak dan kemasan"
            />
          </div>

          <div class="field">
            <label for="input-location">Lokasi</label>
            <input
              id="input-location"
              class="input"
              type="text"
              value="${escapeHtml(p.location)}"
              data-field="location"
              placeholder="Contoh: Bandung"
              aria-describedby="location-help-msg"
            />
            <p id="location-help-msg" class="field-help">Isi kota atau wilayah kerja publik tanpa pemisah khusus. Boleh dikosongkan.</p>
          </div>

          <div class="field">
            <label for="input-public-timezone">Zona waktu</label>
            <select
              id="input-public-timezone"
              class="select"
              data-field="publicTimezone"
              aria-describedby="timezone-help-msg"
            >
              ${renderTimezoneSelectOptions(p.publicTimezone)}
            </select>
            <p id="timezone-help-msg" class="field-help">Ditampilkan di profil publik agar calon klien mengetahui jam responsmu.</p>
          </div>

          <div class="field field-full">
            <div class="workspace-tz-note" id="workspace-tz-boundary-note">
              <strong>Terpisah dari jadwal Workspace.</strong> Zona waktu jadwal kerja Workspace tetap <strong>${escapeHtml(state.workspaceScheduleTimezone)}</strong> dan tidak berubah saat kamu mengganti zona waktu publik. Tampilan ringkas pengunjung saat ini <strong id="owner-location-preview">${escapeHtml(previewLocTz || 'tidak ditampilkan')}</strong>.
            </div>
          </div>

          <div class="field field-full">
            <label for="input-slug">Alamat profil publik</label>
            <div class="slug-row-controls">
              <div class="slug-input-group${slugErr ? ' is-invalid' : ''}">
                <span class="slug-prefix">beresin.id/designers/</span>
                <input
                  id="input-slug"
                  class="input"
                  type="text"
                  value="${escapeHtml(p.slugDraft)}"
                  data-field="slugDraft"
                  aria-invalid="${slugErr ? 'true' : 'false'}"
                  aria-describedby="${slugErr ? 'slug-error-msg' : 'slug-help-msg'}"
                />
              </div>
              <button type="button" class="btn btn-secondary" data-action="apply-slug">Terapkan alamat</button>
            </div>
            ${
              slugErr
                ? `<p id="slug-error-msg" class="field-error">${ICONS.alertCircle}<span>${escapeHtml(slugErr)}</span></p>`
                : `<p id="slug-help-msg" class="field-help">Saat alamat diganti, tautan lama tetap mengarah ke profil dan layanan studiamu tanpa bisa diambil studio lain.</p>`
            }

            <div class="alias-summary">
              <div class="alias-row">
                <span><strong>Link aktif:</strong> <span class="alias-url">/designers/${escapeHtml(p.slug)}</span></span>
              </div>
              <div class="alias-row">
                <span><strong>Link lama (tetap aktif):</strong> <span class="alias-url">/designers/${escapeHtml(former)}</span></span>
              </div>
              <div class="alias-row">
                <span><strong>Link langsung poster:</strong> <span class="alias-url">/designers/${escapeHtml(p.slug)}/services/poster-konser</span></span>
              </div>
            </div>
          </div>

          <div class="field field-full">
            <label for="input-bio">Bio singkat publik</label>
            <textarea
              id="input-bio"
              class="textarea"
              rows="3"
              data-field="bio"
            >${escapeHtml(p.bio)}</textarea>
          </div>

          <div class="field field-full">
            <label for="input-policy">Ringkasan kebijakan publik</label>
            <textarea
              id="input-policy"
              class="textarea"
              rows="2"
              data-field="policySummary"
            >${escapeHtml(p.policySummary)}</textarea>
            <p class="field-help">Ditampilkan kepada calon klien sebelum mengirim brief. Aturan internal studio tetap terpisah.</p>
          </div>

          ${renderPublicLinksEditor()}
        </div>
      </section>
    `
  }

  function renderOwnerPortfolioTab() {
    const visibleCount = state.portfolio.filter(item => item.visible).length

    if (state.portfolio.length === 0) {
      return `
        <section class="surface-card" aria-labelledby="sec-portfolio-empty">
          <div class="empty-state-box" style="margin: 6px auto; border: 0; padding: 12px 4px;">
            <h2 id="sec-portfolio-empty">Portofolio masih kosong</h2>
            <p class="section-hint">Tambahkan contoh karya terbaikmu supaya calon klien bisa melihat gaya visual studiamu sebelum mengirim brief. File proyek klien tetap privat.</p>
            <div style="margin-top: 6px;">
              <button type="button" class="btn btn-primary" data-action="add-portfolio">Tambah karya pertama</button>
            </div>
          </div>
        </section>
      `
    }

    return `
      ${renderValidationSummary()}
      <section class="surface-card" aria-labelledby="sec-portfolio-heading">
        <div class="section-heading">
          <div>
            <h2 id="sec-portfolio-heading">Portofolio publik (${visibleCount} dari ${state.portfolio.length} tayang)</h2>
            <p class="section-hint">Atur judul, media, tahun, urutan, dan visibilitas karya contoh. File brief dan revisi klien tidak ditampilkan di halaman publik.</p>
          </div>
          <button type="button" class="btn btn-secondary btn-sm" data-action="add-portfolio">Tambah karya contoh</button>
        </div>

        <div class="portfolio-editor-list">
          ${state.portfolio
            .map((item, index) => {
              const yearErr = state.errors.portfolioYearErrors[item.id] || ''
              return `
            <div class="portfolio-editor-item">
              <img class="portfolio-thumb-sm" src="${escapeHtml(item.image)}" alt="${escapeHtml(item.title)}" />
              <div class="portfolio-item-fields">
                <div class="field-mini field-mini-full">
                  <label for="pf-title-${escapeHtml(item.id)}">Judul karya ${index + 1}</label>
                  <input
                    id="pf-title-${escapeHtml(item.id)}"
                    type="text"
                    class="input"
                    value="${escapeHtml(item.title)}"
                    data-pf-field="title"
                    data-pf-id="${escapeHtml(item.id)}"
                  />
                </div>
                <div class="field-mini">
                  <label for="pf-category-${escapeHtml(item.id)}">Media atau kategori</label>
                  <input
                    id="pf-category-${escapeHtml(item.id)}"
                    type="text"
                    class="input"
                    value="${escapeHtml(item.category)}"
                    data-pf-field="category"
                    data-pf-id="${escapeHtml(item.id)}"
                  />
                </div>
                <div class="field-mini">
                  <label for="pf-year-${escapeHtml(item.id)}">Tahun</label>
                  <input
                    id="pf-year-${escapeHtml(item.id)}"
                    type="text"
                    inputmode="numeric"
                    class="input tabular-nums"
                    value="${escapeHtml(item.year)}"
                    data-pf-field="year"
                    data-pf-id="${escapeHtml(item.id)}"
                    aria-invalid="${yearErr ? 'true' : 'false'}"
                    ${yearErr ? `aria-describedby="pf-year-err-${escapeHtml(item.id)}"` : ''}
                  />
                </div>
                ${
                  yearErr
                    ? `<p id="pf-year-err-${escapeHtml(item.id)}" class="field-error field-mini-full">${ICONS.alertCircle}<span>${escapeHtml(yearErr)}</span></p>`
                    : ''
                }
              </div>
              <div class="portfolio-item-actions">
                <button
                  type="button"
                  class="icon-btn"
                  data-portfolio-move="up"
                  data-portfolio-id="${escapeHtml(item.id)}"
                  aria-label="Naikkan urutan ${escapeHtml(item.title)}"
                  ${index === 0 ? 'disabled' : ''}
                >${ICONS.arrowUp}</button>
                <button
                  type="button"
                  class="icon-btn"
                  data-portfolio-move="down"
                  data-portfolio-id="${escapeHtml(item.id)}"
                  aria-label="Turunkan urutan ${escapeHtml(item.title)}"
                  ${index === state.portfolio.length - 1 ? 'disabled' : ''}
                >${ICONS.arrowDown}</button>
                <button
                  type="button"
                  class="chip-btn"
                  data-portfolio-toggle="${escapeHtml(item.id)}"
                >${item.visible ? 'Sembunyikan' : 'Tampilkan'}</button>
                <button
                  type="button"
                  class="chip-btn chip-btn-danger"
                  data-portfolio-delete="${escapeHtml(item.id)}"
                >Hapus</button>
              </div>
            </div>
          `
            })
            .join('')}
        </div>
      </section>
    `
  }

  function renderServiceRowForOwner(svc) {
    const info = getServiceStatusInfo(svc)
    const statusCue = info.canSubmit
      ? `<span class="open-quiet-cue">${ICONS.checkCircle}<span>Buka</span></span>`
      : `<span class="status-badge ${info.tone}">${info.icon}<span>${escapeHtml(info.label)}</span></span>`

    return `
      <div class="service-status-row">
        <div class="service-status-info">
          <div class="switch-title">${escapeHtml(svc.title)}</div>
          <div class="meta-row tabular-nums" style="margin-top: 2px;">
            <span class="meta-item">Mulai ${formatRupiah(svc.basePrice)}</span>
            <span class="meta-item">Estimasi ${svc.turnaroundDays} hari kerja</span>
            <span class="meta-item-code">/services/${escapeHtml(svc.slug)}</span>
          </div>
        </div>
        <div class="service-status-controls">
          ${statusCue}
          ${
            !svc.archived
              ? `<button type="button" class="chip-btn" data-service-intake="${escapeHtml(svc.slug)}">${
                  svc.serviceIntakeOpen ? 'Tutup brief layanan' : 'Buka brief layanan'
                }</button>`
              : ''
          }
          <button
            type="button"
            class="chip-btn${svc.archived ? '' : ' chip-btn-danger'}"
            data-service-archive="${escapeHtml(svc.slug)}"
          >${svc.archived ? 'Pulihkan ke katalog' : 'Arsipkan'}</button>
        </div>
      </div>
    `
  }

  function renderOwnerCatalogTab() {
    const p = state.profile
    const activeServices = state.services.filter(svc => !svc.archived)
    const archivedServices = state.services.filter(svc => svc.archived)

    return `
      <div class="surface-stack">
        <section class="surface-card" aria-labelledby="sec-visibility-heading">
          <div class="section-heading">
            <div>
              <h2 id="sec-visibility-heading">Publikasi dan penerimaan brief studio</h2>
              <p class="section-hint">Menayangkan profil dan membuka penerimaan brief diatur terpisah agar katalog tetap terbaca saat kamu rehat.</p>
            </div>
          </div>

          <div class="switch-list">
            <div class="switch-row">
              <div class="switch-copy">
                <div class="switch-title">Tayangkan profil publik</div>
                <div class="switch-desc">${
                  p.published
                    ? 'Profil, portofolio, dan katalog layanan aktif dapat dibuka oleh pengunjung.'
                    : 'Profil tidak tayang. Pengunjung hanya melihat status belum tersedia.'
                }</div>
              </div>
              <button
                type="button"
                role="switch"
                class="toggle-switch"
                aria-checked="${p.published ? 'true' : 'false'}"
                aria-label="Tayangkan profil publik"
                data-toggle="profile-published"
              ><span class="toggle-thumb"></span></button>
            </div>

            <div class="switch-row">
              <div class="switch-copy">
                <div class="switch-title">Terima brief baru untuk seluruh studio</div>
                <div class="switch-desc">${
                  p.workspaceIntakeOpen
                    ? 'Layanan yang terbuka dapat menerima kiriman brief baru dari calon klien.'
                    : 'Penerimaan brief ditutup untuk semua layanan. Halaman profil dan kisaran harga tetap terlihat.'
                }</div>
              </div>
              <button
                type="button"
                role="switch"
                class="toggle-switch"
                aria-checked="${p.workspaceIntakeOpen ? 'true' : 'false'}"
                aria-label="Terima brief baru untuk seluruh studio"
                data-toggle="workspace-intake"
              ><span class="toggle-thumb"></span></button>
            </div>
          </div>
        </section>

        <section class="surface-card" aria-labelledby="sec-active-catalog">
          <div class="section-heading">
            <div>
              <h2 id="sec-active-catalog">Layanan aktif di katalog (${activeServices.length})</h2>
              <p class="section-hint">Penutupan per layanan tetap menayangkan harga mulai dengan tombol kirim brief nonaktif.</p>
            </div>
          </div>
          <div class="switch-list">
            ${
              activeServices.length > 0
                ? activeServices.map(renderServiceRowForOwner).join('')
                : `<p class="section-hint">Tidak ada layanan aktif saat ini. Pulihkan layanan dari arsip agar tampil di katalog pengunjung.</p>`
            }
          </div>
        </section>

        <section class="surface-card" aria-labelledby="sec-archived-catalog">
          <div class="section-heading">
            <div>
              <h2 id="sec-archived-catalog">Arsip (${archivedServices.length})</h2>
              <p class="section-hint">Layanan arsip dihapus dari katalog aktif dan tidak menerima brief baru. Riwayat komisi sebelumnya tetap aman di Inbox dan Project.</p>
            </div>
          </div>
          <div class="switch-list">
            ${
              archivedServices.length > 0
                ? archivedServices.map(renderServiceRowForOwner).join('')
                : `<p class="section-hint">Belum ada layanan yang diarsipkan.</p>`
            }
          </div>
        </section>
      </div>
    `
  }

  function renderOwnerPreviewTab() {
    return `
      <div class="dedicated-preview-frame">
        <div class="preview-browser-bar">
          <span>Preview tampilan pengunjung</span>
          <span class="preview-url-pill">beresin.id/designers/${escapeHtml(state.profile.slug)}</span>
        </div>
        <div style="padding: 22px 20px;">
          ${renderStorefrontBody()}
        </div>
      </div>
    `
  }

  function renderWorkspaceNavItems() {
    const items = [
      { id: 'inbox', icon: ICONS.inbox, label: 'Inbox' },
      { id: 'projects', icon: ICONS.folder, label: 'Project' },
      { id: 'services', icon: ICONS.briefcase, label: 'Layanan' },
      { id: 'profile', active: true, icon: ICONS.store, label: 'Profil publik' },
      { id: 'settings', icon: ICONS.settings, label: 'Pengaturan' },
    ]
    return items
      .map(
        item => `
      <a
        href="#${item.id}"
        class="ws-nav-item${item.active ? ' is-active' : ''}"
        ${item.active ? 'aria-current="page"' : ''}
        data-prevent-nav
      >
        ${item.icon}
        <span class="ws-nav-label">${item.label}</span>
      </a>
    `,
      )
      .join('')
  }

  function renderOwnerHeaderSaveButton() {
    if (state.ownerState === 'pending') {
      return `<button type="button" class="btn btn-primary btn-sm" disabled>Menyimpan…</button>`
    }
    if (state.dirty || state.ownerState === 'validation' || state.ownerState === 'error') {
      return `<button type="button" class="btn btn-primary btn-sm" data-action="save-profile">Simpan perubahan</button>`
    }
    return `<button type="button" class="btn btn-saved btn-sm" data-action="save-profile">Tersimpan</button>`
  }

  function renderOwnerTabBody(tab) {
    if (state.ownerState === 'loading') return renderLoadingSkeleton()
    if (tab === 'profile') return renderOwnerProfileTab()
    if (tab === 'portfolio') return renderOwnerPortfolioTab()
    if (tab === 'catalog') return renderOwnerCatalogTab()
    return renderOwnerPreviewTab()
  }

  function renderOwnerTabButtons(activeTab) {
    const tabs = [
      { id: 'profile', label: 'Profil' },
      { id: 'portfolio', label: 'Portofolio' },
      { id: 'catalog', label: 'Katalog' },
      { id: 'preview', label: 'Preview' },
    ]
    return tabs
      .map(item => {
        const selected = activeTab === item.id
        return `<button type="button" role="tab" class="section-tab" data-owner-tab="${item.id}" aria-selected="${selected ? 'true' : 'false'}" tabindex="${selected ? '0' : '-1'}">${item.label}</button>`
      })
      .join('')
  }

  function renderOwnerView() {
    const tab = state.ownerTab
    const isPreview = tab === 'preview' && state.ownerState !== 'loading'
    const activeServicesCount = state.services.filter(s => !s.archived).length
    const saveMeta = state.dirty
      ? 'Ada perubahan belum disimpan'
      : `Tersimpan pukul ${state.lastSavedAt}`
    const tabBody = renderOwnerTabBody(tab)

    return `
      <div class="workspace-shell">
        <header class="ws-header">
          <div class="ws-header-left">
            <button
              type="button"
              class="icon-btn mobile-menu-trigger"
              data-open-nav-drawer
              aria-label="Buka menu workspace"
            >${ICONS.menu}</button>

            <a class="brand-lockup" href="#beresin" data-prevent-nav>
              <img class="brand-mark" src="./assets/beresin-mark.svg" alt="" />
              <span class="brand-wordmark">beresin</span>
            </a>

            <button
              type="button"
              class="icon-btn desktop-sidebar-toggle"
              data-toggle-sidebar
              aria-label="${state.sidebarExpanded ? 'Lipat bilah samping' : 'Perluas bilah samping'}"
              aria-expanded="${state.sidebarExpanded ? 'true' : 'false'}"
            >${ICONS.panelLeft}</button>

            <span class="header-divider" aria-hidden="true"></span>
            <span class="ws-breadcrumb">Profil publik</span>
          </div>

          <div class="ws-header-right">
            <span class="section-hint header-studio-chip">${escapeHtml(state.profile.displayName || 'Studio')}</span>
            ${renderOwnerHeaderSaveButton()}
          </div>
        </header>

        <div class="ws-body${state.sidebarExpanded ? ' sidebar-expanded' : ''}">
          <aside class="ws-sidebar" aria-label="Navigasi ruang kerja">
            ${renderWorkspaceNavItems()}
          </aside>

          <main id="main-stage" class="ws-main" tabindex="-1">
            <div class="focused-wrap${isPreview ? ' is-wide-preview' : ''}">
              <div class="editor-header-band">
                <h1 tabindex="-1">Profil dan portofolio publik</h1>
                <span class="save-meta-text">${escapeHtml(saveMeta)}</span>
              </div>

              <div class="privacy-note">
                ${ICONS.shield}
                <span>Informasi akun privat seperti email masuk, nomor kontak pribadi, file klien, dan catatan internal tidak ditampilkan di halaman publik.</span>
              </div>

              ${renderOwnerStateBanners()}

              <div class="quick-summary-strip">
                <div class="quick-summary-left">
                  <span><strong>Link aktif:</strong> <span class="alias-url">/designers/${escapeHtml(state.profile.slug)}</span></span>
                  <span class="section-hint tabular-nums">${activeServicesCount} layanan aktif</span>
                </div>
                <div class="quick-summary-right">
                  ${getStudioStatusBadge()}
                  <button type="button" class="chip-btn" data-action="view-as-visitor">Buka halaman publik</button>
                </div>
              </div>

              <div class="section-tabs" role="tablist" aria-label="Bagian editor profil publik">
                ${renderOwnerTabButtons(tab)}
              </div>

              ${tabBody}
            </div>
          </main>
        </div>
      </div>
    `
  }

  /* ========================================================================
     VISITOR A STOREFRONT & DIRECT SERVICE (Reuse #93 + #123)
     ======================================================================== */
  function renderServiceCards() {
    const activeServices = state.services.filter(svc => !svc.archived)
    if (activeServices.length === 0) {
      return `
        <div class="empty-state-box" style="margin: 0;">
          <h2>Belum ada layanan aktif</h2>
          <p class="section-hint">Studio ini sedang tidak membuka layanan aktif. Cek kembali di lain waktu.</p>
        </div>
      `
    }

    return `
      <div class="catalog-grid">
        ${activeServices
          .map(svc => {
            const info = getServiceStatusInfo(svc)
            const statusMarkup = info.canSubmit
              ? `<span class="open-quiet-cue">${ICONS.checkCircle}<span>Buka</span></span>`
              : `<span class="status-badge ${info.tone}">${info.icon}<span>${escapeHtml(info.label)}</span></span>`

            return `
            <article class="service-card">
              <div class="service-card-media">
                <img src="${escapeHtml(svc.samples[0].src)}" alt="${escapeHtml(svc.samples[0].alt)}" />
              </div>
              <div class="service-card-body">
                <div class="service-card-top">
                  <h3>${escapeHtml(svc.title)}</h3>
                  ${statusMarkup}
                </div>
                <p class="service-card-desc">${escapeHtml(svc.description)}</p>
                ${
                  !info.canSubmit && state.profile.workspaceIntakeOpen
                    ? `<p class="service-card-note">${escapeHtml(info.visitorReason)}</p>`
                    : ''
                }
                <div class="service-price-row">
                  <div>
                    <div class="service-price tabular-nums">Mulai ${formatRupiah(svc.basePrice)}</div>
                    <div class="service-turnaround tabular-nums">Estimasi ${svc.turnaroundDays} hari kerja</div>
                  </div>
                  <button
                    type="button"
                    class="btn ${info.canSubmit ? 'btn-primary' : 'btn-secondary'} btn-sm"
                    data-open-service="${escapeHtml(svc.slug)}"
                  >Lihat layanan</button>
                </div>
              </div>
            </article>
          `
          })
          .join('')}
      </div>
    `
  }

  function renderPortfolioGallery() {
    const visibleItems = state.portfolio.filter(item => item.visible)
    if (visibleItems.length === 0) {
      return `
        <div class="empty-state-box" style="margin: 0;">
          <h2>Portofolio belum diisi</h2>
          <p class="section-hint">Studio ini belum menayangkan contoh karya di galeri publik.</p>
        </div>
      `
    }

    return `
      <div class="portfolio-grid">
        ${visibleItems
          .map(item => {
            const metaText = [item.category.trim(), item.year.trim()].filter(Boolean).join(', ')
            return `
          <figure class="portfolio-figure">
            <div class="portfolio-figure-media">
              <img src="${escapeHtml(item.image)}" alt="${escapeHtml(item.title)}" />
            </div>
            <figcaption class="portfolio-caption">
              <span class="portfolio-caption-title">${escapeHtml(item.title)}</span>
              ${metaText ? `<span class="portfolio-caption-meta tabular-nums">${escapeHtml(metaText)}</span>` : ''}
            </figcaption>
          </figure>
        `
          })
          .join('')}
      </div>
    `
  }

  function renderPublicPolicyBlock() {
    const p = state.profile
    return `
      <div class="policy-grid">
        <div class="policy-box">
          <h2>Ketentuan umum studio</h2>
          <p class="section-hint" style="margin-bottom: 10px; color: var(--ink-secondary);">${escapeHtml(p.policySummary)}</p>
          <ul class="policy-list">
            <li>Estimasi hari kerja dihitung sejak jadwal mulai proyek disepakati bersama.</li>
            <li>Pengajuan brief belum menjadi kesepakatan resmi sampai penawaran disetujui.</li>
            <li>File referensi dan lampiran brief yang dikirim hanya dapat diakses oleh klien dan desainer terkait.</li>
          </ul>
        </div>
        <div class="policy-box">
          <h2>Tentang dan tautan publik</h2>
          <p class="section-hint" style="color: var(--ink-secondary);">${escapeHtml(p.bio)}</p>
          <div class="public-links-row">
            ${p.publicLinks
              .filter(link => link.label && link.url)
              .map(
                link => `
              <a class="public-link-chip" href="#public-link-${escapeHtml(link.id)}" data-prevent-nav>
                <span>${escapeHtml(link.label)}</span>
                <span class="public-link-host">${escapeHtml(formatDisplayUrl(link.url))}</span>
              </a>
            `,
              )
              .join('')}
          </div>
        </div>
      </div>
    `
  }

  function renderStorefrontBody() {
    const p = state.profile
    if (!p.published) {
      return `
        <div class="empty-state-box">
          <span class="status-badge status-neutral" style="align-self: flex-start;">${ICONS.eyeOff}<span>Profil belum tersedia</span></span>
          <h1 tabindex="-1">Halaman studio ini belum ditayangkan</h1>
          <p class="section-hint">Pemilik studio sedang menyiapkan profil dan layanan. Kunjungi kembali tautan ini setelah profil aktif.</p>
        </div>
      `
    }

    const closedAllBanner = !p.workspaceIntakeOpen
      ? `
        <div class="banner banner-warning" role="status">
          <div class="banner-copy">
            ${ICONS.pauseCircle}
            <div>
              <strong>Penerimaan brief sedang ditutup sementara.</strong>
              Kamu tetap bisa melihat portofolio, kisaran harga, dan ketentuan layanan studio ini.
            </div>
          </div>
        </div>
      `
      : ''

    const tab = state.visitorTab
    const activeCount = state.services.filter(s => !s.archived).length
    const pfCount = state.portfolio.filter(item => item.visible).length
    const identityLine = formatVisitorIdentityLine(p)
    const locationTzLine = formatVisitorLocationTimezone(p)

    let tabPanel = ''
    if (tab === 'services') tabPanel = renderServiceCards()
    else if (tab === 'portfolio') tabPanel = renderPortfolioGallery()
    else tabPanel = renderPublicPolicyBlock()

    return `
      ${closedAllBanner}
      <header class="studio-hero">
        <img class="studio-avatar" src="./assets/avatar-studio-nadia.svg" alt="Marka ${escapeHtml(p.displayName)}" />
        <div class="studio-meta">
          <div class="studio-name-row">
            <h1 tabindex="-1">${escapeHtml(p.displayName)}</h1>
            ${getVisitorStudioBadge()}
          </div>
          ${identityLine ? `<p class="studio-identity-line" id="visitor-identity-line">${escapeHtml(identityLine)}</p>` : ''}
          ${locationTzLine ? `<p class="studio-location" id="visitor-location-line">${escapeHtml(locationTzLine)}</p>` : ''}
          <p class="studio-bio">${escapeHtml(p.bio)}</p>
          <p class="studio-policy-line">${escapeHtml(p.policySummary)}</p>
        </div>
      </header>

      <div class="storefront-tabs" role="tablist" aria-label="Bagian profil publik">
        <button type="button" role="tab" class="storefront-tab" data-visitor-tab="services" aria-selected="${tab === 'services' ? 'true' : 'false'}" tabindex="${tab === 'services' ? '0' : '-1'}">Layanan (${activeCount})</button>
        <button type="button" role="tab" class="storefront-tab" data-visitor-tab="portfolio" aria-selected="${tab === 'portfolio' ? 'true' : 'false'}" tabindex="${tab === 'portfolio' ? '0' : '-1'}">Portofolio (${pfCount})</button>
        <button type="button" role="tab" class="storefront-tab" data-visitor-tab="about" aria-selected="${tab === 'about' ? 'true' : 'false'}" tabindex="${tab === 'about' ? '0' : '-1'}">Tentang dan kebijakan</button>
      </div>
      ${tabPanel}
    `
  }

  function renderRouteContextBanner() {
    const ctx = state.routeContext
    if (!ctx) return ''

    if (ctx.kind === 'poster') {
      return `
        <div class="route-notice" role="status">
          <div class="route-notice-line">
            <strong>Link aktif:</strong>
            <span class="alias-url">${escapeHtml(ctx.activePath)}</span>
          </div>
          <div class="route-notice-line">
            <strong>Link lama (tetap ke halaman ini):</strong>
            <span class="alias-url">${escapeHtml(ctx.formerPath)}</span>
          </div>
        </div>
      `
    }

    if (ctx.kind === 'former') {
      return `
        <div class="route-notice" role="status">
          <div class="route-notice-line">
            <strong>Link lama (tetap ke halaman ini):</strong>
            <span class="alias-url">${escapeHtml(ctx.formerPath)}</span>
          </div>
          <div class="route-notice-line">
            <strong>Link aktif:</strong>
            <span class="alias-url">${escapeHtml(ctx.activePath)}</span>
          </div>
        </div>
      `
    }

    return ''
  }

  function renderDirectServiceView() {
    const svc = getSelectedService()
    const p = state.profile
    const info = getServiceStatusInfo(svc)
    const samples = svc.samples
    const safeIdx = Math.min(state.directArtworkIndex, samples.length - 1)
    const currentSample = samples[safeIdx]
    const routeBanner = renderRouteContextBanner()

    if (!p.published) {
      return `
        <div class="public-container">
          ${routeBanner}
          <div class="empty-state-box">
            <span class="status-badge status-neutral" style="align-self: flex-start;">${ICONS.eyeOff}<span>Belum tersedia</span></span>
            <h1 tabindex="-1">Layanan ini belum ditayangkan</h1>
            <p class="section-hint">Studio belum menayangkan halaman publiknya. Kunjungi kembali setelah profil dan layanan aktif.</p>
          </div>
        </div>
      `
    }

    if (svc.archived) {
      return `
        <div class="public-container">
          ${routeBanner}
          <div class="direct-back-row">
            <button type="button" class="back-link-btn" data-back-to-profile>
              ${ICONS.arrowLeft}
              <span>Lihat profil ${escapeHtml(p.displayName)}</span>
            </button>
          </div>
          <div class="empty-state-box">
            <span class="status-badge status-neutral" style="align-self: flex-start;">${ICONS.archive}<span>Layanan diarsipkan</span></span>
            <h1 tabindex="-1">${escapeHtml(svc.title)} sudah diarsipkan</h1>
            <p class="section-hint">Layanan ini tidak lagi menerima brief baru. Kamu tetap bisa memilih layanan aktif lainnya di profil ${escapeHtml(p.displayName)}.</p>
            <div>
              <button type="button" class="btn btn-primary btn-sm" data-back-to-profile>Lihat katalog aktif</button>
            </div>
          </div>
        </div>
      `
    }

    const statusHeader = info.canSubmit
      ? `<span class="open-quiet-cue">${ICONS.checkCircle}<span>Menerima brief</span></span>`
      : `<span class="status-badge ${info.tone}">${info.icon}<span>${escapeHtml(info.label)}</span></span>`

    return `
      <div class="public-container">
        ${routeBanner}
        <div class="direct-back-row">
          <button type="button" class="back-link-btn" data-back-to-profile>
            ${ICONS.arrowLeft}
            <span>Lihat profil ${escapeHtml(p.displayName)}</span>
          </button>
        </div>

        <div class="direct-service-grid">
          <div class="artwork-stage">
            <div class="artwork-main-frame">
              <img src="${escapeHtml(currentSample.src)}" alt="${escapeHtml(currentSample.alt)}" />
            </div>
            <div class="artwork-controls">
              <div class="artwork-thumbs" aria-label="Pilih contoh karya">
                ${samples
                  .map(
                    (sample, idx) => `
                  <button
                    type="button"
                    class="thumb-btn"
                    data-artwork-idx="${idx}"
                    aria-pressed="${idx === safeIdx ? 'true' : 'false'}"
                    aria-label="Contoh karya ${idx + 1}"
                  >
                    <img src="${escapeHtml(sample.src)}" alt="" />
                  </button>
                `,
                  )
                  .join('')}
              </div>
              <div style="display: flex; align-items: center; gap: 6px;">
                <span class="section-hint tabular-nums">${safeIdx + 1} / ${samples.length}</span>
                <button type="button" class="icon-btn" data-artwork-step="-1" aria-label="Karya sebelumnya">${ICONS.chevronLeft}</button>
                <button type="button" class="icon-btn" data-artwork-step="1" aria-label="Karya berikutnya">${ICONS.chevronRight}</button>
              </div>
            </div>
          </div>

          <aside class="service-summary-panel" aria-label="Ringkasan harga dan ketentuan layanan">
            <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;">
              <span class="section-hint">${escapeHtml(p.displayName)}</span>
              ${statusHeader}
            </div>

            <h1 tabindex="-1">${escapeHtml(svc.title)}</h1>
            <p class="section-hint" style="color: var(--ink-secondary);">${escapeHtml(svc.description)}</p>

            <div>
              <div class="section-hint">Harga mulai</div>
              <div class="price-headline tabular-nums">${formatRupiah(svc.basePrice)}</div>
              <div class="section-hint tabular-nums" style="margin-top: 4px;">Estimasi ${svc.turnaroundDays} hari kerja, termasuk ${svc.includedRevisions} revisi minor</div>
            </div>

            ${
              !info.canSubmit
                ? `<div class="banner banner-warning" style="margin-bottom: 0;" role="status">
                    <div class="banner-copy">${ICONS.pauseCircle}<span>${escapeHtml(info.visitorReason)}</span></div>
                  </div>`
                : ''
            }

            <button
              type="button"
              class="btn btn-primary"
              style="width: 100%;"
              ${info.canSubmit ? '' : 'disabled'}
              data-action="start-brief"
            >${info.canSubmit ? 'Tulis brief' : 'Penerimaan brief sedang ditutup'}</button>

            <div class="addon-preview-list">
              <h2>Tambahan opsional</h2>
              ${svc.publicAddons
                .map(
                  addon => `
                <div class="addon-preview-row">
                  <span>${escapeHtml(addon.label)}</span>
                  <span class="addon-price-meta tabular-nums"><strong>+${formatRupiah(addon.price)}</strong>${addon.extraDays ? ` (+${addon.extraDays} hari)` : ''}</span>
                </div>
              `,
                )
                .join('')}
            </div>

            <div class="addon-preview-list">
              <h2>Ketentuan layanan</h2>
              <ul class="policy-list">
                ${svc.policyBullets.map(item => `<li>${escapeHtml(item)}</li>`).join('')}
              </ul>
            </div>
          </aside>
        </div>
      </div>
    `
  }

  function renderPublicShell(innerHtml) {
    return `
      <div class="public-shell">
        <header class="public-header">
          <div class="public-header-inner">
            <a class="brand-lockup" href="#storefront-top" data-prevent-nav>
              <img class="brand-mark" src="./assets/beresin-mark.svg" alt="" />
              <span class="brand-wordmark">beresin</span>
            </a>
            <button type="button" class="btn btn-subtle btn-sm" data-action="guest-login">Login</button>
          </div>
        </header>
        <main id="main-stage" tabindex="-1">
          ${innerHtml}
        </main>
      </div>
    `
  }

  function renderVisitorView() {
    return renderPublicShell(`
      <div class="public-container">
        ${renderRouteContextBanner()}
        ${renderStorefrontBody()}
      </div>
    `)
  }

  /* ========================================================================
     PROTOTYPE INSPECTOR DRAWER (Collapsed by default, Alt+P)
     ======================================================================== */
  function renderInspectorContent() {
    const preset = computeVisibilityPreset()
    const former = getPrimaryFormerSlug()

    return `
      <div class="inspector-meta">
        <strong>Catatan simulasi.</strong> Data fiktif in-memory, tidak terhubung ke backend atau storage produksi. Field profil publik bersifat pilihan prototype sambil menunggu keputusan field publik M03.1 (#138), bukan kontrak API baru. Zona waktu publik terpisah dari jadwal Workspace (${escapeHtml(state.workspaceScheduleTimezone)}).
      </div>

      <div class="inspector-section">
        <div class="inspector-section-title">Peran dan halaman</div>
        <div class="inspector-btn-grid">
          <button type="button" class="inspector-btn" data-insp-view="owner" aria-pressed="${state.view === 'owner' ? 'true' : 'false'}">Owner Editor (Opsi B)</button>
          <button type="button" class="inspector-btn" data-insp-view="visitor" aria-pressed="${state.view === 'visitor' ? 'true' : 'false'}">Visitor Storefront (Opsi A)</button>
          <button type="button" class="inspector-btn" data-insp-view="direct" aria-pressed="${state.view === 'direct' ? 'true' : 'false'}">Direct Service (Poster)</button>
        </div>
      </div>

      <div class="inspector-section">
        <div class="inspector-section-title">State lokasi dan zona waktu</div>
        <div class="inspector-btn-grid">
          <button type="button" class="inspector-btn" data-insp-loctz="both">Bandung, WIB</button>
          <button type="button" class="inspector-btn" data-insp-loctz="location-only">Hanya lokasi (Bandung)</button>
          <button type="button" class="inspector-btn" data-insp-loctz="timezone-only">Hanya zona waktu (WIB)</button>
          <button type="button" class="inspector-btn" data-insp-loctz="none">Keduanya kosong</button>
          <button type="button" class="inspector-btn" data-insp-loctz="wita-split">Zona waktu publik WITA (Workspace tetap WIB)</button>
        </div>
      </div>

      <div class="inspector-section">
        <div class="inspector-section-title">7 state owner (simulasi)</div>
        <div class="inspector-btn-grid">
          <button type="button" class="inspector-btn" data-insp-owner-state="loading" aria-pressed="${state.ownerState === 'loading' ? 'true' : 'false'}">1. Loading</button>
          <button type="button" class="inspector-btn" data-insp-owner-state="empty-portfolio" aria-pressed="${state.ownerState === 'empty-portfolio' ? 'true' : 'false'}">2. Empty portfolio</button>
          <button type="button" class="inspector-btn" data-insp-owner-state="validation" aria-pressed="${state.ownerState === 'validation' ? 'true' : 'false'}">3. Validation error</button>
          <button type="button" class="inspector-btn" data-insp-owner-state="pending" aria-pressed="${state.ownerState === 'pending' ? 'true' : 'false'}">4. Pending</button>
          <button type="button" class="inspector-btn" data-insp-owner-state="error" aria-pressed="${state.ownerState === 'error' ? 'true' : 'false'}">5. Save error</button>
          <button type="button" class="inspector-btn" data-insp-owner-state="save" aria-pressed="${state.ownerState === 'save' ? 'true' : 'false'}">6. Saved</button>
          <button type="button" class="inspector-btn" data-insp-owner-state="published" aria-pressed="${state.ownerState === 'published' ? 'true' : 'false'}">7. Published</button>
        </div>
      </div>

      <div class="inspector-section">
        <div class="inspector-section-title">Skenario slug dan tautan poster</div>
        <div class="inspector-btn-grid">
          <button type="button" class="inspector-btn" data-insp-slug="nadia-karya">Rename ke "nadia-karya"</button>
          <button type="button" class="inspector-btn" data-insp-slug="studio-raka">Benturan aktif ("studio-raka")</button>
          <button type="button" class="inspector-btn" data-insp-slug="raka-ilustrasi">Benturan slug lama ("raka-ilustrasi")</button>
          <button type="button" class="inspector-btn" data-insp-slug="studio-nadia">Reset "studio-nadia"</button>
        </div>
        <div class="inspector-btn-grid">
          <button type="button" class="inspector-btn" data-insp-link="current">Buka link baru (/designers/${escapeHtml(state.profile.slug)})</button>
          <button type="button" class="inspector-btn" data-insp-link="former">Buka link lama (/designers/${escapeHtml(former)})</button>
          <button type="button" class="inspector-btn" data-insp-link="poster">Buka QR Poster ke Direct Service</button>
        </div>
      </div>

      <div class="inspector-section">
        <div class="inspector-section-title">4 status visibilitas, Intake, dan arsip</div>
        <div class="inspector-btn-grid">
          <button type="button" class="inspector-btn" data-insp-vis="published-open" aria-pressed="${preset === 'published-open' ? 'true' : 'false'}">Tayang dan buka</button>
          <button type="button" class="inspector-btn" data-insp-vis="unpublished" aria-pressed="${preset === 'unpublished' ? 'true' : 'false'}">Unpublished</button>
          <button type="button" class="inspector-btn" data-insp-vis="workspace-closed" aria-pressed="${preset === 'workspace-closed' ? 'true' : 'false'}">Workspace Intake closed</button>
          <button type="button" class="inspector-btn" data-insp-vis="service-closed" aria-pressed="${preset === 'service-closed' ? 'true' : 'false'}">Service Intake closed</button>
          <button type="button" class="inspector-btn" data-insp-vis="archived" aria-pressed="${preset === 'archived' ? 'true' : 'false'}">Archived (Poster Konser)</button>
        </div>
      </div>

      <div class="inspector-section">
        <div class="inspector-section-title">Arsip perbandingan Tahap 1</div>
        <a class="inspector-btn" href="./options/" style="text-decoration: none; display: inline-block;">Buka perbandingan Opsi A vs B</a>
      </div>
    `
  }

  /* ========================================================================
     RENDER & OVERLAY MANAGEMENT
     ======================================================================== */
  function render() {
    document.body.classList.toggle('mode-public', state.view !== 'owner')
    const root = document.getElementById('app-root')
    if (!root) return

    if (state.view === 'owner') {
      root.innerHTML = renderOwnerView()
    } else if (state.view === 'visitor') {
      root.innerHTML = renderVisitorView()
    } else {
      root.innerHTML = renderPublicShell(renderDirectServiceView())
    }

    const navBody = document.getElementById('mobile-nav-body')
    if (navBody) navBody.innerHTML = renderWorkspaceNavItems()

    const inspBody = document.getElementById('inspector-body')
    if (inspBody) inspBody.innerHTML = renderInspectorContent()
  }

  function focusViewHeading() {
    const heading = document.querySelector('#main-stage h1')
    if (heading instanceof HTMLElement) heading.focus()
  }

  function openInspector(triggerEl) {
    state.lastTriggerEl = triggerEl || document.getElementById('inspector-trigger')
    state.inspectorOpen = true
    const backdrop = document.getElementById('inspector-backdrop')
    const drawer = document.getElementById('inspector-drawer')
    const trigger = document.getElementById('inspector-trigger')
    if (backdrop) backdrop.hidden = false
    if (trigger) trigger.setAttribute('aria-expanded', 'true')
    render()
    if (drawer instanceof HTMLElement) drawer.focus()
  }

  function closeInspector() {
    if (!state.inspectorOpen) return
    state.inspectorOpen = false
    const backdrop = document.getElementById('inspector-backdrop')
    const trigger = document.getElementById('inspector-trigger')
    if (backdrop) backdrop.hidden = true
    if (trigger) trigger.setAttribute('aria-expanded', 'false')
    if (state.lastTriggerEl instanceof HTMLElement) state.lastTriggerEl.focus()
  }

  function openNavDrawer(triggerEl) {
    state.lastTriggerEl = triggerEl
    state.navDrawerOpen = true
    const backdrop = document.getElementById('nav-drawer-backdrop')
    const drawer = document.getElementById('mobile-nav-drawer')
    if (backdrop) backdrop.hidden = false
    if (drawer instanceof HTMLElement) drawer.focus()
  }

  function closeNavDrawer() {
    if (!state.navDrawerOpen) return
    state.navDrawerOpen = false
    const backdrop = document.getElementById('nav-drawer-backdrop')
    if (backdrop) backdrop.hidden = true
    if (state.lastTriggerEl instanceof HTMLElement) state.lastTriggerEl.focus()
  }

  function openConfirmDialog({ acceptLabel, description, onConfirm, title, triggerEl }) {
    state.lastTriggerEl = triggerEl
    state.confirmDialog = { onConfirm }
    const backdrop = document.getElementById('confirm-backdrop')
    const titleEl = document.getElementById('confirm-title')
    const descEl = document.getElementById('confirm-desc')
    const acceptBtn = document.getElementById('confirm-accept-btn')
    const cancelBtn = document.getElementById('confirm-cancel-btn')
    if (titleEl) titleEl.textContent = title
    if (descEl) descEl.textContent = description
    if (acceptBtn) acceptBtn.textContent = acceptLabel
    if (backdrop) backdrop.hidden = false
    if (cancelBtn instanceof HTMLElement) cancelBtn.focus()
  }

  function closeConfirmDialog() {
    if (!state.confirmDialog) return
    state.confirmDialog = null
    const backdrop = document.getElementById('confirm-backdrop')
    if (backdrop) backdrop.hidden = true
    if (state.lastTriggerEl instanceof HTMLElement) state.lastTriggerEl.focus()
  }

  /* ========================================================================
     DOMAIN ACTIONS & PRESETS
     ======================================================================== */
  function applySlugChange(candidate, fromInspector = false) {
    state.profile.slugDraft = candidate
    const check = validateSlugCandidate(candidate)
    if (!check.ok) {
      state.errors.slug = check.error
      state.ownerState = 'validation'
      state.view = 'owner'
      state.ownerTab = 'profile'
      if (fromInspector) closeInspector()
      render()
      focusFirstInvalidField()
      announce(check.error)
      return
    }

    state.errors.slug = ''
    if (check.value !== state.profile.slug) {
      if (!state.profile.formerSlugs.includes(state.profile.slug)) {
        state.profile.formerSlugs.unshift(state.profile.slug)
      }
      state.profile.slug = check.value
      state.dirty = false
      state.ownerState = 'save'
      state.lastSavedAt = '11:32 WIB'
      if (fromInspector) closeInspector()
      render()
      showToast(`Alamat diperbarui ke /designers/${check.value}. Link lama tetap mengarah ke sini.`)
    } else {
      state.ownerState = state.profile.published ? 'published' : 'save'
      if (fromInspector) closeInspector()
      render()
      showToast(`Alamat /designers/${check.value} aktif digunakan.`)
    }
  }

  const LOC_TZ_PRESETS = {
    both: { location: 'Bandung', publicTimezone: 'WIB' },
    'location-only': { location: 'Bandung', publicTimezone: '' },
    none: { location: '', publicTimezone: '' },
    'timezone-only': { location: '', publicTimezone: 'WIB' },
    'wita-split': { location: 'Bandung', publicTimezone: 'WITA' },
  }

  function applyLocationTimezonePreset(preset) {
    clearToast()
    const next = LOC_TZ_PRESETS[preset] || LOC_TZ_PRESETS.both
    state.profile.location = next.location
    state.profile.publicTimezone = next.publicTimezone
    closeInspector()
    render()
  }

  function restoreCleanOwnerDefaults() {
    if (!state.profile.displayName) state.profile.displayName = 'Studio Nadia'
    state.profile.slugDraft = state.profile.slug
    if (state.profile.publicLinks[0]) {
      state.profile.publicLinks[0].url = 'https://instagram.com/studionadia.id'
    }
    if (state.portfolio.length === 0) {
      state.portfolio = createInitialPortfolio()
    } else {
      state.portfolio.forEach(item => {
        if (!validatePortfolioYear(item.year).ok) item.year = '2026'
      })
    }
  }

  function applyOwnerStatePreset(preset) {
    clearToast()
    state.view = 'owner'
    clearValidationErrors()
    if (state.pendingTimer) {
      window.clearTimeout(state.pendingTimer)
      state.pendingTimer = null
    }

    if (preset === 'loading') {
      state.ownerState = 'loading'
    } else if (preset === 'empty-portfolio') {
      state.ownerState = 'empty-portfolio'
      state.ownerTab = 'portfolio'
      state.portfolio = []
    } else if (preset === 'validation') {
      state.ownerState = 'validation'
      state.ownerTab = 'profile'
      state.dirty = true
      state.profile.displayName = ''
      state.profile.slugDraft = 'raka-ilustrasi'
      if (state.profile.publicLinks[0]) {
        state.profile.publicLinks[0].url = 'instagram.com/studionadia'
      }
      validateOwnerForm()
    } else if (preset === 'pending' || preset === 'error') {
      state.ownerState = preset
      state.ownerTab = 'profile'
      state.dirty = true
    } else {
      state.ownerState = preset === 'save' ? 'save' : 'published'
      state.ownerTab = 'profile'
      state.dirty = false
      state.lastSavedAt = '11:35 WIB'
      if (preset !== 'save') state.profile.published = true
      restoreCleanOwnerDefaults()
    }

    render()
    if (preset === 'validation') focusFirstInvalidField()
  }

  function runSaveFlow() {
    if (!validateOwnerForm()) {
      state.ownerState = 'validation'
      const hasProfileErr =
        Boolean(state.errors.displayName) ||
        Boolean(state.errors.slug) ||
        Object.keys(state.errors.linkErrors).length > 0
      state.ownerTab = hasProfileErr ? 'profile' : 'portfolio'
      render()
      focusFirstInvalidField()
      announce('Periksa kolom yang belum valid sebelum menyimpan.')
      return
    }

    const candidate = state.profile.slugDraft.trim().toLowerCase()
    if (candidate !== state.profile.slug) {
      if (!state.profile.formerSlugs.includes(state.profile.slug)) {
        state.profile.formerSlugs.unshift(state.profile.slug)
      }
      state.profile.slug = candidate
    }

    state.ownerState = 'pending'
    render()
    announce('Menyimpan perubahan profil publik…')
    state.pendingTimer = window.setTimeout(() => {
      state.dirty = false
      state.ownerState = 'save'
      state.lastSavedAt = '11:35 WIB'
      render()
      showToast('Perubahan profil publik tersimpan.')
    }, 350)
  }

  function openSimulatedLink(kind) {
    clearToast()
    const slug = state.profile.slug
    const former = getPrimaryFormerSlug()
    closeInspector()

    if (kind === 'current') {
      state.view = 'visitor'
      state.routeContext = null
      render()
      focusViewHeading()
      return
    }
    if (kind === 'former') {
      state.view = 'visitor'
      state.routeContext = {
        activePath: `/designers/${slug}`,
        formerPath: `/designers/${former}`,
        kind: 'former',
      }
      render()
      focusViewHeading()
      return
    }
    if (kind === 'poster') {
      state.selectedServiceSlug = 'poster-konser'
      state.directArtworkIndex = 0
      state.view = 'direct'
      state.routeContext = {
        activePath: `/designers/${slug}/services/poster-konser`,
        formerPath: `/designers/${former}/services/poster-konser`,
        kind: 'poster',
      }
      render()
      focusViewHeading()
    }
  }

  /* ========================================================================
     MODULAR CLICK, INPUT & CHANGE HANDLERS
     ======================================================================== */
  function handleInspectorViewAndState(target) {
    const viewBtn = target.closest('[data-insp-view]')
    if (viewBtn) {
      const next = viewBtn.getAttribute('data-insp-view')
      clearToast()
      if (next === 'direct') {
        openSimulatedLink('poster')
      } else if (next) {
        state.view = next
        state.routeContext = null
        closeInspector()
        render()
        focusViewHeading()
      }
      return true
    }

    const locTzBtn = target.closest('[data-insp-loctz]')
    if (locTzBtn) {
      applyLocationTimezonePreset(locTzBtn.getAttribute('data-insp-loctz') || 'both')
      return true
    }

    const stateBtn = target.closest('[data-insp-owner-state]')
    if (stateBtn) {
      const preset = stateBtn.getAttribute('data-insp-owner-state') || 'published'
      closeInspector()
      applyOwnerStatePreset(preset)
      return true
    }
    return false
  }

  function handleInspectorClick(target) {
    if (handleInspectorViewAndState(target)) return true

    const slugBtn = target.closest('[data-insp-slug]')
    if (slugBtn) {
      applySlugChange(slugBtn.getAttribute('data-insp-slug') || '', true)
      return true
    }

    const linkBtn = target.closest('[data-insp-link]')
    if (linkBtn) {
      openSimulatedLink(linkBtn.getAttribute('data-insp-link') || 'current')
      return true
    }

    const visBtn = target.closest('[data-insp-vis]')
    if (visBtn) {
      clearToast()
      applyVisibilityPreset(visBtn.getAttribute('data-insp-vis') || 'published-open')
      closeInspector()
      render()
      announce(`Status visibilitas diubah ke ${visBtn.textContent.trim()}`)
      return true
    }
    return false
  }

  function handleOverlayTriggers(target) {
    if (target.closest('#inspector-trigger')) {
      openInspector(target.closest('#inspector-trigger'))
      return true
    }
    if (target.closest('[data-close-inspector]') || target.id === 'inspector-backdrop') {
      closeInspector()
      return true
    }
    if (target.closest('[data-open-nav-drawer]')) {
      openNavDrawer(target.closest('[data-open-nav-drawer]'))
      return true
    }
    if (target.closest('[data-close-nav-drawer]') || target.id === 'nav-drawer-backdrop') {
      closeNavDrawer()
      return true
    }
    if (target.closest('[data-confirm-cancel]') || target.id === 'confirm-backdrop') {
      closeConfirmDialog()
      return true
    }
    if (target.closest('[data-confirm-accept]')) {
      const cb = state.confirmDialog && state.confirmDialog.onConfirm
      closeConfirmDialog()
      if (typeof cb === 'function') cb()
      return true
    }
    return false
  }

  function handlePrimaryActions(target) {
    const actionBtn = target.closest('[data-action]')
    if (!actionBtn) return false
    const action = actionBtn.getAttribute('data-action')

    if (action === 'apply-slug') {
      applySlugChange(state.profile.slugDraft, false)
    } else if (action === 'save-profile' || action === 'retry-save') {
      runSaveFlow()
    } else if (action === 'publish-now') {
      state.profile.published = true
      state.ownerState = 'published'
      render()
      showToast('Profil publik ditayangkan.')
    } else if (action === 'reopen-workspace-intake') {
      state.profile.workspaceIntakeOpen = true
      render()
      showToast('Penerimaan brief untuk seluruh studio dibuka kembali.')
    } else if (action === 'view-as-visitor') {
      clearToast()
      state.view = 'visitor'
      state.routeContext = null
      render()
      focusViewHeading()
    } else if (action === 'add-portfolio') {
      const nextNum = state.portfolio.length + 1
      state.portfolio.push({
        id: `pf-${Date.now()}`,
        category: 'Poster Cetak A3, 300 DPI',
        image: './assets/artwork-detail-cmyk.svg',
        title: `Poster Pameran Kolektif ${nextNum}`,
        visible: true,
        year: '2026',
      })
      state.dirty = true
      if (state.ownerState === 'empty-portfolio') state.ownerState = 'published'
      render()
      showToast('Contoh karya ditambahkan ke portofolio.')
    } else if (action === 'add-public-link') {
      state.profile.publicLinks.push({ id: `lnk-${Date.now()}`, label: '', url: '' })
      state.dirty = true
      render()
    } else if (action === 'start-brief') {
      showToast('Lanjut ke formulir brief untuk layanan ini (simulasi alur M01/M05).')
    } else if (action === 'guest-login') {
      showToast('Login diperlukan saat mengirim brief atau membuka akun.')
    }
    return true
  }

  function handleWorkspaceToggle(toggleSwitch) {
    const kind = toggleSwitch.getAttribute('data-toggle')
    if (kind === 'profile-published') {
      state.profile.published = !state.profile.published
      render()
      showToast(
        state.profile.published ? 'Profil publik ditayangkan.' : 'Profil publik disembunyikan.',
      )
      return
    }
    if (kind !== 'workspace-intake') return
    if (!state.profile.workspaceIntakeOpen) {
      state.profile.workspaceIntakeOpen = true
      render()
      showToast('Penerimaan brief studio dibuka kembali.')
      return
    }
    openConfirmDialog({
      acceptLabel: 'Tutup semua brief',
      title: 'Tutup penerimaan brief untuk semua layanan?',
      triggerEl: toggleSwitch,
      description:
        'Profil dan layanan tetap terlihat oleh pengunjung, tetapi tombol kirim brief akan dinonaktifkan sementara untuk semua layanan.',
      onConfirm: () => {
        state.profile.workspaceIntakeOpen = false
        render()
        showToast('Penerimaan brief untuk seluruh studio ditutup sementara.')
      },
    })
  }

  function handleServiceArchiveClick(svcArchiveBtn) {
    const svc = state.services.find(
      s => s.slug === svcArchiveBtn.getAttribute('data-service-archive'),
    )
    if (!svc) return
    if (svc.archived) {
      svc.archived = false
      render()
      showToast(`${svc.title} dipulihkan ke katalog aktif.`)
      return
    }
    openConfirmDialog({
      acceptLabel: 'Arsipkan layanan',
      description: `${svc.title} akan dihapus dari katalog aktif dan tautan langsungnya tidak menerima brief baru. Riwayat komisi sebelumnya tetap tersimpan.`,
      title: `Arsipkan ${svc.title}?`,
      triggerEl: svcArchiveBtn,
      onConfirm: () => {
        svc.archived = true
        render()
        showToast(`${svc.title} dipindahkan ke arsip.`)
      },
    })
  }

  function handleOwnerMutations(target) {
    const toggleSwitch = target.closest('[data-toggle]')
    if (toggleSwitch) {
      handleWorkspaceToggle(toggleSwitch)
      return true
    }

    const svcIntakeBtn = target.closest('[data-service-intake]')
    if (svcIntakeBtn) {
      const svc = state.services.find(
        s => s.slug === svcIntakeBtn.getAttribute('data-service-intake'),
      )
      if (svc) {
        svc.serviceIntakeOpen = !svc.serviceIntakeOpen
        render()
        showToast(
          svc.serviceIntakeOpen
            ? `Penerimaan brief untuk ${svc.title} dibuka.`
            : `Penerimaan brief untuk ${svc.title} ditutup sementara.`,
        )
      }
      return true
    }

    const svcArchiveBtn = target.closest('[data-service-archive]')
    if (svcArchiveBtn) {
      handleServiceArchiveClick(svcArchiveBtn)
      return true
    }
    return false
  }

  function handlePortfolioAndLinkControls(target) {
    const removeLinkBtn = target.closest('[data-remove-link]')
    if (removeLinkBtn) {
      const id = removeLinkBtn.getAttribute('data-remove-link')
      state.profile.publicLinks = state.profile.publicLinks.filter(l => l.id !== id)
      delete state.errors.linkErrors[id]
      state.dirty = true
      render()
      return true
    }

    const pfToggle = target.closest('[data-portfolio-toggle]')
    if (pfToggle) {
      const item = state.portfolio.find(
        pf => pf.id === pfToggle.getAttribute('data-portfolio-toggle'),
      )
      if (item) {
        item.visible = !item.visible
        state.dirty = true
        render()
      }
      return true
    }

    const pfMove = target.closest('[data-portfolio-move]')
    if (pfMove) {
      const dir = pfMove.getAttribute('data-portfolio-move')
      const idx = state.portfolio.findIndex(
        pf => pf.id === pfMove.getAttribute('data-portfolio-id'),
      )
      const swapWith = dir === 'up' ? idx - 1 : idx + 1
      if (idx >= 0 && swapWith >= 0 && swapWith < state.portfolio.length) {
        const tmp = state.portfolio[idx]
        state.portfolio[idx] = state.portfolio[swapWith]
        state.portfolio[swapWith] = tmp
        state.dirty = true
        render()
      }
      return true
    }

    const pfDelete = target.closest('[data-portfolio-delete]')
    if (pfDelete) {
      const id = pfDelete.getAttribute('data-portfolio-delete')
      const item = state.portfolio.find(pf => pf.id === id)
      if (!item) return true
      openConfirmDialog({
        acceptLabel: 'Hapus karya',
        description: `"${item.title}" akan dihapus dari galeri portofolio publikmu.`,
        title: 'Hapus karya dari portofolio?',
        triggerEl: pfDelete,
        onConfirm: () => {
          state.portfolio = state.portfolio.filter(pf => pf.id !== id)
          delete state.errors.portfolioYearErrors[id]
          state.dirty = true
          if (state.portfolio.length === 0) state.ownerState = 'empty-portfolio'
          render()
          showToast(`"${item.title}" dihapus dari portofolio.`)
        },
      })
      return true
    }
    return false
  }

  function handleNavigationControls(target) {
    if (target.closest('[data-toggle-sidebar]')) {
      state.sidebarExpanded = !state.sidebarExpanded
      render()
      return true
    }
    const ownerTabBtn = target.closest('[data-owner-tab]')
    if (ownerTabBtn) {
      state.ownerTab = ownerTabBtn.getAttribute('data-owner-tab') || 'profile'
      render()
      return true
    }
    const visitorTabBtn = target.closest('[data-visitor-tab]')
    if (visitorTabBtn) {
      state.visitorTab = visitorTabBtn.getAttribute('data-visitor-tab') || 'services'
      render()
      return true
    }
    const openSvc = target.closest('[data-open-service]')
    if (openSvc) {
      const slug = openSvc.getAttribute('data-open-service')
      if (slug) {
        clearToast()
        state.selectedServiceSlug = slug
        state.directArtworkIndex = 0
        state.view = 'direct'
        state.routeContext = null
        render()
        window.scrollTo({ behavior: 'auto', top: 0 })
        focusViewHeading()
      }
      return true
    }
    if (target.closest('[data-back-to-profile]')) {
      clearToast()
      state.view = 'visitor'
      state.routeContext = null
      render()
      window.scrollTo({ behavior: 'auto', top: 0 })
      focusViewHeading()
      return true
    }
    const thumbBtn = target.closest('[data-artwork-idx]')
    if (thumbBtn) {
      const idx = Number(thumbBtn.getAttribute('data-artwork-idx'))
      if (!Number.isNaN(idx)) {
        state.directArtworkIndex = idx
        render()
      }
      return true
    }
    const stepBtn = target.closest('[data-artwork-step]')
    if (stepBtn) {
      const delta = Number(stepBtn.getAttribute('data-artwork-step'))
      const total = getSelectedService().samples.length
      state.directArtworkIndex = (state.directArtworkIndex + delta + total) % total
      render()
      return true
    }
    return false
  }

  document.addEventListener('click', event => {
    const target = event.target instanceof Element ? event.target : null
    if (!target) return
    if (target.closest('[data-prevent-nav]')) event.preventDefault()

    if (handleOverlayTriggers(target)) return
    if (handleInspectorClick(target)) return
    if (handlePrimaryActions(target)) return
    if (handleOwnerMutations(target)) return
    if (handlePortfolioAndLinkControls(target)) return
    handleNavigationControls(target)
  })

  function markDirtyAndSyncHeader() {
    if (state.dirty) return
    state.dirty = true
    const btn = document.querySelector('.ws-header [data-action="save-profile"]')
    if (btn) {
      btn.className = 'btn btn-primary btn-sm'
      btn.textContent = 'Simpan perubahan'
    }
    const meta = document.querySelector('.save-meta-text')
    if (meta) meta.textContent = 'Ada perubahan belum disimpan'
  }

  function syncOwnerLocationPreview() {
    const previewEl = document.getElementById('owner-location-preview')
    if (!previewEl) return
    previewEl.textContent = formatVisitorLocationTimezone(state.profile) || 'tidak ditampilkan'
  }

  function handleSlugFieldInput(target) {
    state.profile.slugDraft = target.value
    const check = validateSlugCandidate(target.value)
    state.errors.slug = check.ok ? '' : check.error
    target.setAttribute('aria-invalid', check.ok ? 'false' : 'true')
    const group = target.closest('.slug-input-group')
    if (group) group.classList.toggle('is-invalid', !check.ok)
  }

  function handleProfileFieldInput(target, field) {
    if (field === 'displayName') {
      state.profile.displayName = target.value
      state.errors.displayName = target.value.trim()
        ? ''
        : 'Isi nama tampil studio agar pengunjung dapat mengenalimu.'
      target.setAttribute('aria-invalid', state.errors.displayName ? 'true' : 'false')
    } else if (field === 'slugDraft') {
      handleSlugFieldInput(target)
    } else {
      state.profile[field] = target.value
      if (field === 'location' || field === 'publicTimezone') syncOwnerLocationPreview()
    }
    markDirtyAndSyncHeader()
  }

  function handleLinkFieldInput(target, linkField) {
    const id = target.getAttribute('data-link-id')
    const link = state.profile.publicLinks.find(l => l.id === id)
    if (!link) return
    link[linkField] = target.value
    if (linkField === 'url' && validatePublicUrl(target.value).ok) {
      delete state.errors.linkErrors[id]
      target.setAttribute('aria-invalid', 'false')
    }
    markDirtyAndSyncHeader()
  }

  function handlePortfolioFieldInput(target, pfField) {
    const id = target.getAttribute('data-pf-id')
    const item = state.portfolio.find(pf => pf.id === id)
    if (!item) return
    item[pfField] = target.value
    if (pfField === 'year' && validatePortfolioYear(target.value).ok) {
      delete state.errors.portfolioYearErrors[id]
      target.setAttribute('aria-invalid', 'false')
    }
    markDirtyAndSyncHeader()
  }

  function handleFieldValueEvent(event) {
    const target = event.target
    const isFieldEl =
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement
    if (!isFieldEl) return

    const field = target.getAttribute('data-field')
    if (field) {
      handleProfileFieldInput(target, field)
      return
    }
    const linkField = target.getAttribute('data-link-field')
    if (linkField) {
      handleLinkFieldInput(target, linkField)
      return
    }
    const pfField = target.getAttribute('data-pf-field')
    if (pfField) handlePortfolioFieldInput(target, pfField)
  }

  document.addEventListener('input', event => {
    if (event.target instanceof HTMLSelectElement) return
    handleFieldValueEvent(event)
  })
  document.addEventListener('change', event => {
    if (!(event.target instanceof HTMLSelectElement)) return
    handleFieldValueEvent(event)
  })

  function handleTabArrowNavigation(event, tab) {
    const list = tab.closest('[role="tablist"]')
    if (!list) return
    const tabs = Array.from(list.querySelectorAll('[role="tab"]'))
    const idx = tabs.indexOf(tab)
    if (idx === -1) return
    const delta = event.key === 'ArrowRight' ? 1 : -1
    const nextIdx = (idx + delta + tabs.length) % tabs.length
    event.preventDefault()
    const nextTab = tabs[nextIdx]
    if (!(nextTab instanceof HTMLElement)) return
    const label = list.getAttribute('aria-label')
    nextTab.click()
    const updatedList = document.querySelector(`[aria-label="${label}"]`)
    const updatedTabs = updatedList ? Array.from(updatedList.querySelectorAll('[role="tab"]')) : []
    if (updatedTabs[nextIdx] instanceof HTMLElement) updatedTabs[nextIdx].focus()
  }

  function handleEscapeOverlay() {
    if (state.confirmDialog) closeConfirmDialog()
    else if (state.inspectorOpen) closeInspector()
    else if (state.navDrawerOpen) closeNavDrawer()
  }

  document.addEventListener('keydown', event => {
    if (event.altKey && event.key.toLowerCase() === 'p') {
      event.preventDefault()
      if (state.inspectorOpen) closeInspector()
      else openInspector(document.activeElement)
      return
    }
    if (event.key === 'Escape') {
      handleEscapeOverlay()
      return
    }
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    const tab = event.target instanceof Element ? event.target.closest('[role="tab"]') : null
    if (tab) handleTabArrowNavigation(event, tab)
  })

  /* ========================================================================
     QUERY PARAMETER PRESETS (?capture=clean, ?view=, ?tab=, ?location=, ?timezone=)
     ======================================================================== */
  function hydrateFromQuery() {
    const params = new URLSearchParams(window.location.search)
    if (params.get('capture') === 'clean') {
      document.body.classList.add('capture-clean')
    }

    const visibility = params.get('visibility')
    if (visibility) applyVisibilityPreset(visibility)

    const ownerState = params.get('ownerState')
    if (ownerState) applyOwnerStatePreset(ownerState)

    if (params.has('location')) {
      state.profile.location = params.get('location') || ''
    }
    if (params.has('timezone')) {
      state.profile.publicTimezone = params.get('timezone') || ''
    }

    const view = params.get('view')
    if (view === 'owner' || view === 'visitor' || view === 'direct') {
      state.view = view
    }

    const tab = params.get('tab')
    if (tab === 'profile' || tab === 'portfolio' || tab === 'catalog' || tab === 'preview') {
      state.ownerTab = tab
    }
    if (tab === 'services' || tab === 'portfolio' || tab === 'about') {
      state.visitorTab = tab
    }

    const route = params.get('route')
    if (route === 'poster') {
      state.view = 'direct'
      state.selectedServiceSlug = 'poster-konser'
      state.routeContext = {
        activePath: `/designers/${state.profile.slug}/services/poster-konser`,
        formerPath: `/designers/${getPrimaryFormerSlug()}/services/poster-konser`,
        kind: 'poster',
      }
    } else if (route === 'former') {
      state.view = 'visitor'
      state.routeContext = {
        activePath: `/designers/${state.profile.slug}`,
        formerPath: `/designers/${getPrimaryFormerSlug()}`,
        kind: 'former',
      }
    }
  }

  hydrateFromQuery()
  render()
})()
