;(() => {
  const TAKEN_ACTIVE_SLUGS = new Set(['studio-raka', 'karya-bima', 'ruang-sinta'])
  const RESERVED_FORMER_SLUGS = new Set(['raka-ilustrasi', 'bima-art', 'sinta-visual'])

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

  const state = {
    directArtworkIndex: 0,
    drawerOpen: false,
    lastVisitorMode: 'visitor-a',
    mode: 'owner-a', // 'owner-a' | 'owner-b' | 'visitor-a' | 'visitor-b' | 'direct-service'
    ownerAMobilePane: 'editor', // 'editor' | 'preview'
    ownerBTab: 'profile', // 'profile' | 'portfolio' | 'catalog' | 'preview'
    selectedServiceSlug: 'poster-konser',
    sidebarExpanded: false,
    toastTimer: null,
    visibilityPreset: 'published-open',
    visitedPathNote: null,
    visitorATab: 'services', // 'services' | 'portfolio' | 'about'

    // Explicitly public Studio Nadia profile fields (no Account email/phone/private data)
    profile: {
      bio: 'Ilustrator poster konser, sampul zine musik indie, dan kemasan lokal berbasis di Bandung. Fokus pada warna hangat dan garis cetak siap produksi.',
      creatorLine: 'Nadia Prasetyo, Ilustrator cetak dan kemasan',
      displayName: 'Studio Nadia',
      formerSlugs: ['nadia-ilustrasi'],
      location: 'Bandung',
      publicTimezone: 'WIB',
      published: true,
      slug: 'studio-nadia',
      slugDraft: 'studio-nadia',
      slugError: '',
      workspaceIntakeOpen: true,
      policySummary:
        'Termasuk 2 kali revisi minor. File akhir siap cetak 300 DPI. Hak pakai komersial dibahas sesuai kebutuhan proyek.',
      publicLinks: [
        { label: 'Instagram', url: 'instagram.com/studionadia.id' },
        { label: 'Behance', url: 'behance.net/studionadia' },
      ],
    },

    portfolio: [
      {
        id: 'pf-1',
        category: 'Poster Konser A3, 300 DPI',
        image: '../assets/service-poster-konser.svg',
        title: 'Poster Tur Malam Minggu',
        visible: true,
        year: '2026',
      },
      {
        id: 'pf-2',
        category: 'Sampul Zine Musik Indie, PDF cetak',
        image: '../assets/service-zine-musik.svg',
        title: 'Sampul Zine Suara Lokal',
        visible: true,
        year: '2026',
      },
      {
        id: 'pf-3',
        category: 'Ilustrasi Stiker, PNG transparan',
        image: '../assets/portfolio-stiker-ekspresi.svg',
        title: 'Paket Stiker Ekspresi 12 Pose',
        visible: true,
        year: '2025',
      },
      {
        id: 'pf-4',
        category: 'Kemasan dan Dieline AI, Cetak Offset',
        image: '../assets/portfolio-kemasan-keramik.svg',
        title: 'Kemasan Keramik Lokal',
        visible: true,
        year: '2025',
      },
    ],

    // Public service catalog items aligned with M04 public pricing and turnaround
    services: [
      {
        archived: false,
        basePrice: 450000,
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
          'Hasil akhir PDF siap cetak CMYK 300 DPI dan PNG promosi.',
          'Estimasi pengerjaan 5 hari kerja dihitung sejak jadwal mulai disepakati.',
        ],
        publicAddons: [
          { extraDays: 1, label: 'Variasi ukuran media sosial (IG Feed & Story)', price: 120000 },
          { extraDays: 0, label: 'Lisensi cetak ulang edisi terbatas', price: 200000 },
        ],
        samples: [
          {
            alt: 'Poster Konser A3 bergaya cetak dua warna',
            src: '../assets/service-poster-konser.svg',
          },
          {
            alt: 'Detail pemisahan warna CMYK untuk poster cetak',
            src: '../assets/artwork-detail-cmyk.svg',
          },
          {
            alt: 'Contoh tata letak tipografi dan ilustrasi sampul',
            src: '../assets/service-zine-musik.svg',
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
          { alt: 'Sampul Zine Musik Indie cetak', src: '../assets/service-zine-musik.svg' },
          { alt: 'Detail warna cetak CMYK', src: '../assets/artwork-detail-cmyk.svg' },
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
          { alt: 'Paket Stiker Ekspresi 12 Pose', src: '../assets/portfolio-stiker-ekspresi.svg' },
          {
            alt: 'Contoh penerapan warna karakter pada kemasan',
            src: '../assets/portfolio-kemasan-keramik.svg',
          },
        ],
      },
    ],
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

  function computeEffectiveVisibilityPreset() {
    const posterSvc = getPosterService()
    if (!state.profile.published) return 'unpublished'
    if (posterSvc.archived) return 'archived'
    if (!state.profile.workspaceIntakeOpen) return 'workspace-closed'
    if (!posterSvc.serviceIntakeOpen) return 'service-closed'
    return 'published-open'
  }

  function applyVisibilityPreset(preset) {
    const posterSvc = getPosterService()
    state.visibilityPreset = preset

    if (preset === 'published-open') {
      state.profile.published = true
      state.profile.workspaceIntakeOpen = true
      state.services.forEach(svc => {
        svc.serviceIntakeOpen = true
        svc.archived = false
      })
    } else if (preset === 'unpublished') {
      state.profile.published = false
      state.profile.workspaceIntakeOpen = true
      posterSvc.serviceIntakeOpen = true
      posterSvc.archived = false
    } else if (preset === 'workspace-closed') {
      state.profile.published = true
      state.profile.workspaceIntakeOpen = false
      posterSvc.serviceIntakeOpen = true
      posterSvc.archived = false
    } else if (preset === 'service-closed') {
      state.profile.published = true
      state.profile.workspaceIntakeOpen = true
      posterSvc.serviceIntakeOpen = false
      posterSvc.archived = false
    } else if (preset === 'archived') {
      state.profile.published = true
      state.profile.workspaceIntakeOpen = true
      posterSvc.serviceIntakeOpen = true
      posterSvc.archived = true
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

  function getServiceStatusInfo(svc) {
    if (svc.archived) {
      return {
        canSubmit: false,
        icon: ICONS.archive,
        label: 'Diarsipkan',
        tone: 'status-neutral',
        visitorReason:
          'Layanan ini sudah diarsipkan dan tidak menerima brief baru. Riwayat komisi yang sudah berjalan tetap tersimpan di akun terkait.',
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
          'Penerimaan brief untuk layanan ini sedang ditutup sementara. Layanan lain yang masih buka tetap bisa kamu pilih.',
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
    return `<span class="status-badge status-success">${ICONS.checkCircle}<span>Menerima brief</span></span>`
  }

  function syncCompareBar() {
    document.querySelectorAll('[data-mode]').forEach(btn => {
      const isCurrent = btn.getAttribute('data-mode') === state.mode
      btn.setAttribute('aria-pressed', isCurrent ? 'true' : 'false')
    })

    const effectivePreset = computeEffectiveVisibilityPreset()
    state.visibilityPreset = effectivePreset
    document.querySelectorAll('[data-visibility-state]').forEach(btn => {
      const isCurrent = btn.getAttribute('data-visibility-state') === effectivePreset
      btn.setAttribute('aria-pressed', isCurrent ? 'true' : 'false')
    })

    const isPublic =
      state.mode === 'visitor-a' || state.mode === 'visitor-b' || state.mode === 'direct-service'
    document.body.classList.toggle('mode-public', isPublic)
  }

  function syncCompareBarHeight() {
    const bar = document.querySelector('.compare-bar')
    if (!bar) return
    const isSticky = window.getComputedStyle(bar).position === 'sticky'
    const h = isSticky ? Math.ceil(bar.getBoundingClientRect().height) : 0
    document.documentElement.style.setProperty('--compare-bar-h', `${h}px`)
  }

  /* ========================================================================
     SHARED OWNER EDITOR BLOCKS
     ======================================================================== */
  function renderProfileSlugSection() {
    const p = state.profile
    const hasError = Boolean(p.slugError)
    const primaryFormer = p.formerSlugs[0] || 'nadia-ilustrasi'

    return `
      <section class="surface-card" aria-labelledby="sec-profile-heading">
        <div class="section-heading">
          <div>
            <h2 id="sec-profile-heading">Identitas &amp; alamat profil publik</h2>
            <p class="section-hint">Hanya informasi yang kamu isi di sini yang tampil untuk pengunjung.</p>
          </div>
          ${getStudioStatusBadge()}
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
            />
          </div>

          <div class="field">
            <label for="input-timezone">Zona waktu</label>
            <select id="input-timezone" class="input" data-field="publicTimezone">
              <option value=""${p.publicTimezone === '' ? ' selected' : ''}>Tidak ditampilkan</option>
              <option value="WIB"${p.publicTimezone === 'WIB' ? ' selected' : ''}>WIB (UTC+7)</option>
              <option value="WITA"${p.publicTimezone === 'WITA' ? ' selected' : ''}>WITA (UTC+8)</option>
              <option value="WIT"${p.publicTimezone === 'WIT' ? ' selected' : ''}>WIT (UTC+9)</option>
            </select>
          </div>

          <div class="field field-full">
            <label for="input-slug">Alamat profil (slug publik)</label>
            <div class="slug-input-group${hasError ? ' is-invalid' : ''}">
              <span class="slug-prefix">beresin.id/designers/</span>
              <input
                id="input-slug"
                class="input"
                type="text"
                value="${escapeHtml(p.slugDraft)}"
                data-field="slugDraft"
                aria-invalid="${hasError ? 'true' : 'false'}"
                aria-describedby="${hasError ? 'slug-error-msg' : 'slug-help-msg'}"
              />
            </div>
            ${
              hasError
                ? `<p id="slug-error-msg" class="field-error" role="alert">${ICONS.alertCircle}<span>${escapeHtml(p.slugError)}</span></p>`
                : `<p id="slug-help-msg" class="field-help">Kalau kamu ganti alamat, tautan lama tetap mengarah ke profil dan layanan studiamu tanpa bisa diambil studio lain.</p>`
            }

            <div class="slug-test-row" aria-label="Contoh uji ganti alamat dan benturan">
              <button type="button" class="btn btn-secondary btn-sm" data-action="apply-slug">Terapkan alamat</button>
              <button type="button" class="chip-btn" data-slug-demo="nadia-karya">Ganti ke &ldquo;nadia-karya&rdquo;</button>
              <button type="button" class="chip-btn" data-slug-demo="studio-raka">Uji benturan aktif (&ldquo;studio-raka&rdquo;)</button>
              <button type="button" class="chip-btn" data-slug-demo="raka-ilustrasi">Uji benturan slug lama (&ldquo;raka-ilustrasi&rdquo;)</button>
              <button type="button" class="chip-btn" data-slug-demo="studio-nadia">Reset &ldquo;studio-nadia&rdquo;</button>
            </div>

            <div class="alias-summary">
              <div class="alias-row">
                <span><strong>Tautan aktif:</strong> <span class="alias-url">/designers/${escapeHtml(p.slug)}</span></span>
                <button type="button" class="chip-btn" data-sim-link="current">Buka sebagai pengunjung</button>
              </div>
              <div class="alias-row">
                <span><strong>Tautan lama tetap aktif:</strong> <span class="alias-url">/designers/${escapeHtml(primaryFormer)}</span></span>
                <button type="button" class="chip-btn" data-sim-link="former">Uji tautan lama</button>
              </div>
              <div class="alias-row">
                <span><strong>Tautan langsung poster:</strong> <span class="alias-url">/designers/${escapeHtml(p.slug)}/services/poster-konser</span></span>
                <button type="button" class="chip-btn" data-sim-link="poster">Buka tujuan poster</button>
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
            <p class="field-help">Tampil untuk calon klien sebelum mengirim brief. Aturan internal studio tetap disembunyikan.</p>
          </div>
        </div>
      </section>
    `
  }

  function renderPortfolioEditorSection() {
    const visibleCount = state.portfolio.filter(item => item.visible).length

    return `
      <section class="surface-card" aria-labelledby="sec-portfolio-heading">
        <div class="section-heading">
          <div>
            <h2 id="sec-portfolio-heading">Portofolio publik (${visibleCount} tayang)</h2>
            <p class="section-hint">Pilih contoh karya yang boleh dilihat pengunjung tanpa login. File proyek klien tetap privat.</p>
          </div>
          <button type="button" class="btn btn-secondary btn-sm" data-action="add-portfolio">Tambah karya contoh</button>
        </div>

        <div class="portfolio-editor-list">
          ${state.portfolio
            .map(
              (item, index) => `
            <div class="portfolio-editor-item">
              <img class="portfolio-thumb-sm" src="${escapeHtml(item.image)}" alt="${escapeHtml(item.title)}" />
              <div class="portfolio-item-meta">
                <div class="portfolio-item-title">${escapeHtml(item.title)}</div>
                <div class="portfolio-item-sub">${escapeHtml(item.category)}, ${escapeHtml(item.year)} (${item.visible ? 'Tampil di profil' : 'Disembunyikan'})</div>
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
              </div>
            </div>
          `,
            )
            .join('')}
        </div>
      </section>
    `
  }

  function renderCatalogStatusSection() {
    const p = state.profile

    return `
      <section class="surface-card" aria-labelledby="sec-visibility-heading">
        <div class="section-heading">
          <div>
            <h2 id="sec-visibility-heading">Publikasi, penerimaan brief &amp; arsip layanan</h2>
            <p class="section-hint">Menayangkan profil dan membuka penerimaan brief diatur terpisah agar katalog tetap bisa dibaca saat kamu rehat.</p>
          </div>
        </div>

        <div class="switch-list" style="margin-bottom: 16px;">
          <div class="switch-row">
            <div class="switch-copy">
              <div class="switch-title">Tayangkan profil publik</div>
              <div class="switch-desc">${
                p.published
                  ? 'Pengunjung bisa membuka profil, portofolio, dan katalog layananmu tanpa login.'
                  : 'Profil sedang tidak tayang. Pengunjung yang membuka tautan hanya melihat status belum tersedia.'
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
                  : 'Penerimaan brief ditutup untuk semua layanan. Halaman profil dan harga tetap tampil sebagai referensi.'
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

        <div class="section-heading" style="margin-bottom: 10px;">
          <div>
            <h3>Status per layanan di katalog</h3>
            <p class="section-hint">Arsip menyembunyikan layanan dari katalog aktif tanpa menghapus riwayat komisi yang sudah ada.</p>
          </div>
        </div>

        <div class="switch-list">
          ${state.services
            .map(svc => {
              const info = getServiceStatusInfo(svc)
              return `
              <div class="service-status-row">
                <div class="service-status-info">
                  <div class="switch-title">${escapeHtml(svc.title)}</div>
                  <div class="switch-desc tabular-nums">Mulai ${formatRupiah(svc.basePrice)}, ${svc.turnaroundDays} hari kerja, /services/${escapeHtml(svc.slug)}</div>
                </div>
                <div class="service-status-controls">
                  <span class="status-badge ${info.tone}">${info.icon}<span>${escapeHtml(info.label)}</span></span>
                  ${
                    !svc.archived
                      ? `<button type="button" class="chip-btn" data-service-intake="${escapeHtml(svc.slug)}">${
                          svc.serviceIntakeOpen ? 'Tutup brief layanan' : 'Buka brief layanan'
                        }</button>`
                      : ''
                  }
                  <button type="button" class="chip-btn" data-service-archive="${escapeHtml(svc.slug)}">${
                    svc.archived ? 'Pulihkan dari arsip' : 'Arsipkan'
                  }</button>
                </div>
              </div>
            `
            })
            .join('')}
        </div>
      </section>
    `
  }

  /* ========================================================================
     SHARED VISITOR STOREFRONT RENDERERS (Also used inside Owner Live Preview)
     ======================================================================== */
  function renderServiceCards(compact = false) {
    const activeServices = state.services.filter(svc => !svc.archived)
    if (activeServices.length === 0) {
      return `
        <div class="empty-state-box" style="margin: 0;">
          <h3>Belum ada layanan aktif</h3>
          <p class="editor-subtitle">Semua layanan sedang diarsipkan. Cek kembali nanti untuk melihat layanan yang tersedia.</p>
        </div>
      `
    }

    return `
      <div class="catalog-grid${compact ? ' is-compact' : ''}">
        ${activeServices
          .map(svc => {
            const info = getServiceStatusInfo(svc)
            return `
            <article class="service-card">
              <div class="service-card-media">
                <img src="${escapeHtml(svc.samples[0].src)}" alt="${escapeHtml(svc.samples[0].alt)}" />
              </div>
              <div class="service-card-body">
                <div class="service-card-top">
                  <h3>${escapeHtml(svc.title)}</h3>
                  <span class="status-badge ${info.tone}">${info.icon}<span>${escapeHtml(info.label)}</span></span>
                </div>
                <p class="service-card-desc">${escapeHtml(svc.description)}</p>
                ${
                  !info.canSubmit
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

  function renderPortfolioGallery(compact = false) {
    const visibleItems = state.portfolio.filter(item => item.visible)
    if (visibleItems.length === 0) {
      return `
        <div class="empty-state-box" style="margin: 0;">
          <h3>Portofolio belum diisi</h3>
          <p class="editor-subtitle">Studio ini belum menayangkan contoh karya di galeri publik.</p>
        </div>
      `
    }

    return `
      <div class="portfolio-grid${compact ? ' is-compact' : ''}">
        ${visibleItems
          .map(
            item => `
          <figure class="portfolio-figure">
            <div class="portfolio-figure-media">
              <img src="${escapeHtml(item.image)}" alt="${escapeHtml(item.title)}" />
            </div>
            <figcaption class="portfolio-caption">
              <span class="portfolio-caption-title">${escapeHtml(item.title)}</span>
              <span class="portfolio-caption-meta">${escapeHtml(item.category)}, ${escapeHtml(item.year)}</span>
            </figcaption>
          </figure>
        `,
          )
          .join('')}
      </div>
    `
  }

  function renderPublicPolicyBlock(compact = false) {
    const p = state.profile
    return `
      <div class="policy-grid${compact ? ' is-compact' : ''}">
        <div class="policy-box">
          <h3>Ketentuan umum studio</h3>
          <p class="service-card-desc" style="margin-bottom: 10px;">${escapeHtml(p.policySummary)}</p>
          <ul class="policy-list">
            <li>Estimasi hari kerja dihitung sejak jadwal mulai proyek disepakati bersama.</li>
            <li>Pengajuan brief belum menjadi kesepakatan resmi sampai penawaran disetujui.</li>
            <li>File referensi dan lampiran brief yang kamu kirim hanya dapat diakses oleh kamu dan desainer.</li>
          </ul>
        </div>
        <div class="policy-box">
          <h3>Tentang &amp; tautan publik</h3>
          <p class="service-card-desc">${escapeHtml(p.bio)}</p>
          <div class="public-links-row">
            ${p.publicLinks
              .map(
                link => `
              <a class="public-link-chip" href="#public-link-${escapeHtml(link.label.toLowerCase())}" data-prevent-nav>
                <span>${escapeHtml(link.label)}</span>
                <span>${escapeHtml(link.url)}</span>
              </a>
            `,
              )
              .join('')}
          </div>
        </div>
      </div>
    `
  }

  function renderTabbedStorefront(compact) {
    const tab = state.visitorATab
    const activeCount = state.services.filter(s => !s.archived).length
    const pfCount = state.portfolio.filter(item => item.visible).length

    let tabPanel = ''
    if (tab === 'services') tabPanel = renderServiceCards(compact)
    else if (tab === 'portfolio') tabPanel = renderPortfolioGallery(compact)
    else tabPanel = renderPublicPolicyBlock(compact)

    return `
      <div class="storefront-tabs" role="tablist" aria-label="Bagian profil publik">
        <button type="button" role="tab" class="storefront-tab" data-visitor-tab="services" aria-selected="${tab === 'services' ? 'true' : 'false'}">Layanan (${activeCount})</button>
        <button type="button" role="tab" class="storefront-tab" data-visitor-tab="portfolio" aria-selected="${tab === 'portfolio' ? 'true' : 'false'}">Portofolio (${pfCount})</button>
        <button type="button" role="tab" class="storefront-tab" data-visitor-tab="about" aria-selected="${tab === 'about' ? 'true' : 'false'}">Tentang &amp; Kebijakan</button>
      </div>
      ${tabPanel}
    `
  }

  function formatLocationTimezone(p) {
    const loc = String(p.location || '').trim()
    const tz = String(p.publicTimezone || '').trim()
    if (loc && tz) return `${loc}, ${tz}`
    if (loc) return loc
    if (tz) return `Zona waktu: ${tz}`
    return ''
  }

  function renderStorefrontBody(layout, compact = false) {
    const p = state.profile

    if (!p.published) {
      return `
        <div class="empty-state-box">
          <span class="status-badge status-neutral" style="align-self: flex-start;">${ICONS.eyeOff}<span>Profil belum tayang</span></span>
          <h1>Halaman studio ini belum dipublikasikan</h1>
          <p class="editor-subtitle">Pemilik studio sedang menyiapkan profil dan layanan. Kunjungi kembali tautan ini setelah profil ditayangkan.</p>
        </div>
      `
    }

    const closedAllBanner = !p.workspaceIntakeOpen
      ? `
        <div class="intake-banner" role="status">
          ${ICONS.pauseCircle}
          <div>
            <strong>Penerimaan brief sedang ditutup sementara.</strong>
            Kamu tetap bisa melihat portofolio, kisaran harga, dan ketentuan layanan studio ini.
          </div>
        </div>
      `
      : ''

    const verticalAction =
      !compact && layout === 'vertical'
        ? `<div class="studio-hero-actions"><a class="btn btn-primary btn-sm" href="#katalog-layanan">Lihat layanan</a></div>`
        : ''

    const heroMarkup = `
      <header class="studio-hero${compact ? ' is-compact' : ''}">
        <img class="studio-avatar" src="../assets/avatar-studio-nadia.svg" alt="Marka ${escapeHtml(p.displayName)}" />
        <div class="studio-meta">
          <div class="studio-name-row">
            <h1>${escapeHtml(p.displayName)}</h1>
            ${getStudioStatusBadge()}
          </div>
          <p class="studio-location">${escapeHtml(p.creatorLine)}</p>
          <p class="studio-location studio-location-tz"${formatLocationTimezone(p) ? '' : ' hidden'}>${escapeHtml(formatLocationTimezone(p))}</p>
          <p class="studio-bio">${escapeHtml(p.bio)}</p>
          <p class="studio-policy-line">${escapeHtml(p.policySummary)}</p>
        </div>
        ${verticalAction}
      </header>
    `

    if (layout === 'tabbed') {
      return `${closedAllBanner}${heroMarkup}${renderTabbedStorefront(compact)}`
    }

    // Unified Vertical Showcase (Hero -> Portofolio Pilihan -> Katalog Layanan -> Kebijakan)
    return `
      ${closedAllBanner}
      ${heroMarkup}

      <section class="section-block" aria-labelledby="v-portfolio-heading">
        <div class="section-block-head">
          <h2 id="v-portfolio-heading">Portofolio pilihan</h2>
          <span class="section-hint">Contoh karya publik tanpa perlu masuk akun</span>
        </div>
        ${renderPortfolioGallery(compact)}
      </section>

      <section class="section-block" id="katalog-layanan" aria-labelledby="v-services-heading">
        <div class="section-block-head">
          <h2 id="v-services-heading">Katalog layanan</h2>
          <span class="section-hint">Harga mulai dan estimasi hari kerja dari studio</span>
        </div>
        ${renderServiceCards(compact)}
      </section>

      <section class="section-block" aria-labelledby="v-policy-heading" style="margin-bottom: 0;">
        <div class="section-block-head">
          <h2 id="v-policy-heading">Tentang &amp; kebijakan publik</h2>
        </div>
        ${renderPublicPolicyBlock(compact)}
      </section>
    `
  }

  /* ========================================================================
     DIRECT SERVICE PAGE (Reuses approved #93 artwork-first + #123 detail)
     ======================================================================== */
  function renderDirectServiceView() {
    const svc = getSelectedService()
    const p = state.profile
    const info = getServiceStatusInfo(svc)
    const samples = svc.samples
    const safeIdx = Math.min(state.directArtworkIndex, samples.length - 1)
    const currentSample = samples[safeIdx]

    const routeBanner = state.visitedPathNote
      ? `
        <div class="route-notice" role="status">
          <span>${escapeHtml(state.visitedPathNote)}</span>
          <span class="alias-url">/designers/${escapeHtml(p.slug)}/services/${escapeHtml(svc.slug)}</span>
        </div>
      `
      : ''

    if (!p.published) {
      return `
        <div class="public-container">
          ${routeBanner}
          <div class="empty-state-box">
            <span class="status-badge status-neutral" style="align-self: flex-start;">${ICONS.eyeOff}<span>Belum tayang</span></span>
            <h1>Layanan ini belum dipublikasikan</h1>
            <p class="editor-subtitle">Studio belum menayangkan halaman publiknya. Coba kembali setelah profil dan layanan aktif.</p>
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
            <h1>${escapeHtml(svc.title)} sudah tidak tersedia untuk brief baru</h1>
            <p class="editor-subtitle">Layanan ini telah diarsipkan oleh ${escapeHtml(p.displayName)}. Kamu tetap dapat melihat layanan aktif lainnya di profil studio.</p>
            <div>
              <button type="button" class="btn btn-primary btn-sm" data-back-to-profile>Lihat layanan aktif lainnya</button>
            </div>
          </div>
        </div>
      `
    }

    return `
      <div class="public-container">
        ${routeBanner}
        <div class="direct-back-row">
          <button type="button" class="back-link-btn" data-back-to-profile>
            ${ICONS.arrowLeft}
            <span>Lihat profil ${escapeHtml(p.displayName)}</span>
          </button>
          <span class="section-hint">Halaman layanan langsung, dapat dibuka tanpa login</span>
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
              <span class="status-badge ${info.tone}">${info.icon}<span>${escapeHtml(info.label)}</span></span>
            </div>

            <h1>${escapeHtml(svc.title)}</h1>
            <p class="service-card-desc">${escapeHtml(svc.description)}</p>

            <div>
              <div class="section-hint">Harga mulai</div>
              <div class="price-headline tabular-nums">${formatRupiah(svc.basePrice)}</div>
              <div class="section-hint tabular-nums" style="margin-top: 4px;">Estimasi ${svc.turnaroundDays} hari kerja, termasuk ${svc.includedRevisions} revisi minor</div>
            </div>

            ${
              !info.canSubmit
                ? `<div class="intake-banner" style="margin-bottom: 0;" role="status">
                    ${ICONS.pauseCircle}
                    <span>${escapeHtml(info.visitorReason)}</span>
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
              <h3>Tambahan opsional</h3>
              ${svc.publicAddons
                .map(
                  addon => `
                <div class="addon-preview-row">
                  <span>${escapeHtml(addon.label)}</span>
                  <span class="tabular-nums"><strong>+${formatRupiah(addon.price)}</strong>${addon.extraDays ? ` (+${addon.extraDays} hari)` : ''}</span>
                </div>
              `,
                )
                .join('')}
            </div>

            <div class="addon-preview-list">
              <h3>Ketentuan layanan</h3>
              <ul class="policy-list">
                ${svc.policyBullets.map(item => `<li>${escapeHtml(item)}</li>`).join('')}
              </ul>
            </div>
          </aside>
        </div>
      </div>
    `
  }

  /* ========================================================================
     OWNER SHELL & OPTION A / B VIEWS
     ======================================================================== */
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

  function renderOwnerShell(contentHtml) {
    return `
      <div class="workspace-shell">
        <header class="ws-header">
          <div class="ws-header-left">
            <button
              type="button"
              class="icon-btn mobile-menu-trigger"
              data-open-drawer
              aria-label="Buka menu workspace"
            >${ICONS.menu}</button>

            <a class="brand-lockup" href="#beresin" data-prevent-nav>
              <img class="brand-mark" src="../assets/beresin-mark.svg" alt="" />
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
            <span class="section-hint header-studio-chip">${escapeHtml(state.profile.displayName)}</span>
            <button type="button" class="btn btn-primary btn-sm" data-action="save-profile">Simpan</button>
          </div>
        </header>

        <div class="ws-body${state.sidebarExpanded ? ' sidebar-expanded' : ''}">
          <aside class="ws-sidebar" aria-label="Navigasi ruang kerja">
            ${renderWorkspaceNavItems()}
          </aside>
          <main id="main-stage" class="ws-main" tabindex="-1">
            ${contentHtml}
          </main>
        </div>
      </div>
    `
  }

  function renderOwnerOptionA() {
    const p = state.profile
    const pane = state.ownerAMobilePane

    const content = `
      <div class="editor-header-band">
        <div>
          <h1>Atur profil &amp; portofolio publik</h1>
          <p class="editor-subtitle">Ubah identitas studio, alamat tautan, karya pilihan, dan status penerimaan brief sambil melihat tampilan pengunjung di sisi kanan.</p>
        </div>
      </div>

      <div class="privacy-note">
        ${ICONS.shield}
        <span>Informasi akun privat seperti email masuk, nomor kontak pribadi, file klien, dan catatan internal tidak pernah tampil di halaman publik.</span>
      </div>

      <div class="split-mobile-toggle">
        <div class="segmented" role="group" aria-label="Pilih tampilan editor atau preview">
          <button type="button" class="segmented-btn" data-mobile-pane="editor" aria-pressed="${pane === 'editor' ? 'true' : 'false'}">Editor</button>
          <button type="button" class="segmented-btn" data-mobile-pane="preview" aria-pressed="${pane === 'preview' ? 'true' : 'false'}">Preview</button>
        </div>
      </div>

      <div class="split-grid" data-mobile-pane="${pane}">
        <div class="split-editor-col surface-stack">
          ${renderProfileSlugSection()}
          ${renderPortfolioEditorSection()}
          ${renderCatalogStatusSection()}
        </div>

        <aside class="live-preview-pane" aria-label="Preview langsung halaman pengunjung">
          <div class="preview-browser-bar">
            <span>Preview pengunjung</span>
            <span class="preview-url-pill">beresin.id/designers/${escapeHtml(p.slug)}</span>
          </div>
          <div class="preview-pane-body">
            ${renderStorefrontBody('tabbed', true)}
          </div>
        </aside>
      </div>
    `
    return renderOwnerShell(content)
  }

  function renderOwnerOptionB() {
    const p = state.profile
    const tab = state.ownerBTab
    const isPreview = tab === 'preview'
    const activeServicesCount = state.services.filter(s => !s.archived).length

    const content = `
      <div class="focused-wrap${isPreview ? ' is-wide-preview' : ''}">
        <div class="editor-header-band">
          <div>
            <h1>Atur profil &amp; portofolio publik</h1>
            <p class="editor-subtitle">Susun profil, karya pilihan, dan status penerimaan brief per bagian, lalu cek hasil penuhnya di tab Preview Publik.</p>
          </div>
        </div>

        <div class="privacy-note">
          ${ICONS.shield}
          <span>Informasi akun privat seperti email masuk, nomor kontak pribadi, file klien, dan catatan internal tidak pernah tampil di halaman publik.</span>
        </div>

        <div class="quick-summary-strip">
          <span>Alamat aktif <span class="alias-url">/designers/${escapeHtml(p.slug)}</span> (${activeServicesCount} layanan aktif)</span>
          ${getStudioStatusBadge()}
        </div>

        <div class="section-tabs" role="tablist" aria-label="Bagian editor profil publik">
          <button type="button" role="tab" class="section-tab" data-owner-tab="profile" aria-selected="${tab === 'profile' ? 'true' : 'false'}">Profil &amp; Alamat</button>
          <button type="button" role="tab" class="section-tab" data-owner-tab="portfolio" aria-selected="${tab === 'portfolio' ? 'true' : 'false'}">Portofolio</button>
          <button type="button" role="tab" class="section-tab" data-owner-tab="catalog" aria-selected="${tab === 'catalog' ? 'true' : 'false'}">Katalog &amp; Status</button>
          <button type="button" role="tab" class="section-tab" data-owner-tab="preview" aria-selected="${tab === 'preview' ? 'true' : 'false'}">Preview Publik</button>
        </div>

        ${tab === 'profile' ? renderProfileSlugSection() : ''}
        ${tab === 'portfolio' ? renderPortfolioEditorSection() : ''}
        ${tab === 'catalog' ? renderCatalogStatusSection() : ''}
        ${
          tab === 'preview'
            ? `
            <div class="dedicated-preview-frame">
              <div class="preview-browser-bar">
                <span>Preview penuh halaman pengunjung (tanpa login)</span>
                <span class="preview-url-pill">beresin.id/designers/${escapeHtml(p.slug)}</span>
              </div>
              <div style="padding: 24px 20px;">
                ${renderStorefrontBody('tabbed', false)}
              </div>
            </div>
          `
            : ''
        }
      </div>
    `
    return renderOwnerShell(content)
  }

  /* ========================================================================
     PUBLIC SHELL (Visitor A, Visitor B, Direct Service)
     ======================================================================== */
  function renderPublicShell(innerHtml) {
    return `
      <div class="public-shell">
        <header class="public-header">
          <div class="public-header-inner">
            <a class="brand-lockup" href="#storefront-top" data-prevent-nav>
              <img class="brand-mark" src="../assets/beresin-mark.svg" alt="" />
              <span class="brand-wordmark">beresin</span>
            </a>
            <button type="button" class="btn btn-subtle btn-sm" data-action="guest-signin-hint">Masuk</button>
          </div>
        </header>
        <main id="main-stage" tabindex="-1">
          ${innerHtml}
        </main>
      </div>
    `
  }

  function renderVisitorView(layout) {
    const p = state.profile
    const routeBanner = state.visitedPathNote
      ? `
        <div class="route-notice" role="status">
          <span>${escapeHtml(state.visitedPathNote)}</span>
          <span class="alias-url">/designers/${escapeHtml(p.slug)}</span>
        </div>
      `
      : ''

    return renderPublicShell(`
      <div class="public-container">
        ${routeBanner}
        ${renderStorefrontBody(layout, false)}
      </div>
    `)
  }

  /* ========================================================================
     RENDER & EVENT WIRING
     ======================================================================== */
  function render() {
    syncCompareBar()
    const root = document.getElementById('app-root')
    if (!root) return

    if (state.mode === 'owner-a') {
      root.innerHTML = renderOwnerOptionA()
    } else if (state.mode === 'owner-b') {
      root.innerHTML = renderOwnerOptionB()
    } else if (state.mode === 'visitor-a') {
      root.innerHTML = renderVisitorView('tabbed')
    } else if (state.mode === 'visitor-b') {
      root.innerHTML = renderVisitorView('vertical')
    } else {
      root.innerHTML = renderPublicShell(renderDirectServiceView())
    }

    const drawerBody = document.getElementById('mobile-drawer-body')
    if (drawerBody) {
      drawerBody.innerHTML = renderWorkspaceNavItems()
    }

    syncCompareBarHeight()
  }

  function openDrawer() {
    state.drawerOpen = true
    const backdrop = document.getElementById('drawer-backdrop')
    const drawer = document.getElementById('mobile-drawer')
    if (backdrop) backdrop.hidden = false
    if (drawer) drawer.focus()
  }

  function closeDrawer() {
    if (!state.drawerOpen) return
    state.drawerOpen = false
    const backdrop = document.getElementById('drawer-backdrop')
    if (backdrop) backdrop.hidden = true
    const trigger = document.querySelector('[data-open-drawer]')
    if (trigger instanceof HTMLElement) trigger.focus()
  }

  function applySlugChange(candidate) {
    state.profile.slugDraft = candidate
    const check = validateSlugCandidate(candidate)
    if (!check.ok) {
      state.profile.slugError = check.error
      render()
      const slugInput = document.getElementById('input-slug')
      if (slugInput instanceof HTMLElement) slugInput.focus()
      announce(check.error)
      return
    }

    state.profile.slugError = ''
    if (check.value !== state.profile.slug) {
      if (!state.profile.formerSlugs.includes(state.profile.slug)) {
        state.profile.formerSlugs.unshift(state.profile.slug)
      }
      state.profile.slug = check.value
      showToast(
        `Alamat diperbarui ke /designers/${check.value}. Tautan lama tetap mengarah ke sini.`,
      )
    } else {
      showToast(`Alamat /designers/${check.value} siap digunakan.`)
    }
    render()
  }

  function handleSimLink(kind) {
    clearToast()
    const p = state.profile
    const former = p.formerSlugs[0] || 'nadia-ilustrasi'

    if (kind === 'current') {
      state.mode = state.lastVisitorMode
      state.visitedPathNote = `Dibuka lewat tautan aktif studio di /designers/${p.slug}.`
      render()
      announce(`Membuka profil publik melalui tautan aktif ${p.slug}`)
      return
    }
    if (kind === 'former') {
      state.mode = state.lastVisitorMode
      state.visitedPathNote = `Dibuka lewat tautan lama /designers/${former}, mengarah otomatis ke profil ${p.displayName} di /designers/${p.slug}.`
      render()
      announce(`Tautan lama ${former} diarahkan ke profil ${p.displayName}`)
      return
    }
    if (kind === 'poster') {
      state.selectedServiceSlug = 'poster-konser'
      state.directArtworkIndex = 0
      state.mode = 'direct-service'
      state.visitedPathNote = `Dibuka langsung dari tautan poster /designers/${former}/services/poster-konser, langsung mendarat di halaman layanan (bukan login, bukan profil umum).`
      render()
      announce('Membuka halaman layanan langsung dari tautan poster')
    }
  }

  function handleModeSwitch(nextMode) {
    clearToast()
    state.mode = nextMode
    if (nextMode === 'visitor-a' || nextMode === 'visitor-b') {
      state.lastVisitorMode = nextMode
      state.visitedPathNote = null
    } else if (nextMode === 'direct-service') {
      state.selectedServiceSlug = 'poster-konser'
      state.visitedPathNote = `Tautan poster /designers/${state.profile.slug}/services/poster-konser langsung membuka halaman layanan ini.`
    } else {
      state.visitedPathNote = null
    }
    render()
  }

  function handleSaveProfile() {
    const check = validateSlugCandidate(state.profile.slugDraft)
    if (!check.ok) {
      state.profile.slugError = check.error
      render()
      const slugInput = document.getElementById('input-slug')
      if (slugInput instanceof HTMLElement) slugInput.focus()
      return
    }
    if (check.value !== state.profile.slug) {
      applySlugChange(check.value)
    } else {
      showToast('Perubahan profil publik tersimpan (simulasi).')
    }
  }

  function handleActionButton(action) {
    if (action === 'apply-slug') {
      applySlugChange(state.profile.slugDraft)
    } else if (action === 'save-profile') {
      handleSaveProfile()
    } else if (action === 'add-portfolio') {
      const nextNum = state.portfolio.length + 1
      state.portfolio.push({
        id: `pf-${nextNum}`,
        category: 'Poster Cetak A3, 300 DPI',
        image: '../assets/artwork-detail-cmyk.svg',
        title: `Poster Pameran Kolektif #${nextNum}`,
        visible: true,
        year: '2026',
      })
      render()
      showToast('Contoh karya ditambahkan ke portofolio.')
    } else if (action === 'start-brief') {
      showToast('Lanjut ke formulir brief untuk layanan ini (alur M01/M05).')
    } else if (action === 'guest-signin-hint') {
      showToast('Pengunjung dapat menelusuri tanpa masuk; masuk akun hanya saat kirim brief.')
    }
  }

  function handleProfileToggle(kind) {
    if (kind === 'profile-published') {
      state.profile.published = !state.profile.published
      render()
      showToast(
        state.profile.published ? 'Profil publik ditayangkan.' : 'Profil publik disembunyikan.',
      )
    } else if (kind === 'workspace-intake') {
      state.profile.workspaceIntakeOpen = !state.profile.workspaceIntakeOpen
      render()
      showToast(
        state.profile.workspaceIntakeOpen
          ? 'Penerimaan brief studio dibuka.'
          : 'Penerimaan brief studio ditutup sementara.',
      )
    }
  }

  function handleServiceMutation(target) {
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
      const svc = state.services.find(
        s => s.slug === svcArchiveBtn.getAttribute('data-service-archive'),
      )
      if (svc) {
        svc.archived = !svc.archived
        render()
        showToast(
          svc.archived
            ? `${svc.title} diarsipkan dari katalog aktif. Riwayat komisi tetap tersimpan.`
            : `${svc.title} dipulihkan ke katalog aktif.`,
        )
      }
      return true
    }
    return false
  }

  function handlePortfolioMutation(target) {
    const pfToggleBtn = target.closest('[data-portfolio-toggle]')
    if (pfToggleBtn) {
      const item = state.portfolio.find(
        pf => pf.id === pfToggleBtn.getAttribute('data-portfolio-toggle'),
      )
      if (item) {
        item.visible = !item.visible
        render()
      }
      return true
    }

    const pfMoveBtn = target.closest('[data-portfolio-move]')
    if (pfMoveBtn) {
      const dir = pfMoveBtn.getAttribute('data-portfolio-move')
      const idx = state.portfolio.findIndex(
        pf => pf.id === pfMoveBtn.getAttribute('data-portfolio-id'),
      )
      const swapWith = dir === 'up' ? idx - 1 : idx + 1
      if (idx >= 0 && swapWith >= 0 && swapWith < state.portfolio.length) {
        const temp = state.portfolio[idx]
        state.portfolio[idx] = state.portfolio[swapWith]
        state.portfolio[swapWith] = temp
        render()
      }
      return true
    }
    return false
  }

  function handleDirectNavClick(target) {
    const openServiceBtn = target.closest('[data-open-service]')
    if (openServiceBtn) {
      const slug = openServiceBtn.getAttribute('data-open-service')
      if (slug) {
        state.selectedServiceSlug = slug
        state.directArtworkIndex = 0
        state.mode = 'direct-service'
        state.visitedPathNote = null
        render()
        window.scrollTo({ behavior: 'auto', top: 0 })
      }
      return true
    }

    if (target.closest('[data-back-to-profile]')) {
      state.mode = state.lastVisitorMode
      state.visitedPathNote = null
      render()
      window.scrollTo({ behavior: 'auto', top: 0 })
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

  function handleUiControlClick(target) {
    if (target.closest('[data-toggle-sidebar]')) {
      state.sidebarExpanded = !state.sidebarExpanded
      render()
      return true
    }
    if (target.closest('[data-open-drawer]')) {
      openDrawer()
      return true
    }
    if (target.closest('[data-close-drawer]') || target.id === 'drawer-backdrop') {
      closeDrawer()
      return true
    }
    const paneBtn = target.closest('button[data-mobile-pane]')
    if (paneBtn) {
      state.ownerAMobilePane = paneBtn.getAttribute('data-mobile-pane') || 'editor'
      render()
      return true
    }
    const ownerTabBtn = target.closest('[data-owner-tab]')
    if (ownerTabBtn) {
      state.ownerBTab = ownerTabBtn.getAttribute('data-owner-tab') || 'profile'
      render()
      return true
    }
    const visitorTabBtn = target.closest('[data-visitor-tab]')
    if (visitorTabBtn) {
      state.visitorATab = visitorTabBtn.getAttribute('data-visitor-tab') || 'services'
      render()
      return true
    }
    return false
  }

  function handleCompareBarClick(target) {
    const modeBtn = target.closest('[data-mode]')
    if (modeBtn) {
      const nextMode = modeBtn.getAttribute('data-mode')
      if (nextMode) handleModeSwitch(nextMode)
      return true
    }

    const visBtn = target.closest('[data-visibility-state]')
    if (visBtn) {
      clearToast()
      const preset = visBtn.getAttribute('data-visibility-state')
      if (preset) {
        applyVisibilityPreset(preset)
        render()
        announce(`Status visibilitas diubah ke ${visBtn.textContent.trim()}`)
      }
      return true
    }

    const simBtn = target.closest('[data-sim-link]')
    if (simBtn) {
      const kind = simBtn.getAttribute('data-sim-link')
      if (kind) handleSimLink(kind)
      return true
    }
    return false
  }

  document.addEventListener('click', event => {
    const target = event.target instanceof Element ? event.target : null
    if (!target) return
    if (target.closest('[data-prevent-nav]')) event.preventDefault()

    if (handleCompareBarClick(target)) return

    const slugDemoBtn = target.closest('[data-slug-demo]')
    if (slugDemoBtn) {
      applySlugChange(slugDemoBtn.getAttribute('data-slug-demo') || '')
      return
    }

    const actionBtn = target.closest('[data-action]')
    if (actionBtn) {
      handleActionButton(actionBtn.getAttribute('data-action') || '')
      return
    }

    const toggleSwitch = target.closest('[data-toggle]')
    if (toggleSwitch) {
      handleProfileToggle(toggleSwitch.getAttribute('data-toggle') || '')
      return
    }

    if (handleUiControlClick(target)) return
    if (handleServiceMutation(target)) return
    if (handlePortfolioMutation(target)) return
    handleDirectNavClick(target)
  })

  function handleSlugDraftInput(target) {
    state.profile.slugDraft = target.value
    const check = validateSlugCandidate(target.value)
    state.profile.slugError = check.ok ? '' : check.error
    const group = target.closest('.slug-input-group')
    if (group) group.classList.toggle('is-invalid', !check.ok)
    target.setAttribute('aria-invalid', check.ok ? 'false' : 'true')

    const existingError = document.getElementById('slug-error-msg')
    const existingHelp = document.getElementById('slug-help-msg')
    if (!check.ok) {
      const errMarkup = `<p id="slug-error-msg" class="field-error" role="alert">${ICONS.alertCircle}<span>${escapeHtml(check.error)}</span></p>`
      if (existingError) existingError.outerHTML = errMarkup
      else if (existingHelp) existingHelp.outerHTML = errMarkup
    } else if (existingError) {
      existingError.outerHTML =
        '<p id="slug-help-msg" class="field-help">Kalau kamu ganti alamat, tautan lama tetap mengarah ke profil dan layanan studiamu tanpa bisa diambil studio lain.</p>'
    }
  }

  function updatePreviewText(selector, text) {
    const node = document.querySelector(selector)
    if (node) node.textContent = text
  }

  function syncLiveLocationTimezonePreview() {
    const node = document.querySelector('.live-preview-pane .studio-location-tz')
    if (!node) return
    const formatted = formatLocationTimezone(state.profile)
    node.textContent = formatted
    node.hidden = !formatted
  }

  function handleOptionFieldEvent(event) {
    const target = event.target
    if (!(
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement
    )) {
      return
    }
    const field = target.getAttribute('data-field')
    if (!field) return

    if (field === 'slugDraft') {
      handleSlugDraftInput(target)
      return
    }
    if (field === 'displayName') {
      state.profile.displayName = target.value
      updatePreviewText(
        '.live-preview-pane .studio-name-row h1',
        target.value || 'Studio tanpa nama',
      )
    } else if (field === 'location') {
      state.profile.location = target.value
      syncLiveLocationTimezonePreview()
    } else if (field === 'publicTimezone') {
      state.profile.publicTimezone = target.value
      syncLiveLocationTimezonePreview()
    } else if (field === 'bio') {
      state.profile.bio = target.value
      updatePreviewText('.live-preview-pane .studio-bio', target.value)
    } else if (field === 'policySummary') {
      state.profile.policySummary = target.value
      updatePreviewText('.live-preview-pane .studio-policy-line', target.value)
    }
  }

  document.addEventListener('input', event => {
    if (event.target instanceof HTMLSelectElement) return
    handleOptionFieldEvent(event)
  })

  document.addEventListener('change', event => {
    if (!(event.target instanceof HTMLSelectElement)) return
    handleOptionFieldEvent(event)
  })

  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && state.drawerOpen) {
      closeDrawer()
      return
    }

    const tab = event.target instanceof Element ? event.target.closest('[role="tab"]') : null
    if (tab && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      const list = tab.closest('[role="tablist"]')
      if (!list) return
      const tabs = Array.from(list.querySelectorAll('[role="tab"]'))
      const idx = tabs.indexOf(tab)
      if (idx === -1) return
      const nextIdx =
        event.key === 'ArrowRight' ? (idx + 1) % tabs.length : (idx - 1 + tabs.length) % tabs.length
      event.preventDefault()
      const nextTab = tabs[nextIdx]
      if (nextTab instanceof HTMLElement) {
        nextTab.click()
        nextTab.focus()
      }
    }
  })

  // Allow URL query presets for reproducible verification captures
  const params = new URLSearchParams(window.location.search)
  const initialMode = params.get('mode')
  if (
    initialMode === 'owner-a' ||
    initialMode === 'owner-b' ||
    initialMode === 'visitor-a' ||
    initialMode === 'visitor-b' ||
    initialMode === 'direct-service'
  ) {
    state.mode = initialMode
    if (initialMode === 'visitor-a' || initialMode === 'visitor-b') {
      state.lastVisitorMode = initialMode
    }
  }

  const initialPreset = params.get('state')
  if (initialPreset) {
    applyVisibilityPreset(initialPreset)
  }

  if (typeof ResizeObserver !== 'undefined') {
    const bar = document.querySelector('.compare-bar')
    if (bar) {
      const ro = new ResizeObserver(() => syncCompareBarHeight())
      ro.observe(bar)
    }
  }

  render()
})()
