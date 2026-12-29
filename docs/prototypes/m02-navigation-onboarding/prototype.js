'use strict'

/**
 * M02.1 Design Reference Interactive Prototype (Revision 2) Selected architecture:
 *
 * - Navigation: Nav B (Collapsible Designer Sidebar + Slim Header; simple Client Dashboard)
 * - Onboarding: Setup B (One-Question-at-a-Time + Compact Live Preview on Steps 4 & 5, M04 #74
 *   add-ons)
 * - Copy: In-context casual Bahasa Indonesia aligned with DESIGN.md & PR #124
 * - Controls: Mapped 1:1 to @base-ui/react (Menu, Tabs, Dialog, AlertDialog, Switch, Field, Toast)
 */

function initM02Prototype() {
  const DAYS_META = [
    { key: 'monday', label: 'Senin', short: 'Sen' },
    { key: 'tuesday', label: 'Selasa', short: 'Sel' },
    { key: 'wednesday', label: 'Rabu', short: 'Rab' },
    { key: 'thursday', label: 'Kamis', short: 'Kam' },
    { key: 'friday', label: 'Jumat', short: 'Jum' },
    { key: 'saturday', label: 'Sabtu', short: 'Sab' },
    { key: 'sunday', label: 'Minggu', short: 'Min' },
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
    inbox:
      '<polyline points="22 12 16 12 14 15 10 15 8 12 2 12" /><path d="M5.4 5.1 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.4-6.9A2 2 0 0 0 16.8 4H7.2a2 2 0 0 0-1.8 1.1Z" />',
    layers:
      '<polygon points="12 2 2 7 12 12 22 7 12 2" /><polyline points="2 12 12 17 22 12" /><polyline points="2 17 12 22 22 17" />',
    messageQuestion:
      '<path d="M21 12a8 8 0 0 1-8 8H6l-3 2 1-5a8 8 0 1 1 17-5Z" /><path d="M9.8 9.5a2.3 2.3 0 0 1 4.4.8c0 1.5-2.2 2-2.2 3.2" /><path d="M12 16.5h.01" />',
    panelLeft:
      '<rect x="3" y="3" width="18" height="18" rx="2" /><line x1="9" y1="3" x2="9" y2="21" />',
    settings:
      '<circle cx="12" cy="12" r="3" /><path d="M12 2v3" /><path d="M12 19v3" /><path d="M2 12h3" /><path d="M19 12h3" />',
  }

  const SIDEBAR_ITEMS = [
    { id: 'workspace-inbox', icon: 'inbox', label: 'Inbox' },
    { id: 'workspace-projects', icon: 'briefcase', label: 'Project' },
    { id: 'workspace-services', icon: 'layers', label: 'Layanan' },
    { id: 'workspace-settings', icon: 'settings', label: 'Pengaturan' },
  ]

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

  function createDefaultWorkingDays() {
    return ['monday', 'tuesday', 'wednesday', 'thursday', 'friday']
  }

  function summarizeWorkingHours(days, startTime, endTime) {
    const picked = DAYS_META.filter(d => days.includes(d.key))
    if (picked.length === 0) {
      return 'Belum pilih hari kerja'
    }
    const dayStr =
      picked.length === 5 && picked[0].key === 'monday' && picked[4].key === 'friday'
        ? 'Sen–Jum'
        : picked.map(d => d.short).join(', ')
    return `${dayStr}, ${startTime}–${endTime} WIB`
  }

  function getCapacityDemoCopy(enabled, limit) {
    if (!enabled || limit === null) {
      return {
        text: 'Peringatan dimatikan. Kamu tidak akan melihat pengingat saat slot penuh, dan bisa menyalakannya lagi kapan saja di Pengaturan.',
        tone: 'off',
      }
    }
    const total = 3
    if (total > limit) {
      return {
        text: 'Besok ada 2 project dan 1 slot yang sudah dipesan. Totalnya 3, jadi Beresin kasih peringatan. Kamu tetap bisa lanjut.',
        tone: 'warn',
      }
    }
    return {
      text: `Besok ada 2 project dan 1 slot yang sudah dipesan. Totalnya 3, masih dalam batasmu (${limit}), jadi belum muncul peringatan.`,
      tone: 'calm',
    }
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
        endTime: '17:00',
        intakeOpen: false,
        savedStepCount: 0,
        servicePublished: false,
        serviceRecordCount: 0,
        startTime: '09:00',
        studioName: 'Studio Raka',
        timeZone: 'Asia/Jakarta',
        workingDays: createDefaultWorkingDays(),
        workspaceCreated: false,
        workspaceRecordCount: 0,
        firstService: {
          addonEnabled: true,
          addonExtraDays: 1,
          addonLabel: 'File sumber siap cetak (.ai / PDF)',
          addonPrice: 150000,
          basePrice: 950000,
          estimatedTurnaroundDays: 5,
          includedRevisions: 2,
          slug: 'kemasan-keramik-lokal',
          title: 'Kemasan Keramik Lokal · Dieline Cetak',
          description:
            'Desain struktur kemasan dan file dieline (.ai / PDF) siap potong untuk produk keramik atau kriya rumahan, lengkap dengan panduan lipat dan warna.',
          terms:
            'File dieline siap potong (.ai dan PDF) serta panduan lipat dikirim setelah persetujuan akhir. Ketentuan file sumber mengikuti rincian di Proposal.',
        },
      },
    }
  }

  function createDamarInboxItems() {
    return [
      {
        actionLabel: 'Cek brief & bikin draft',
        bucket: 'actionable',
        clientName: 'Larasati Putri',
        destinationNote: 'Buka brief untuk susun draft manual atau coba ulang',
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
          'File referensi tidak terbaca otomatis setelah percobaan ulang. Brief asli tetap utuh dan kamu bisa langsung menyusun draft Proposal secara manual.',
        reason:
          'Lampiran referensi tidak terbaca otomatis. Brief dan 2 file klien tetap aman tersimpan.',
      },
      {
        actionLabel: 'Buka draft Proposal',
        bucket: 'actionable',
        clientName: 'Hendro Kusuma',
        destinationNote: 'Cek draft rekomendasi sebelum mengirim Proposal',
        kind: 'suggested_followup',
        serviceTitle: 'Kemasan Cokelat Artisan · Dieline Cetak',
        slug: 'kemasan-cokelat-hendro',
        statusIcon: 'sparkles',
        statusLabel: 'Draft siap dicek',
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
          amount: 1400000,
          basePrice: 1200000,
          deliveryDate: '6 Jan',
          overlapCount: 1,
          revisions: 2,
          startDate: '2 Jan',
        },
        reason:
          'Draft rekomendasi Rp1.400.000 untuk 2–6 Jan sudah siap kamu cek sebelum mengirim Proposal.',
      },
      {
        actionLabel: 'Lihat pertanyaan',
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
          '2 pertanyaan soal cakupan cetak dan ukuran kemasan terkirim 28 Des, 11:10 WIB. Menunggu balasan klien.',
      },
      {
        actionLabel: 'Pantau Proposal & slot',
        bucket: 'waiting',
        clientName: 'Bagus Pratama',
        destinationNote: 'Lihat rincian Proposal v1 dan slot aktif',
        kind: 'waiting_proposal',
        reason: 'Proposal v1 (Rp1.400.000) aktif bersama slot 5–9 Jan sampai 30 Des, 15:00 WIB.',
        serviceTitle: 'Sampul Buku Esai · Cetak Offset',
        slug: 'sampul-buku-bagus',
        statusIcon: 'fileClock',
        statusLabel: 'Menunggu jawaban Proposal',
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
          holdStatus: 'Slot dipesan sementara',
          revisions: 2,
          sentAt: '27 Des, 15:00 WIB',
          startDate: '5 Jan',
          version: 1,
        },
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
          statusLabel: 'Menunggu balasanmu',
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
          summaryMeta: 'Rp1.250.000 · Berlaku sampai 1 Jan, 14:00 WIB',
          updatedAt: '28 Des, 18:40 WIB',
          briefSummary:
            'Sampul depan, belakang, dan punggung zine ukuran A5 cetak risograf dua warna untuk rilis Januari.',
          proposal: {
            amount: 1250000,
            deliveryDate: '9 Jan',
            revisions: 2,
            startDate: '3 Jan',
            usageRights: 'Cetakan pertama 300 eksemplar + promosi digital',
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
        endTime: '17:00',
        inboxItems: createDamarInboxItems(),
        intakeOpen: false,
        startTime: '09:00',
        studioName: 'Aksara Rupa',
        timeZone: 'Asia/Jakarta',
        workingDays: createDefaultWorkingDays(),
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
            addonEnabled: true,
            addonExtraDays: 1,
            addonLabel: 'Adaptasi ukuran banner cetak',
            addonPrice: 200000,
            basePrice: 1200000,
            estimatedTurnaroundDays: 5,
            includedRevisions: 2,
            intakeOpen: false,
            published: false,
            slug: 'poster-konser-a3',
            title: 'Poster Konser A3 · 300 DPI',
            description:
              'Poster pertunjukan musik atau teater siap cetak ukuran A3 300 DPI dan versi adaptasi rasio cerita untuk promosi kanal digital.',
            terms:
              'File cetak CMYK 300 DPI dan versi adaptasi 9:16 dikirim setelah Proposal disetujui. File sumber dan ruang lingkup pemakaian mengikuti kesepakatan Proposal.',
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
      sidebarCollapsed: false,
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
  const appBody = document.getElementById('app-body')
  const siteHeader = document.getElementById('site-header')
  const workspaceSidebar = document.getElementById('workspace-sidebar')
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

  function isWorkspaceSidebarRoute(routeName) {
    return [
      'workspace-inbox',
      'workspace-commission',
      'workspace-services',
      'workspace-settings',
      'workspace-projects',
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
    el.querySelector('.toast-dismiss').addEventListener('click', () => el.remove())
    toastViewport.appendChild(el)
    announce(desc ? `${title}. ${desc}` : title, variant === 'danger')
    if (variant !== 'danger') {
      window.setTimeout(() => {
        if (el.isConnected) {
          el.remove()
        }
      }, 4600)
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

  function getActiveActionableCount(account) {
    if (!account.workspace) {
      return 0
    }
    return account.workspace.inboxItems.filter(item => item.bucket === 'actionable').length
  }

  function getRouteSectionLabel() {
    const map = {
      'workspace-commission': 'Inbox',
      'workspace-inbox': 'Inbox',
      'workspace-projects': 'Project',
      'workspace-services': 'Layanan',
      'workspace-settings': 'Pengaturan',
    }
    return map[state.route.name] || 'Inbox'
  }

  function getRouteTitle() {
    const account = getAccount()
    const studio = account.workspace ? account.workspace.studioName : 'Workspace'
    const map = {
      'access-denied': 'Akses Ditolak · Beresin',
      'client-commission': 'Detail Komisi Privat · Beresin',
      'client-dashboard': 'Dashboard Klien · Beresin',
      'public-service': 'Pratinjau Halaman Layanan Publik · Beresin',
      'workspace-commission': `Detail Permintaan · ${studio} · Beresin`,
      'workspace-inbox': `Inbox · ${studio} · Beresin`,
      'workspace-projects': `Project · ${studio} · Beresin`,
      'workspace-services': `Layanan · ${studio} · Beresin`,
      'workspace-settings': `Pengaturan · ${studio} · Beresin`,
      'workspace-setup': 'Siapkan Workspace · Beresin',
    }
    return map[state.route.name] || 'Beresin'
  }

  function buildContextMenuHtml(account, inWorkspaceContext) {
    const ownsWorkspace = hasWorkspace(account)
    const unfinished = hasUnfinishedSetup(account)
    const designerOption = ownsWorkspace
      ? `
        <button
          type="button"
          class="menu-item"
          role="menuitemradio"
          aria-checked="${inWorkspaceContext ? 'true' : 'false'}"
          data-switch-context="designer"
        >
          <span class="menu-item-text">
            <span class="menu-item-title">Workspace · ${escapeHtml(account.workspace.studioName)}</span>
            <span class="menu-item-desc">Inbox, Project, Layanan, dan Pengaturan</span>
          </span>
          ${inWorkspaceContext ? iconSvg('check', 16) : ''}
        </button>
      `
      : `
        <div class="menu-divider" role="separator"></div>
        <button type="button" class="menu-item" role="menuitem" data-switch-context="setup">
          <span class="menu-item-text">
            <span class="menu-item-title">${unfinished ? 'Lanjutkan siapkan workspace' : 'Siapkan workspace Desainer'}</span>
            <span class="menu-item-desc">${unfinished ? `Progres tersimpan sampai langkah ${account.setupDraft.savedStepCount} dari 5` : 'Atur jam kerja, batas project, dan draft layanan pertama'}</span>
          </span>
          ${iconSvg('chevronRight', 16)}
        </button>
      `

    return `
      <div class="menu-section-label">Pindah ruang kerja</div>
      <button
        type="button"
        class="menu-item"
        role="menuitemradio"
        aria-checked="${inWorkspaceContext ? 'false' : 'true'}"
        data-switch-context="client"
      >
        <span class="menu-item-text">
          <span class="menu-item-title">Dashboard Klien</span>
          <span class="menu-item-desc">Pantau semua komisi milikmu lintas desainer</span>
        </span>
        ${inWorkspaceContext ? '' : iconSvg('check', 16)}
      </button>
      ${designerOption}
    `
  }

  function renderPublicHeader(account) {
    const backLabel = hasWorkspace(account) ? 'Kembali ke workspace' : 'Kembali ke Dashboard Klien'
    siteHeader.innerHTML = `
      <div class="topbar-inner">
        <div class="topbar-left">
          <a href="#public-top" class="brand-link" data-action="brand-home">
            <img class="brand-mark" src="./assets/beresin-mark.svg" alt="" width="23" height="21" />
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

  function renderWorkspaceSlimHeader(account) {
    const ws = account.workspace
    const monogram = getInitials(ws.studioName, 'WS')
    const sectionLabel = getRouteSectionLabel()
    siteHeader.innerHTML = `
      <div class="topbar-inner">
        <div class="topbar-left">
          <a href="#top" class="brand-link" data-action="brand-home">
            <img class="brand-mark" src="./assets/beresin-mark.svg" alt="" width="23" height="21" />
            <span class="brand-wordmark">beresin</span>
          </a>
          <button
            type="button"
            id="sidebar-collapse-btn"
            class="sidebar-toggle-btn"
            aria-expanded="${!state.sidebarCollapsed}"
            aria-label="${state.sidebarCollapsed ? 'Buka sidebar' : 'Lipat sidebar'}"
            title="${state.sidebarCollapsed ? 'Buka sidebar' : 'Lipat sidebar'}"
          >
            ${iconSvg('panelLeft', 17)}
          </button>
          <span class="chip mobile-only">${escapeHtml(monogram)} · ${escapeHtml(ws.studioName)}</span>
          <span class="header-breadcrumb">${escapeHtml(ws.studioName)} / <strong>${escapeHtml(sectionLabel)}</strong></span>
        </div>
        <div class="topbar-right">
          <div class="menu-wrap desktop-only">
            <button
              type="button"
              id="context-menu-trigger"
              class="context-trigger"
              data-context="designer"
              aria-haspopup="menu"
              aria-expanded="false"
              aria-controls="context-menu-popup"
            >
              <span class="context-monogram" aria-hidden="true">${escapeHtml(monogram)}</span>
              <span class="context-trigger-label">${escapeHtml(ws.studioName)}</span>
              ${iconSvg('chevronDown', 15)}
            </button>
            <div id="context-menu-popup" class="menu-popup" role="menu" aria-labelledby="context-menu-trigger" hidden>
              ${buildContextMenuHtml(account, true)}
            </div>
          </div>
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
          </button>
        </div>
      </div>
    `
  }

  function renderSimpleHeader(account) {
    const inSetup = state.route.name === 'workspace-setup'
    const draftStudio = account.setupDraft ? account.setupDraft.studioName : 'Studio'
    const contextLabel = inSetup ? 'Siapkan workspace' : 'Dashboard Klien'
    const monogram = inSetup ? getInitials(draftStudio, 'SR') : 'KL'
    siteHeader.innerHTML = `
      <div class="topbar-inner">
        <div class="topbar-left">
          <a href="#top" class="brand-link" data-action="brand-home">
            <img class="brand-mark" src="./assets/beresin-mark.svg" alt="" width="23" height="21" />
            <span class="brand-wordmark">beresin</span>
          </a>
          <span class="topbar-divider" aria-hidden="true"></span>
          <div class="menu-wrap">
            <button
              type="button"
              id="context-menu-trigger"
              class="context-trigger"
              data-context="${inSetup ? 'designer' : 'client'}"
              aria-haspopup="menu"
              aria-expanded="false"
              aria-controls="context-menu-popup"
            >
              <span class="context-monogram" aria-hidden="true">${escapeHtml(monogram)}</span>
              <span class="context-trigger-label">${escapeHtml(contextLabel)}</span>
              ${iconSvg('chevronDown', 15)}
            </button>
            <div id="context-menu-popup" class="menu-popup" role="menu" aria-labelledby="context-menu-trigger" hidden>
              ${buildContextMenuHtml(account, inSetup)}
            </div>
          </div>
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
          </button>
        </div>
      </div>
    `
  }

  function renderSidebar(account) {
    const showSidebar = isWorkspaceSidebarRoute(state.route.name) && hasWorkspace(account)
    appBody.dataset.hasSidebar = showSidebar ? 'true' : 'false'
    appBody.dataset.collapsed = state.sidebarCollapsed ? 'true' : 'false'
    workspaceSidebar.hidden = !showSidebar
    if (!showSidebar) {
      workspaceSidebar.innerHTML = ''
      return
    }

    const actionableCount = getActiveActionableCount(account)
    const hasRequests = account.workspace.inboxItems.length > 0
    const statusLabel = hasRequests ? 'Brief baru: Dijeda' : 'Intake: Nonaktif'
    const statusTitle = hasRequests
      ? 'Brief baru sedang dijeda; permintaan yang sudah masuk tetap berjalan.'
      : 'Publikasi dan penerimaan brief masih nonaktif.'

    const navButtons = SIDEBAR_ITEMS.map(item => {
      const isActive =
        state.route.name === item.id ||
        (item.id === 'workspace-inbox' && state.route.name === 'workspace-commission')
      const badgeHtml =
        item.id === 'workspace-inbox' && actionableCount > 0
          ? `<span class="nav-count" aria-label="${actionableCount} perlu tindakan">${actionableCount}</span><span class="rail-dot" aria-hidden="true"></span>`
          : ''
      return `
        <button
          type="button"
          class="sidebar-nav-btn"
          data-nav="${item.id}"
          aria-label="${escapeHtml(item.label)}"
          title="${escapeHtml(item.label)}"
          ${isActive ? 'aria-current="page"' : ''}
        >
          <span class="sidebar-nav-left">
            ${iconSvg(item.icon, 17)}
            <span class="sidebar-label">${escapeHtml(item.label)}</span>
          </span>
          ${badgeHtml}
        </button>
      `
    }).join('')

    workspaceSidebar.innerHTML = `
      <nav class="sidebar-nav" aria-label="Menu utama workspace">
        ${navButtons}
      </nav>
      <div class="sidebar-footer">
        <div class="sidebar-status" title="${escapeHtml(statusTitle)}" aria-label="${escapeHtml(statusLabel)}">
          <span class="status-dot" data-state="${hasRequests ? 'paused' : 'off'}" aria-hidden="true"></span>
          <span class="sidebar-status-text">${escapeHtml(statusLabel)}</span>
        </div>
      </div>
    `
  }

  function renderHeader() {
    const account = getAccount()
    const isPublic = state.route.name === 'public-service'
    const showSidebar = isWorkspaceSidebarRoute(state.route.name) && hasWorkspace(account)

    document.body.dataset.surface = isPublic ? 'public' : 'work'
    document.body.dataset.layout = showSidebar ? 'sidebar' : 'simple'

    if (isPublic) {
      renderPublicHeader(account)
    } else if (showSidebar) {
      renderWorkspaceSlimHeader(account)
    } else {
      renderSimpleHeader(account)
    }
    renderSidebar(account)
  }

  function buildMobileDesignerSwitch(account, ownsWorkspace, unfinished, inWorkspace) {
    if (ownsWorkspace) {
      return `
        <button type="button" class="mobile-nav-item" data-switch-context="designer" ${inWorkspace ? 'aria-current="page"' : ''}>
          <span>Workspace · ${escapeHtml(account.workspace.studioName)}</span>
          ${inWorkspace ? iconSvg('check', 16) : ''}
        </button>
      `
    }
    const label = unfinished ? 'Lanjutkan siapkan workspace' : 'Siapkan workspace Desainer'
    const currentAttr = state.route.name === 'workspace-setup' ? 'aria-current="page"' : ''
    return `
      <button type="button" class="mobile-nav-item" data-switch-context="setup" ${currentAttr}>
        <span>${label}</span>
        ${iconSvg('chevronRight', 16)}
      </button>
    `
  }

  function buildMobileSectionLinks(inWorkspace, actionableCount) {
    if (!inWorkspace) {
      const currentAttr = state.route.name === 'client-dashboard' ? 'aria-current="page"' : ''
      return `
        <button type="button" class="mobile-nav-item" data-nav="client-dashboard" ${currentAttr}>
          <span>Komisi saya</span>
        </button>
        <button type="button" class="mobile-nav-item" data-nav="public-service">
          <span>Lihat contoh halaman layanan</span>
          ${iconSvg('external', 15)}
        </button>
      `
    }
    const route = state.route.name
    const inboxCurrent =
      route === 'workspace-inbox' || route === 'workspace-commission' ? 'aria-current="page"' : ''
    const countBadge =
      actionableCount > 0 ? `<span class="nav-count">${actionableCount}</span>` : ''
    return `
      <button type="button" class="mobile-nav-item" data-nav="workspace-inbox" ${inboxCurrent}>
        <span>Inbox</span>
        ${countBadge}
      </button>
      <button type="button" class="mobile-nav-item" data-nav="workspace-projects" ${route === 'workspace-projects' ? 'aria-current="page"' : ''}>
        <span>Project</span>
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

  function renderMobileNavContent() {
    const account = getAccount()
    const ownsWorkspace = hasWorkspace(account)
    const unfinished = hasUnfinishedSetup(account)
    const inWorkspace = isWorkspaceSidebarRoute(state.route.name) && ownsWorkspace
    const actionableCount = getActiveActionableCount(account)

    document.getElementById('mobile-nav-subtitle').textContent =
      `${account.name} · ${account.email}`

    const designerSwitch = buildMobileDesignerSwitch(
      account,
      ownsWorkspace,
      unfinished,
      inWorkspace,
    )
    const sectionLinks = buildMobileSectionLinks(inWorkspace, actionableCount)

    document.getElementById('mobile-nav-body').innerHTML = `
      <div class="stack-md">
        <div class="stack-xs">
          <div class="inspector-group-title">Ruang aktif</div>
          <div class="mobile-nav-list">
            <button type="button" class="mobile-nav-item" data-switch-context="client" ${inWorkspace ? '' : 'aria-current="page"'}>
              <span>Dashboard Klien</span>
              ${inWorkspace ? '' : iconSvg('check', 16)}
            </button>
            ${designerSwitch}
          </div>
        </div>
        <hr class="divider-line" />
        <div class="stack-xs">
          <div class="inspector-group-title">${inWorkspace ? 'Menu workspace' : 'Menu klien'}</div>
          <div class="mobile-nav-list">${sectionLinks}</div>
        </div>
      </div>
    `
  }

  function renderClientDashboard() {
    const account = getAccount()
    const commissions = account.clientCommissions
    const ownsWorkspace = hasWorkspace(account)
    const unfinished = hasUnfinishedSetup(account)

    const resumeBannerHtml = unfinished
      ? `
        <section class="notice-strip" data-tone="accent" aria-label="Progres workspace tersimpan">
          <div class="notice-copy">
            <div class="notice-title">Draft workspace tersimpan (${account.setupDraft.savedStepCount} dari 5 langkah)</div>
            <div class="notice-desc">
              Pengaturan yang sudah kamu isi aman tersimpan. Lanjutkan kapan saja saat siap.
            </div>
          </div>
          <button type="button" class="btn btn-primary btn-sm" data-action="resume-setup">
            Lanjutkan
          </button>
        </section>
      `
      : ''

    const listHtml =
      commissions.length === 0
        ? `
          <section class="surface-empty" aria-labelledby="empty-commissions-title">
            <div class="empty-icon-box">${iconSvg('briefcase', 20)}</div>
            <div class="stack-xs">
              <h2 id="empty-commissions-title">Belum ada komisi aktif</h2>
              <p class="muted text-sm" style="max-width: 54ch;">
                Komisi yang kamu ajukan lewat halaman layanan desainer akan muncul di sini lengkap dengan status klarifikasi, Proposal, dan tautan privatnya.
              </p>
            </div>
            <button type="button" class="btn btn-primary" data-nav="public-service">
              Lihat contoh halaman layanan
            </button>
          </section>
        `
        : `
          <section class="surface-list" aria-label="Daftar komisi milikmu">
            <div class="list-section-header">
              <span>Komisi lintas desainer</span>
              <span class="tabular-nums">${commissions.length} aktif</span>
            </div>
            ${commissions
              .map(item => {
                const tone = item.status === 'waiting_clarification' ? 'warning' : 'info'
                const icon =
                  item.status === 'waiting_clarification' ? 'messageQuestion' : 'fileClock'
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
                      </div>
                    </div>
                    <div class="list-row-action">
                      <button type="button" class="btn btn-outline btn-sm" data-open-client-commission="${escapeHtml(item.slug)}">
                        <span>Buka tautan privat</span>
                        ${iconSvg('arrowUpRight', 15)}
                      </button>
                    </div>
                  </article>
                `
              })
              .join('')}
          </section>
        `

    const secondaryStrip = ownsWorkspace
      ? `
        <section class="notice-strip" aria-label="Buka workspace desainer">
          <div class="notice-copy">
            <div class="notice-title">Workspace Desainer · ${escapeHtml(account.workspace.studioName)}</div>
            <div class="notice-desc">
              Brief dan project dari klienmu dikelola terpisah di workspace.
            </div>
          </div>
          <button type="button" class="btn btn-outline btn-sm" data-switch-context="designer">
            Buka ${escapeHtml(account.workspace.studioName)}
          </button>
        </section>
      `
      : unfinished
        ? ''
        : `
          <section class="notice-strip" aria-label="Siapkan workspace sebagai desainer">
            <div class="notice-copy">
              <div class="notice-title">Bekerja juga sebagai desainer?</div>
              <div class="notice-desc">
                Siapkan satu workspace pribadi kapan saja untuk mengatur jam kerja, batas project, dan draft layanan pertamamu.
              </div>
            </div>
            <button type="button" class="btn btn-outline" data-action="start-setup">
              Siapkan workspace
            </button>
          </section>
        `

    mainContent.innerHTML = `
      <div class="wrap-narrow stack-md">
        <div class="page-header">
          <div class="page-header-copy">
            <h1 id="view-heading" tabindex="-1">Dashboard Klien</h1>
            <p class="page-subtitle">Pantau semua komisi milikmu lintas desainer di satu tempat.</p>
          </div>
        </div>
        ${resumeBannerHtml}
        ${listHtml}
        ${secondaryStrip}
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
    const detailBody =
      item.status === 'waiting_clarification'
        ? `
          <div class="surface-panel stack-sm">
            <h2>Pertanyaan klarifikasi dari ${escapeHtml(item.studioName)}</h2>
            <p class="muted text-sm">Desainer butuh info berikut sebelum mengirim Proposal. Jawaban ini belum mengikat harga atau tanggal.</p>
            <ol class="stack-xs" style="margin: 0; padding-inline-start: 20px;">
              ${item.questions.map(q => `<li class="text-sm">${escapeHtml(q)}</li>`).join('')}
            </ol>
          </div>
        `
        : `
          <div class="surface-panel stack-sm">
            <div class="row-between">
              <h2>Proposal v${item.proposal.version}</h2>
              <span class="chip" data-tone="info">
                ${iconSvg('clock', 13)}
                <span class="tabular-nums">Berlaku sampai ${escapeHtml(item.proposal.validUntil)}</span>
              </span>
            </div>
            <div class="kv-list">
              <div class="kv-row">
                <span class="kv-key">Total biaya</span>
                <span class="kv-val tabular-nums">${formatRupiah(item.proposal.amount)}</span>
              </div>
              <div class="kv-row">
                <span class="kv-key">Jadwal</span>
                <span class="kv-val tabular-nums">${escapeHtml(item.proposal.startDate)} – ${escapeHtml(item.proposal.deliveryDate)}</span>
              </div>
              <div class="kv-row">
                <span class="kv-key">Revisi termasuk</span>
                <span class="kv-val tabular-nums">${item.proposal.revisions} kali</span>
              </div>
              <div class="kv-row">
                <span class="kv-key">Ruang lingkup pemakaian</span>
                <span class="kv-val">${escapeHtml(item.proposal.usageRights)}</span>
              </div>
            </div>
          </div>
        `

    mainContent.innerHTML = `
      <div class="wrap-narrow stack-md">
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
            ${detailBody}
            <div class="surface-panel stack-xs">
              <h2>Ringkasan brief terkirim</h2>
              <p class="text-sm muted">${escapeHtml(item.briefSummary)}</p>
            </div>
          </div>
          <aside class="surface-panel stack-sm" aria-label="Tautan privat komisi">
            <h2>Tautan privat</h2>
            <p class="text-xs muted">Hanya akun pemilik komisi ini yang bisa membuka alamat di bawah.</p>
            <div class="private-url-box">
              <span class="private-url-text">beresin.id${escapeHtml(item.privatePath)}</span>
              <button type="button" class="btn btn-outline btn-sm" data-copy-link="https://beresin.id${escapeHtml(item.privatePath)}" aria-label="Salin tautan privat">
                ${iconSvg('copy', 14)}
                <span>Salin</span>
              </button>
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
            <h1 id="view-heading" tabindex="-1">Tautan privat ini tidak bisa dibuka</h1>
            <p class="muted text-sm" style="max-width: 54ch;">
              Akun yang sedang login tidak punya akses ke komisi pada alamat ini, atau tautannya sudah tidak berlaku.
            </p>
          </div>
          <button type="button" class="btn btn-primary" data-nav="client-dashboard">
            Kembali ke Dashboard Klien
          </button>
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
              <span>Butuh responmu dulu</span>
              <span class="tabular-nums">${actionable.length} permintaan</span>
            </div>
            ${actionable.map(renderInboxRow).join('')}
          </div>
        `
        : `
          <div class="surface-empty">
            <div class="empty-icon-box">${iconSvg('check', 20)}</div>
            <div class="stack-xs">
              <h2>Semua permintaan sudah dicek</h2>
              <p class="muted text-sm">Belum ada brief baru yang butuh tindakanmu. Pantau klarifikasi dan Proposal aktif di tab Menunggu Klien.</p>
            </div>
            <button type="button" class="btn btn-outline btn-sm" data-inbox-tab="waiting">Lihat Menunggu Klien</button>
          </div>
        `
    }
    if (state.inboxTab === 'waiting') {
      return waiting.length > 0
        ? `
          <div class="surface-list">
            <div class="list-section-header">
              <span>Menunggu balasan klien · Klarifikasi &amp; Proposal dipisah</span>
              <span class="tabular-nums">${waiting.length} permintaan</span>
            </div>
            ${waiting.map(renderInboxRow).join('')}
          </div>
        `
        : `
          <div class="surface-empty">
            <h2>Belum ada yang menunggu klien</h2>
            <p class="muted text-sm">Klarifikasi terkirim dan Proposal yang menunggu persetujuan klien muncul di sini.</p>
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
    const mobileBadge = items.length > 0 ? 'Brief baru: Dijeda' : 'Intake: Nonaktif'

    mainContent.innerHTML = `
      <div class="wrap stack-md">
        <div class="page-header" style="margin-bottom: 4px;">
          <div class="page-header-copy">
            <h1 id="view-heading" tabindex="-1">Inbox</h1>
            <p class="page-subtitle">Cek permintaan yang butuh responmu dulu. Yang menunggu klien dipisah di tab sebelah.</p>
          </div>
          <span class="chip mobile-only">${escapeHtml(mobileBadge)}</span>
        </div>

        <div>
          <div class="tabs-bar">
            <div class="tablist" role="tablist" aria-label="Filter Inbox">
              <button type="button" class="tab-btn" role="tab" id="tab-actionable" aria-selected="${state.inboxTab === 'actionable'}" aria-controls="inbox-panel" tabindex="${state.inboxTab === 'actionable' ? '0' : '-1'}" data-inbox-tab="actionable">
                <span>Perlu Tindakan</span>
                <span class="tab-count">${actionable.length}</span>
              </button>
              <button type="button" class="tab-btn" role="tab" id="tab-waiting" aria-selected="${state.inboxTab === 'waiting'}" aria-controls="inbox-panel" tabindex="${state.inboxTab === 'waiting' ? '0' : '-1'}" data-inbox-tab="waiting">
                <span>Menunggu Klien</span>
                <span class="tab-count">${waiting.length}</span>
              </button>
              <button type="button" class="tab-btn" role="tab" id="tab-all" aria-selected="${state.inboxTab === 'all'}" aria-controls="inbox-panel" tabindex="${state.inboxTab === 'all' ? '0' : '-1'}" data-inbox-tab="all">
                <span>Semua</span>
                <span class="tab-count">${items.length}</span>
              </button>
            </div>
          </div>

          <section id="inbox-panel" role="tabpanel" aria-labelledby="tab-${state.inboxTab}">
            ${buildInboxPanelHtml(actionable, waiting)}
          </section>
        </div>
      </div>
    `
  }

  function renderFailedAnalysisSection(item) {
    const manualNotice = item.manualDraftStarted
      ? '<div class="notice-strip" data-tone="accent"><div class="notice-copy"><div class="notice-title">Draft manual siap diisi</div><div class="notice-desc">Kamu bisa langsung isi rincian biaya, jadwal, dan ketentuan dari brief klien.</div></div></div>'
      : ''
    return `
      <section class="surface-panel stack-md" aria-label="Penanganan analisis gagal">
        <div class="notice-strip" data-tone="danger">
          <div class="notice-copy">
            <div class="notice-title">${item.retried ? 'Analisis ulang sudah diantrekan' : 'Analisis otomatis gagal selesai'}</div>
            <div class="notice-desc">${escapeHtml(item.failureSummary)}</div>
          </div>
        </div>
        ${manualNotice}
        <div class="row-wrap">
          <button type="button" class="btn btn-primary" data-action="start-manual-draft" data-slug="${escapeHtml(item.slug)}">
            ${item.manualDraftStarted ? 'Draft manual aktif' : 'Bikin draft manual'}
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
        ? 'Peringatan slot penuh dimatikan'
        : `Beban 2–6 Jan: ${item.draft.overlapCount} dari batas ${capLimit} project (aman)`
    return `
      <section class="surface-panel stack-md" aria-label="Draft Proposal privat">
        <div class="row-between">
          <h2>Draft Proposal privat</h2>
          <span class="chip" data-tone="success">${iconSvg('sparkles', 13)}<span>Draft siap dicek</span></span>
        </div>
        <p class="muted text-sm">Draft ini belum dikirim ke klien dan belum memesan slot jadwal. Hanya kamu yang bisa menyetujui Quote final.</p>
        <div class="kv-list">
          <div class="kv-row">
            <span class="kv-key">Harga dasar layanan</span>
            <span class="kv-val tabular-nums">${formatRupiah(item.draft.basePrice)}</span>
          </div>
          <div class="kv-row">
            <span class="kv-key">Add-on (${escapeHtml(item.draft.addOnLabel)})</span>
            <span class="kv-val tabular-nums">+${formatRupiah(item.draft.addOnFee)}</span>
          </div>
          <div class="kv-row">
            <span class="kv-key">Rekomendasi Quote</span>
            <span class="kv-val tabular-nums">${formatRupiah(item.draft.amount)}</span>
          </div>
          <div class="kv-row">
            <span class="kv-key">Perkiraan jadwal</span>
            <span class="kv-val tabular-nums">${escapeHtml(item.draft.startDate)} – ${escapeHtml(item.draft.deliveryDate)}</span>
          </div>
          <div class="kv-row">
            <span class="kv-key">Cek beban jadwal</span>
            <span class="kv-val tabular-nums">${escapeHtml(capStatus)}</span>
          </div>
        </div>
        <div class="row-wrap">
          <button type="button" class="btn btn-primary" data-action="ack-draft-review">Tandai draft siap dikirim</button>
        </div>
      </section>
    `
  }

  function renderWaitingClarificationSection(item) {
    return `
      <section class="surface-panel stack-md" aria-label="Pertanyaan klarifikasi terkirim">
        <div class="row-between">
          <h2>Pertanyaan klarifikasi terkirim</h2>
          <span class="chip" data-tone="${item.bypassed ? 'success' : 'warning'}">
            ${iconSvg(item.bypassed ? 'check' : 'messageQuestion', 13)}
            <span>${item.bypassed ? 'Klarifikasi dilewati' : 'Menunggu balasan klien'}</span>
          </span>
        </div>
        <p class="muted text-sm tabular-nums">Terkirim ${escapeHtml(item.clarification.sentAt)}. Klarifikasi hanya melengkapi detail brief dan belum mengikat harga atau jadwal.</p>
        <ol class="stack-xs" style="margin: 0; padding-inline-start: 20px;">
          ${item.clarification.questions.map(q => `<li class="text-sm">${escapeHtml(q)}</li>`).join('')}
        </ol>
        <div class="row-wrap">
          <button type="button" class="btn btn-outline" data-open-bypass="${escapeHtml(item.slug)}" ${item.bypassed ? 'disabled' : ''}>
            ${item.bypassed ? 'Klarifikasi sudah dilewati' : 'Lewati klarifikasi & bikin draft'}
          </button>
        </div>
      </section>
    `
  }

  function renderWaitingProposalSection(item) {
    return `
      <section class="surface-panel stack-md" aria-label="Status Proposal aktif">
        <div class="row-between">
          <h2>Proposal v${item.proposalVersion.version}</h2>
          <span class="chip" data-tone="info">${iconSvg('fileClock', 13)}<span>${escapeHtml(item.proposalVersion.holdStatus)}</span></span>
        </div>
        <p class="muted text-sm">Proposal sudah dikirim ke ${escapeHtml(item.clientName)}. Slot ditahan sementara sampai klien menyetujui, menolak, atau masa berlaku habis.</p>
        <div class="kv-list">
          <div class="kv-row">
            <span class="kv-key">Total Proposal</span>
            <span class="kv-val tabular-nums">${formatRupiah(item.proposalVersion.amount)}</span>
          </div>
          <div class="kv-row">
            <span class="kv-key">Slot dipesan sementara</span>
            <span class="kv-val tabular-nums">${escapeHtml(item.proposalVersion.startDate)} – ${escapeHtml(item.proposalVersion.deliveryDate)}</span>
          </div>
          <div class="kv-row">
            <span class="kv-key">Dikirim</span>
            <span class="kv-val tabular-nums">${escapeHtml(item.proposalVersion.sentAt)}</span>
          </div>
          <div class="kv-row">
            <span class="kv-key">Berlaku sampai</span>
            <span class="kv-val tabular-nums">${escapeHtml(item.proposalVersion.expiresAt)}</span>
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
            <span>Kembali ke Inbox</span>
          </button>
        </div>
        <div class="page-header" style="margin-bottom: 4px;">
          <div class="page-header-copy">
            <div class="row-wrap">
              <span class="chip" data-tone="${item.statusTone}">${iconSvg(item.statusIcon, 13)}<span>${escapeHtml(item.statusLabel)}</span></span>
              <span class="text-sm muted">${escapeHtml(item.clientName)} · <span class="tabular-nums">${escapeHtml(item.submittedAt)}</span></span>
            </div>
            <h1 id="view-heading" tabindex="-1">${escapeHtml(item.serviceTitle)}</h1>
          </div>
        </div>
        <div class="work-grid">
          <div class="stack-md">${buildCommissionContextSection(item, account.workspace)}</div>
          <aside class="surface-panel stack-sm" aria-label="Brief asli klien">
            <h2>Brief klien</h2>
            <p class="text-sm muted">${escapeHtml(item.brief.description)}</p>
            <div class="kv-list">
              <div class="kv-row">
                <span class="kv-key">Target selesai</span>
                <span class="kv-val tabular-nums">${escapeHtml(item.brief.preferredDeadline)}</span>
              </div>
              <div class="kv-row">
                <span class="kv-key">Lampiran</span>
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
            <p class="page-subtitle">Draft layanan untuk ${escapeHtml(account.workspace.studioName)}. Layanan belum tayang dan belum menerima brief sampai kamu publikasikan sendiri.</p>
          </div>
          <button type="button" class="btn btn-outline btn-sm" data-nav="public-service">
            <span>Pratinjau halaman publik</span>
            ${iconSvg('external', 15)}
          </button>
        </div>

        <section class="notice-strip" aria-label="Status publikasi dan penerimaan brief">
          <div class="notice-copy">
            <div class="notice-title">Publikasi dan penerimaan brief masih nonaktif</div>
            <div class="notice-desc">Belum ada tautan publik yang menerima brief baru saat ini.</div>
          </div>
          <span class="chip">${iconSvg('eyeOff', 13)}<span>Intake: Nonaktif</span></span>
        </section>

        <section class="surface-list" aria-label="Daftar layanan workspace">
          <div class="list-section-header">
            <span>Katalog workspace</span>
            <span class="tabular-nums">${services.length} layanan</span>
          </div>
          ${services
            .map(
              svc => `
            <article class="list-row">
              <div class="list-row-main">
                <div class="list-row-top">
                  <h2 class="list-row-title">${escapeHtml(svc.title)}</h2>
                  <span class="chip" data-tone="success">${iconSvg('check', 13)}<span>Siap dipublikasikan · Belum tayang</span></span>
                </div>
                <p class="list-row-note">${escapeHtml(svc.description)}</p>
                <div class="list-row-meta">
                  <span class="tabular-nums">Mulai ${formatRupiah(svc.basePrice)}</span>
                  <span class="meta-sep" aria-hidden="true">·</span>
                  <span class="tabular-nums">Estimasi ${svc.estimatedTurnaroundDays} hari kerja</span>
                  <span class="meta-sep" aria-hidden="true">·</span>
                  <span class="tabular-nums">${svc.includedRevisions} kali revisi</span>
                  ${svc.addonEnabled ? `<span class="meta-sep" aria-hidden="true">·</span><span class="tabular-nums">Add-on: ${escapeHtml(svc.addonLabel)} (+${formatRupiah(svc.addonPrice)})</span>` : ''}
                </div>
              </div>
              <div class="list-row-action">
                <button type="button" class="btn btn-outline btn-sm" data-action="revisit-setup-service">Edit draft layanan</button>
                <span class="text-xs muted">Publikasi: Nonaktif</span>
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
    const demo = getCapacityDemoCopy(ws.capacityWarningsEnabled, ws.capacitySoftLimit)

    mainContent.innerHTML = `
      <div class="wrap-narrow stack-md">
        <div class="page-header">
          <div class="page-header-copy">
            <h1 id="view-heading" tabindex="-1">Pengaturan</h1>
            <p class="page-subtitle">Jam kerja, batas project sekaligus, dan status penerimaan brief untuk ${escapeHtml(ws.studioName)}.</p>
          </div>
        </div>

        <section class="surface-panel stack-md" aria-labelledby="settings-hours-heading">
          <div class="row-between">
            <h2 id="settings-hours-heading">Jam kerja</h2>
            <button type="button" class="btn btn-outline btn-sm" data-action="revisit-setup-hours">Ubah jadwal</button>
          </div>
          <div class="kv-list">
            <div class="kv-row">
              <span class="kv-key">Alamat publik (draft)</span>
              <span class="kv-val">beresin.id/${escapeHtml(ws.designerSlug)}</span>
            </div>
            <div class="kv-row">
              <span class="kv-key">Zona waktu</span>
              <span class="kv-val">WIB (${escapeHtml(ws.timeZone)})</span>
            </div>
            <div class="kv-row">
              <span class="kv-key">Jadwal aktif</span>
              <span class="kv-val tabular-nums">${escapeHtml(summarizeWorkingHours(ws.workingDays, ws.startTime, ws.endTime))}</span>
            </div>
          </div>
        </section>

        <section class="surface-panel stack-md" aria-labelledby="settings-cap-heading">
          <div class="row-between">
            <h2 id="settings-cap-heading">Berapa project yang bisa kamu kerjakan sekaligus?</h2>
            <span class="chip" data-tone="${ws.capacitySoftLimit === null ? 'neutral' : 'success'}">
              <span class="tabular-nums">${ws.capacitySoftLimit === null ? 'Peringatan dimatikan' : `Batas: ${ws.capacitySoftLimit} project`}</span>
            </span>
          </div>

          ${
            ws.capacityWarningsEnabled
              ? `
            <div class="row-wrap">
              <div class="stepper-control">
                <button type="button" class="stepper-btn" data-action="settings-cap-dec" aria-label="Kurangi batas project">−</button>
                <input id="settings-cap-input" class="input stepper-input" type="number" min="1" max="12" value="${ws.capacitySoftLimit}" data-action="settings-cap-input" aria-label="Jumlah project sekaligus" />
                <button type="button" class="stepper-btn" data-action="settings-cap-inc" aria-label="Tambah batas project">+</button>
              </div>
              <span class="text-xs muted">Bawaan: 2 project atau slot</span>
            </div>
          `
              : ''
          }

          <div class="demo-callout" data-tone="${demo.tone}">
            <strong>${ws.capacityWarningsEnabled ? 'Contoh peringatan:' : 'Status:'}</strong> ${escapeHtml(demo.text)}
          </div>

          <div class="switch-row">
            <span class="field-label" id="settings-cap-switch-label">Kasih peringatan kalau slot penuh</span>
            <button type="button" role="switch" class="switch-btn" aria-checked="${ws.capacityWarningsEnabled}" aria-labelledby="settings-cap-switch-label" data-action="toggle-settings-capacity">
              <span class="switch-thumb" aria-hidden="true"></span>
            </button>
          </div>
        </section>

        <section class="surface-panel stack-sm" aria-labelledby="settings-intake-heading">
          <div class="row-between">
            <h2 id="settings-intake-heading">Publikasi &amp; penerimaan brief</h2>
            <span class="chip">${iconSvg('eyeOff', 13)}<span>Nonaktif</span></span>
          </div>
          <p class="text-sm muted">Layanan belum tayang dan belum menerima brief baru sampai kamu menyalakan publikasi secara terpisah.</p>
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
            <h1 id="view-heading" tabindex="-1">Project</h1>
            <p class="page-subtitle">Daftar project yang sudah disetujui klien. Brief baru tetap masuk ke Inbox.</p>
          </div>
          <button type="button" class="btn btn-outline btn-sm" data-nav="workspace-inbox">Buka Inbox</button>
        </div>
        <section class="surface-list" aria-label="Daftar project aktif">
          <div class="list-section-header">
            <span>Project berjalan</span>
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
                    <span class="chip" data-tone="success">${iconSvg('clock', 13)}<span>${escapeHtml(p.statusLabel)}</span></span>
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
              : '<div class="list-row"><p class="muted text-sm">Belum ada project berjalan. Project muncul di sini setelah klien menyetujui Proposal.</p></div>'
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
    const svc = ws.services[0]
    return {
      capacitySoftLimit: ws.capacitySoftLimit,
      capacityWarningsEnabled: ws.capacityWarningsEnabled,
      completed: true,
      currency: ws.currency,
      designerSlug: ws.designerSlug,
      endTime: ws.endTime,
      firstService: { ...svc },
      intakeOpen: ws.intakeOpen,
      savedStepCount: 5,
      servicePublished: svc.published,
      serviceRecordCount: ws.services.length,
      startTime: ws.startTime,
      studioName: ws.studioName,
      timeZone: ws.timeZone,
      workingDays: [...ws.workingDays],
      workspaceCreated: true,
      workspaceRecordCount: 1,
    }
  }

  function renderCompactServicePreview(model) {
    const svc = model.firstService
    const estimatedTotal = svc.basePrice + (svc.addonEnabled ? svc.addonPrice : 0)
    const estimatedDays = svc.estimatedTurnaroundDays + (svc.addonEnabled ? svc.addonExtraDays : 0)
    return `
      <aside class="preview-card stack-sm" aria-label="Live preview layanan pertama">
        <div class="row-between">
          <span class="text-xs muted">Preview halaman klien</span>
          <span class="chip">Belum tayang</span>
        </div>
        <img class="preview-artwork" src="./assets/sample-kemasan-keramik.svg" alt="Pratinjau dieline kemasan keramik" width="640" height="480" />
        <div class="stack-xs">
          <span class="text-xs muted">${escapeHtml(model.studioName)}</span>
          <h3 id="setup-preview-title">${escapeHtml(svc.title || 'Judul layanan pertama')}</h3>
        </div>
        <div class="kv-list">
          <div class="kv-row">
            <span class="kv-key">Harga dasar</span>
            <span class="kv-val tabular-nums" id="setup-preview-base">${formatRupiah(svc.basePrice)}</span>
          </div>
          ${
            svc.addonEnabled
              ? `
            <div class="kv-row">
              <span class="kv-key">Add-on: ${escapeHtml(svc.addonLabel)}</span>
              <span class="kv-val tabular-nums">+${formatRupiah(svc.addonPrice)}</span>
            </div>
          `
              : ''
          }
          <div class="kv-row">
            <span class="kv-key">Estimasi sementara</span>
            <span class="kv-val tabular-nums" id="setup-preview-total">${formatRupiah(estimatedTotal)}</span>
          </div>
          <div class="kv-row">
            <span class="kv-key">Estimasi pengerjaan</span>
            <span class="kv-val tabular-nums" id="setup-preview-days">${estimatedDays} hari kerja</span>
          </div>
        </div>
        <p class="text-xs muted">Estimasi sementara membantu klien menakar budget. Quote final tetap kamu kirim lewat Proposal. Penerimaan brief masih nonaktif.</p>
      </aside>
    `
  }

  function renderSetupStep1(model) {
    const slugErr = state.formErrors.designerSlug || ''
    return `
      <div class="stack-md">
        <div class="stack-xs">
          <h1 id="view-heading" tabindex="-1">Apa nama studio atau workspace kamu?</h1>
          <p class="muted text-sm">Nama ini akan muncul di halaman layanan saat nanti kamu publikasikan.</p>
        </div>
        <div class="field">
          <label class="field-label" for="setup-studio-name">Nama studio atau workspace</label>
          <input id="setup-studio-name" class="input" type="text" value="${escapeHtml(model.studioName)}" placeholder="Studio Raka" />
        </div>
        <div class="field">
          <label class="field-label" for="setup-slug">Alamat singkat halaman</label>
          <div class="input-prefix-wrap">
            <span class="input-prefix">beresin.id/</span>
            <input id="setup-slug" class="input" type="text" value="${escapeHtml(model.designerSlug)}" placeholder="raka-mahendra" ${slugErr ? 'aria-invalid="true" aria-describedby="err-slug"' : ''} />
          </div>
          ${slugErr ? `<span id="err-slug" class="field-error">${escapeHtml(slugErr)}</span>` : '<span class="field-hint">Halaman belum tayang sebelum kamu mempublikasikan layanan.</span>'}
        </div>
      </div>
    `
  }

  function renderSetupStep2(model) {
    const hoursErr = state.formErrors.workingHours || ''
    return `
      <div class="stack-md">
        <div class="stack-xs">
          <h1 id="view-heading" tabindex="-1">Hari dan jam berapa kamu biasa kerja?</h1>
          <p class="muted text-sm">Dipakai untuk menghitung perkiraan tanggal selesai di Proposal.</p>
        </div>
        <div class="field">
          <span class="field-label">Hari kerja</span>
          <div class="day-picker" role="group" aria-label="Pilih hari kerja">
            ${DAYS_META.map(
              d => `
              <button type="button" class="day-pill" data-toggle-day="${d.key}" aria-pressed="${model.workingDays.includes(d.key)}">
                ${d.short}
              </button>
            `,
            ).join('')}
          </div>
        </div>
        <div class="row-wrap">
          <label class="sr-only" for="setup-start-time">Jam mulai</label>
          <input id="setup-start-time" class="time-input" type="time" value="${escapeHtml(model.startTime)}" />
          <span class="muted text-xs">sampai</span>
          <label class="sr-only" for="setup-end-time">Jam selesai</label>
          <input id="setup-end-time" class="time-input" type="time" value="${escapeHtml(model.endTime)}" />
          <label class="sr-only" for="setup-timezone">Zona waktu</label>
          <select id="setup-timezone" class="select-native" style="width: auto; min-width: 140px;">
            <option value="Asia/Jakarta" ${model.timeZone === 'Asia/Jakarta' ? 'selected' : ''}>WIB (Jakarta)</option>
            <option value="Asia/Makassar" ${model.timeZone === 'Asia/Makassar' ? 'selected' : ''}>WITA (Makassar)</option>
            <option value="Asia/Jayapura" ${model.timeZone === 'Asia/Jayapura' ? 'selected' : ''}>WIT (Jayapura)</option>
          </select>
        </div>
        ${hoursErr ? `<span class="field-error" role="alert">${escapeHtml(hoursErr)}</span>` : ''}
      </div>
    `
  }

  function renderSetupStep3(model) {
    const capEnabled = model.capacityWarningsEnabled
    const capVal = model.capacitySoftLimit === null ? 2 : model.capacitySoftLimit
    const demo = getCapacityDemoCopy(capEnabled, capEnabled ? capVal : null)
    const stepperHtml = capEnabled
      ? `
        <div class="row-wrap">
          <div class="stepper-control">
            <button type="button" class="stepper-btn" data-action="setup-cap-dec" aria-label="Kurangi batas project">−</button>
            <input id="setup-capacity-input" class="input stepper-input" type="number" min="1" max="12" value="${capVal}" aria-label="Jumlah project sekaligus" />
            <button type="button" class="stepper-btn" data-action="setup-cap-inc" aria-label="Tambah batas project">+</button>
          </div>
          <span class="text-xs muted">Bawaan: 2 project atau slot</span>
        </div>
      `
      : ''
    return `
      <div class="stack-md">
        <div class="stack-xs">
          <h1 id="view-heading" tabindex="-1">Berapa project yang bisa kamu kerjakan sekaligus?</h1>
          <p class="muted text-sm">Kamu tetap bebas atur jadwal sendiri. Angka ini hanya menjadi pengingat saat slot sedang padat.</p>
        </div>
        ${stepperHtml}
        <div class="demo-callout" data-tone="${demo.tone}" aria-live="polite">
          <strong>${capEnabled ? 'Contoh peringatan:' : 'Status:'}</strong> ${escapeHtml(demo.text)}
        </div>
        <div class="switch-row">
          <span class="field-label" id="setup-cap-switch-label">Kasih peringatan kalau slot penuh</span>
          <button type="button" role="switch" class="switch-btn" aria-checked="${capEnabled}" aria-labelledby="setup-cap-switch-label" data-action="toggle-setup-capacity">
            <span class="switch-thumb" aria-hidden="true"></span>
          </button>
        </div>
      </div>
    `
  }

  function renderSetupStep4(model) {
    const svc = model.firstService
    const titleErr = state.formErrors.serviceTitle || ''
    const priceErr = state.formErrors.basePrice || ''
    return `
      <div class="stack-md">
        <div class="stack-xs">
          <h1 id="view-heading" tabindex="-1">Layanan pertama apa yang mau kamu siapkan dulu?</h1>
          <p class="muted text-sm">Layanan disimpan sebagai draft. Publikasi dan penerimaan brief tetap nonaktif.</p>
        </div>
        <div class="field">
          <label class="field-label" for="svc-title">Judul layanan</label>
          <input id="svc-title" class="input" type="text" value="${escapeHtml(svc.title)}" ${titleErr ? 'aria-invalid="true" aria-describedby="err-svc-title"' : ''} />
          ${titleErr ? `<span id="err-svc-title" class="field-error">${escapeHtml(titleErr)}</span>` : ''}
        </div>
        <div class="field">
          <label class="field-label" for="svc-desc">Deskripsi singkat</label>
          <textarea id="svc-desc" class="textarea">${escapeHtml(svc.description)}</textarea>
        </div>
        <div class="field-row-2">
          <div class="field">
            <label class="field-label" for="svc-price">Harga dasar (IDR)</label>
            <div class="input-prefix-wrap">
              <span class="input-prefix">Rp</span>
              <input id="svc-price" class="input tabular-nums" type="number" min="10000" step="10000" value="${svc.basePrice}" ${priceErr ? 'aria-invalid="true" aria-describedby="err-svc-price"' : ''} />
            </div>
            ${priceErr ? `<span id="err-svc-price" class="field-error">${escapeHtml(priceErr)}</span>` : ''}
          </div>
          <div class="field">
            <label class="field-label" for="svc-days">Estimasi hari kerja</label>
            <input id="svc-days" class="input tabular-nums" type="number" min="1" max="60" value="${svc.estimatedTurnaroundDays}" />
          </div>
        </div>
        <label class="addon-toggle-row">
          <input type="checkbox" id="svc-addon-toggle" ${svc.addonEnabled ? 'checked' : ''} />
          <span class="stack-xs">
            <span class="text-sm"><strong>Add-on opsional buatanmu:</strong> ${escapeHtml(svc.addonLabel)}</span>
            <span class="text-xs muted tabular-nums">+${formatRupiah(svc.addonPrice)} · +${svc.addonExtraDays} hari kerja (opsional, bukan biaya otomatis)</span>
          </span>
        </label>
      </div>
    `
  }

  function renderSetupStep5(model) {
    const svc = model.firstService
    return `
      <div class="stack-md">
        <div class="stack-xs">
          <h1 id="view-heading" tabindex="-1">Draft workspace kamu siap disimpan</h1>
          <p class="muted text-sm">Layanan pertamamu siap dipublikasikan kapan saja, tapi saat ini publikasi dan penerimaan brief tetap nonaktif.</p>
        </div>
        <div class="kv-list">
          <div class="kv-row">
            <span class="kv-key">Workspace</span>
            <span class="kv-val">${escapeHtml(model.studioName)} (beresin.id/${escapeHtml(model.designerSlug)})</span>
          </div>
          <div class="kv-row">
            <span class="kv-key">Jam kerja</span>
            <span class="kv-val tabular-nums">${escapeHtml(summarizeWorkingHours(model.workingDays, model.startTime, model.endTime))}</span>
          </div>
          <div class="kv-row">
            <span class="kv-key">Batas project sekaligus</span>
            <span class="kv-val tabular-nums">${model.capacityWarningsEnabled ? `${model.capacitySoftLimit} project` : 'Peringatan dimatikan'}</span>
          </div>
          <div class="kv-row">
            <span class="kv-key">Draft layanan</span>
            <span class="kv-val">${escapeHtml(svc.title)}</span>
          </div>
          <div class="kv-row">
            <span class="kv-key">Status tayang &amp; brief</span>
            <span class="chip">${iconSvg('eyeOff', 13)}<span>Siap dipublikasikan · Intake nonaktif</span></span>
          </div>
        </div>
      </div>
    `
  }

  function renderSetupStepContent(model) {
    if (state.setupStep === 1) {
      return renderSetupStep1(model)
    }
    if (state.setupStep === 2) {
      return renderSetupStep2(model)
    }
    if (state.setupStep === 3) {
      return renderSetupStep3(model)
    }
    if (state.setupStep === 4) {
      return renderSetupStep4(model)
    }
    return renderSetupStep5(model)
  }

  function renderWorkspaceSetup() {
    const account = getAccount()
    const model = getActiveSetupModel()
    const step = state.setupStep
    const pct = Math.round((step / 5) * 100)
    const showPreview = step === 4 || step === 5
    const wrapClass = showPreview ? 'wrap-setup-wide' : 'wrap-setup'
    const resumeStrip =
      !model.completed && model.workspaceCreated
        ? `
          <div class="notice-strip" data-tone="accent">
            <div class="notice-copy">
              <div class="notice-title">Melanjutkan progres tersimpan (${model.savedStepCount} dari 5 langkah)</div>
              <div class="notice-desc">Pengaturan dari langkah sebelumnya tetap utuh.</div>
            </div>
          </div>
        `
        : ''

    const formCard = `
      <form id="setup-step-form" class="surface-panel stack-md" novalidate>
        ${renderSetupStepContent(model)}
        <hr class="divider-line" />
        <div class="row-between">
          <button type="button" class="btn btn-outline" data-setup-dir="-1" ${step === 1 ? 'disabled' : ''}>Kembali</button>
          ${
            step < 5
              ? '<button type="submit" class="btn btn-primary">Lanjut</button>'
              : `<button type="submit" class="btn btn-primary">${model.completed ? 'Simpan pembaruan' : 'Simpan draft workspace'}</button>`
          }
        </div>
      </form>
    `

    mainContent.innerHTML = `
      <div class="${wrapClass} stack-md">
        <div class="setup-top-actions">
          <button type="button" class="back-link" data-nav="${hasWorkspace(account) ? 'workspace-services' : 'client-dashboard'}">
            ${iconSvg('arrowLeft', 15)}
            <span>${hasWorkspace(account) ? 'Kembali ke Layanan' : 'Dashboard Klien'}</span>
          </button>
          <button type="button" class="btn btn-ghost btn-sm setup-pause-link" data-action="save-and-pause">Simpan &amp; lanjut nanti</button>
        </div>

        <div class="stack-xs">
          <div class="row-between text-xs muted">
            <span class="tabular-nums">Pertanyaan ${step} dari 5</span>
            <span class="tabular-nums">${pct}%</span>
          </div>
          <div class="progress-track" aria-hidden="true">
            <div class="progress-fill" style="width: ${pct}%"></div>
          </div>
        </div>

        ${resumeStrip}

        ${showPreview ? `<div class="setup-split-grid">${formCard}${renderCompactServicePreview(model)}</div>` : formCard}
      </div>
    `
  }

  function renderPublicServicePreview() {
    const account = getAccount()
    const ws = account.workspace
    const svc = ws ? ws.services[0] : account.setupDraft.firstService
    const studioName = ws ? ws.studioName : account.setupDraft.studioName
    const designerSlug = ws ? ws.designerSlug : account.setupDraft.designerSlug
    const isPoster = svc.slug === 'poster-konser-a3'
    const galleryHtml = isPoster
      ? `
          <img class="public-artwork" src="./assets/sample-poster-a3-cetak.svg" alt="Spesimen poster konser cetak A3 300 DPI bergaya tipografi Swiss" width="640" height="480" />
          <img class="public-artwork" src="./assets/sample-poster-cerita.svg" alt="Adaptasi vertikal 9:16 dan palet separasi cetak untuk poster konser" width="640" height="480" />
        `
      : `
          <img class="public-artwork" src="./assets/sample-kemasan-keramik.svg" alt="Contoh dieline kemasan keramik cetak dua warna" width="640" height="480" />
          <img class="public-artwork" src="./assets/sample-poster-cerita.svg" alt="Spesifikasi paket file final dan palet separasi cetak" width="640" height="480" />
        `
    const estTotal = svc.basePrice + (svc.addonEnabled ? svc.addonPrice : 0)

    mainContent.innerHTML = `
      <div class="wrap-public stack-lg">
        <section class="notice-strip" aria-label="Status pratinjau halaman publik">
          <div class="notice-copy">
            <div class="notice-title">Pratinjau halaman publik · Belum dipublikasikan</div>
            <div class="notice-desc">Ini adalah tampilan halaman publik yang akan dilihat klien setelah layanan dipublikasikan. Penerimaan brief masih nonaktif saat ini.</div>
          </div>
          <span class="chip">${iconSvg('eyeOff', 13)}<span>Intake: Nonaktif</span></span>
        </section>

        <div class="public-service-grid">
          <div class="stack-md">
            <div class="stack-xs">
              <div class="row-wrap text-sm muted">
                <span>${escapeHtml(studioName)}</span>
                <span aria-hidden="true">·</span>
                <span>beresin.id/${escapeHtml(designerSlug)}</span>
              </div>
              <h1 id="view-heading" tabindex="-1">${escapeHtml(svc.title)}</h1>
              <p class="page-subtitle" style="max-width: 60ch;">${escapeHtml(svc.description)}</p>
            </div>

            <div class="public-gallery">${galleryHtml}</div>

            <div class="public-terms-grid">
              <div class="stack-xs">
                <h3>Estimasi pengerjaan</h3>
                <p class="text-sm muted tabular-nums">Sekitar ${svc.estimatedTurnaroundDays} hari kerja sesuai jam operasional studio.</p>
              </div>
              <div class="stack-xs">
                <h3>Revisi termasuk</h3>
                <p class="text-sm muted tabular-nums">${svc.includedRevisions} kali revisi minor sebelum file akhir disetujui.</p>
              </div>
              <div class="stack-xs">
                <h3>Ketentuan kerja</h3>
                <p class="text-sm muted">${escapeHtml(svc.terms)}</p>
              </div>
            </div>

            <section class="surface-compare-strip" aria-label="Perbedaan halaman publik dan workspace">
              <div class="compare-swatch" data-world="public">
                <h3>Halaman publik (layar ini)</h3>
                <p class="text-xs muted">Kanvas hangat dan ruang karya 4:3 untuk menyambut calon klien sebelum mengirim brief.</p>
              </div>
              <div class="compare-swatch" data-world="work">
                <h3>Workspace harian</h3>
                <p class="text-xs muted">Kanvas netral dengan sidebar lipat dan daftar hairline 1px agar cepat memproses Inbox.</p>
                <div style="padding-top: 6px;">
                  <button type="button" class="btn btn-outline btn-sm" data-action="leave-public">Buka workspace</button>
                </div>
              </div>
            </section>
          </div>

          <aside class="public-price-rail" aria-label="Ringkasan harga layanan">
            <div class="stack-xs">
              <span class="text-xs muted">Harga dasar mulai dari</span>
              <div class="price-figure">${formatRupiah(svc.basePrice)}</div>
              <span class="text-xs muted tabular-nums">Estimasi ${svc.estimatedTurnaroundDays} hari kerja · ${svc.includedRevisions} kali revisi</span>
            </div>
            <hr class="divider-line" />
            <div class="kv-list">
              ${
                svc.addonEnabled
                  ? `
                <div class="kv-row">
                  <span class="kv-key">Add-on: ${escapeHtml(svc.addonLabel)}</span>
                  <span class="kv-val tabular-nums">+${formatRupiah(svc.addonPrice)}</span>
                </div>
                <div class="kv-row">
                  <span class="kv-key">Estimasi sementara</span>
                  <span class="kv-val tabular-nums">${formatRupiah(estTotal)}</span>
                </div>
              `
                  : ''
              }
              <div class="kv-row">
                <span class="kv-key">Status penerimaan</span>
                <span class="kv-val">Belum dibuka</span>
              </div>
            </div>
            <button type="button" class="btn btn-primary btn-lg btn-block" disabled>Penerimaan brief belum dibuka</button>
            <p class="text-xs muted">Estimasi sementara membantu klien menakar budget. Quote final tetap dikirim desainer lewat Proposal.</p>
          </aside>
        </div>
      </div>
    `
  }

  function renderInspectorContent() {
    const account = getAccount()
    const body = document.getElementById('inspector-drawer-body')
    const wsSummary = account.workspace
      ? `${account.workspace.studioName} (cap: ${account.workspace.capacitySoftLimit === null ? 'off' : account.workspace.capacitySoftLimit}, sidebar: ${state.sidebarCollapsed ? 'collapsed' : 'expanded'})`
      : account.setupDraft && account.setupDraft.workspaceCreated
        ? `Setup tersimpan (${account.setupDraft.savedStepCount}/5 langkah)`
        : 'Belum punya Workspace'

    body.innerHTML = `
      <div class="inspector-meta">
        <div>Akun aktif: <code>${escapeHtml(account.name)} (${escapeHtml(account.id)})</code></div>
        <div>Rute aktif: <code>${escapeHtml(state.route.name)}${state.route.param ? `/${escapeHtml(state.route.param)}` : ''}</code></div>
        <div>Workspace: <code>${escapeHtml(wsSummary)}</code></div>
      </div>

      <div class="inspector-group">
        <div class="inspector-group-title">Client Dashboard (Navigasi Sederhana)</div>
        <button type="button" class="inspector-btn" data-preset="a1-empty">
          <strong>Dashboard Klien kosong</strong>
          <span>Raka (0 komisi, belum punya workspace, opt-in setup)</span>
        </button>
        <button type="button" class="inspector-btn" data-preset="a1-populated">
          <strong>Dashboard Klien terisi lintas 2 desainer</strong>
          <span>Damar dengan tautan privat ke Studio Nala &amp; Loka Cetak</span>
        </button>
        <button type="button" class="inspector-btn" data-preset="a3-denied">
          <strong>Tautan privat akun lain (Akses ditolak)</strong>
          <span>Buka alamat privat milik Bima Hartono tanpa membocorkan data</span>
        </button>
      </div>

      <div class="inspector-group">
        <div class="inspector-group-title">Designer Inbox (Nav B: Sidebar Lipat + Slim Header)</div>
        <button type="button" class="inspector-btn" data-preset="b4-inbox-default">
          <strong>Inbox default "Perlu Tindakan" (Sidebar terbuka)</strong>
          <span>Analisis gagal + Draft siap dicek</span>
        </button>
        <button type="button" class="inspector-btn" data-preset="b4-inbox-collapsed">
          <strong>Inbox dengan Sidebar terlipat (icon-rail 64px)</strong>
          <span>Uji ruang kerja maksimal saat sidebar dilipat</span>
        </button>
        <button type="button" class="inspector-btn" data-preset="b5-inbox-waiting">
          <strong>Tab "Menunggu Klien" (Klarifikasi vs Proposal)</strong>
          <span>Dua status menunggu terpisah jelas</span>
        </button>
        <button type="button" class="inspector-btn" data-preset="b5-detail-failed">
          <strong>Tujuan kontekstual: Analisis gagal</strong>
          <span>Poster Konser A3 · draft manual atau coba ulang</span>
        </button>
        <button type="button" class="inspector-btn" data-preset="b5-detail-followup">
          <strong>Tujuan kontekstual: Draft siap dicek</strong>
          <span>Kemasan Cokelat Artisan · tinjau draft &amp; cek jadwal</span>
        </button>
        <button type="button" class="inspector-btn" data-preset="b5-detail-clarification">
          <strong>Tujuan kontekstual: Menunggu klarifikasi</strong>
          <span>Panduan Warna Label Sabun · lihat pertanyaan &amp; lewati</span>
        </button>
        <button type="button" class="inspector-btn" data-preset="b5-detail-proposal">
          <strong>Tujuan kontekstual: Menunggu jawaban Proposal</strong>
          <span>Sampul Buku Esai · pantau Proposal v1 &amp; slot</span>
        </button>
      </div>

      <div class="inspector-group">
        <div class="inspector-group-title">Onboarding (Setup B: 1 Pertanyaan/Layar + Live Preview)</div>
        <button type="button" class="inspector-btn" data-preset="c7-setup-start">
          <strong>Langkah 1: Nama studio</strong>
          <span>Raka mulai menyiapkan workspace</span>
        </button>
        <button type="button" class="inspector-btn" data-preset="c7-setup-hours">
          <strong>Langkah 2: Hari &amp; jam kerja WIB</strong>
          <span>Day picker grid seimbang 4+3 di mobile</span>
        </button>
        <button type="button" class="inspector-btn" data-preset="c8-capacity-default">
          <strong>Langkah 3: Kapasitas bawaan 2 + contoh peringatan</strong>
          <span>"Berapa project yang bisa kamu kerjakan sekaligus?"</span>
        </button>
        <button type="button" class="inspector-btn" data-preset="c8-capacity-disabled">
          <strong>Langkah 3: Peringatan kapasitas dimatikan (OFF)</strong>
          <span>Sakelar nonaktif dengan status jujur</span>
        </button>
        <button type="button" class="inspector-btn" data-preset="c7-interrupted">
          <strong>Setup terinterupsi → Kembali di Dashboard</strong>
          <span>Tersimpan sampai langkah 3 dari 5</span>
        </button>
        <button type="button" class="inspector-btn" data-preset="c7-resume">
          <strong>Langkah 4: Layanan pertama + compact live preview</strong>
          <span>Add-on buatan desainer, estimasi sementara vs Quote final</span>
        </button>
        <button type="button" class="inspector-btn" data-preset="c8-ready-off">
          <strong>Pasca setup: Layanan siap dipublikasikan (Intake nonaktif)</strong>
          <span>1 workspace, 1 draft layanan, publikasi &amp; intake nonaktif</span>
        </button>
        <button type="button" class="inspector-btn" data-preset="c9-public-vs-work">
          <strong>Pembanding: Halaman Publik vs Workspace</strong>
          <span>Kanvas hangat #fcfbf7 vs kerja harian #f7f8f6</span>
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
    ;(routes[state.route.name] || routes['client-dashboard'])()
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

  function saveStep1Fields(target) {
    const studioName = document.getElementById('setup-studio-name')?.value.trim() || 'Studio Raka'
    const slugRaw = document.getElementById('setup-slug')?.value.trim().toLowerCase() || ''
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slugRaw)) {
      state.formErrors = {
        designerSlug: 'Gunakan huruf kecil, angka, dan tanda hubung (contoh: raka-mahendra).',
      }
      renderMain()
      document.getElementById('setup-slug')?.focus()
      return false
    }
    target.studioName = studioName
    target.designerSlug = slugRaw
    return true
  }

  function saveStep2Fields(target) {
    const startTime = document.getElementById('setup-start-time')?.value || '09:00'
    const endTime = document.getElementById('setup-end-time')?.value || '17:00'
    const timeZone = document.getElementById('setup-timezone')?.value || 'Asia/Jakarta'
    if (target.workingDays.length === 0) {
      state.formErrors = { workingHours: 'Pilih minimal satu hari kerja.' }
      renderMain()
      return false
    }
    if (endTime <= startTime) {
      state.formErrors = { workingHours: 'Jam selesai harus lebih akhir daripada jam mulai.' }
      renderMain()
      return false
    }
    target.startTime = startTime
    target.endTime = endTime
    target.timeZone = timeZone
    return true
  }

  function saveStep3Fields(target) {
    if (target.capacityWarningsEnabled) {
      const val = Number.parseInt(document.getElementById('setup-capacity-input')?.value || '2', 10)
      target.capacitySoftLimit = Number.isInteger(val) && val >= 1 ? Math.min(12, val) : 2
    } else {
      target.capacitySoftLimit = null
    }
    return true
  }

  function saveStep4Fields(target) {
    const svc = target.firstService || target.services[0]
    const title = document.getElementById('svc-title')?.value.trim() || ''
    const description = document.getElementById('svc-desc')?.value.trim() || ''
    const basePrice = Number.parseInt(document.getElementById('svc-price')?.value || '0', 10)
    const days = Math.max(1, Number.parseInt(document.getElementById('svc-days')?.value || '5', 10))
    const addonOn = Boolean(document.getElementById('svc-addon-toggle')?.checked)
    const errors = {}
    if (!title) {
      errors.serviceTitle = 'Isi judul layanan terlebih dahulu.'
    }
    if (!Number.isInteger(basePrice) || basePrice < 10000) {
      errors.basePrice = 'Masukkan harga dasar minimal Rp10.000.'
    }
    if (Object.keys(errors).length > 0) {
      state.formErrors = errors
      renderMain()
      mainContent.querySelector('[aria-invalid="true"]')?.focus()
      return false
    }
    svc.title = title
    svc.description = description
    svc.basePrice = basePrice
    svc.estimatedTurnaroundDays = days
    svc.addonEnabled = addonOn
    return true
  }

  function finalizeSetupWorkspace(account) {
    if (account.setupDraft) {
      const d = account.setupDraft
      d.completed = true
      d.workspaceCreated = true
      d.workspaceRecordCount = 1
      d.serviceRecordCount = 1
      d.savedStepCount = 5
      const readySvc = { ...d.firstService, id: 'svc-raka-1', intakeOpen: false, published: false }
      account.workspace = {
        id: `ws-${account.id}`,
        activeProjects: [],
        capacitySoftLimit: d.capacitySoftLimit,
        capacityWarningsEnabled: d.capacityWarningsEnabled,
        currency: 'IDR',
        designerSlug: d.designerSlug,
        endTime: d.endTime,
        inboxItems: [],
        intakeOpen: false,
        services: [readySvc],
        startTime: d.startTime,
        studioName: d.studioName,
        timeZone: d.timeZone,
        workingDays: [...d.workingDays],
      }
    }
  }

  function persistCurrentSetupStep() {
    const account = getAccount()
    const target = account.setupDraft || account.workspace
    const validators = {
      1: () => saveStep1Fields(target),
      2: () => saveStep2Fields(target),
      3: () => saveStep3Fields(target),
      4: () => saveStep4Fields(target),
      5: () => true,
    }
    const ok = (validators[state.setupStep] || validators[5])()
    if (!ok) {
      return false
    }
    if (account.setupDraft) {
      account.setupDraft.workspaceCreated = true
      account.setupDraft.workspaceRecordCount = 1
      account.setupDraft.savedStepCount = Math.max(
        account.setupDraft.savedStepCount,
        state.setupStep,
      )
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
    if (preset === 'c7-setup-hours') {
      draft.workspaceCreated = true
      draft.savedStepCount = 1
      state.setupStep = 2
      navigate('workspace-setup')
      return
    }
    draft.workspaceCreated = true
    draft.workspaceRecordCount = 1
    draft.savedStepCount = 2
    if (preset === 'c8-capacity-default') {
      state.setupStep = 3
      navigate('workspace-setup')
      return
    }
    if (preset === 'c8-capacity-disabled') {
      draft.capacityWarningsEnabled = false
      draft.capacitySoftLimit = null
      draft.savedStepCount = 3
      state.setupStep = 3
      navigate('workspace-setup')
      return
    }
    if (preset === 'c7-interrupted') {
      draft.capacitySoftLimit = 3
      draft.savedStepCount = 3
      navigate('client-dashboard')
      return
    }
    if (preset === 'c7-resume') {
      draft.capacitySoftLimit = 3
      draft.savedStepCount = 3
      state.setupStep = 4
      navigate('workspace-setup')
      return
    }
    draft.capacitySoftLimit = 3
    finalizeSetupWorkspace(state.accounts.raka)
    navigate('workspace-services')
  }

  function applyPreset(preset) {
    clearToasts()
    state = buildInitialState()
    if (preset.startsWith('c7-') || preset.startsWith('c8-')) {
      applySetupPreset(preset)
      return
    }
    const map = {
      'a1-empty': () => {
        state.activeAccountId = 'raka'
        navigate('client-dashboard')
      },
      'a1-populated': () => navigate('client-dashboard'),
      'a3-denied': () => navigate('client-commission', 'stiker-bima-privat'),
      'b4-inbox-collapsed': () => {
        state.sidebarCollapsed = true
        navigate('workspace-inbox')
      },
      'b4-inbox-default': () => navigate('workspace-inbox'),
      'b5-detail-clarification': () => navigate('workspace-commission', 'label-sabun-mita'),
      'b5-detail-failed': () => navigate('workspace-commission', 'poster-konser-larasati'),
      'b5-detail-followup': () => navigate('workspace-commission', 'kemasan-cokelat-hendro'),
      'b5-detail-proposal': () => navigate('workspace-commission', 'sampul-buku-bagus'),
      'b5-inbox-waiting': () => {
        state.inboxTab = 'waiting'
        navigate('workspace-inbox')
      },
      'c9-public-vs-work': () => navigate('public-service'),
    }
    if (map[preset]) {
      map[preset]()
    }
  }

  function handleContextSwitch(dest) {
    const account = getAccount()
    if (dest === 'client') {
      navigate('client-dashboard')
      announce('Pindah ke Dashboard Klien.')
      return
    }
    if (dest === 'designer' && hasWorkspace(account)) {
      state.inboxTab = 'actionable'
      navigate('workspace-inbox')
      announce(`Pindah ke workspace ${account.workspace.studioName}.`)
      return
    }
    if (dest === 'setup') {
      state.setupStep = hasUnfinishedSetup(account)
        ? Math.min(5, account.setupDraft.savedStepCount + 1)
        : 1
      navigate('workspace-setup')
    }
  }

  function handleCapacityMutation(action) {
    const account = getAccount()
    const target = account.setupDraft || account.workspace
    if (action === 'toggle-setup-capacity' || action === 'toggle-settings-capacity') {
      const nextOn = !target.capacityWarningsEnabled
      target.capacityWarningsEnabled = nextOn
      target.capacitySoftLimit = nextOn ? 2 : null
      if (account.workspace && account.setupDraft) {
        account.workspace.capacityWarningsEnabled = nextOn
        account.workspace.capacitySoftLimit = target.capacitySoftLimit
      }
      renderMain()
      announce(nextOn ? 'Peringatan slot penuh diaktifkan (batas 2).' : 'Peringatan dimatikan.')
      return true
    }
    if (
      ['setup-cap-dec', 'setup-cap-inc', 'settings-cap-dec', 'settings-cap-inc'].includes(action)
    ) {
      const delta = action.endsWith('inc') ? 1 : -1
      const next = Math.min(12, Math.max(1, (target.capacitySoftLimit || 2) + delta))
      target.capacitySoftLimit = next
      if (account.workspace && account.setupDraft) {
        account.workspace.capacitySoftLimit = next
      }
      renderMain()
      announce(`Batas project sekaligus diatur ke ${next}.`)
      return true
    }
    return false
  }

  function handleActionClicks(action, target) {
    const account = getAccount()
    if (handleCapacityMutation(action)) {
      return
    }
    if (action === 'start-setup' || action === 'resume-setup') {
      handleContextSwitch('setup')
      return
    }
    if (action === 'revisit-setup-hours' || action === 'revisit-setup-service') {
      state.setupStep = action === 'revisit-setup-hours' ? 2 : 4
      navigate('workspace-setup')
      return
    }
    if (action === 'save-and-pause') {
      if (persistCurrentSetupStep()) {
        navigate('client-dashboard')
        showToast('Progres tersimpan', 'Kamu bisa lanjut lagi kapan saja.')
      }
      return
    }
    if (action === 'start-manual-draft') {
      const item = account.workspace.inboxItems.find(i => i.slug === target.dataset.slug)
      if (item) {
        item.manualDraftStarted = true
        renderMain()
        showToast('Draft manual siap diisi')
      }
      return
    }
    if (action === 'retry-analysis') {
      const item = account.workspace.inboxItems.find(i => i.slug === target.dataset.slug)
      if (item) {
        item.retried = true
        renderMain()
        showToast('Analisis ulang diantrekan')
      }
      return
    }
    if (action === 'ack-draft-review') {
      showToast('Draft ditandai siap dikirim')
    }
  }

  function handleControlClicks(target) {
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
    if (target.id === 'sidebar-collapse-btn') {
      state.sidebarCollapsed = !state.sidebarCollapsed
      renderHeader()
      announce(state.sidebarCollapsed ? 'Sidebar dilipat ke ikon.' : 'Sidebar dibuka penuh.')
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
        item.statusLabel = 'Draft manual siap'
        item.statusTone = 'success'
        item.statusIcon = 'check'
        item.bucket = 'actionable'
      }
      closeModal(true)
      renderAll()
      showToast('Klarifikasi dilewati', 'Kamu bisa langsung bikin draft Proposal.')
      return true
    }
    return false
  }

  function handleRouteDatasetClicks(target, event) {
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

  function handleWidgetDatasetClicks(target) {
    if (target.dataset.inboxTab) {
      state.inboxTab = target.dataset.inboxTab
      renderMain()
      document.getElementById(`tab-${state.inboxTab}`)?.focus()
      return
    }
    if (target.dataset.toggleDay) {
      const model = getAccount().setupDraft || getAccount().workspace
      const day = target.dataset.toggleDay
      if (model.workingDays.includes(day) && model.workingDays.length > 1) {
        model.workingDays = model.workingDays.filter(d => d !== day)
      } else if (!model.workingDays.includes(day)) {
        model.workingDays = [...model.workingDays, day]
      }
      renderMain()
      return
    }
    if (target.dataset.setupDir) {
      state.setupStep = Math.max(1, state.setupStep - 1)
      state.formErrors = {}
      renderMain()
      window.scrollTo({ behavior: 'auto', top: 0 })
      return
    }
    if (target.dataset.copyLink) {
      showToast('Tautan privat disalin')
      return
    }
    if (target.dataset.openBypass) {
      state.bypassTargetId = target.dataset.openBypass
      openModal('bypass-dialog-backdrop', 'bypass-dialog', target, '#bypass-cancel-btn')
      return
    }
    if (target.dataset.action) {
      handleActionClicks(target.dataset.action, target)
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
    if (!target || handleControlClicks(target) || handleRouteDatasetClicks(target, event)) {
      return
    }
    handleWidgetDatasetClicks(target)
  })

  document.addEventListener('submit', event => {
    if (event.target.id !== 'setup-step-form') {
      return
    }
    event.preventDefault()
    if (!persistCurrentSetupStep()) {
      return
    }
    if (state.setupStep < 5) {
      state.setupStep += 1
      renderAll()
      window.scrollTo({ behavior: 'auto', top: 0 })
      document.getElementById('view-heading')?.focus({ preventScroll: true })
      return
    }
    finalizeSetupWorkspace(getAccount())
    navigate('workspace-services')
    showToast('Draft workspace tersimpan', 'Publikasi dan penerimaan brief tetap nonaktif.')
  })

  function syncStep4LivePreview() {
    const account = getAccount()
    const svc =
      (account.setupDraft || account.workspace)?.firstService || account.workspace?.services?.[0]
    if (!svc) {
      return
    }
    const titleEl = document.getElementById('setup-preview-title')
    const baseEl = document.getElementById('setup-preview-base')
    const totalEl = document.getElementById('setup-preview-total')
    const daysEl = document.getElementById('setup-preview-days')
    if (titleEl) {
      titleEl.textContent = svc.title || 'Judul layanan pertama'
    }
    if (baseEl) {
      baseEl.textContent = formatRupiah(svc.basePrice)
    }
    if (totalEl) {
      totalEl.textContent = formatRupiah(svc.basePrice + (svc.addonEnabled ? svc.addonPrice : 0))
    }
    if (daysEl) {
      daysEl.textContent = `${svc.estimatedTurnaroundDays + (svc.addonEnabled ? svc.addonExtraDays : 0)} hari kerja`
    }
  }

  document.addEventListener('input', event => {
    const target = event.target
    if (state.route.name !== 'workspace-setup' || state.setupStep !== 4) {
      return
    }
    const account = getAccount()
    const svc = account.setupDraft
      ? account.setupDraft.firstService
      : account.workspace?.services?.[0]
    if (!svc) {
      return
    }
    if (target.id === 'svc-title') {
      svc.title = target.value
      syncStep4LivePreview()
    } else if (target.id === 'svc-price') {
      const val = Number.parseInt(target.value, 10)
      if (Number.isInteger(val) && val > 0) {
        svc.basePrice = val
        syncStep4LivePreview()
      }
    } else if (target.id === 'svc-days') {
      const val = Number.parseInt(target.value, 10)
      if (Number.isInteger(val) && val > 0) {
        svc.estimatedTurnaroundDays = val
        syncStep4LivePreview()
      }
    }
  })

  document.addEventListener('change', event => {
    const target = event.target
    const account = getAccount()
    if (target.id === 'svc-addon-toggle') {
      const svc = account.setupDraft
        ? account.setupDraft.firstService
        : account.workspace?.services?.[0]
      if (svc) {
        svc.addonEnabled = target.checked
        renderMain()
      }
      return
    }
    if (target.dataset.action === 'settings-cap-input' && account.workspace) {
      const parsed = Number.parseInt(target.value, 10)
      if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 12) {
        account.workspace.capacitySoftLimit = parsed
        renderMain()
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
    const map = {
      ArrowDown: (idx + 1) % items.length,
      ArrowUp: (idx - 1 + items.length) % items.length,
      End: items.length - 1,
      Home: 0,
    }
    items[map[event.key]].focus()
  }

  function handleTabsArrowKeys(event, tabEl) {
    const tabs = Array.from(
      tabEl.closest('[role="tablist"]')?.querySelectorAll('[role="tab"]') || [],
    )
    const idx = tabs.indexOf(tabEl)
    if (idx === -1) {
      return
    }
    event.preventDefault()
    const map = {
      ArrowLeft: (idx - 1 + tabs.length) % tabs.length,
      ArrowRight: (idx + 1) % tabs.length,
      End: tabs.length - 1,
      Home: 0,
    }
    const nextTab = tabs[map[event.key]]
    if (nextTab && nextTab.dataset.inboxTab) {
      state.inboxTab = nextTab.dataset.inboxTab
      renderMain()
      document.getElementById(nextTab.id)?.focus()
    }
  }

  function handleEscape(event) {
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
      if (activeModal && activeModal.dialog.id === 'inspector-drawer') {
        closeModal(true)
      } else {
        renderInspectorContent()
        openModal('inspector-drawer-backdrop', 'inspector-drawer', inspectorTriggerBtn)
      }
      return
    }
    if (event.key === 'Escape') {
      handleEscape(event)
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
