'use strict'

/**
 * M02.1 Design Reference Interactive Prototype Standalone zero-build reference aligned with:
 *
 * - Issue #99 & Parent M02 #72 (integrated acceptance 1 to 3)
 * - Beresin visual system (DESIGN.md, ../beresin-design) and #93 shared patterns (fb8800e)
 * - @base-ui/react headless primitives (Dialog, AlertDialog, Tabs, Menu, Switch, Field, Toast)
 *
 * All scenario selectors live strictly inside the collapsed Prototype Inspector Drawer (Alt+P).
 */

function initM02Prototype() {
  const DAYS_META = [
    { key: 'monday', label: 'Senin' },
    { key: 'tuesday', label: 'Selasa' },
    { key: 'wednesday', label: 'Rabu' },
    { key: 'thursday', label: 'Kamis' },
    { key: 'friday', label: 'Jumat' },
    { key: 'saturday', label: 'Sabtu' },
    { key: 'sunday', label: 'Minggu' },
  ]

  const ICON_PATHS = {
    alertCircle: '<circle cx="12" cy="12" r="9" /><path d="M12 8v4" /><path d="M12 16h.01" />',
    arrowLeft: '<path d="m12 19-7-7 7-7" /><path d="M19 12H5" />',
    arrowUpRight: '<path d="M7 17 17 7" /><path d="M7 7h10v10" />',
    check: '<path d="M20 6 9 17l-5-5" />',
    chevronDown: '<path d="m6 9 6 6 6-6" />',
    chevronRight: '<path d="m9 18 6-6-6-6" />',
    clock: '<circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" />',
    copy: '<rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />',
    lock: '<rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" />',
    menu: '<path d="M4 7h16" /><path d="M4 12h16" /><path d="M4 17h16" />',
    refresh: '<path d="M21 12a9 9 0 1 1-2.6-6.4L21 8" /><path d="M21 3v5h-5" />',
    sparkles: '<path d="m12 3-1.8 5.2L5 10l5.2 1.8L12 17l1.8-5.2L19 10l-5.2-1.8Z" />',
    x: '<path d="M18 6 6 18" /><path d="m6 6 12 12" />',
    briefcase:
      '<rect x="3" y="7" width="18" height="13" rx="2" /><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />',
    external:
      '<path d="M15 3h6v6" /><path d="M10 14 21 3" /><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />',
    eyeOff:
      '<path d="M10.6 10.6a2 2 0 0 0 2.8 2.8" /><path d="M9.4 5.2A10 10 0 0 1 12 5c5 0 9 4 10 7a11 11 0 0 1-2.5 3.8" /><path d="M6.6 6.6A11 11 0 0 0 2 12c1 3 5 7 10 7a9.7 9.7 0 0 0 3.7-.7" /><path d="m3 3 18 18" />',
    fileClock:
      '<path d="M14 2H7a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7Z" /><path d="M14 2v5h5" /><circle cx="12" cy="14" r="3" /><path d="M12 12.6V14l1 .8" />',
    messageQuestion:
      '<path d="M21 12a8 8 0 0 1-8 8H6l-3 2 1-5a8 8 0 1 1 17-5Z" /><path d="M9.8 9.5a2.3 2.3 0 0 1 4.4.8c0 1.5-2.2 2-2.2 3.2" /><path d="M12 16.5h.01" />',
  }

  const IDR_FORMATTER = new Intl.NumberFormat('id-ID')

  function formatRupiah(amount) {
    return `Rp${IDR_FORMATTER.format(Number(amount) || 0)}`
  }

  function escapeHtml(str) {
    return String(str)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;')
  }

  function getInitials(label, fallback = 'BR') {
    const words = String(label || '')
      .trim()
      .split(/\s+/)
      .filter(Boolean)
    if (words.length >= 2) {
      return `${words[0][0]}${words[1][0]}`.toUpperCase()
    }
    if (words.length === 1) {
      return words[0].slice(0, 2).toUpperCase()
    }
    return fallback
  }

  function iconSvg(name, size = 16) {
    return `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" width="${size}" height="${size}">${ICON_PATHS[name] || ''}</svg>`
  }

  function createDefaultWorkingHours() {
    return [
      { dayOfWeek: 'monday', enabled: true, endTime: '17:00', startTime: '09:00' },
      { dayOfWeek: 'tuesday', enabled: true, endTime: '17:00', startTime: '09:00' },
      { dayOfWeek: 'wednesday', enabled: true, endTime: '17:00', startTime: '09:00' },
      { dayOfWeek: 'thursday', enabled: true, endTime: '17:00', startTime: '09:00' },
      { dayOfWeek: 'friday', enabled: true, endTime: '17:00', startTime: '09:00' },
      { dayOfWeek: 'saturday', enabled: false, endTime: '14:00', startTime: '10:00' },
      { dayOfWeek: 'sunday', enabled: false, endTime: '14:00', startTime: '10:00' },
    ]
  }

  function summarizeWorkingHours(hours) {
    const active = hours.filter(item => item.enabled)
    if (active.length === 0) {
      return 'Belum ada hari kerja'
    }
    const labels = active.map(
      item => DAYS_META.find(d => d.key === item.dayOfWeek)?.label || item.dayOfWeek,
    )
    const sameTimes = active.every(
      item => item.startTime === active[0].startTime && item.endTime === active[0].endTime,
    )
    if (active.length === 5 && labels[0] === 'Senin' && labels[4] === 'Jumat' && sameTimes) {
      return `Senin sampai Jumat, ${active[0].startTime}–${active[0].endTime} WIB`
    }
    if (sameTimes) {
      return `${labels.join(', ')}, ${active[0].startTime}–${active[0].endTime} WIB`
    }
    return `${active.length} hari aktif (${labels.join(', ')})`
  }

  function createRakaAccount() {
    return {
      id: 'raka',
      name: 'Raka Mahendra',
      clientCommissions: [],
      email: 'raka@mahendra.id',
      initials: 'RM',
      workspace: null,
      setupDraft: {
        capacitySoftLimit: 2,
        capacityWarningsEnabled: true,
        completed: false,
        currency: 'IDR',
        designerSlug: 'raka-mahendra',
        intakeOpen: false,
        servicePublished: false,
        serviceRecordCount: 0,
        studioName: 'Studio Raka',
        timeZone: 'Asia/Jakarta',
        workingHours: createDefaultWorkingHours(),
        workspaceCreated: false,
        workspaceRecordCount: 0,
        firstService: {
          basePrice: 950000,
          commercialUsageFee: 350000,
          estimatedTurnaroundDays: 5,
          includedRevisions: 2,
          slug: 'kemasan-keramik-lokal',
          title: 'Kemasan Keramik Lokal · Dieline Cetak',
          description:
            'Desain struktur kemasan dan file dieline (.ai / PDF) siap potong untuk produk keramik atau kriya rumahan, lengkap dengan panduan lipat dan warna.',
          terms:
            'File dieline siap potong (.ai dan PDF) serta panduan lipat dikirim setelah persetujuan akhir. Hak pakai komersial mengikuti rincian di Proposal.',
        },
        savedSteps: {
          capacity: false,
          firstService: false,
          workingHours: false,
        },
      },
    }
  }

  function createDamarInboxItems() {
    return [
      {
        actionLabel: 'Tinjau Brief & susun draf',
        bucket: 'actionable',
        clientName: 'Larasati Putri',
        destinationNote: 'Buka detail Brief untuk susun draf manual atau coba ulang',
        kind: 'failed_analysis',
        manualDraftStarted: false,
        retried: false,
        serviceTitle: 'Poster Konser A3 · 300 DPI',
        slug: 'poster-konser-larasati',
        statusIcon: 'alertCircle',
        statusLabel: 'Analisis gagal',
        statusTone: 'danger',
        submittedAt: '29 Des, 09:40 WIB',
        brief: {
          attachments: ['moodboard.pdf (4,2 MB)', 'sketsa-awal.png (1,8 MB)'],
          preferredDeadline: '8 Jan',
          description:
            'Poster konser akustik ruang kecil untuk 18 Januari di Bandung. Butuh versi cetak A3 dan versi vertikal 1080x1920.',
        },
        failureSummary:
          'File referensi tidak dapat dipindai metadata-nya setelah percobaan ulang otomatis. Brief asli tidak berubah dan kamu bisa langsung menyusun draf Proposal secara manual.',
        reason:
          'Pemeriksaan otomatis berhenti karena lampiran referensi gagal terbaca. Brief dan 2 file klien tetap aman tersimpan.',
      },
      {
        actionLabel: 'Buka draf Proposal',
        bucket: 'actionable',
        clientName: 'Hendro Kusuma',
        destinationNote: 'Buka draf rekomendasi untuk ditinjau sebelum dikirim',
        kind: 'suggested_followup',
        serviceTitle: 'Kemasan Cokelat Artisan · Dieline Cetak',
        slug: 'kemasan-cokelat-hendro',
        statusIcon: 'sparkles',
        statusLabel: 'Draf siap ditinjau',
        statusTone: 'success',
        submittedAt: '28 Des, 16:20 WIB',
        brief: {
          attachments: ['aset-brand.zip (6,1 MB)'],
          preferredDeadline: '7 Jan',
          description:
            'Kotak lipat kemasan cokelat batang 80 gram ukuran 16x8x2 cm, cetak 2 warna di karton kraft 350 gsm.',
        },
        draft: {
          addOnFee: 200000,
          addOnLabel: 'Adaptasi dieline cetak potong',
          amount: 1850000,
          basePrice: 1200000,
          commercialFee: 450000,
          deliveryDate: '6 Jan',
          overlapCount: 1,
          revisions: 2,
          startDate: '2 Jan',
          usageRights: 'Komersial',
        },
        reason:
          'Saran tindak lanjut: cek rincian biaya komersial dan rentang tanggal 2–6 Jan (Rp1.850.000) lalu kirim Proposal.',
      },
      {
        actionLabel: 'Lihat pertanyaan klarifikasi',
        bucket: 'waiting',
        bypassed: false,
        clientName: 'Mita Anggraini',
        destinationNote: 'Pantau pertanyaan terkirim atau lewati klarifikasi',
        kind: 'waiting_clarification',
        serviceTitle: 'Panduan Warna Label Sabun · PDF',
        slug: 'label-sabun-mita',
        statusIcon: 'messageQuestion',
        statusLabel: 'Menunggu klarifikasi',
        statusTone: 'warning',
        submittedAt: '28 Des, 11:05 WIB',
        brief: {
          attachments: ['revisi-palet.fig (2,4 MB)'],
          preferredDeadline: '12 Jan',
          description:
            'Panduan warna dan tata letak label untuk empat varian sabun batang rumahan.',
        },
        clarification: {
          sentAt: '28 Des, 11:10 WIB',
          questions: [
            'Apakah keempat varian memakai satu ukuran label yang sama atau ada ukuran botol cair terpisah?',
            'Apakah panduan warna juga dibutuhkan dalam profil CMYK untuk cetak stiker vinyl?',
          ],
        },
        reason:
          '2 pertanyaan soal cakupan cetak dan ukuran kemasan dikirim 28 Des, 11:10 WIB. Menunggu jawaban klien.',
      },
      {
        actionLabel: 'Pantau Proposal & slot',
        bucket: 'waiting',
        clientName: 'Bagus Pratama',
        destinationNote: 'Lihat rincian Proposal v1 dan status Hold kapasitas',
        kind: 'waiting_proposal',
        serviceTitle: 'Sampul Buku Esai · Cetak Offset',
        slug: 'sampul-buku-bagus',
        statusIcon: 'fileClock',
        statusLabel: 'Menunggu keputusan Proposal',
        statusTone: 'info',
        submittedAt: '27 Des, 14:15 WIB',
        brief: {
          attachments: ['naskah-sinopsis.pdf (840 KB)'],
          preferredDeadline: '10 Jan',
          description:
            'Sampul buku kumpulan esai arsitektur ukuran 14x20 cm dengan laminasi doff dan emboss judul.',
        },
        proposalVersion: {
          amount: 1400000,
          deliveryDate: '9 Jan',
          expiresAt: '30 Des, 15:00 WIB',
          holdStatus: 'Hold aktif',
          revisions: 2,
          sentAt: '27 Des, 15:00 WIB',
          startDate: '5 Jan',
          version: 1,
        },
        reason:
          'Proposal v1 (Rp1.400.000) aktif bersama Hold slot 5–9 Jan. Berlaku hingga 30 Des, 15:00 WIB.',
      },
    ]
  }

  function createDamarAccount() {
    return {
      id: 'damar',
      name: 'Damar Wijaya',
      email: 'damar@aksararupa.id',
      initials: 'DW',
      setupDraft: null,
      clientCommissions: [
        {
          budgetText: 'Estimasi mulai Rp650.000',
          designerName: 'Nala Prameswari',
          designerSlug: 'studio-nala',
          privatePath: '/commissions/chibi-3-pose',
          serviceTitle: 'Ilustrasi Chibi 3 Pose · PNG 2048px',
          slug: 'chibi-3-pose',
          status: 'waiting_clarification',
          statusLabel: 'Menunggu jawaban klarifikasi',
          studioName: 'Studio Nala',
          summaryMeta: '2 pertanyaan klarifikasi dari Desainer',
          updatedAt: '29 Des, 10:15 WIB',
          briefSummary:
            'Tiga pose karakter maskot toko buku untuk stiker kemasan dan sampul buletin bulanan.',
          questions: [
            'Apakah ketiga pose memakai palet warna pastel yang sama seperti moodboard.pdf?',
            'Apakah file akhir perlu latar belakang transparan untuk cetak stiker die-cut?',
          ],
        },
        {
          budgetText: 'Rp1.250.000',
          designerName: 'Tika Suryani',
          designerSlug: 'loka-cetak',
          privatePath: '/commissions/sampul-zine-indie',
          serviceTitle: 'Sampul Zine Musik Indie · PDF cetak',
          slug: 'sampul-zine-indie',
          status: 'proposal_active',
          statusLabel: 'Proposal aktif',
          studioName: 'Loka Cetak',
          summaryMeta: 'Rp1.250.000 · Berlaku hingga 1 Jan, 14:00 WIB',
          updatedAt: '28 Des, 18:40 WIB',
          briefSummary:
            'Sampul depan, belakang, dan punggung zine ukuran A5 cetak risograf dua warna untuk rilis Januari.',
          proposal: {
            amount: 1250000,
            deliveryDate: '9 Jan',
            revisions: 2,
            startDate: '3 Jan',
            usageRights: 'Komersial terbatas (cetakan pertama 300 eksemplar)',
            validUntil: '1 Jan, 14:00 WIB',
            version: 1,
          },
        },
      ],
      workspace: {
        id: 'ws-aksara-rupa',
        capacitySoftLimit: 2,
        capacityWarningsEnabled: true,
        currency: 'IDR',
        designerSlug: 'aksara-rupa',
        inboxItems: createDamarInboxItems(),
        intakeOpen: false,
        studioName: 'Aksara Rupa',
        timeZone: 'Asia/Jakarta',
        workingHours: createDefaultWorkingHours(),
        activeProjects: [
          {
            clientName: 'Nadia Kusnadi',
            statusLabel: 'Sedang dikerjakan',
            title: 'Identitas Visual Festival Film Pelajar',
            window: '29 Des – 4 Jan',
          },
        ],
        services: [
          {
            id: 'svc-poster-konser',
            basePrice: 1200000,
            commercialUsageFee: 450000,
            estimatedTurnaroundDays: 5,
            includedRevisions: 2,
            intakeOpen: false,
            published: false,
            slug: 'poster-konser-a3',
            title: 'Poster Konser A3 · 300 DPI',
            description:
              'Poster pertunjukan musik atau teater siap cetak ukuran A3 300 DPI dan versi adaptasi rasio cerita untuk promosi kanal digital.',
            terms:
              'File cetak CMYK 300 DPI dan versi adaptasi 9:16 dikirim setelah Proposal disetujui. File sumber dan hak pakai komersial mengikuti kesepakatan Proposal.',
          },
        ],
      },
    }
  }

  function buildInitialState() {
    return {
      activeAccountId: 'damar',
      bypassTargetId: null,
      formErrors: {},
      inboxTab: 'actionable',
      setupStep: 1,
      accounts: {
        damar: createDamarAccount(),
        raka: createRakaAccount(),
      },
      route: {
        name: 'workspace-inbox',
        param: null,
      },
      unrelatedCommission: {
        ownerName: 'Bima Hartono',
        serviceTitle: 'Paket Stiker Ekspresi 12 Pose',
        slug: 'stiker-bima-privat',
        studioName: 'Loka Cetak',
      },
    }
  }

  let state = buildInitialState()
  let openMenuEl = null
  let activeModal = null
  let lastTriggerEl = null
  let toastSeq = 0

  const appShell = document.getElementById('app-shell')
  const siteHeader = document.getElementById('site-header')
  const mainContent = document.getElementById('main-content')
  const liveStatus = document.getElementById('live-status')
  const liveAlert = document.getElementById('live-alert')
  const toastViewport = document.getElementById('toast-viewport')
  const inspectorTriggerBtn = document.getElementById('inspector-trigger-btn')

  function getAccount() {
    return state.accounts[state.activeAccountId]
  }

  function hasWorkspace(account) {
    return Boolean(account.workspace)
  }

  function hasUnfinishedSetup(account) {
    return Boolean(
      !account.workspace &&
      account.setupDraft &&
      account.setupDraft.workspaceCreated &&
      !account.setupDraft.completed,
    )
  }

  function isDesignerRoute(routeName) {
    return [
      'workspace-inbox',
      'workspace-commission',
      'workspace-services',
      'workspace-settings',
      'workspace-projects',
      'workspace-setup',
    ].includes(routeName)
  }

  function announce(message, urgent = false) {
    const region = urgent ? liveAlert : liveStatus
    region.textContent = ''
    window.setTimeout(() => {
      region.textContent = message
    }, 30)
  }

  function clearToasts() {
    toastViewport.innerHTML = ''
  }

  function showToast(title, desc = '', variant = 'default') {
    toastSeq += 1
    if (variant !== 'danger') {
      toastViewport.querySelectorAll('.toast-item:not([data-variant="danger"])').forEach(node => {
        node.remove()
      })
    }
    const el = document.createElement('div')
    el.className = 'toast-item'
    el.dataset.variant = variant
    el.id = `toast-${toastSeq}`
    el.innerHTML = `
      <div class="toast-body">
        <div class="toast-title">${escapeHtml(title)}</div>
        ${desc ? `<div class="toast-desc">${escapeHtml(desc)}</div>` : ''}
      </div>
      <button type="button" class="toast-dismiss" aria-label="Tutup notifikasi">
        ${iconSvg('x', 15)}
      </button>
    `
    el.querySelector('.toast-dismiss').addEventListener('click', () => {
      el.remove()
    })
    toastViewport.appendChild(el)
    announce(desc ? `${title}. ${desc}` : title, variant === 'danger')
    if (variant !== 'danger') {
      window.setTimeout(() => {
        if (el.isConnected) {
          el.remove()
        }
      }, 4800)
    }
  }

  function closeContextMenu(restoreFocus = false) {
    if (!openMenuEl) {
      return
    }
    const { popup, trigger } = openMenuEl
    popup.hidden = true
    trigger.setAttribute('aria-expanded', 'false')
    openMenuEl = null
    if (restoreFocus) {
      trigger.focus()
    }
  }

  function openContextMenu(trigger, popup) {
    if (openMenuEl && openMenuEl.popup === popup) {
      closeContextMenu(true)
      return
    }
    closeContextMenu(false)
    popup.hidden = false
    trigger.setAttribute('aria-expanded', 'true')
    openMenuEl = { popup, trigger }
    const firstItem = popup.querySelector('[role="menuitemradio"], [role="menuitem"]')
    if (firstItem) {
      firstItem.focus()
    }
  }

  function getFocusable(container) {
    return Array.from(
      container.querySelectorAll(
        'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
      ),
    ).filter(el => el.offsetParent !== null)
  }

  function closeModal(restoreFocus = true) {
    if (!activeModal) {
      return
    }
    const { backdrop, trigger } = activeModal
    backdrop.hidden = true
    appShell.inert = false
    if (backdrop.id === 'inspector-drawer-backdrop') {
      inspectorTriggerBtn.setAttribute('aria-expanded', 'false')
    }
    const targetTrigger = trigger || lastTriggerEl
    activeModal = null
    lastTriggerEl = null
    if (restoreFocus && targetTrigger && targetTrigger.isConnected) {
      targetTrigger.focus()
    }
  }

  function openModal(backdropId, dialogId, triggerEl, initialFocusSelector) {
    closeContextMenu(false)
    if (activeModal) {
      closeModal(false)
    }
    const backdrop = document.getElementById(backdropId)
    const dialog = document.getElementById(dialogId)
    if (!backdrop || !dialog) {
      return
    }
    lastTriggerEl = triggerEl || document.activeElement
    backdrop.hidden = false
    appShell.inert = true
    activeModal = { backdrop, dialog, trigger: lastTriggerEl }
    if (backdropId === 'inspector-drawer-backdrop') {
      inspectorTriggerBtn.setAttribute('aria-expanded', 'true')
    }
    const initialTarget = initialFocusSelector
      ? dialog.querySelector(initialFocusSelector)
      : dialog.querySelector('button, [href], input')
    if (initialTarget) {
      initialTarget.focus()
    } else {
      dialog.focus()
    }
  }

  function navigate(name, param = null, options = {}) {
    closeContextMenu(false)
    if (activeModal && !options.keepModal) {
      closeModal(false)
    }
    state.route = { name, param }
    state.formErrors = {}
    renderAll()
    if (!options.skipScroll) {
      window.scrollTo({ behavior: 'auto', top: 0 })
    }
    if (!options.skipHeadingFocus) {
      const heading = document.getElementById('view-heading')
      if (heading) {
        heading.focus({ preventScroll: true })
      }
    }
  }

  function getRouteTitle() {
    const account = getAccount()
    const studio = account.workspace ? account.workspace.studioName : 'Ruang Kerja'
    const map = {
      'access-denied': 'Akses Ditolak · Beresin',
      'client-commission': 'Detail Komisi Privat · Beresin',
      'client-dashboard': 'Dashboard Klien · Beresin',
      'public-service': 'Pratinjau Halaman Layanan Publik · Beresin',
      'workspace-commission': 'Detail Permintaan · Beresin',
      'workspace-inbox': `Inbox · ${studio} · Beresin`,
      'workspace-projects': 'Proyek Aktif · Beresin',
      'workspace-services': 'Layanan · Beresin',
      'workspace-settings': 'Pengaturan Ruang Kerja · Beresin',
      'workspace-setup': 'Siapkan Ruang Kerja Desainer · Beresin',
    }
    return map[state.route.name] || 'Beresin'
  }

  function getActiveActionableCount(account) {
    if (!account.workspace) {
      return 0
    }
    return account.workspace.inboxItems.filter(item => item.bucket === 'actionable').length
  }

  function getSavedStepsCount(draft) {
    if (!draft) {
      return 0
    }
    return Object.values(draft.savedSteps).filter(Boolean).length
  }

  function buildDesktopNavHtml(account, inDesignerContext) {
    if (inDesignerContext && hasWorkspace(account)) {
      const route = state.route.name
      const count = getActiveActionableCount(account)
      const isInbox = route === 'workspace-inbox' || route === 'workspace-commission'
      const isSettings = route === 'workspace-settings' || route === 'workspace-setup'
      return `
        <nav class="topbar-nav-desktop" aria-label="Navigasi Ruang Kerja Desainer">
          <button type="button" class="nav-item-btn" data-nav="workspace-inbox" ${isInbox ? 'aria-current="page"' : ''}>
            <span>Inbox</span>
            ${count > 0 ? `<span class="nav-count" aria-label="${count} perlu tindakan">${count}</span>` : ''}
          </button>
          <button type="button" class="nav-item-btn" data-nav="workspace-projects" ${route === 'workspace-projects' ? 'aria-current="page"' : ''}>
            <span>Proyek</span>
          </button>
          <button type="button" class="nav-item-btn" data-nav="workspace-services" ${route === 'workspace-services' ? 'aria-current="page"' : ''}>
            <span>Layanan</span>
          </button>
          <button type="button" class="nav-item-btn" data-nav="workspace-settings" ${isSettings ? 'aria-current="page"' : ''}>
            <span>Pengaturan</span>
          </button>
        </nav>
      `
    }

    if (inDesignerContext) {
      return ''
    }

    const isClient =
      state.route.name === 'client-dashboard' || state.route.name === 'client-commission'
    return `
      <nav class="topbar-nav-desktop" aria-label="Navigasi Klien">
        <button type="button" class="nav-item-btn" data-nav="client-dashboard" ${isClient ? 'aria-current="page"' : ''}>
          <span>Komisi saya</span>
        </button>
      </nav>
    `
  }

  function buildContextMenuHtml(account, inDesignerContext) {
    const ownsWorkspace = hasWorkspace(account)
    const unfinished = hasUnfinishedSetup(account)
    const designerOption = ownsWorkspace
      ? `
        <button
          type="button"
          class="menu-item"
          role="menuitemradio"
          aria-checked="${inDesignerContext ? 'true' : 'false'}"
          data-switch-context="designer"
        >
          <span class="menu-item-text">
            <span class="menu-item-title">Ruang Kerja · ${escapeHtml(account.workspace.studioName)}</span>
            <span class="menu-item-desc">Inbox permintaan, Layanan, dan Pengaturan</span>
          </span>
          ${inDesignerContext ? iconSvg('check', 16) : ''}
        </button>
      `
      : `
        <div class="menu-divider" role="separator"></div>
        <button type="button" class="menu-item" role="menuitem" data-switch-context="setup">
          <span class="menu-item-text">
            <span class="menu-item-title">${unfinished ? 'Lanjutkan penyiapan Ruang Kerja' : 'Siapkan Ruang Kerja Desainer'}</span>
            <span class="menu-item-desc">${unfinished ? `${getSavedStepsCount(account.setupDraft)} dari 3 langkah sudah tersimpan` : 'Atur jam kerja, kapasitas, dan draf layanan pertama'}</span>
          </span>
          ${iconSvg('chevronRight', 16)}
        </button>
      `

    return `
      <div class="menu-section-label">Pindah konteks tanpa masuk ulang</div>
      <button
        type="button"
        class="menu-item"
        role="menuitemradio"
        aria-checked="${inDesignerContext ? 'false' : 'true'}"
        data-switch-context="client"
      >
        <span class="menu-item-text">
          <span class="menu-item-title">Dashboard Klien</span>
          <span class="menu-item-desc">Pantau Komisi milikmu lintas Desainer</span>
        </span>
        ${inDesignerContext ? '' : iconSvg('check', 16)}
      </button>
      ${designerOption}
    `
  }

  function renderPublicHeader(account) {
    const backLabel = hasWorkspace(account)
      ? 'Kembali ke Ruang Kerja'
      : 'Kembali ke Dashboard Klien'
    siteHeader.innerHTML = `
      <div class="topbar-inner">
        <div class="topbar-left">
          <a href="#public-top" class="brand-link" data-action="brand-home">
            <img class="brand-mark" src="./assets/beresin-mark.svg" alt="" width="24" height="22" />
            <span class="brand-wordmark">beresin</span>
          </a>
          <span class="topbar-divider" aria-hidden="true"></span>
          <span class="text-sm muted">Halaman layanan publik</span>
        </div>
        <div class="topbar-right">
          <button type="button" class="btn btn-outline btn-sm" data-action="leave-public">
            ${iconSvg('arrowLeft', 15)}
            <span>${escapeHtml(backLabel)}</span>
          </button>
        </div>
      </div>
    `
  }

  function renderHeader() {
    const account = getAccount()
    const isPublic = state.route.name === 'public-service'
    document.body.dataset.surface = isPublic ? 'public' : 'work'

    if (isPublic) {
      renderPublicHeader(account)
      return
    }

    const inDesignerContext = isDesignerRoute(state.route.name)
    const ownsWorkspace = hasWorkspace(account)
    const draftStudioName = account.setupDraft ? account.setupDraft.studioName : ''
    const contextLabel = !inDesignerContext
      ? 'Dashboard Klien'
      : ownsWorkspace
        ? account.workspace.studioName
        : 'Penyiapan Ruang Kerja'
    const contextMonogram = !inDesignerContext
      ? 'KL'
      : ownsWorkspace
        ? getInitials(account.workspace.studioName, 'RK')
        : getInitials(draftStudioName || 'Studio', 'SR')

    siteHeader.innerHTML = `
      <div class="topbar-inner">
        <div class="topbar-left">
          <a href="#top" class="brand-link" data-action="brand-home">
            <img class="brand-mark" src="./assets/beresin-mark.svg" alt="" width="24" height="22" />
            <span class="brand-wordmark">beresin</span>
          </a>
          <span class="topbar-divider" aria-hidden="true"></span>
          <div class="menu-wrap">
            <button
              type="button"
              id="context-menu-trigger"
              class="context-trigger"
              data-context="${inDesignerContext ? 'designer' : 'client'}"
              aria-haspopup="menu"
              aria-expanded="false"
              aria-controls="context-menu-popup"
            >
              <span class="context-monogram" aria-hidden="true">${escapeHtml(contextMonogram)}</span>
              <span class="context-trigger-label">${escapeHtml(contextLabel)}</span>
              ${iconSvg('chevronDown', 15)}
            </button>
            <div
              id="context-menu-popup"
              class="menu-popup"
              role="menu"
              aria-labelledby="context-menu-trigger"
              hidden
            >
              ${buildContextMenuHtml(account, inDesignerContext)}
            </div>
          </div>
          ${buildDesktopNavHtml(account, inDesignerContext)}
        </div>
        <div class="topbar-right">
          <div class="account-pill" title="${escapeHtml(account.email)}">
            <span class="account-initials" aria-hidden="true">${escapeHtml(account.initials)}</span>
            <span>${escapeHtml(account.name)}</span>
          </div>
          <button
            type="button"
            id="mobile-menu-trigger"
            class="mobile-menu-trigger"
            aria-haspopup="dialog"
            aria-expanded="false"
            aria-controls="mobile-nav-dialog"
            aria-label="Buka menu navigasi"
          >
            ${iconSvg('menu', 18)}
            <span>Menu</span>
          </button>
        </div>
      </div>
    `
  }

  function buildMobileMenuLinks(account, inDesignerContext) {
    if (inDesignerContext && hasWorkspace(account)) {
      const route = state.route.name
      const count = getActiveActionableCount(account)
      const isInbox = route === 'workspace-inbox' || route === 'workspace-commission'
      return `
        <button type="button" class="mobile-nav-item" data-nav="workspace-inbox" ${isInbox ? 'aria-current="page"' : ''}>
          <span>Inbox</span>
          ${count > 0 ? `<span class="nav-count">${count}</span>` : ''}
        </button>
        <button type="button" class="mobile-nav-item" data-nav="workspace-projects" ${route === 'workspace-projects' ? 'aria-current="page"' : ''}>
          <span>Proyek</span>
        </button>
        <button type="button" class="mobile-nav-item" data-nav="workspace-services" ${route === 'workspace-services' ? 'aria-current="page"' : ''}>
          <span>Layanan</span>
        </button>
        <button type="button" class="mobile-nav-item" data-nav="workspace-settings" ${route === 'workspace-settings' ? 'aria-current="page"' : ''}>
          <span>Pengaturan</span>
        </button>
        <button type="button" class="mobile-nav-item" data-nav="public-service">
          <span>Pratinjau halaman publik</span>
          ${iconSvg('external', 15)}
        </button>
      `
    }

    if (inDesignerContext) {
      return `
        <button type="button" class="mobile-nav-item" data-nav="workspace-setup" aria-current="page">
          <span>Penyiapan Ruang Kerja</span>
        </button>
      `
    }

    return `
      <button type="button" class="mobile-nav-item" data-nav="client-dashboard" ${state.route.name === 'client-dashboard' ? 'aria-current="page"' : ''}>
        <span>Komisi saya</span>
      </button>
      <button type="button" class="mobile-nav-item" data-nav="public-service">
        <span>Lihat contoh halaman layanan publik</span>
        ${iconSvg('external', 15)}
      </button>
    `
  }

  function renderMobileNavContent() {
    const account = getAccount()
    const ownsWorkspace = hasWorkspace(account)
    const unfinished = hasUnfinishedSetup(account)
    const inDesignerContext = isDesignerRoute(state.route.name)

    document.getElementById('mobile-nav-subtitle').textContent =
      `${account.name} · ${account.email}`

    const designerSwitchHtml = ownsWorkspace
      ? `
        <button type="button" class="mobile-nav-item" data-switch-context="designer" ${inDesignerContext ? 'aria-current="page"' : ''}>
          <span>Ruang Kerja · ${escapeHtml(account.workspace.studioName)}</span>
          ${inDesignerContext ? iconSvg('check', 16) : ''}
        </button>
      `
      : `
        <button type="button" class="mobile-nav-item" data-switch-context="setup" ${state.route.name === 'workspace-setup' ? 'aria-current="page"' : ''}>
          <span>${unfinished ? 'Lanjutkan penyiapan Ruang Kerja' : 'Siapkan Ruang Kerja Desainer'}</span>
          ${iconSvg('chevronRight', 16)}
        </button>
      `

    document.getElementById('mobile-nav-body').innerHTML = `
      <div class="stack-md">
        <div class="stack-xs">
          <div class="inspector-group-title">Konteks aktif</div>
          <div class="mobile-nav-list">
            <button type="button" class="mobile-nav-item" data-switch-context="client" ${inDesignerContext ? '' : 'aria-current="page"'}>
              <span>Dashboard Klien</span>
              ${inDesignerContext ? '' : iconSvg('check', 16)}
            </button>
            ${designerSwitchHtml}
          </div>
        </div>
        <hr class="divider-line" />
        <div class="stack-xs">
          <div class="inspector-group-title">${inDesignerContext ? 'Menu Ruang Kerja' : 'Menu Klien'}</div>
          <div class="mobile-nav-list">
            ${buildMobileMenuLinks(account, inDesignerContext)}
          </div>
        </div>
      </div>
    `
  }

  function renderClientDashboard() {
    const account = getAccount()
    const commissions = account.clientCommissions
    const ownsWorkspace = hasWorkspace(account)
    const unfinished = hasUnfinishedSetup(account)

    let resumeBannerHtml = ''
    if (unfinished) {
      const doneCount = getSavedStepsCount(account.setupDraft)
      resumeBannerHtml = `
        <section class="notice-strip" data-tone="accent" aria-label="Penyiapan Ruang Kerja tersimpan">
          <div class="notice-copy">
            <div class="notice-title">Penyiapan Ruang Kerja tersimpan (${doneCount} dari 3 langkah selesai)</div>
            <div class="notice-desc">
              Data jam kerja dan pengaturan yang sudah kamu isi aman tersimpan. Lanjutkan kapan saja tanpa membuat duplikat.
            </div>
          </div>
          <button type="button" class="btn btn-primary btn-sm" data-action="resume-setup">
            Lanjutkan penyiapan
          </button>
        </section>
      `
    }

    let listHtml = ''
    if (commissions.length === 0) {
      listHtml = `
        <section class="surface-empty" aria-labelledby="empty-commissions-title">
          <div class="empty-icon-box">${iconSvg('briefcase', 20)}</div>
          <div class="stack-xs">
            <h2 id="empty-commissions-title">Belum ada Komisi aktif</h2>
            <p class="muted text-sm" style="max-width: 56ch;">
              Komisi yang kamu ajukan lewat halaman layanan Desainer akan otomatis muncul di sini lengkap dengan status klarifikasi, Proposal, dan tautan privatnya.
            </p>
          </div>
          <div class="row-wrap">
            <button type="button" class="btn btn-primary" data-nav="public-service">
              Lihat contoh halaman layanan publik
            </button>
          </div>
        </section>
      `
    } else {
      const rows = commissions
        .map(item => {
          const tone = item.status === 'waiting_clarification' ? 'warning' : 'info'
          const icon = item.status === 'waiting_clarification' ? 'messageQuestion' : 'fileClock'
          return `
            <article class="list-row">
              <div class="list-row-main">
                <div class="list-row-top">
                  <h2 class="list-row-title">${escapeHtml(item.serviceTitle)}</h2>
                  <span class="chip" data-tone="${tone}">
                    ${iconSvg(icon, 13)}
                    <span>${escapeHtml(item.statusLabel)}</span>
                  </span>
                </div>
                <div class="list-row-meta">
                  <span>${escapeHtml(item.designerName)} · ${escapeHtml(item.studioName)}</span>
                  <span class="meta-sep" aria-hidden="true">·</span>
                  <span class="tabular-nums">${escapeHtml(item.summaryMeta)}</span>
                </div>
                <div class="list-row-meta text-xs">
                  <span class="tabular-nums">Diperbarui ${escapeHtml(item.updatedAt)}</span>
                  <span class="meta-sep" aria-hidden="true">·</span>
                  <span>Tautan privat khusus pemilik Akun</span>
                </div>
              </div>
              <div class="list-row-action">
                <button
                  type="button"
                  class="btn btn-outline btn-sm"
                  data-open-client-commission="${escapeHtml(item.slug)}"
                >
                  <span>Buka tautan privat</span>
                  ${iconSvg('arrowUpRight', 15)}
                </button>
              </div>
            </article>
          `
        })
        .join('')

      listHtml = `
        <section class="surface-list" aria-label="Daftar Komisi milikmu">
          <div class="list-section-header">
            <span>Komisi lintas Desainer</span>
            <span class="tabular-nums">${commissions.length} aktif</span>
          </div>
          ${rows}
        </section>
      `
    }

    const secondaryStripHtml = ownsWorkspace
      ? `
        <section class="notice-strip" aria-label="Akses cepat Ruang Kerja Desainer">
          <div class="notice-copy">
            <div class="notice-title">Ruang Kerja Desainer · ${escapeHtml(account.workspace.studioName)}</div>
            <div class="notice-desc">
              Permintaan klien untuk studionya dipisahkan di Ruang Kerja agar tidak tercampur dengan Komisi milikmu sebagai klien.
            </div>
          </div>
          <button type="button" class="btn btn-outline btn-sm" data-switch-context="designer">
            Buka Ruang Kerja Desainer
          </button>
        </section>
      `
      : unfinished
        ? ''
        : `
          <section class="notice-strip" aria-label="Mulai sebagai Desainer">
            <div class="notice-copy">
              <div class="notice-title">Bekerja juga sebagai Desainer?</div>
              <div class="notice-desc">
                Kamu bisa menyiapkan satu Ruang Kerja pribadi kapan saja untuk mengatur jam kerja, batas kapasitas, dan draf layanan pertamamu.
              </div>
            </div>
            <button type="button" class="btn btn-outline" data-action="start-setup">
              Siapkan Ruang Kerja Desainer
            </button>
          </section>
        `

    mainContent.innerHTML = `
      <div class="wrap-narrow stack-md">
        <div class="page-header">
          <div class="page-header-copy">
            <h1 id="view-heading" tabindex="-1">Dashboard Klien</h1>
            <p class="page-subtitle">
              Pantau semua Komisi milikmu lintas Desainer di satu tempat tanpa tercampur pekerjaan lain.
            </p>
          </div>
        </div>
        ${resumeBannerHtml}
        ${listHtml}
        ${secondaryStripHtml}
      </div>
    `
  }

  function renderClientCommissionDetail(slug) {
    const account = getAccount()
    const item = account.clientCommissions.find(c => c.slug === slug)
    if (!item) {
      renderAccessDenied()
      return
    }

    const tone = item.status === 'waiting_clarification' ? 'warning' : 'info'
    const icon = item.status === 'waiting_clarification' ? 'messageQuestion' : 'fileClock'

    const detailBodyHtml =
      item.status === 'waiting_clarification'
        ? `
          <div class="surface-panel stack-sm">
            <h2>Pertanyaan klarifikasi dari ${escapeHtml(item.studioName)}</h2>
            <p class="muted text-sm">
              Desainer memerlukan detail berikut sebelum menyusun Proposal resmi.
            </p>
            <ol class="stack-xs" style="margin: 0; padding-inline-start: 20px;">
              ${item.questions.map(q => `<li class="text-sm">${escapeHtml(q)}</li>`).join('')}
            </ol>
            <div class="notice-strip" data-tone="warning">
              <div class="notice-copy">
                <div class="notice-title">Klarifikasi tidak mengikat harga atau tanggal</div>
                <div class="notice-desc">
                  Jawabanmu akan membantu Desainer menyiapkan rincian biaya dan jadwal yang akurat.
                </div>
              </div>
            </div>
          </div>
        `
        : `
          <div class="surface-panel stack-sm">
            <div class="row-between">
              <h2>Proposal versi ${item.proposal.version}</h2>
              <span class="chip" data-tone="info">
                ${iconSvg('clock', 13)}
                <span class="tabular-nums">Berlaku hingga ${escapeHtml(item.proposal.validUntil)}</span>
              </span>
            </div>
            <div class="kv-list">
              <div class="kv-row">
                <span class="kv-key">Total biaya</span>
                <span class="kv-val tabular-nums">${formatRupiah(item.proposal.amount)}</span>
              </div>
              <div class="kv-row">
                <span class="kv-key">Rentang jadwal</span>
                <span class="kv-val tabular-nums">${escapeHtml(item.proposal.startDate)} – ${escapeHtml(item.proposal.deliveryDate)}</span>
              </div>
              <div class="kv-row">
                <span class="kv-key">Revisi termasuk</span>
                <span class="kv-val tabular-nums">${item.proposal.revisions} kali</span>
              </div>
              <div class="kv-row">
                <span class="kv-key">Hak pakai</span>
                <span class="kv-val">${escapeHtml(item.proposal.usageRights)}</span>
              </div>
            </div>
          </div>
        `

    mainContent.innerHTML = `
      <div class="wrap stack-md">
        <div>
          <button type="button" class="back-link" data-nav="client-dashboard">
            ${iconSvg('arrowLeft', 15)}
            <span>Kembali ke Dashboard Klien</span>
          </button>
        </div>

        <div class="page-header" style="margin-bottom: 4px;">
          <div class="page-header-copy">
            <div class="row-wrap">
              <span class="chip" data-tone="${tone}">
                ${iconSvg(icon, 13)}
                <span>${escapeHtml(item.statusLabel)}</span>
              </span>
              <span class="text-sm muted">${escapeHtml(item.designerName)} · ${escapeHtml(item.studioName)}</span>
            </div>
            <h1 id="view-heading" tabindex="-1">${escapeHtml(item.serviceTitle)}</h1>
          </div>
        </div>

        <div class="work-grid">
          <div class="stack-md">
            ${detailBodyHtml}
            <div class="surface-panel stack-xs">
              <h2>Ringkasan Brief terkirim</h2>
              <p class="text-sm muted">${escapeHtml(item.briefSummary)}</p>
            </div>
          </div>

          <aside class="surface-panel stack-sm" aria-label="Tautan privat Komisi">
            <h2>Akses privat Komisi</h2>
            <p class="text-xs muted">
              Tautan ini tetap sama hingga proyek selesai, tetapi hanya bisa dibuka oleh Akun pemilik Komisi.
            </p>
            <div class="private-url-box">
              <span class="private-url-text">beresin.id${escapeHtml(item.privatePath)}</span>
              <button
                type="button"
                class="btn btn-outline btn-sm"
                data-copy-link="https://beresin.id${escapeHtml(item.privatePath)}"
                aria-label="Salin tautan privat Komisi"
              >
                ${iconSvg('copy', 14)}
                <span>Salin</span>
              </button>
            </div>
            <div class="kv-list">
              <div class="kv-row">
                <span class="kv-key">Desainer</span>
                <span class="kv-val">${escapeHtml(item.designerName)}</span>
              </div>
              <div class="kv-row">
                <span class="kv-key">Pembaruan terakhir</span>
                <span class="kv-val tabular-nums">${escapeHtml(item.updatedAt)}</span>
              </div>
            </div>
          </aside>
        </div>
      </div>
    `
  }

  function renderAccessDenied() {
    mainContent.innerHTML = `
      <div class="wrap-narrow stack-md">
        <section class="surface-empty" aria-labelledby="view-heading">
          <div class="empty-icon-box">${iconSvg('lock', 20)}</div>
          <div class="stack-xs">
            <h1 id="view-heading" tabindex="-1">Tautan privat ini tidak dapat dibuka</h1>
            <p class="muted text-sm" style="max-width: 56ch;">
              Akun yang sedang masuk tidak memiliki izin untuk melihat Komisi pada alamat ini, atau tautannya sudah tidak berlaku.
            </p>
          </div>
          <div class="row-wrap">
            <button type="button" class="btn btn-primary" data-nav="client-dashboard">
              Kembali ke Dashboard Klien
            </button>
          </div>
        </section>
      </div>
    `
  }

  function renderInboxRow(item) {
    return `
      <article class="list-row">
        <div class="list-row-main">
          <div class="list-row-top">
            <h2 class="list-row-title">${escapeHtml(item.serviceTitle)}</h2>
            <span class="chip" data-tone="${item.statusTone}">
              ${iconSvg(item.statusIcon, 13)}
              <span>${escapeHtml(item.statusLabel)}</span>
            </span>
          </div>
          <div class="list-row-meta">
            <span>${escapeHtml(item.clientName)}</span>
            <span class="meta-sep" aria-hidden="true">·</span>
            <span class="tabular-nums">${escapeHtml(item.submittedAt)}</span>
          </div>
          <p class="list-row-note">${escapeHtml(item.reason)}</p>
        </div>
        <div class="list-row-action">
          <button
            type="button"
            class="btn ${item.bucket === 'actionable' ? 'btn-primary' : 'btn-outline'} btn-sm"
            data-open-workspace-commission="${escapeHtml(item.slug)}"
          >
            <span>${escapeHtml(item.actionLabel)}</span>
            ${iconSvg('chevronRight', 15)}
          </button>
          <span class="text-xs muted">${escapeHtml(item.destinationNote)}</span>
        </div>
      </article>
    `
  }

  function buildInboxPanelHtml(actionable, waiting) {
    if (state.inboxTab === 'actionable') {
      return actionable.length > 0
        ? `
          <div class="surface-list">
            <div class="list-section-header">
              <span>Perlu keputusan atau tindak lanjut kamu</span>
              <span class="tabular-nums">${actionable.length} permintaan</span>
            </div>
            ${actionable.map(renderInboxRow).join('')}
          </div>
        `
        : `
          <div class="surface-empty">
            <div class="empty-icon-box">${iconSvg('check', 20)}</div>
            <div class="stack-xs">
              <h2>Semua permintaan sudah ditangani</h2>
              <p class="muted text-sm">
                Belum ada permintaan baru yang membutuhkan tindakanmu. Cek tab Menunggu Klien untuk memantau klarifikasi dan Proposal aktif.
              </p>
            </div>
            <button type="button" class="btn btn-outline btn-sm" data-inbox-tab="waiting">
              Lihat Menunggu Klien
            </button>
          </div>
        `
    }
    if (state.inboxTab === 'waiting') {
      return waiting.length > 0
        ? `
          <div class="surface-list">
            <div class="list-section-header">
              <span>Menunggu respons klien · Klarifikasi &amp; Proposal dipisahkan</span>
              <span class="tabular-nums">${waiting.length} permintaan</span>
            </div>
            ${waiting.map(renderInboxRow).join('')}
          </div>
        `
        : `
          <div class="surface-empty">
            <h2>Tidak ada permintaan yang menunggu klien</h2>
            <p class="muted text-sm">
              Klarifikasi terkirim dan Proposal yang menunggu persetujuan klien akan muncul di sini.
            </p>
          </div>
        `
    }
    return `
      <div class="stack-md">
        <div class="surface-list">
          <div class="list-section-header">
            <span>Perlu Tindakan</span>
            <span class="tabular-nums">${actionable.length}</span>
          </div>
          ${actionable.map(renderInboxRow).join('')}
        </div>
        <div class="surface-list">
          <div class="list-section-header">
            <span>Menunggu Klien</span>
            <span class="tabular-nums">${waiting.length}</span>
          </div>
          ${waiting.map(renderInboxRow).join('')}
        </div>
      </div>
    `
  }

  function renderDesignerInbox() {
    const account = getAccount()
    if (!account.workspace) {
      navigate('workspace-setup', null, { skipScroll: true })
      return
    }

    const items = account.workspace.inboxItems
    const actionable = items.filter(i => i.bucket === 'actionable')
    const waiting = items.filter(i => i.bucket === 'waiting')
    const panelHtml = buildInboxPanelHtml(actionable, waiting)

    const intakeBadgeLabel =
      items.length > 0 ? 'Penerimaan Brief: Dijeda' : 'Publikasi & Intake: Nonaktif'
    const intakeBadgeTitle =
      items.length > 0
        ? 'Permintaan yang sudah masuk tetap berjalan seperti biasa; Brief baru sedang dijeda.'
        : 'Publikasi layanan dan penerimaan Brief belum diaktifkan.'

    mainContent.innerHTML = `
      <div class="wrap stack-md">
        <div class="page-header" style="margin-bottom: 6px;">
          <div class="page-header-copy">
            <h1 id="view-heading" tabindex="-1">Inbox Desainer</h1>
            <p class="page-subtitle">
              Fokus pada permintaan yang perlu tindakanmu dulu. Permintaan yang menunggu klien dipisahkan di tab tersendiri.
            </p>
          </div>
          <div class="row-wrap">
            <span class="chip" data-tone="neutral" title="${escapeHtml(intakeBadgeTitle)}">
              ${iconSvg('eyeOff', 13)}
              <span>${escapeHtml(intakeBadgeLabel)}</span>
            </span>
          </div>
        </div>

        <div>
          <div class="tabs-bar">
            <div class="tablist" role="tablist" aria-label="Filter Kotak Masuk">
              <button
                type="button"
                class="tab-btn"
                role="tab"
                id="tab-actionable"
                aria-selected="${state.inboxTab === 'actionable' ? 'true' : 'false'}"
                aria-controls="inbox-panel"
                tabindex="${state.inboxTab === 'actionable' ? '0' : '-1'}"
                data-inbox-tab="actionable"
              >
                <span>Perlu Tindakan</span>
                <span class="tab-count">${actionable.length}</span>
              </button>
              <button
                type="button"
                class="tab-btn"
                role="tab"
                id="tab-waiting"
                aria-selected="${state.inboxTab === 'waiting' ? 'true' : 'false'}"
                aria-controls="inbox-panel"
                tabindex="${state.inboxTab === 'waiting' ? '0' : '-1'}"
                data-inbox-tab="waiting"
              >
                <span>Menunggu Klien</span>
                <span class="tab-count">${waiting.length}</span>
              </button>
              <button
                type="button"
                class="tab-btn"
                role="tab"
                id="tab-all"
                aria-selected="${state.inboxTab === 'all' ? 'true' : 'false'}"
                aria-controls="inbox-panel"
                tabindex="${state.inboxTab === 'all' ? '0' : '-1'}"
                data-inbox-tab="all"
              >
                <span>Semua</span>
                <span class="tab-count">${items.length}</span>
              </button>
            </div>
          </div>

          <section id="inbox-panel" role="tabpanel" aria-labelledby="tab-${state.inboxTab}">
            ${panelHtml}
          </section>
        </div>
      </div>
    `
  }

  function renderFailedAnalysisSection(item) {
    const manualBanner = item.manualDraftStarted
      ? `
        <div class="notice-strip" data-tone="accent">
          <div class="notice-copy">
            <div class="notice-title">Draf manual siap diisi</div>
            <div class="notice-desc">
              Kamu bisa menetapkan harga, tanggal mulai, dan ketentuan langsung dari Brief klien tanpa menunggu analisis otomatis.
            </div>
          </div>
        </div>
      `
      : ''
    return `
      <section class="surface-panel stack-md" aria-label="Penanganan analisis gagal">
        <div class="notice-strip" data-tone="danger">
          <div class="notice-copy">
            <div class="notice-title">${item.retried ? 'Permintaan analisis ulang sudah diantrekan' : 'Analisis otomatis tidak selesai'}</div>
            <div class="notice-desc">${escapeHtml(item.failureSummary)}</div>
          </div>
        </div>
        ${manualBanner}
        <div class="row-wrap">
          <button type="button" class="btn btn-primary" data-action="start-manual-draft" data-slug="${escapeHtml(item.slug)}">
            ${item.manualDraftStarted ? 'Draf manual aktif' : 'Mulai draf manual'}
          </button>
          <button type="button" class="btn btn-outline" data-action="retry-analysis" data-slug="${escapeHtml(item.slug)}" ${item.retried ? 'disabled' : ''}>
            ${iconSvg('refresh', 15)}
            <span>${item.retried ? 'Analisis ulang diantrekan' : 'Coba ulang analisis'}</span>
          </button>
        </div>
      </section>
    `
  }

  function renderSuggestedFollowupSection(item, workspace) {
    const capLimit = workspace.capacitySoftLimit
    const capStatus =
      capLimit === null
        ? 'Peringatan kapasitas nonaktif'
        : `Beban pada 2–6 Jan: ${item.draft.overlapCount} dari batas ${capLimit} (aman)`
    return `
      <section class="surface-panel stack-md" aria-label="Draf Proposal rekomendasi">
        <div class="row-between">
          <h2>Draf Proposal privat</h2>
          <span class="chip" data-tone="success">
            ${iconSvg('sparkles', 13)}
            <span>Saran siap ditinjau</span>
          </span>
        </div>
        <p class="muted text-sm">
          Draf bersifat privat dan belum memesan kapasitas jadwal. Hanya kamu yang berwenang menyetujui dan mengirim Proposal ke klien.
        </p>
        <div class="kv-list">
          <div class="kv-row">
            <span class="kv-key">Harga dasar layanan</span>
            <span class="kv-val tabular-nums">${formatRupiah(item.draft.basePrice)}</span>
          </div>
          <div class="kv-row">
            <span class="kv-key">Biaya hak pakai komersial</span>
            <span class="kv-val tabular-nums">${formatRupiah(item.draft.commercialFee)}</span>
          </div>
          <div class="kv-row">
            <span class="kv-key">Tambahan (${escapeHtml(item.draft.addOnLabel)})</span>
            <span class="kv-val tabular-nums">${formatRupiah(item.draft.addOnFee)}</span>
          </div>
          <div class="kv-row">
            <span class="kv-key">Total rekomendasi</span>
            <span class="kv-val tabular-nums">${formatRupiah(item.draft.amount)}</span>
          </div>
          <div class="kv-row">
            <span class="kv-key">Proyeksi jadwal</span>
            <span class="kv-val tabular-nums">${escapeHtml(item.draft.startDate)} – ${escapeHtml(item.draft.deliveryDate)}</span>
          </div>
          <div class="kv-row">
            <span class="kv-key">Cek kapasitas</span>
            <span class="kv-val tabular-nums">${escapeHtml(capStatus)}</span>
          </div>
        </div>
        <div class="row-wrap">
          <button type="button" class="btn btn-primary" data-action="ack-draft-review">
            Tandai draf siap dikirim
          </button>
        </div>
      </section>
    `
  }

  function renderWaitingClarificationSection(item) {
    return `
      <section class="surface-panel stack-md" aria-label="Status klarifikasi terkirim">
        <div class="row-between">
          <h2>Pertanyaan klarifikasi terkirim</h2>
          <span class="chip" data-tone="${item.bypassed ? 'success' : 'warning'}">
            ${iconSvg(item.bypassed ? 'check' : 'messageQuestion', 13)}
            <span>${item.bypassed ? 'Klarifikasi dilewati' : 'Menunggu jawaban klien'}</span>
          </span>
        </div>
        <p class="muted text-sm tabular-nums">
          Dikirim pada ${escapeHtml(item.clarification.sentAt)}. Klarifikasi hanya melengkapi fakta Brief dan belum mengikat harga atau jadwal.
        </p>
        <ol class="stack-xs" style="margin: 0; padding-inline-start: 20px;">
          ${item.clarification.questions.map(q => `<li class="text-sm">${escapeHtml(q)}</li>`).join('')}
        </ol>
        <div class="row-wrap">
          <button
            type="button"
            class="btn btn-outline"
            data-open-bypass="${escapeHtml(item.slug)}"
            ${item.bypassed ? 'disabled' : ''}
          >
            ${item.bypassed ? 'Klarifikasi sudah dilewati' : 'Lewati klarifikasi & susun draf'}
          </button>
        </div>
      </section>
    `
  }

  function renderWaitingProposalSection(item) {
    return `
      <section class="surface-panel stack-md" aria-label="Status Proposal aktif">
        <div class="row-between">
          <h2>Proposal versi ${item.proposalVersion.version}</h2>
          <span class="chip" data-tone="info">
            ${iconSvg('fileClock', 13)}
            <span>${escapeHtml(item.proposalVersion.holdStatus)}</span>
          </span>
        </div>
        <p class="muted text-sm">
          Proposal sudah dikirim ke ${escapeHtml(item.clientName)}. Slot kapasitas ditahan sementara hingga klien menerima, menolak, atau masa berlaku berakhir.
        </p>
        <div class="kv-list">
          <div class="kv-row">
            <span class="kv-key">Nilai Proposal</span>
            <span class="kv-val tabular-nums">${formatRupiah(item.proposalVersion.amount)}</span>
          </div>
          <div class="kv-row">
            <span class="kv-key">Slot Hold aktif</span>
            <span class="kv-val tabular-nums">${escapeHtml(item.proposalVersion.startDate)} – ${escapeHtml(item.proposalVersion.deliveryDate)}</span>
          </div>
          <div class="kv-row">
            <span class="kv-key">Dikirim</span>
            <span class="kv-val tabular-nums">${escapeHtml(item.proposalVersion.sentAt)}</span>
          </div>
          <div class="kv-row">
            <span class="kv-key">Berlaku hingga</span>
            <span class="kv-val tabular-nums">${escapeHtml(item.proposalVersion.expiresAt)}</span>
          </div>
          <div class="kv-row">
            <span class="kv-key">Revisi termasuk</span>
            <span class="kv-val tabular-nums">${item.proposalVersion.revisions} kali</span>
          </div>
        </div>
      </section>
    `
  }

  function buildCommissionContextSection(item, workspace) {
    if (item.kind === 'failed_analysis') {
      return renderFailedAnalysisSection(item)
    }
    if (item.kind === 'suggested_followup') {
      return renderSuggestedFollowupSection(item, workspace)
    }
    if (item.kind === 'waiting_clarification') {
      return renderWaitingClarificationSection(item)
    }
    return renderWaitingProposalSection(item)
  }

  function renderWorkspaceCommissionDetail(slug) {
    const account = getAccount()
    if (!account.workspace) {
      navigate('workspace-setup')
      return
    }
    const item = account.workspace.inboxItems.find(i => i.slug === slug)
    if (!item) {
      navigate('workspace-inbox')
      return
    }

    mainContent.innerHTML = `
      <div class="wrap stack-md">
        <div>
          <button type="button" class="back-link" data-nav="workspace-inbox">
            ${iconSvg('arrowLeft', 15)}
            <span>Kembali ke Inbox Desainer</span>
          </button>
        </div>

        <div class="page-header" style="margin-bottom: 4px;">
          <div class="page-header-copy">
            <div class="row-wrap">
              <span class="chip" data-tone="${item.statusTone}">
                ${iconSvg(item.statusIcon, 13)}
                <span>${escapeHtml(item.statusLabel)}</span>
              </span>
              <span class="text-sm muted">${escapeHtml(item.clientName)} · <span class="tabular-nums">${escapeHtml(item.submittedAt)}</span></span>
            </div>
            <h1 id="view-heading" tabindex="-1">${escapeHtml(item.serviceTitle)}</h1>
          </div>
        </div>

        <div class="work-grid">
          <div class="stack-md">
            ${buildCommissionContextSection(item, account.workspace)}
          </div>
          <aside class="surface-panel stack-sm" aria-label="Brief asli klien">
            <h2>Brief asli klien</h2>
            <p class="text-sm muted">${escapeHtml(item.brief.description)}</p>
            <div class="kv-list">
              <div class="kv-row">
                <span class="kv-key">Target selesai klien</span>
                <span class="kv-val tabular-nums">${escapeHtml(item.brief.preferredDeadline)}</span>
              </div>
              <div class="kv-row">
                <span class="kv-key">Lampiran tersimpan</span>
                <span class="kv-val tabular-nums">${item.brief.attachments.length} file</span>
              </div>
            </div>
            <ul class="stack-xs text-xs muted" style="margin: 0; padding-inline-start: 18px;">
              ${item.brief.attachments.map(file => `<li>${escapeHtml(file)}</li>`).join('')}
            </ul>
          </aside>
        </div>
      </div>
    `
  }

  function renderWorkspaceServices() {
    const account = getAccount()
    if (!account.workspace) {
      navigate('workspace-setup')
      return
    }

    const services = account.workspace.services

    mainContent.innerHTML = `
      <div class="wrap-narrow stack-md">
        <div class="page-header">
          <div class="page-header-copy">
            <h1 id="view-heading" tabindex="-1">Layanan</h1>
            <p class="page-subtitle">
              Kelola draf layanan untuk ${escapeHtml(account.workspace.studioName)}. Publikasi dan penerimaan Brief tetap nonaktif sampai kamu menyalakannya nanti.
            </p>
          </div>
          <div class="row-wrap">
            <button type="button" class="btn btn-outline btn-sm" data-nav="public-service">
              <span>Pratinjau halaman publik</span>
              ${iconSvg('external', 15)}
            </button>
          </div>
        </div>

        <section class="notice-strip" aria-label="Status publikasi dan penerimaan Brief">
          <div class="notice-copy">
            <div class="notice-title">Publikasi dan penerimaan Brief masih nonaktif</div>
            <div class="notice-desc">
              Ruang Kerja ini memiliki ${services.length} draf layanan siap dipublikasikan. Belum ada tautan publik yang menerima Brief baru saat ini.
            </div>
          </div>
          <span class="chip" data-tone="neutral">
            ${iconSvg('eyeOff', 13)}
            <span>Intake: Nonaktif</span>
          </span>
        </section>

        <section class="surface-list" aria-label="Daftar Layanan Ruang Kerja">
          <div class="list-section-header">
            <span>Katalog Ruang Kerja</span>
            <span class="tabular-nums">${services.length} layanan</span>
          </div>
          ${services
            .map(
              svc => `
            <article class="list-row">
              <div class="list-row-main">
                <div class="list-row-top">
                  <h2 class="list-row-title">${escapeHtml(svc.title)}</h2>
                  <span class="chip" data-tone="success">
                    ${iconSvg('check', 13)}
                    <span>Siap dipublikasikan · Belum tayang</span>
                  </span>
                </div>
                <p class="list-row-note">${escapeHtml(svc.description)}</p>
                <div class="list-row-meta">
                  <span class="tabular-nums">Mulai ${formatRupiah(svc.basePrice)}</span>
                  <span class="meta-sep" aria-hidden="true">·</span>
                  <span class="tabular-nums">Estimasi ${svc.estimatedTurnaroundDays} hari kerja</span>
                  <span class="meta-sep" aria-hidden="true">·</span>
                  <span class="tabular-nums">${svc.includedRevisions} kali revisi</span>
                  <span class="meta-sep" aria-hidden="true">·</span>
                  <span>Publikasi: Nonaktif</span>
                </div>
              </div>
              <div class="list-row-action">
                <button type="button" class="btn btn-outline btn-sm" data-action="revisit-setup-service">
                  Tinjau detail draf
                </button>
                <span class="text-xs muted">Draf tersimpan lokal. Layanan belum tayang sebelum dipublikasikan.</span>
              </div>
            </article>
          `,
            )
            .join('')}
        </section>
      </div>
    `
  }

  function renderWorkspaceSettings() {
    const account = getAccount()
    if (!account.workspace) {
      navigate('workspace-setup')
      return
    }

    const ws = account.workspace
    const capText =
      ws.capacitySoftLimit === null
        ? 'Peringatan kapasitas nonaktif'
        : `Maksimal ${ws.capacitySoftLimit} proyek atau Hold aktif di hari yang sama sebelum peringatan muncul`

    mainContent.innerHTML = `
      <div class="wrap-narrow stack-md">
        <div class="page-header">
          <div class="page-header-copy">
            <h1 id="view-heading" tabindex="-1">Pengaturan Ruang Kerja</h1>
            <p class="page-subtitle">
              Jam kerja, batas kapasitas lunak, dan status penerimaan Brief untuk ${escapeHtml(ws.studioName)}.
            </p>
          </div>
        </div>

        <section class="surface-panel stack-md" aria-labelledby="settings-hours-heading">
          <div class="row-between">
            <h2 id="settings-hours-heading">Jam Kerja &amp; Zona Waktu</h2>
            <span class="chip" data-tone="success">
              ${iconSvg('check', 13)}
              <span>Tersimpan</span>
            </span>
          </div>
          <div class="kv-list">
            <div class="kv-row">
              <span class="kv-key">Alamat publik (draf)</span>
              <span class="kv-val">beresin.id/${escapeHtml(ws.designerSlug)}</span>
            </div>
            <div class="kv-row">
              <span class="kv-key">Zona waktu</span>
              <span class="kv-val">WIB (${escapeHtml(ws.timeZone)})</span>
            </div>
            <div class="kv-row">
              <span class="kv-key">Jadwal aktif</span>
              <span class="kv-val tabular-nums">${escapeHtml(summarizeWorkingHours(ws.workingHours))}</span>
            </div>
          </div>
          <div>
            <button type="button" class="btn btn-outline btn-sm" data-action="revisit-setup-hours">
              Ubah jadwal di penyiapan
            </button>
          </div>
        </section>

        <section class="surface-panel stack-md" aria-labelledby="settings-cap-heading">
          <div class="row-between">
            <h2 id="settings-cap-heading">Batas Kapasitas Lunak</h2>
            <span class="chip" data-tone="${ws.capacitySoftLimit === null ? 'neutral' : 'success'}">
              <span class="tabular-nums">${ws.capacitySoftLimit === null ? 'Peringatan nonaktif' : `Batas: ${ws.capacitySoftLimit}`}</span>
            </span>
          </div>
          <p class="text-sm muted">${escapeHtml(capText)}</p>

          <div class="switch-row">
            <div class="stack-xs">
              <span class="field-label" id="settings-cap-switch-label">Aktifkan peringatan kapasitas</span>
              <span class="field-hint">
                Matikan jika kamu tidak ingin melihat peringatan beban harian saat menyusun Proposal.
              </span>
            </div>
            <button
              type="button"
              role="switch"
              class="switch-btn"
              aria-checked="${ws.capacityWarningsEnabled ? 'true' : 'false'}"
              aria-labelledby="settings-cap-switch-label"
              data-action="toggle-settings-capacity"
            >
              <span class="switch-thumb" aria-hidden="true"></span>
            </button>
          </div>

          ${
            ws.capacityWarningsEnabled
              ? `
            <div class="row-wrap">
              <label for="settings-cap-input" class="field-label">Batas proyek dan Hold bersamaan</label>
              <div class="stepper-control">
                <button type="button" class="stepper-btn" data-action="settings-cap-dec" aria-label="Kurangi batas kapasitas">−</button>
                <input
                  id="settings-cap-input"
                  class="input stepper-input"
                  type="number"
                  min="1"
                  max="12"
                  value="${ws.capacitySoftLimit}"
                  data-action="settings-cap-input"
                />
                <button type="button" class="stepper-btn" data-action="settings-cap-inc" aria-label="Tambah batas kapasitas">+</button>
              </div>
            </div>
          `
              : `
            <p class="text-xs muted">
              Saat peringatan nonaktif, nilai batas tersimpan kosong dan konfirmasi kelebihan kapasitas dilewati.
            </p>
          `
          }
        </section>

        <section class="surface-panel stack-sm" aria-labelledby="settings-intake-heading">
          <div class="row-between">
            <h2 id="settings-intake-heading">Publikasi &amp; Penerimaan Brief (Intake)</h2>
            <span class="chip" data-tone="neutral">
              ${iconSvg('eyeOff', 13)}
              <span>Nonaktif</span>
            </span>
          </div>
          <p class="text-sm muted">
            Penerimaan Brief baru tetap nonaktif setelah penyiapan selesai. Layanan belum tayang dan belum menerima Brief baru sampai kamu menyalakan publikasi secara terpisah.
          </p>
        </section>
      </div>
    `
  }

  function renderWorkspaceProjects() {
    const account = getAccount()
    if (!account.workspace) {
      navigate('workspace-setup')
      return
    }
    const projects = account.workspace.activeProjects

    mainContent.innerHTML = `
      <div class="wrap-narrow stack-md">
        <div class="page-header">
          <div class="page-header-copy">
            <h1 id="view-heading" tabindex="-1">Proyek Aktif</h1>
            <p class="page-subtitle">
              Daftar ringkas proyek yang sudah memiliki Kesepakatan. Permintaan baru tetap diproses di Inbox.
            </p>
          </div>
          <button type="button" class="btn btn-outline btn-sm" data-nav="workspace-inbox">
            Buka Inbox
          </button>
        </div>

        <section class="surface-list" aria-label="Daftar proyek aktif">
          <div class="list-section-header">
            <span>Proyek berjalan</span>
            <span class="tabular-nums">${projects.length} aktif</span>
          </div>
          ${
            projects.length > 0
              ? projects
                  .map(
                    p => `
              <article class="list-row">
                <div class="list-row-main">
                  <div class="list-row-top">
                    <h2 class="list-row-title">${escapeHtml(p.title)}</h2>
                    <span class="chip" data-tone="success">
                      ${iconSvg('clock', 13)}
                      <span>${escapeHtml(p.statusLabel)}</span>
                    </span>
                  </div>
                  <div class="list-row-meta">
                    <span>${escapeHtml(p.clientName)}</span>
                    <span class="meta-sep" aria-hidden="true">·</span>
                    <span class="tabular-nums">Jadwal: ${escapeHtml(p.window)}</span>
                  </div>
                </div>
              </article>
            `,
                  )
                  .join('')
              : `
              <div class="list-row">
                <div class="list-row-main">
                  <p class="muted text-sm">Belum ada proyek berjalan. Proyek akan muncul di sini setelah klien menyetujui Proposal.</p>
                </div>
              </div>
            `
          }
        </section>
      </div>
    `
  }

  function getActiveSetupModel() {
    const account = getAccount()
    if (account.setupDraft) {
      return account.setupDraft
    }
    const ws = account.workspace
    const firstSvc = ws.services[0]
    return {
      capacitySoftLimit: ws.capacitySoftLimit,
      capacityWarningsEnabled: ws.capacityWarningsEnabled,
      completed: true,
      currency: ws.currency,
      designerSlug: ws.designerSlug,
      intakeOpen: ws.intakeOpen,
      servicePublished: firstSvc.published,
      serviceRecordCount: ws.services.length,
      studioName: ws.studioName,
      timeZone: ws.timeZone,
      workingHours: ws.workingHours,
      workspaceCreated: true,
      workspaceRecordCount: 1,
      firstService: {
        basePrice: firstSvc.basePrice,
        commercialUsageFee: firstSvc.commercialUsageFee,
        description: firstSvc.description,
        estimatedTurnaroundDays: firstSvc.estimatedTurnaroundDays,
        includedRevisions: firstSvc.includedRevisions,
        slug: firstSvc.slug,
        terms: firstSvc.terms,
        title: firstSvc.title,
      },
      savedSteps: {
        capacity: true,
        firstService: true,
        workingHours: true,
      },
    }
  }

  function renderSetupStep1Form(model) {
    const slugErr = state.formErrors.designerSlug || ''
    const hoursErr = state.formErrors.workingHours || ''
    const hoursRowsHtml = model.workingHours
      .map(row => {
        const meta = DAYS_META.find(d => d.key === row.dayOfWeek)
        const label = meta ? meta.label : row.dayOfWeek
        const timeControls = row.enabled
          ? `
            <div class="hours-time-group">
              <label class="sr-only" for="start-${row.dayOfWeek}">Jam mulai ${escapeHtml(label)}</label>
              <input
                id="start-${row.dayOfWeek}"
                type="time"
                class="time-input"
                value="${escapeHtml(row.startTime)}"
                data-hour-start="${row.dayOfWeek}"
              />
              <span class="muted text-xs">sampai</span>
              <label class="sr-only" for="end-${row.dayOfWeek}">Jam selesai ${escapeHtml(label)}</label>
              <input
                id="end-${row.dayOfWeek}"
                type="time"
                class="time-input"
                value="${escapeHtml(row.endTime)}"
                data-hour-end="${row.dayOfWeek}"
              />
            </div>
          `
          : '<span class="hours-off-label">Hari libur</span>'
        return `
          <div class="hours-row">
            <label class="hours-day-check">
              <input type="checkbox" data-hour-toggle="${row.dayOfWeek}" ${row.enabled ? 'checked' : ''} />
              <span>${escapeHtml(label)}</span>
            </label>
            ${timeControls}
          </div>
        `
      })
      .join('')

    return `
      <form id="setup-step-1-form" class="surface-panel stack-md" novalidate>
        <div class="stack-xs">
          <h2>Langkah 1: Identitas Ruang Kerja &amp; Jam Kerja</h2>
          <p class="muted text-sm">
            Pilih alamat publik studionya dan jadwal kerja mingguan untuk menghitung estimasi pengerjaan.
          </p>
        </div>

        <div class="field-row-2">
          <div class="field">
            <label class="field-label" for="setup-studio-name">Nama Ruang Kerja</label>
            <input id="setup-studio-name" name="studioName" class="input" type="text" value="${escapeHtml(model.studioName)}" placeholder="Studio Raka" />
          </div>
          <div class="field">
            <label class="field-label" for="setup-slug">Alamat publik</label>
            <div class="input-prefix-wrap">
              <span class="input-prefix">beresin.id/</span>
              <input
                id="setup-slug"
                name="designerSlug"
                class="input"
                type="text"
                value="${escapeHtml(model.designerSlug)}"
                placeholder="raka-mahendra"
                ${slugErr ? 'aria-invalid="true" aria-describedby="err-slug"' : ''}
              />
            </div>
            ${slugErr ? `<span id="err-slug" class="field-error">${escapeHtml(slugErr)}</span>` : '<span class="field-hint">Halaman belum tayang ke publik sebelum kamu mempublikasikan layanan.</span>'}
          </div>
        </div>

        <div class="field">
          <label class="field-label" for="setup-timezone">Zona waktu operasional</label>
          <select id="setup-timezone" name="timeZone" class="select-native">
            <option value="Asia/Jakarta" ${model.timeZone === 'Asia/Jakarta' ? 'selected' : ''}>WIB · Asia/Jakarta (UTC+07:00)</option>
            <option value="Asia/Makassar" ${model.timeZone === 'Asia/Makassar' ? 'selected' : ''}>WITA · Asia/Makassar (UTC+08:00)</option>
            <option value="Asia/Jayapura" ${model.timeZone === 'Asia/Jayapura' ? 'selected' : ''}>WIT · Asia/Jayapura (UTC+09:00)</option>
          </select>
        </div>

        <div class="field">
          <span class="field-label">Jam Kerja mingguan</span>
          <span class="field-hint">Pilih minimal 1 hari kerja agar proyeksi tanggal di Proposal tetap akurat.</span>
          <div class="hours-list">${hoursRowsHtml}</div>
          ${hoursErr ? `<span class="field-error" role="alert">${escapeHtml(hoursErr)}</span>` : ''}
        </div>

        <div class="row-between" style="padding-top: 6px;">
          <button type="button" class="btn btn-outline" data-action="save-and-pause" data-step="1">
            Simpan &amp; lanjutkan nanti
          </button>
          <button type="submit" class="btn btn-primary">
            Simpan &amp; lanjut ke Batas Kapasitas
          </button>
        </div>
      </form>
    `
  }

  function renderSetupStep2Form(model) {
    const capErr = state.formErrors.capacitySoftLimit || ''
    const capEnabled = model.capacityWarningsEnabled
    const capValue = model.capacitySoftLimit === null ? 2 : model.capacitySoftLimit

    const capDetailHtml = capEnabled
      ? `
        <div class="field">
          <label class="field-label" for="setup-capacity-input">Batas kapasitas lunak (bawaan: 2)</label>
          <div class="stepper-control">
            <button type="button" class="stepper-btn" data-action="setup-cap-dec" aria-label="Kurangi batas kapasitas">−</button>
            <input
              id="setup-capacity-input"
              name="capacitySoftLimit"
              type="number"
              min="1"
              max="12"
              class="input stepper-input"
              value="${capValue}"
              ${capErr ? 'aria-invalid="true" aria-describedby="err-cap"' : ''}
            />
            <button type="button" class="stepper-btn" data-action="setup-cap-inc" aria-label="Tambah batas kapasitas">+</button>
          </div>
          ${capErr ? `<span id="err-cap" class="field-error">${escapeHtml(capErr)}</span>` : `<span class="field-hint tabular-nums">Peringatan muncul jika ada lebih dari ${capValue} proyek atau Hold aktif di hari yang sama.</span>`}
        </div>
      `
      : `
        <div class="notice-strip" data-tone="info">
          <div class="notice-copy">
            <div class="notice-title">Peringatan kapasitas nonaktif</div>
            <div class="notice-desc">
              Batas kapasitas tidak memicu peringatan atau konfirmasi tambahan saat kamu mengirim Proposal. Kamu bisa mengaktifkannya lagi kapan saja di Pengaturan.
            </div>
          </div>
        </div>
      `

    return `
      <form id="setup-step-2-form" class="surface-panel stack-md" novalidate>
        <div class="stack-xs">
          <h2>Langkah 2: Batas Kapasitas Lunak</h2>
          <p class="muted text-sm">
            Beresin memberi peringatan saat jumlah Proyek aktif dan Hold pada hari yang sama melebihi batas ini. Jumlah yang tepat sama tidak memicu peringatan.
          </p>
        </div>

        <div class="switch-row">
          <div class="stack-xs">
            <span class="field-label" id="setup-cap-switch-label">Aktifkan peringatan kapasitas</span>
            <span class="field-hint">
              Nilai bawaan adalah 2 proyek atau Hold bersamaan. Kamu bisa mengubah angka ini atau mematikan peringatan kapan saja.
            </span>
          </div>
          <button
            type="button"
            role="switch"
            class="switch-btn"
            aria-checked="${capEnabled ? 'true' : 'false'}"
            aria-labelledby="setup-cap-switch-label"
            data-action="toggle-setup-capacity"
          >
            <span class="switch-thumb" aria-hidden="true"></span>
          </button>
        </div>

        ${capDetailHtml}

        <div class="row-between" style="padding-top: 6px;">
          <div class="row-wrap">
            <button type="button" class="btn btn-ghost" data-setup-step="1">Kembali</button>
            <button type="button" class="btn btn-outline" data-action="save-and-pause" data-step="2">
              Simpan &amp; lanjutkan nanti
            </button>
          </div>
          <button type="submit" class="btn btn-primary">
            Simpan &amp; lanjut ke Layanan Pertama
          </button>
        </div>
      </form>
    `
  }

  function renderSetupStep3Form(model, isRevisit) {
    const svc = model.firstService
    const titleErr = state.formErrors.serviceTitle || ''
    const priceErr = state.formErrors.basePrice || ''
    return `
      <form id="setup-step-3-form" class="surface-panel stack-md" novalidate>
        <div class="row-between" style="align-items: flex-start;">
          <div class="stack-xs" style="flex: 1 1 260px; min-width: 0;">
            <h2>Langkah 3: Draf Layanan Pertama</h2>
            <p class="muted text-sm">
              Lengkapi info dasar agar layanan pertamamu siap dipublikasikan. Publikasi dan penerimaan Brief tetap nonaktif setelah disimpan.
            </p>
          </div>
          <span class="chip" data-tone="neutral" style="flex-shrink: 0;">
            ${iconSvg('eyeOff', 13)}
            <span>Belum dipublikasikan</span>
          </span>
        </div>

        <div class="field">
          <label class="field-label" for="svc-title">Judul layanan</label>
          <input
            id="svc-title"
            name="title"
            class="input"
            type="text"
            value="${escapeHtml(svc.title)}"
            placeholder="Kemasan Keramik Lokal · Dieline Cetak"
            ${titleErr ? 'aria-invalid="true" aria-describedby="err-svc-title"' : ''}
          />
          ${titleErr ? `<span id="err-svc-title" class="field-error">${escapeHtml(titleErr)}</span>` : ''}
        </div>

        <div class="field">
          <label class="field-label" for="svc-desc">Deskripsi singkat layanan</label>
          <textarea id="svc-desc" name="description" class="textarea">${escapeHtml(svc.description)}</textarea>
        </div>

        <div class="field-row-2">
          <div class="field">
            <label class="field-label" for="svc-price">Harga dasar (IDR)</label>
            <div class="input-prefix-wrap">
              <span class="input-prefix">Rp</span>
              <input
                id="svc-price"
                name="basePrice"
                class="input tabular-nums"
                type="number"
                min="10000"
                step="10000"
                value="${svc.basePrice}"
                ${priceErr ? 'aria-invalid="true" aria-describedby="err-svc-price"' : ''}
              />
            </div>
            ${priceErr ? `<span id="err-svc-price" class="field-error">${escapeHtml(priceErr)}</span>` : `<span class="field-hint tabular-nums">Ditampilkan sebagai ${formatRupiah(svc.basePrice)} sebelum biaya tambahan.</span>`}
          </div>
          <div class="field">
            <label class="field-label" for="svc-days">Estimasi pengerjaan (hari kerja)</label>
            <input id="svc-days" name="estimatedTurnaroundDays" class="input tabular-nums" type="number" min="1" max="60" value="${svc.estimatedTurnaroundDays}" />
          </div>
        </div>

        <div class="field-row-2">
          <div class="field">
            <label class="field-label" for="svc-revisions">Revisi termasuk</label>
            <input id="svc-revisions" name="includedRevisions" class="input tabular-nums" type="number" min="0" max="10" value="${svc.includedRevisions}" />
          </div>
          <div class="field">
            <label class="field-label" for="svc-commercial">Biaya hak pakai komersial (IDR)</label>
            <div class="input-prefix-wrap">
              <span class="input-prefix">Rp</span>
              <input id="svc-commercial" name="commercialUsageFee" class="input tabular-nums" type="number" min="0" step="10000" value="${svc.commercialUsageFee}" />
            </div>
          </div>
        </div>

        <div class="field">
          <label class="field-label" for="svc-terms">Ketentuan layanan</label>
          <textarea id="svc-terms" name="terms" class="textarea">${escapeHtml(svc.terms)}</textarea>
        </div>

        <div class="notice-strip" aria-label="Status publikasi dan penerimaan Brief">
          <div class="notice-copy">
            <div class="notice-title">Status setelah selesai: Siap dipublikasikan · Belum tayang</div>
            <div class="notice-desc">
              Publikasi layanan dan penerimaan Brief (Intake) tetap nonaktif. Kamu bisa meninjau ulang atau mempublikasikannya nanti dari halaman Layanan.
            </div>
          </div>
          <span class="chip" data-tone="neutral">
            ${iconSvg('eyeOff', 13)}
            <span>Publikasi &amp; Intake: Nonaktif</span>
          </span>
        </div>

        <div class="row-between" style="padding-top: 6px;">
          <div class="row-wrap">
            <button type="button" class="btn btn-ghost" data-setup-step="2">Kembali</button>
            <button type="button" class="btn btn-outline" data-action="save-and-pause" data-step="3">
              Simpan &amp; lanjutkan nanti
            </button>
          </div>
          <button type="submit" class="btn btn-primary">
            ${isRevisit ? 'Simpan pembaruan draf' : 'Selesaikan penyiapan Ruang Kerja'}
          </button>
        </div>
      </form>
    `
  }

  function renderSetupBanner(model, isRevisit) {
    if (isRevisit) {
      return `
        <section class="notice-strip" data-tone="accent" aria-label="Status Ruang Kerja tersimpan">
          <div class="notice-copy">
            <div class="notice-title">Ruang Kerja dan draf layanan pertamamu sudah tersimpan</div>
            <div class="notice-desc tabular-nums">
              Menyimpan perubahan di sini memperbarui ${model.workspaceRecordCount} Ruang Kerja dan ${model.serviceRecordCount} draf layanan yang ada tanpa membuat duplikat. Publikasi dan Intake tetap nonaktif.
            </div>
          </div>
          <button type="button" class="btn btn-outline btn-sm" data-nav="workspace-services">
            Lihat halaman Layanan
          </button>
        </section>
      `
    }
    if (model.workspaceCreated) {
      return `
        <section class="notice-strip" data-tone="accent" aria-label="Melanjutkan penyiapan tersimpan">
          <div class="notice-copy">
            <div class="notice-title">Melanjutkan penyiapan yang tersimpan</div>
            <div class="notice-desc">
              Nilai dari langkah sebelumnya tetap utuh (${getSavedStepsCount(model)} dari 3 langkah tersimpan) dan tidak membuat Ruang Kerja baru.
            </div>
          </div>
        </section>
      `
    }
    return ''
  }

  function renderSetupRailHtml(model, step) {
    const capStepLabel = model.savedSteps.capacity
      ? model.capacitySoftLimit === null
        ? 'Tersimpan · Nonaktif'
        : `Tersimpan · Batas ${model.capacitySoftLimit}`
      : 'Bawaan: 2'
    const steps = [
      {
        num: '1',
        saved: model.savedSteps.workingHours,
        stateText: model.savedSteps.workingHours ? 'Tersimpan' : 'Belum disimpan',
        stepId: 1,
        title: 'Ruang Kerja &amp; Jam Kerja',
      },
      {
        num: '2',
        saved: model.savedSteps.capacity,
        stateText: escapeHtml(capStepLabel),
        stepId: 2,
        title: 'Batas Kapasitas',
      },
      {
        num: '3',
        saved: model.savedSteps.firstService,
        stateText: model.savedSteps.firstService ? 'Siap dipublikasikan' : 'Belum selesai',
        stepId: 3,
        title: 'Layanan Pertama',
      },
    ]
    return steps
      .map(
        s => `
        <button type="button" class="step-nav-btn" data-setup-step="${s.stepId}" data-state="${s.saved ? 'saved' : 'pending'}" ${step === s.stepId ? 'aria-current="step"' : ''}>
          <span class="step-num">${s.saved ? iconSvg('check', 13) : s.num}</span>
          <span class="step-nav-copy">
            <span class="step-nav-title">${s.title}</span>
            <span class="step-nav-state">${s.stateText}</span>
          </span>
        </button>
      `,
      )
      .join('')
  }

  function renderWorkspaceSetup() {
    const account = getAccount()
    const model = getActiveSetupModel()
    const step = state.setupStep
    const isRevisit = model.completed || hasWorkspace(account)
    const backRoute = hasWorkspace(account) ? 'workspace-services' : 'client-dashboard'
    const backLabel = hasWorkspace(account) ? 'Kembali ke Layanan' : 'Kembali ke Dashboard Klien'
    const stepFormHtml =
      step === 1
        ? renderSetupStep1Form(model)
        : step === 2
          ? renderSetupStep2Form(model)
          : renderSetupStep3Form(model, isRevisit)

    mainContent.innerHTML = `
      <div class="wrap stack-md">
        <div>
          <button type="button" class="back-link" data-nav="${backRoute}">
            ${iconSvg('arrowLeft', 15)}
            <span>${backLabel}</span>
          </button>
        </div>

        <div class="page-header" style="margin-bottom: 4px;">
          <div class="page-header-copy">
            <h1 id="view-heading" tabindex="-1">Siapkan Ruang Kerja Desainer</h1>
            <p class="page-subtitle">
              Atur jam kerja, batas kapasitas lunak, dan draf layanan pertamamu secara bertahap. Kamu bisa keluar kapan saja dan melanjutkan tanpa duplikasi.
            </p>
          </div>
        </div>

        ${renderSetupBanner(model, isRevisit)}

        <div class="setup-grid">
          <nav class="setup-rail" aria-label="Langkah penyiapan Ruang Kerja">
            ${renderSetupRailHtml(model, step)}
          </nav>
          <div>${stepFormHtml}</div>
        </div>
      </div>
    `
  }

  function renderPublicServicePreview() {
    const account = getAccount()
    const ws = account.workspace
    const svc = ws ? ws.services[0] : account.setupDraft.firstService
    const studioName = ws ? ws.studioName : account.setupDraft.studioName
    const designerSlug = ws ? ws.designerSlug : account.setupDraft.designerSlug
    const isPublished = ws ? ws.services[0].published : false

    const isPosterService = svc.slug === 'poster-konser-a3'
    const galleryHtml = isPosterService
      ? `
          <img class="public-artwork" src="./assets/sample-poster-a3-cetak.svg" alt="Spesimen poster konser cetak A3 300 DPI bergaya tipografi Swiss" width="640" height="480" />
          <img class="public-artwork" src="./assets/sample-poster-cerita.svg" alt="Adaptasi vertikal 9:16 dan palet separasi cetak untuk poster konser" width="640" height="480" />
        `
      : `
          <img class="public-artwork" src="./assets/sample-kemasan-keramik.svg" alt="Contoh dieline kemasan keramik cetak dua warna" width="640" height="480" />
          <img class="public-artwork" src="./assets/sample-poster-cerita.svg" alt="Spesifikasi paket file final dan palet separasi cetak" width="640" height="480" />
        `

    mainContent.innerHTML = `
      <div class="wrap-public stack-lg">
        ${
          isPublished
            ? ''
            : `
          <section class="notice-strip" aria-label="Status pratinjau halaman publik">
            <div class="notice-copy">
              <div class="notice-title">Pratinjau halaman publik · Belum dipublikasikan</div>
              <div class="notice-desc">
                Ini adalah tampilan halaman publik yang akan dilihat klien setelah layanan dipublikasikan. Penerimaan Brief masih nonaktif saat ini.
              </div>
            </div>
            <span class="chip" data-tone="neutral">
              ${iconSvg('eyeOff', 13)}
              <span>Intake: Nonaktif</span>
            </span>
          </section>
        `
        }

        <div class="public-service-grid">
          <div class="stack-md">
            <div class="stack-xs">
              <div class="row-wrap text-sm muted">
                <span>${escapeHtml(studioName)}</span>
                <span aria-hidden="true">·</span>
                <span>beresin.id/${escapeHtml(designerSlug)}</span>
              </div>
              <h1 id="view-heading" tabindex="-1">${escapeHtml(svc.title)}</h1>
              <p class="page-subtitle" style="max-width: 60ch;">
                ${escapeHtml(svc.description)}
              </p>
            </div>

            <div class="public-gallery">${galleryHtml}</div>

            <div class="public-terms-grid">
              <div class="stack-xs">
                <h3>Estimasi pengerjaan</h3>
                <p class="text-sm muted tabular-nums">
                  Sekitar ${svc.estimatedTurnaroundDays} hari kerja sesuai jam operasional studio.
                </p>
              </div>
              <div class="stack-xs">
                <h3>Revisi termasuk</h3>
                <p class="text-sm muted tabular-nums">
                  ${svc.includedRevisions} kali revisi minor sebelum file akhir disetujui.
                </p>
              </div>
              <div class="stack-xs">
                <h3>Ketentuan kerja</h3>
                <p class="text-sm muted">${escapeHtml(svc.terms)}</p>
              </div>
            </div>

            <section class="surface-compare-strip" aria-label="Pembedaan halaman publik dan ruang kerja harian">
              <div class="compare-swatch" data-world="public">
                <h3>Presentasi publik (halaman ini)</h3>
                <p class="text-xs muted">
                  Kanvas hangat #fcfbf7, topbar editorial 64px, ruang baca lega, dan contoh karya cetak 4:3 untuk menyambut klien.
                </p>
              </div>
              <div class="compare-swatch" data-world="work">
                <h3>Ruang kerja harian</h3>
                <p class="text-xs muted">
                  Kanvas netral #f7f8f6, topbar datar 56px, baris daftar hairline 1px, dan fokus cepat ke Inbox atau Komisi aktif.
                </p>
                <div style="padding-top: 6px;">
                  <button type="button" class="btn btn-outline btn-sm" data-action="leave-public">
                    Buka tampilan ruang kerja
                  </button>
                </div>
              </div>
            </section>
          </div>

          <aside class="public-price-rail" aria-label="Ringkasan harga layanan">
            <div class="stack-xs">
              <span class="text-xs muted">Harga dasar mulai dari</span>
              <div class="price-figure">${formatRupiah(svc.basePrice)}</div>
              <span class="text-xs muted tabular-nums">
                Estimasi ${svc.estimatedTurnaroundDays} hari kerja · ${svc.includedRevisions} kali revisi
              </span>
            </div>
            <hr class="divider-line" />
            <div class="kv-list">
              <div class="kv-row">
                <span class="kv-key">Hak pakai komersial</span>
                <span class="kv-val tabular-nums">+${formatRupiah(svc.commercialUsageFee)}</span>
              </div>
              <div class="kv-row">
                <span class="kv-key">Status penerimaan</span>
                <span class="kv-val">Belum dibuka</span>
              </div>
            </div>
            <button type="button" class="btn btn-primary btn-lg btn-block" disabled>
              Penerimaan Brief belum dibuka
            </button>
            <p class="text-xs muted">
              Klien belum dapat mengirim Brief sampai layanan ini dipublikasikan oleh Desainer.
            </p>
          </aside>
        </div>
      </div>
    `
  }

  function renderInspectorContent() {
    const account = getAccount()
    const body = document.getElementById('inspector-drawer-body')
    const wsSummary = account.workspace
      ? `${account.workspace.studioName} (cap: ${account.workspace.capacitySoftLimit === null ? 'null' : account.workspace.capacitySoftLimit}, intake: off)`
      : account.setupDraft && account.setupDraft.workspaceCreated
        ? `Setup tersimpan (${getSavedStepsCount(account.setupDraft)}/3 langkah, 1 Workspace, 0 duplikat)`
        : 'Belum punya Workspace'

    body.innerHTML = `
      <div class="inspector-meta">
        <div>Akun aktif: <code>${escapeHtml(account.name)} (${escapeHtml(account.id)})</code></div>
        <div>Rute aktif: <code>${escapeHtml(state.route.name)}${state.route.param ? `/${escapeHtml(state.route.param)}` : ''}</code></div>
        <div>Permukaan: <code>${document.body.dataset.surface}</code> · Tab Inbox: <code>${escapeHtml(state.inboxTab)}</code></div>
        <div>Workspace: <code>${escapeHtml(wsSummary)}</code></div>
      </div>

      <div class="inspector-group">
        <div class="inspector-group-title">A · Client Dashboard</div>
        <button type="button" class="inspector-btn" data-preset="a1-empty">
          <strong>A1 · Dashboard Klien kosong</strong>
          <span>Akun Raka (0 Komisi, belum punya Workspace, masuk setup disengaja)</span>
        </button>
        <button type="button" class="inspector-btn" data-preset="a1-populated">
          <strong>A1 · Dashboard Klien terisi (lintas 2 Desainer)</strong>
          <span>Akun Damar dengan tautan privat ke Studio Nala &amp; Loka Cetak</span>
        </button>
        <button type="button" class="inspector-btn" data-preset="a2-switch">
          <strong>A2 · Context switching tanpa login ulang</strong>
          <span>Pindah langsung dari Dashboard Klien ke Ruang Kerja Aksara Rupa</span>
        </button>
        <button type="button" class="inspector-btn" data-preset="a3-denied">
          <strong>A3 · Uji tautan privat akun lain (Akses ditolak)</strong>
          <span>Buka tautan privat milik Bima Hartono tanpa membocorkan data</span>
        </button>
      </div>

      <div class="inspector-group">
        <div class="inspector-group-title">B · Designer Inbox ("Perlu Tindakan")</div>
        <button type="button" class="inspector-btn" data-preset="b4-inbox-default">
          <strong>B4 · Inbox default "Perlu Tindakan"</strong>
          <span>Analisis gagal + Saran tindak lanjut siap ditinjau</span>
        </button>
        <button type="button" class="inspector-btn" data-preset="b5-inbox-waiting">
          <strong>B5 · Tab "Menunggu Klien" (Klarifikasi vs Proposal)</strong>
          <span>Dua status menunggu yang tegas terpisah label, warna, ikon, dan tujuan</span>
        </button>
        <button type="button" class="inspector-btn" data-preset="b5-detail-failed">
          <strong>B5 · Tujuan kontekstual: Analisis gagal</strong>
          <span>Poster Konser A3 · draf manual atau coba ulang analisis</span>
        </button>
        <button type="button" class="inspector-btn" data-preset="b5-detail-followup">
          <strong>B5 · Tujuan kontekstual: Saran tindak lanjut</strong>
          <span>Kemasan Cokelat Artisan · tinjau draf Proposal &amp; cek kapasitas</span>
        </button>
        <button type="button" class="inspector-btn" data-preset="b5-detail-clarification">
          <strong>B5 · Tujuan kontekstual: Menunggu Klarifikasi</strong>
          <span>Panduan Warna Label Sabun · lihat pertanyaan &amp; opsi lewati</span>
        </button>
        <button type="button" class="inspector-btn" data-preset="b5-detail-proposal">
          <strong>B5 · Tujuan kontekstual: Menunggu Proposal</strong>
          <span>Sampul Buku Esai · pantau Proposal v1 &amp; Hold slot aktif</span>
        </button>
      </div>

      <div class="inspector-group">
        <div class="inspector-group-title">C · Resumable Setup &amp; Publik vs Kerja</div>
        <button type="button" class="inspector-btn" data-preset="c7-setup-start">
          <strong>C7 · Mulai setup Ruang Kerja baru (Langkah 1)</strong>
          <span>Raka memulai penyiapan Ruang Kerja &amp; Jam Kerja</span>
        </button>
        <button type="button" class="inspector-btn" data-preset="c7-interrupted">
          <strong>C7 · Setup terinterupsi → Kembali di Dashboard</strong>
          <span>Langkah 1 &amp; 2 tersimpan, pengguna keluar ke Dashboard Klien</span>
        </button>
        <button type="button" class="inspector-btn" data-preset="c7-resume">
          <strong>C7 · Lanjutkan setup tanpa duplikasi (Langkah 3)</strong>
          <span>Jam Kerja &amp; Kapasitas utuh tersimpan, lanjut ke draf Layanan</span>
        </button>
        <button type="button" class="inspector-btn" data-preset="c8-capacity-disabled">
          <strong>C8 · Uji batas kapasitas diubah (3) &amp; peringatan nonaktif</strong>
          <span>Buka Langkah 2 dengan peringatan kapasitas dimatikan (null)</span>
        </button>
        <button type="button" class="inspector-btn" data-preset="c8-ready-off">
          <strong>C8 · Selesai: Layanan siap dipublikasikan (Intake off)</strong>
          <span>1 Workspace, 1 Layanan siap dipublikasikan, Publikasi &amp; Intake nonaktif</span>
        </button>
        <button type="button" class="inspector-btn" data-preset="c9-public-vs-work">
          <strong>C9 · Pembanding: Halaman Publik vs Ruang Kerja</strong>
          <span>Lihat kanvas editorial hangat #fcfbf7 dan transisi ke kerja harian #f7f8f6</span>
        </button>
      </div>
    `
  }

  function renderMain() {
    const routes = {
      'access-denied': () => renderAccessDenied(),
      'client-commission': () => renderClientCommissionDetail(state.route.param),
      'client-dashboard': () => renderClientDashboard(),
      'public-service': () => renderPublicServicePreview(),
      'workspace-commission': () => renderWorkspaceCommissionDetail(state.route.param),
      'workspace-inbox': () => renderDesignerInbox(),
      'workspace-projects': () => renderWorkspaceProjects(),
      'workspace-services': () => renderWorkspaceServices(),
      'workspace-settings': () => renderWorkspaceSettings(),
      'workspace-setup': () => renderWorkspaceSetup(),
    }
    const handler = routes[state.route.name] || routes['client-dashboard']
    handler()
  }

  function renderAll() {
    document.title = getRouteTitle()
    renderHeader()
    renderMain()
    renderInspectorContent()
    if (activeModal && activeModal.dialog.id === 'mobile-nav-dialog') {
      renderMobileNavContent()
    }
  }

  function persistStep1(form) {
    const account = getAccount()
    const target = account.setupDraft || account.workspace
    const studioName = form.querySelector('#setup-studio-name').value.trim() || 'Studio Raka'
    const slugRaw = form.querySelector('#setup-slug').value.trim().toLowerCase()
    const timeZone = form.querySelector('#setup-timezone').value

    const errors = {}
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slugRaw)) {
      errors.designerSlug = 'Gunakan huruf kecil, angka, dan tanda hubung (contoh: raka-mahendra).'
    }
    const activeDays = target.workingHours.filter(h => h.enabled)
    if (activeDays.length === 0) {
      errors.workingHours = 'Pilih minimal satu hari kerja agar jadwal pengerjaan dapat dihitung.'
    } else if (activeDays.some(h => h.endTime <= h.startTime)) {
      errors.workingHours =
        'Jam selesai harus lebih akhir daripada jam mulai pada setiap hari aktif.'
    }

    if (Object.keys(errors).length > 0) {
      state.formErrors = errors
      renderMain()
      const firstInvalid = mainContent.querySelector('[aria-invalid="true"], .field-error')
      if (firstInvalid) {
        firstInvalid.focus()
      }
      return false
    }

    target.studioName = studioName
    target.designerSlug = slugRaw
    target.timeZone = timeZone
    if (account.setupDraft) {
      account.setupDraft.workspaceCreated = true
      account.setupDraft.workspaceRecordCount = 1
      account.setupDraft.savedSteps.workingHours = true
    }
    if (account.workspace) {
      account.workspace.studioName = studioName
      account.workspace.designerSlug = slugRaw
      account.workspace.timeZone = timeZone
    }
    state.formErrors = {}
    return true
  }

  function persistStep2(form) {
    const account = getAccount()
    const target = account.setupDraft || account.workspace
    if (target.capacityWarningsEnabled) {
      const input = form.querySelector('#setup-capacity-input')
      const parsed = Number.parseInt(input ? input.value : '2', 10)
      if (!Number.isInteger(parsed) || parsed < 1) {
        state.formErrors = {
          capacitySoftLimit: 'Masukkan angka minimal 1, atau matikan peringatan kapasitas.',
        }
        renderMain()
        const field = document.getElementById('setup-capacity-input')
        if (field) {
          field.focus()
        }
        return false
      }
      target.capacitySoftLimit = parsed
    } else {
      target.capacitySoftLimit = null
    }

    if (account.setupDraft) {
      account.setupDraft.workspaceCreated = true
      account.setupDraft.workspaceRecordCount = 1
      account.setupDraft.savedSteps.capacity = true
    }
    if (account.workspace) {
      account.workspace.capacityWarningsEnabled = target.capacityWarningsEnabled
      account.workspace.capacitySoftLimit = target.capacitySoftLimit
    }
    state.formErrors = {}
    return true
  }

  function persistStep3(form, markComplete) {
    const account = getAccount()
    const title = form.querySelector('#svc-title').value.trim()
    const description = form.querySelector('#svc-desc').value.trim()
    const basePrice = Number.parseInt(form.querySelector('#svc-price').value, 10)
    const estimatedTurnaroundDays = Math.max(
      1,
      Number.parseInt(form.querySelector('#svc-days').value, 10) || 5,
    )
    const includedRevisions = Math.max(
      0,
      Number.parseInt(form.querySelector('#svc-revisions').value, 10) || 0,
    )
    const commercialUsageFee = Math.max(
      0,
      Number.parseInt(form.querySelector('#svc-commercial').value, 10) || 0,
    )
    const terms = form.querySelector('#svc-terms').value.trim()

    const errors = {}
    if (!title) {
      errors.serviceTitle = 'Isi judul layanan agar klien langsung paham jenis karyanya.'
    }
    if (!Number.isInteger(basePrice) || basePrice < 10000) {
      errors.basePrice = 'Masukkan harga dasar minimal Rp10.000.'
    }

    if (Object.keys(errors).length > 0) {
      state.formErrors = errors
      renderMain()
      const firstInvalid = mainContent.querySelector('[aria-invalid="true"]')
      if (firstInvalid) {
        firstInvalid.focus()
      }
      return false
    }

    const derivedSlug =
      title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'layanan-pertama'

    const updatedSvc = {
      id: 'svc-first-1',
      basePrice,
      commercialUsageFee,
      description,
      estimatedTurnaroundDays,
      includedRevisions,
      intakeOpen: false,
      published: false,
      slug: derivedSlug,
      terms,
      title,
    }

    if (account.setupDraft) {
      account.setupDraft.firstService = updatedSvc
      account.setupDraft.workspaceCreated = true
      account.setupDraft.workspaceRecordCount = 1
      account.setupDraft.serviceRecordCount = 1
      if (markComplete) {
        account.setupDraft.savedSteps.workingHours = true
        account.setupDraft.savedSteps.capacity = true
        account.setupDraft.savedSteps.firstService = true
        account.setupDraft.completed = true
        account.workspace = {
          id: `ws-${account.id}`,
          activeProjects: [],
          capacitySoftLimit: account.setupDraft.capacitySoftLimit,
          capacityWarningsEnabled: account.setupDraft.capacityWarningsEnabled,
          currency: 'IDR',
          designerSlug: account.setupDraft.designerSlug,
          inboxItems: [],
          intakeOpen: false,
          services: [updatedSvc],
          studioName: account.setupDraft.studioName,
          timeZone: account.setupDraft.timeZone,
          workingHours: account.setupDraft.workingHours.map(h => ({ ...h })),
        }
      }
    } else if (account.workspace) {
      account.workspace.services[0] = {
        ...account.workspace.services[0],
        ...updatedSvc,
        id: account.workspace.services[0].id,
        intakeOpen: false,
        published: false,
      }
    }

    state.formErrors = {}
    return true
  }

  function applySetupPreset(preset) {
    state.activeAccountId = 'raka'
    const draft = state.accounts.raka.setupDraft
    if (preset === 'c7-setup-start') {
      state.setupStep = 1
      navigate('workspace-setup')
      return
    }
    draft.workspaceCreated = true
    draft.workspaceRecordCount = 1
    draft.savedSteps.workingHours = true
    draft.savedSteps.capacity = true
    if (preset === 'c7-interrupted') {
      draft.capacitySoftLimit = 3
      navigate('client-dashboard')
      return
    }
    if (preset === 'c7-resume') {
      draft.capacitySoftLimit = 3
      state.setupStep = 3
      navigate('workspace-setup')
      return
    }
    if (preset === 'c8-capacity-disabled') {
      draft.capacityWarningsEnabled = false
      draft.capacitySoftLimit = null
      state.setupStep = 2
      navigate('workspace-setup')
      return
    }
    draft.serviceRecordCount = 1
    draft.completed = true
    draft.savedSteps = { capacity: true, firstService: true, workingHours: true }
    draft.capacitySoftLimit = 3
    const firstReadySvc = {
      ...draft.firstService,
      id: 'svc-raka-1',
      intakeOpen: false,
      published: false,
    }
    state.accounts.raka.workspace = {
      id: 'ws-raka',
      activeProjects: [],
      capacitySoftLimit: 3,
      capacityWarningsEnabled: true,
      currency: 'IDR',
      designerSlug: draft.designerSlug,
      inboxItems: [],
      intakeOpen: false,
      services: [firstReadySvc],
      studioName: draft.studioName,
      timeZone: draft.timeZone,
      workingHours: draft.workingHours.map(h => ({ ...h })),
    }
    navigate('workspace-services')
  }

  function applyPreset(preset) {
    clearToasts()
    state = buildInitialState()
    if (preset.startsWith('c7-') || preset.startsWith('c8-')) {
      applySetupPreset(preset)
      return
    }
    const actions = {
      'a1-empty': () => {
        state.activeAccountId = 'raka'
        navigate('client-dashboard')
      },
      'a1-populated': () => {
        state.activeAccountId = 'damar'
        navigate('client-dashboard')
      },
      'a2-switch': () => {
        state.activeAccountId = 'damar'
        state.inboxTab = 'actionable'
        navigate('workspace-inbox')
        showToast('Beralih ke Ruang Kerja Aksara Rupa', 'Tidak perlu masuk ulang.')
      },
      'a3-denied': () => {
        state.activeAccountId = 'damar'
        navigate('client-commission', 'stiker-bima-privat')
      },
      'b4-inbox-default': () => {
        state.activeAccountId = 'damar'
        state.inboxTab = 'actionable'
        navigate('workspace-inbox')
      },
      'b5-detail-clarification': () => {
        state.activeAccountId = 'damar'
        navigate('workspace-commission', 'label-sabun-mita')
      },
      'b5-detail-failed': () => {
        state.activeAccountId = 'damar'
        navigate('workspace-commission', 'poster-konser-larasati')
      },
      'b5-detail-followup': () => {
        state.activeAccountId = 'damar'
        navigate('workspace-commission', 'kemasan-cokelat-hendro')
      },
      'b5-detail-proposal': () => {
        state.activeAccountId = 'damar'
        navigate('workspace-commission', 'sampul-buku-bagus')
      },
      'b5-inbox-waiting': () => {
        state.activeAccountId = 'damar'
        state.inboxTab = 'waiting'
        navigate('workspace-inbox')
      },
      'c9-public-vs-work': () => {
        state.activeAccountId = 'damar'
        navigate('public-service')
      },
    }
    if (actions[preset]) {
      actions[preset]()
    }
  }

  function handleContextSwitch(dest) {
    const account = getAccount()
    if (dest === 'client') {
      navigate('client-dashboard')
      announce('Beralih ke Dashboard Klien tanpa masuk ulang.')
      return
    }
    if (dest === 'designer' && hasWorkspace(account)) {
      state.inboxTab = 'actionable'
      navigate('workspace-inbox')
      announce(`Beralih ke Ruang Kerja ${account.workspace.studioName} tanpa masuk ulang.`)
      return
    }
    if (dest === 'setup') {
      if (hasUnfinishedSetup(account)) {
        const steps = account.setupDraft.savedSteps
        state.setupStep = !steps.workingHours ? 1 : !steps.capacity ? 2 : 3
      } else {
        state.setupStep = 1
      }
      navigate('workspace-setup')
    }
  }

  function syncSetupCapacity(account, enabled, limit) {
    const model = account.setupDraft || account.workspace
    model.capacityWarningsEnabled = enabled
    model.capacitySoftLimit = limit
    if (account.workspace && account.setupDraft) {
      account.workspace.capacityWarningsEnabled = enabled
      account.workspace.capacitySoftLimit = limit
    }
    renderMain()
  }

  function handleSaveAndPause(stepNum) {
    const form = mainContent.querySelector('form')
    const ok =
      stepNum === 1
        ? persistStep1(form)
        : stepNum === 2
          ? persistStep2(form)
          : persistStep3(form, false)
    if (ok) {
      navigate('client-dashboard')
      showToast(
        'Progres penyiapan tersimpan',
        'Kamu bisa melanjutkan kapan saja tanpa membuat duplikat.',
      )
    }
  }

  function handleSetupAction(action, target) {
    const account = getAccount()
    if (action === 'start-setup' || action === 'resume-setup') {
      handleContextSwitch('setup')
      return true
    }
    if (action === 'revisit-setup-hours' || action === 'revisit-setup-service') {
      state.setupStep = action === 'revisit-setup-hours' ? 1 : 3
      navigate('workspace-setup')
      return true
    }
    if (action === 'toggle-setup-capacity') {
      const model = account.setupDraft || account.workspace
      const nextEnabled = !model.capacityWarningsEnabled
      syncSetupCapacity(account, nextEnabled, nextEnabled ? 2 : null)
      announce(
        nextEnabled
          ? 'Peringatan kapasitas diaktifkan dengan batas 2.'
          : 'Peringatan kapasitas dinonaktifkan.',
      )
      return true
    }
    if (action === 'setup-cap-dec' || action === 'setup-cap-inc') {
      const model = account.setupDraft || account.workspace
      const current = model.capacitySoftLimit || 2
      const next = action === 'setup-cap-inc' ? Math.min(12, current + 1) : Math.max(1, current - 1)
      syncSetupCapacity(account, true, next)
      announce(`Batas kapasitas lunak diatur ke ${next}.`)
      return true
    }
    if (action === 'save-and-pause') {
      handleSaveAndPause(Number.parseInt(target.dataset.step, 10))
      return true
    }
    return false
  }

  function handleWorkspaceAction(action, target) {
    const account = getAccount()
    if (action === 'start-manual-draft') {
      const item = account.workspace.inboxItems.find(i => i.slug === target.dataset.slug)
      if (item) {
        item.manualDraftStarted = true
        renderMain()
        showToast('Draf manual siap diisi', 'Brief dan lampiran klien tetap aman tersimpan.')
      }
      return true
    }
    if (action === 'retry-analysis') {
      const item = account.workspace.inboxItems.find(i => i.slug === target.dataset.slug)
      if (item) {
        item.retried = true
        renderMain()
        showToast('Analisis ulang diantrekan', 'Draf manual kamu tidak akan tertimpa.')
      }
      return true
    }
    if (action === 'ack-draft-review') {
      showToast(
        'Draf ditandai selesai ditinjau',
        'Pengiriman Proposal dan pemesanan slot dilakukan secara terpisah.',
      )
      return true
    }
    if (action === 'toggle-settings-capacity') {
      const ws = account.workspace
      ws.capacityWarningsEnabled = !ws.capacityWarningsEnabled
      ws.capacitySoftLimit = ws.capacityWarningsEnabled ? 2 : null
      renderMain()
      showToast(
        ws.capacityWarningsEnabled
          ? 'Peringatan kapasitas aktif (batas 2)'
          : 'Peringatan kapasitas nonaktif',
      )
      return true
    }
    if (action === 'settings-cap-dec' || action === 'settings-cap-inc') {
      const ws = account.workspace
      const current = ws.capacitySoftLimit || 2
      ws.capacitySoftLimit =
        action === 'settings-cap-inc' ? Math.min(12, current + 1) : Math.max(1, current - 1)
      renderMain()
      showToast(`Batas kapasitas disimpan: ${ws.capacitySoftLimit}`)
      return true
    }
    return false
  }

  function handleModalControlClicks(target) {
    if (target.hasAttribute('data-close-modal')) {
      closeModal(true)
      return true
    }
    if (target.id === 'inspector-trigger-btn') {
      renderInspectorContent()
      openModal('inspector-drawer-backdrop', 'inspector-drawer', target)
      return true
    }
    if (target.id === 'inspector-reset-btn') {
      state = buildInitialState()
      closeModal(false)
      renderAll()
      showToast('Data prototipe diatur ulang')
      return true
    }
    if (target.id === 'context-menu-trigger') {
      openContextMenu(target, document.getElementById('context-menu-popup'))
      return true
    }
    if (target.id === 'mobile-menu-trigger') {
      renderMobileNavContent()
      openModal('mobile-nav-backdrop', 'mobile-nav-dialog', target)
      return true
    }
    if (target.id === 'bypass-confirm-btn') {
      const item = getAccount().workspace.inboxItems.find(i => i.slug === state.bypassTargetId)
      if (item) {
        item.bypassed = true
        item.statusLabel = 'Draf manual siap'
        item.statusTone = 'success'
        item.statusIcon = 'check'
        item.bucket = 'actionable'
        item.reason = 'Klarifikasi dilewati oleh Desainer. Siap menyusun draf Proposal dari Brief.'
        item.actionLabel = 'Susun draf Proposal'
      }
      closeModal(true)
      renderAll()
      showToast('Klarifikasi dilewati', 'Kamu bisa langsung menyusun draf Proposal.')
      return true
    }
    return false
  }

  function handleNavigationDataset(target, event) {
    if (target.dataset.preset) {
      applyPreset(target.dataset.preset)
      return true
    }
    if (target.dataset.action === 'brand-home' || target.dataset.action === 'leave-public') {
      event.preventDefault()
      navigate(hasWorkspace(getAccount()) ? 'workspace-inbox' : 'client-dashboard')
      return true
    }
    if (target.dataset.switchContext) {
      handleContextSwitch(target.dataset.switchContext)
      return true
    }
    if (target.dataset.nav) {
      if (target.dataset.nav === 'workspace-inbox') {
        state.inboxTab = 'actionable'
      }
      navigate(target.dataset.nav)
      return true
    }
    if (target.dataset.openClientCommission) {
      navigate('client-commission', target.dataset.openClientCommission)
      return true
    }
    if (target.dataset.openWorkspaceCommission) {
      navigate('workspace-commission', target.dataset.openWorkspaceCommission)
      return true
    }
    return false
  }

  function handleDatasetClicks(target, event) {
    if (handleNavigationDataset(target, event)) {
      return
    }
    if (target.dataset.inboxTab) {
      state.inboxTab = target.dataset.inboxTab
      renderMain()
      const activeTab = document.getElementById(`tab-${state.inboxTab}`)
      if (activeTab) {
        activeTab.focus()
      }
      announce(`Filter Inbox: ${activeTab ? activeTab.textContent.trim() : state.inboxTab}`)
      return
    }
    if (target.dataset.copyLink) {
      showToast('Tautan privat disalin', 'Hanya Akun pemilik Komisi yang dapat membukanya.')
      return
    }
    if (target.dataset.openBypass) {
      state.bypassTargetId = target.dataset.openBypass
      openModal('bypass-dialog-backdrop', 'bypass-dialog', target, '#bypass-cancel-btn')
      return
    }
    if (target.dataset.setupStep) {
      state.setupStep = Number.parseInt(target.dataset.setupStep, 10) || 1
      state.formErrors = {}
      renderMain()
      return
    }
    if (target.dataset.action && !handleSetupAction(target.dataset.action, target)) {
      handleWorkspaceAction(target.dataset.action, target)
    }
  }

  document.addEventListener('click', event => {
    const target = event.target.closest('button, a')
    if (openMenuEl && !event.target.closest('.menu-wrap')) {
      closeContextMenu(false)
    }
    if (
      event.target.classList.contains('dialog-backdrop') ||
      event.target.classList.contains('drawer-backdrop')
    ) {
      closeModal(true)
      return
    }
    if (!target || handleModalControlClicks(target)) {
      return
    }
    handleDatasetClicks(target, event)
  })

  document.addEventListener('submit', event => {
    const form = event.target
    if (form.id === 'setup-step-1-form') {
      event.preventDefault()
      if (persistStep1(form)) {
        state.setupStep = 2
        renderAll()
        window.scrollTo({ behavior: 'auto', top: 0 })
        showToast('Jam Kerja tersimpan', 'Lanjut mengatur batas kapasitas lunak.')
      }
    } else if (form.id === 'setup-step-2-form') {
      event.preventDefault()
      if (persistStep2(form)) {
        state.setupStep = 3
        renderAll()
        window.scrollTo({ behavior: 'auto', top: 0 })
        showToast('Batas kapasitas tersimpan', 'Lanjut melengkapi draf layanan pertama.')
      }
    } else if (form.id === 'setup-step-3-form') {
      event.preventDefault()
      if (persistStep3(form, true)) {
        navigate('workspace-services')
        showToast(
          'Penyiapan Ruang Kerja selesai',
          'Layanan pertama siap dipublikasikan. Publikasi dan Intake tetap nonaktif.',
        )
      }
    }
  })

  function updateWorkingHourField(model, dayKey, field, value) {
    const row = model.workingHours.find(h => h.dayOfWeek === dayKey)
    if (!row) {
      return
    }
    row[field] = value
    if (field === 'enabled') {
      renderMain()
    }
  }

  document.addEventListener('change', event => {
    const target = event.target
    const account = getAccount()
    const model = account.setupDraft || account.workspace

    if (model && target.dataset.hourToggle) {
      updateWorkingHourField(model, target.dataset.hourToggle, 'enabled', target.checked)
      return
    }
    if (model && target.dataset.hourStart) {
      updateWorkingHourField(model, target.dataset.hourStart, 'startTime', target.value)
      return
    }
    if (model && target.dataset.hourEnd) {
      updateWorkingHourField(model, target.dataset.hourEnd, 'endTime', target.value)
      return
    }
    if (target.dataset.action === 'settings-cap-input' && account.workspace) {
      const parsed = Number.parseInt(target.value, 10)
      if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 12) {
        account.workspace.capacitySoftLimit = parsed
        renderMain()
        showToast(`Batas kapasitas disimpan: ${parsed}`)
      }
    }
  })

  function handleModalTabTrap(event) {
    const focusables = getFocusable(activeModal.dialog)
    if (focusables.length === 0) {
      event.preventDefault()
      return
    }
    const first = focusables[0]
    const last = focusables[focusables.length - 1]
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

  function handleMenuArrowKeys(event) {
    const items = Array.from(
      openMenuEl.popup.querySelectorAll('[role="menuitemradio"], [role="menuitem"]'),
    )
    if (items.length === 0) {
      return
    }
    event.preventDefault()
    const idx = items.indexOf(document.activeElement)
    const nextIdxMap = {
      ArrowDown: (idx + 1) % items.length,
      ArrowUp: (idx - 1 + items.length) % items.length,
      End: items.length - 1,
      Home: 0,
    }
    items[nextIdxMap[event.key]].focus()
  }

  function handleTabsArrowKeys(event, tabEl) {
    const tablist = tabEl.closest('[role="tablist"]')
    if (!tablist) {
      return
    }
    const tabs = Array.from(tablist.querySelectorAll('[role="tab"]'))
    const idx = tabs.indexOf(tabEl)
    if (idx === -1) {
      return
    }
    event.preventDefault()
    const nextIdxMap = {
      ArrowLeft: (idx - 1 + tabs.length) % tabs.length,
      ArrowRight: (idx + 1) % tabs.length,
      End: tabs.length - 1,
      Home: 0,
    }
    const nextTab = tabs[nextIdxMap[event.key]]
    if (nextTab && nextTab.dataset.inboxTab) {
      state.inboxTab = nextTab.dataset.inboxTab
      renderMain()
      const focused = document.getElementById(nextTab.id)
      if (focused) {
        focused.focus()
      }
    }
  }

  function toggleInspectorShortcut() {
    if (activeModal && activeModal.dialog.id === 'inspector-drawer') {
      closeModal(true)
    } else {
      renderInspectorContent()
      openModal('inspector-drawer-backdrop', 'inspector-drawer', inspectorTriggerBtn)
    }
  }

  function handleEscapeKey(event) {
    if (openMenuEl) {
      event.preventDefault()
      closeContextMenu(true)
    } else if (activeModal) {
      event.preventDefault()
      closeModal(true)
    }
  }

  document.addEventListener('keydown', event => {
    if (event.altKey && event.key.toLowerCase() === 'p') {
      event.preventDefault()
      toggleInspectorShortcut()
      return
    }
    if (event.key === 'Escape') {
      handleEscapeKey(event)
      return
    }
    if (activeModal && event.key === 'Tab') {
      handleModalTabTrap(event)
      return
    }
    if (openMenuEl && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      handleMenuArrowKeys(event)
      return
    }
    const tabEl = event.target.closest('[role="tab"]')
    if (tabEl && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
      handleTabsArrowKeys(event, tabEl)
    }
  })

  if (new URLSearchParams(window.location.search).get('capture') === 'clean') {
    document.body.dataset.capture = 'clean'
  }
  renderAll()
}

initM02Prototype()
