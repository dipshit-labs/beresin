;(function initServiceAuthoringPrototype() {
  'use strict'

  const idrFormatter = new Intl.NumberFormat('id-ID')
  const MAX_SAFE_BIGINT = 9007199254740991n
  const ALLOWED_DYNAMIC_FIELDS = new Set(['harga_dasar', 'estimasi_hari_kerja'])

  function formatRupiah(amount) {
    const safe = Number.isFinite(amount) ? Math.max(0, Math.trunc(amount)) : 0
    return `Rp${idrFormatter.format(safe)}`
  }

  function formatIdrInput(amount) {
    if (amount === '' || amount === null || amount === undefined) return ''
    const num = Number(amount)
    if (!Number.isFinite(num) || num <= 0) return num === 0 ? '0' : ''
    return idrFormatter.format(Math.trunc(num))
  }

  function parseIdrDigits(raw) {
    const digits = String(raw || '').replace(/\D/g, '')
    if (!digits) return ''
    return Number.parseInt(digits, 10)
  }

  function escapeHtml(text) {
    return String(text)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;')
  }

  function computePercentageUnit(basePrice, basisPoints) {
    const baseNum = Number(basePrice) || 0
    const bpsNum = Number(basisPoints) || 0
    const base = BigInt(Math.max(0, Math.trunc(baseNum)))
    const bps = BigInt(Math.max(0, Math.trunc(bpsNum)))
    const product = base * bps
    const numerator = product + 5000n
    if (product > MAX_SAFE_BIGINT || numerator > MAX_SAFE_BIGINT) {
      return { amount: 0, overflow: true }
    }
    const unit = numerator / 10000n
    if (unit > MAX_SAFE_BIGINT) {
      return { amount: 0, overflow: true }
    }
    return { amount: Number(unit), overflow: false }
  }

  function resolveOptionUnitAmount(basePrice, option) {
    if (option.unitKind === 'percentage') {
      return computePercentageUnit(basePrice, option.basisPoints)
    }
    const amt = Math.max(0, Math.trunc(Number(option.unitAmount) || 0))
    if (BigInt(amt) > MAX_SAFE_BIGINT) {
      return { amount: 0, overflow: true }
    }
    return { amount: amt, overflow: false }
  }

  function findDynamicTokens(text) {
    const matches = []
    const regex = /\{\{([^{}]+)\}\}/g
    let m = regex.exec(text)
    while (m !== null) {
      const raw = m[0]
      const key = m[1].trim()
      matches.push({ key, raw, supported: ALLOWED_DYNAMIC_FIELDS.has(key) })
      m = regex.exec(text)
    }
    return matches
  }

  function formatInlineTerms(line, serviceState) {
    let html = escapeHtml(line)
    html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    html = html.replace(/\*([^*]+)\*/g, '<em>$1</em>')
    html = html.replace(
      /\[([^\]]+)\]\((https:\/\/[^)\s]+)\)/g,
      '<a href="$2" rel="noreferrer">$1</a>',
    )
    return html.replace(/\{\{([^{}]+)\}\}/g, (_match, inner) => {
      const key = inner.trim()
      if (key === 'harga_dasar') {
        const bp = Number(serviceState.basePrice) || 0
        return `<span class="dynamic-resolved-pill tabular">${escapeHtml(formatRupiah(bp))}</span>`
      }
      if (key === 'estimasi_hari_kerja') {
        const days = Number(serviceState.baseTurnaroundDays) || 0
        return `<span class="dynamic-resolved-pill tabular">${escapeHtml(`${days} hari kerja`)}</span>`
      }
      return `<span class="dynamic-error-pill">Field tidak didukung: ${escapeHtml(key)}</span>`
    })
  }

  function renderRichTermsHtml(rawText, serviceState) {
    const lines = String(rawText || '').split('\n')
    const blocks = []
    let listItems = []

    function flushList() {
      if (listItems.length > 0) {
        blocks.push(`<ul>${listItems.join('')}</ul>`)
        listItems = []
      }
    }

    for (const rawLine of lines) {
      const line = rawLine.trim()
      if (!line) {
        flushList()
        continue
      }
      if (line.startsWith('### ')) {
        flushList()
        blocks.push(`<h4>${formatInlineTerms(line.slice(4), serviceState)}</h4>`)
        continue
      }
      if (line.startsWith('- ')) {
        listItems.push(`<li>${formatInlineTerms(line.slice(2), serviceState)}</li>`)
        continue
      }
      flushList()
      blocks.push(`<p>${formatInlineTerms(line, serviceState)}</p>`)
    }
    flushList()
    return blocks.join('')
  }

  function buildStandardService() {
    return {
      basePrice: 500000,
      baseTurnaroundDays: 5,
      designerName: 'Nadia Prasetyo',
      title: 'Poster Konser A3 · 300 DPI',
      workspaceName: 'Studio Nadia',
      groups: [
        {
          id: 'grp-required',
          label: 'Paket file cetak',
          required: true,
          selectionMode: 'single',
          options: [
            {
              id: 'opt-std',
              basisPoints: 0,
              description: 'Sudah termasuk dalam harga dasar layanan.',
              extraDaysEnabled: false,
              extraDaysPerUnit: 1,
              label: 'Paket cetak standar (PDF & PNG 300 DPI)',
              maxQuantity: 1,
              unitAmount: 0,
              unitKind: 'fixed',
            },
            {
              id: 'opt-exp',
              basisPoints: 1000,
              description: 'Tambahan ukuran feed dan story untuk promosi acara.',
              extraDaysEnabled: true,
              extraDaysPerUnit: 2,
              label: 'Paket cetak + adaptasi medsos',
              maxQuantity: 1,
              unitAmount: 50000,
              unitKind: 'percentage',
            },
          ],
        },
        {
          id: 'grp-optional',
          label: 'Add-on pilihan klien',
          required: false,
          selectionMode: 'multiple',
          options: [
            {
              id: 'opt-var',
              basisPoints: 1000,
              description: 'Eksplorasi palet warna tambahan untuk materi acara.',
              extraDaysEnabled: true,
              extraDaysPerUnit: 2,
              label: 'Varian warna alternatif',
              maxQuantity: 3,
              unitAmount: 50000,
              unitKind: 'percentage',
            },
            {
              id: 'opt-ban',
              basisPoints: 1000,
              description: 'Penyesuaian tata letak untuk ukuran panggung lebar.',
              extraDaysEnabled: true,
              extraDaysPerUnit: 2,
              label: 'Adaptasi banner panggung',
              maxQuantity: 3,
              unitAmount: 50000,
              unitKind: 'percentage',
            },
            {
              id: 'opt-src',
              basisPoints: 1500,
              description: 'File kerja rapi yang bisa dibuka ulang oleh tim cetak.',
              extraDaysEnabled: true,
              extraDaysPerUnit: 1,
              label: 'File sumber berlapis (AI / PSD)',
              maxQuantity: 4,
              unitAmount: 75000,
              unitKind: 'fixed',
            },
            {
              id: 'opt-han',
              basisPoints: 2500,
              description: 'Biaya penyiapan teknis tanpa menambah durasi kerja.',
              extraDaysEnabled: false,
              extraDaysPerUnit: 1,
              label: 'Penyiapan pisah warna cetak',
              maxQuantity: 2,
              unitAmount: 125000,
              unitKind: 'fixed',
            },
          ],
        },
      ],
      offeredUsageRights:
        'Publikasi digital acara dan cetak poster hingga 500 lembar untuk satu rangkaian acara.',
      policies: {
        delivery: {
          mode: 'override',
          overrideText:
            'File cetak CMYK 300 DPI dikirim beserta file preview RGB untuk kebutuhan promosi acara.',
          workspaceDefault:
            'File final dikirim lewat halaman project setelah konfirmasi pembayaran selesai.',
        },
        revision: {
          mode: 'inherit',
          overrideText:
            'Termasuk 3 kali revisi minor khusus untuk penyesuaian jadwal cetak konser.',
          workspaceDefault:
            'Termasuk 2 kali revisi minor setelah sketsa awal disetujui bersama klien.',
        },
      },
      quoteOnlyItems: [
        {
          id: 'q-cal',
          basisPoints: 4000,
          extraDaysEnabled: true,
          extraDaysPerUnit: 1,
          label: 'Kalibrasi warna pracetak khusus',
          maxQuantity: 3,
          unitAmount: 200000,
          unitKind: 'fixed',
          agentGuidance:
            'Tawarkan hanya saat brief menyebut cetak offset atau warna pantone khusus.',
        },
        {
          id: 'q-arc',
          agentGuidance: 'Pakai untuk kebutuhan pengarsipan berlapis banyak di luar paket standar.',
          basisPoints: 2000,
          extraDaysEnabled: false,
          extraDaysPerUnit: 1,
          label: 'Penyiapan arsip kompleks studio',
          maxQuantity: 2,
          unitAmount: 100000,
          unitKind: 'fixed',
        },
      ],
      serviceAgentGuidance:
        'Cek apakah brief menyebut cetak fisik jumlah besar atau jadwal mepet. Jika ada ketentuan di luar daftar add-on, tampilkan sebagai saran untuk dikonfirmasi desainer tanpa mengubah total otomatis.',
      summary:
        'Desain poster acara musik siap cetak A3 300 DPI dengan komposisi tipografi dan ilustrasi khusus.',
      termsText: [
        '### Ringkasan ketentuan',
        'Harga dasar layanan ini **{{harga_dasar}}** dengan estimasi awal **{{estimasi_hari_kerja}}** dihitung sejak tanggal mulai yang disepakati.',
        '- Klien menerima file sesuai paket cetak yang dipilih saat mengirim brief.',
        '- Tambahan di luar paket disepakati tertulis sebelum pekerjaan dimulai.',
      ].join('\n'),
    }
  }

  function buildEmptyService() {
    return {
      basePrice: '',
      baseTurnaroundDays: '',
      designerName: 'Nadia Prasetyo',
      groups: [],
      offeredUsageRights: '',
      quoteOnlyItems: [],
      serviceAgentGuidance: '',
      summary: '',
      termsText: '',
      title: '',
      workspaceName: 'Studio Nadia',
      policies: {
        delivery: {
          mode: 'inherit',
          overrideText: '',
          workspaceDefault:
            'File final dikirim lewat halaman project setelah konfirmasi pembayaran selesai.',
        },
        revision: {
          mode: 'inherit',
          overrideText: '',
          workspaceDefault:
            'Termasuk 2 kali revisi minor setelah sketsa awal disetujui bersama klien.',
        },
      },
    }
  }

  function createInitialState() {
    const params = new URLSearchParams(window.location.search)
    if (params.get('capture') === 'clean') {
      document.body.classList.add('capture-clean')
    }

    const viewState = {
      activePreset: 'edited',
      mode: params.get('mode') === 'preview' ? 'preview' : 'editor',
      nextIdCounter: 10,
      pendingConfirm: null,
      savedAtLabel: '14.32 WIB',
      service: buildStandardService(),
      sidebarExpanded: false,
      uiState: 'edited',
      undoSnapshot: null,
      validationErrors: [],
      workspaceDefaultEditedCount: 0,
      preview: {
        intendedUseNote: 'Poster acara musik kampus untuk unggahan Instagram dan cetak 200 lembar.',
        optionalQuantities: { 'opt-ban': 1, 'opt-var': 1 },
        requiredOptionId: 'opt-std',
      },
    }

    return viewState
  }

  const state = createInitialState()
  let lastTriggerEl = null
  let pendingTimer = null

  const appRoot = document.getElementById('app-root')
  const liveStatus = document.getElementById('live-status')
  const toastRegion = document.getElementById('toast-region')
  const navDrawerBackdrop = document.getElementById('nav-drawer-backdrop')
  const navDrawer = document.getElementById('nav-drawer')
  const navDrawerBody = document.getElementById('nav-drawer-body')
  const inspectorBackdrop = document.getElementById('inspector-backdrop')
  const inspectorDrawer = document.getElementById('inspector-drawer')
  const inspectorBody = document.getElementById('inspector-body')
  const inspectorTrigger = document.getElementById('inspector-trigger')
  const confirmBackdrop = document.getElementById('confirm-backdrop')
  const confirmDialog = document.getElementById('confirm-dialog')
  const confirmDesc = document.getElementById('confirm-desc')
  const confirmCancelBtn = document.getElementById('confirm-cancel-btn')

  function announce(message) {
    if (!liveStatus) return
    liveStatus.textContent = ''
    window.setTimeout(() => {
      liveStatus.textContent = message
    }, 30)
  }

  function showToast(message, opts) {
    if (!toastRegion) return
    const cfg = opts || {}
    toastRegion.innerHTML = ''
    const toast = document.createElement('div')
    toast.className = `toast${cfg.isError ? ' is-error' : ''}`
    toast.setAttribute('role', cfg.isError ? 'alert' : 'status')
    const undoBtnHtml = cfg.allowUndo
      ? '<button type="button" class="toast-btn" data-toast-undo>Urungkan</button>'
      : ''
    toast.innerHTML = `<span>${escapeHtml(message)}</span><div class="toast-actions">${undoBtnHtml}<button type="button" class="toast-btn" data-toast-close aria-label="Tutup notifikasi">Tutup</button></div>`
    toastRegion.appendChild(toast)
    if (!cfg.isError && !cfg.allowUndo) {
      window.setTimeout(() => {
        if (toast.isConnected) toast.remove()
      }, 4200)
    }
  }

  function validateOption(basePrice, opt, errors) {
    if (!opt.label.trim()) {
      errors.push({
        fieldId: `opt-label-${opt.id}`,
        message: 'Isi nama opsi agar pilihan terlihat jelas.',
      })
    }
    if (!Number.isInteger(opt.maxQuantity) || opt.maxQuantity < 1) {
      errors.push({
        fieldId: `opt-max-${opt.id}`,
        message: `Batas maksimal untuk "${opt.label || 'opsi'}" harus minimal 1 unit.`,
      })
    }
    if (resolveOptionUnitAmount(basePrice, opt).overflow) {
      errors.push({
        fieldId: `opt-val-${opt.id}`,
        message: `Nominal "${opt.label || 'opsi'}" melebihi batas perhitungan aman.`,
      })
    }
    if (
      opt.extraDaysEnabled &&
      (!Number.isInteger(opt.extraDaysPerUnit) || opt.extraDaysPerUnit < 1)
    ) {
      errors.push({
        fieldId: `opt-days-${opt.id}`,
        message: `Tambahan hari kerja untuk "${opt.label || 'opsi'}" harus minimal 1 hari saat aktif.`,
      })
    }
  }

  function validateEditor() {
    const errors = []
    const svc = state.service

    if (!svc.title.trim()) {
      errors.push({
        fieldId: 'field-service-title',
        message: 'Isi nama layanan agar klien tahu pekerjaan apa yang ditawarkan.',
      })
    }
    const basePrice = Number(svc.basePrice)
    if (!Number.isInteger(basePrice) || basePrice <= 0) {
      errors.push({
        fieldId: 'field-base-price',
        message: 'Masukkan harga dasar berupa angka bulat lebih dari Rp0.',
      })
    }
    const baseDays = Number(svc.baseTurnaroundDays)
    if (!Number.isInteger(baseDays) || baseDays < 1) {
      errors.push({
        fieldId: 'field-base-turnaround',
        message: 'Isi estimasi awal minimal 1 hari kerja.',
      })
    }

    for (const group of svc.groups) {
      if (group.required && group.options.length === 0) {
        errors.push({
          fieldId: `group-title-${group.id}`,
          message: `Grup wajib "${group.label}" harus punya minimal 1 opsi pilihan.`,
        })
      }
      for (const opt of group.options) {
        validateOption(basePrice || 0, opt, errors)
      }
    }

    for (const qItem of svc.quoteOnlyItems) {
      validateOption(basePrice || 0, qItem, errors)
    }

    const unsupported = findDynamicTokens(svc.termsText).filter(t => !t.supported)
    if (unsupported.length > 0) {
      const names = unsupported.map(t => t.raw).join(', ')
      errors.push({
        fieldId: 'field-terms-editor',
        message: `Field dinamis belum didukung (${names}). Hapus atau ganti ke nilai yang tersedia sebelum menyimpan.`,
      })
    }

    return errors
  }

  function evaluateSingleGroup(svc, group, issues, lines) {
    const selectedId =
      group.id === 'grp-required'
        ? state.preview.requiredOptionId
        : state.preview.singleGroupChoices?.[group.id] || ''
    const chosen = group.options.find(o => o.id === selectedId)
    if (!chosen) {
      if (group.required) {
        issues.push({
          code: 'missing_required',
          message: `Pilih 1 opsi di "${group.label}" untuk melihat estimasi sementara.`,
        })
      }
      return
    }
    const unitRes = resolveOptionUnitAmount(svc.basePrice, chosen)
    if (unitRes.overflow) {
      issues.push({
        code: 'overflow',
        message: `Nominal "${chosen.label}" melebihi batas perhitungan aman.`,
      })
      return
    }
    lines.push({
      id: chosen.id,
      extraDays: chosen.extraDaysEnabled ? chosen.extraDaysPerUnit : 0,
      label: chosen.label,
      lineAmount: unitRes.amount,
      quantity: 1,
      unitAmount: unitRes.amount,
    })
  }

  function evaluateMultiGroup(svc, group, issues, lines) {
    let pickedCount = 0
    for (const opt of group.options) {
      const qty = state.preview.optionalQuantities[opt.id] || 0
      if (qty <= 0) continue
      pickedCount += 1
      if (qty > opt.maxQuantity) {
        issues.push({
          code: 'qty_exceeds_max',
          message: `Jumlah "${opt.label}" (${qty}) melebihi batas maksimal ${opt.maxQuantity} unit. Kurangi jumlah untuk menghitung ulang.`,
          optionId: opt.id,
        })
        continue
      }
      const unitRes = resolveOptionUnitAmount(svc.basePrice, opt)
      if (unitRes.overflow) {
        issues.push({
          code: 'overflow',
          message: `Nominal "${opt.label}" melebihi batas perhitungan aman.`,
          optionId: opt.id,
        })
        continue
      }
      lines.push({
        id: opt.id,
        extraDays: opt.extraDaysEnabled ? opt.extraDaysPerUnit * qty : 0,
        label: opt.label,
        lineAmount: unitRes.amount * qty,
        quantity: qty,
        unitAmount: unitRes.amount,
      })
    }

    if (group.required && pickedCount === 0) {
      issues.push({
        code: 'missing_required',
        message: `Pilih minimal 1 opsi di "${group.label}" untuk melihat estimasi sementara.`,
      })
    }
  }

  function evaluatePublicGroup(svc, group, issues, lines) {
    if (group.selectionMode === 'single') {
      evaluateSingleGroup(svc, group, issues, lines)
      return
    }
    evaluateMultiGroup(svc, group, issues, lines)
  }

  function computePublicPreviewEstimate() {
    const svc = state.service
    const issues = []
    const lines = []
    const basePrice = Number(svc.basePrice) || 0
    const baseDays = Number(svc.baseTurnaroundDays) || 0

    for (const group of svc.groups) {
      evaluatePublicGroup(svc, group, issues, lines)
    }

    const addOnsSubtotal = lines.reduce((sum, line) => sum + line.lineAmount, 0)
    const additionalWorkingDays = lines.reduce((sum, line) => sum + line.extraDays, 0)

    return {
      additionalWorkingDays,
      addOnsSubtotal,
      issues,
      lines,
      totalAmount: basePrice + addOnsSubtotal,
      totalWorkingDays: baseDays + additionalWorkingDays,
      valid: issues.length === 0 && basePrice > 0 && baseDays >= 1,
    }
  }

  function svgIcon(name) {
    const common =
      'aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" width="18" height="18"'
    const paths = {
      arrowDown: '<path d="M12 5v14"/><path d="m19 12-7 7-7-7"/>',
      arrowUp: '<path d="m5 12 7-7 7 7"/><path d="M12 19V5"/>',
      eye: '<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
      menu: '<line x1="4" x2="20" y1="6" y2="6"/><line x1="4" x2="20" y1="12" y2="12"/><line x1="4" x2="20" y1="18" y2="18"/>',
      panel: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/>',
      plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
      shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10"/>',
      'eye-off':
        '<path d="M9.88 9.88a3 3 0 1 0 4.24 4.24"/><path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61"/><line x1="2" x2="22" y1="2" y2="22"/>',
      folder:
        '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
      inbox:
        '<polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
      layers:
        '<path d="m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z"/><path d="m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65"/><path d="m22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65"/>',
      settings:
        '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l-.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
      trash:
        '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>',
    }
    const body =
      paths[name] || '<circle cx="12" cy="12" r="9"/><path d="M12 8v4"/><path d="M12 16h.01"/>'
    return `<svg ${common}>${body}</svg>`
  }

  function renderNavItemsHtml() {
    const items = [
      { id: 'inbox', active: false, icon: 'inbox', label: 'Inbox' },
      { id: 'projects', active: false, icon: 'folder', label: 'Project' },
      { id: 'services', active: true, icon: 'layers', label: 'Layanan' },
      { id: 'settings', active: false, icon: 'settings', label: 'Pengaturan' },
    ]
    return items
      .map(
        item => `
          <button
            type="button"
            class="nav-item${item.active ? ' is-active' : ''}"
            data-nav-item="${item.id}"
            title="${item.label}"
            aria-label="${item.label}"
            ${item.active ? 'aria-current="page"' : ''}
          >
            ${svgIcon(item.icon)}
            <span class="nav-label">${item.label}</span>
          </button>
        `,
      )
      .join('')
  }

  function formatResolvedOptionLabel(option, resolved) {
    if (resolved.overflow) return 'Melebihi batas angka'
    if (option.unitKind === 'percentage') {
      return `${(option.basisPoints / 100).toLocaleString('id-ID')}% · ${formatRupiah(resolved.amount)}/unit`
    }
    if (resolved.amount === 0) return 'Termasuk harga dasar (Rp0)'
    return `${formatRupiah(resolved.amount)}/unit`
  }

  function getFieldError(fieldId) {
    return state.validationErrors.find(e => e.fieldId === fieldId) || null
  }

  function renderOptionValueInputHtml(option, scope, valErr, disAttr) {
    const invalidAttr = valErr
      ? `aria-invalid="true" aria-describedby="err-opt-val-${option.id}"`
      : ''
    if (option.unitKind === 'percentage') {
      return `
        <div class="input-affix${valErr ? ' is-invalid' : ''}">
          <input
            id="opt-val-${option.id}"
            type="number"
            min="0"
            max="10000"
            step="50"
            inputmode="numeric"
            class="tabular"
            value="${option.basisPoints}"
            data-opt-field="basisPoints"
            data-opt-id="${option.id}"
            data-opt-scope="${scope}"
            ${invalidAttr}${disAttr}
          />
          <span class="affix-suffix">bps</span>
        </div>
        <span class="field-hint">1000 bps = 10% dari harga dasar saja.</span>
      `
    }
    return `
      <div class="input-affix${valErr ? ' is-invalid' : ''}">
        <span class="affix-prefix">Rp</span>
        <input
          id="opt-val-${option.id}"
          type="text"
          inputmode="numeric"
          class="tabular"
          value="${escapeHtml(formatIdrInput(option.unitAmount))}"
          data-opt-field="unitAmount"
          data-opt-id="${option.id}"
          data-opt-scope="${scope}"
          ${invalidAttr}${disAttr}
        />
      </div>
      <span class="field-hint">Nominal tetap per unit.</span>
    `
  }

  function renderOptionExtrasHtml(option, scope, daysErr, disAttr) {
    const turnaroundInputHtml = option.extraDaysEnabled
      ? `
        <label class="turnaround-days-field" for="opt-days-${option.id}">
          <span>Tambah</span>
          <input
            id="opt-days-${option.id}"
            type="number"
            min="1"
            max="30"
            inputmode="numeric"
            class="turnaround-days-input tabular"
            value="${option.extraDaysPerUnit}"
            data-opt-field="extraDaysPerUnit"
            data-opt-id="${option.id}"
            data-opt-scope="${scope}"
            ${daysErr ? 'aria-invalid="true"' : ''}${disAttr}
          />
          <span>hari kerja/unit</span>
        </label>
      `
      : '<span class="turnaround-off-note">Nonaktif · menambah 0 hari kerja</span>'

    const guidanceHtml =
      scope === 'quote'
        ? `
          <div class="field">
            <label class="field-label" for="opt-guide-${option.id}">Panduan privat Agent untuk item ini</label>
            <input
              id="opt-guide-${option.id}"
              type="text"
              class="input"
              value="${escapeHtml(option.agentGuidance || '')}"
              data-opt-field="agentGuidance"
              data-opt-id="${option.id}"
              data-opt-scope="quote"${disAttr}
            />
          </div>
        `
        : ''

    return `
      <div class="turnaround-row">
        <label class="switch-label" for="opt-turn-toggle-${option.id}">
          <input
            id="opt-turn-toggle-${option.id}"
            type="checkbox"
            class="switch-input"
            ${option.extraDaysEnabled ? 'checked' : ''}
            data-opt-field="extraDaysEnabled"
            data-opt-id="${option.id}"
            data-opt-scope="${scope}"${disAttr}
          />
          <span>Tambah estimasi hari kerja</span>
        </label>
        ${turnaroundInputHtml}
      </div>
      ${guidanceHtml}
    `
  }

  function renderOptionEditorRow(option, scope, groupId, index, total) {
    const isPending = state.uiState === 'pending'
    const disAttr = isPending ? ' disabled' : ''
    const resolved = resolveOptionUnitAmount(state.service.basePrice, option)
    const resolvedLabel = formatResolvedOptionLabel(option, resolved)
    const valErr = getFieldError(`opt-val-${option.id}`)
    const maxErr = getFieldError(`opt-max-${option.id}`)
    const daysErr = getFieldError(`opt-days-${option.id}`)
    const safeLabel = escapeHtml(option.label || 'opsi')

    return `
      <div class="option-row">
        <div class="option-row-head">
          <label class="sr-only" for="opt-label-${option.id}">Nama opsi</label>
          <input
            id="opt-label-${option.id}"
            type="text"
            class="input option-label-input"
            value="${escapeHtml(option.label)}"
            placeholder="Contoh: Varian warna alternatif"
            data-opt-field="label"
            data-opt-id="${option.id}"
            data-opt-scope="${scope}"${disAttr}
          />
          <span class="option-resolved tabular">${escapeHtml(resolvedLabel)}</span>
          <div class="option-actions">
            <button
              type="button"
              class="icon-btn icon-btn-sm"
              data-move-option="${option.id}"
              data-move-dir="-1"
              data-move-scope="${scope}"
              data-move-group="${groupId || ''}"
              aria-label="Naikkan urutan ${safeLabel}"
              ${index === 0 || isPending ? 'disabled' : ''}
            >${svgIcon('arrowUp')}</button>
            <button
              type="button"
              class="icon-btn icon-btn-sm"
              data-move-option="${option.id}"
              data-move-dir="1"
              data-move-scope="${scope}"
              data-move-group="${groupId || ''}"
              aria-label="Turunkan urutan ${safeLabel}"
              ${index === total - 1 || isPending ? 'disabled' : ''}
            >${svgIcon('arrowDown')}</button>
            <button
              type="button"
              class="icon-btn icon-btn-sm"
              data-remove-option="${option.id}"
              data-remove-scope="${scope}"
              data-remove-group="${groupId || ''}"
              aria-label="Hapus opsi ${safeLabel}"${disAttr}
            >${svgIcon('trash')}</button>
          </div>
        </div>

        <div class="option-controls">
          <div class="field">
            <label class="field-label" for="opt-kind-${option.id}">Tipe harga</label>
            <select
              id="opt-kind-${option.id}"
              class="select"
              data-opt-field="unitKind"
              data-opt-id="${option.id}"
              data-opt-scope="${scope}"${disAttr}
            >
              <option value="fixed"${option.unitKind === 'fixed' ? ' selected' : ''}>Nominal tetap (Rp)</option>
              <option value="percentage"${option.unitKind === 'percentage' ? ' selected' : ''}>Persen harga dasar</option>
            </select>
          </div>

          <div class="field">
            <label class="field-label" for="opt-val-${option.id}">
              ${option.unitKind === 'percentage' ? 'Persentase (basis points)' : 'Harga per unit'}
            </label>
            ${renderOptionValueInputHtml(option, scope, valErr, disAttr)}
            ${valErr ? `<span class="field-error" id="err-opt-val-${option.id}">${escapeHtml(valErr.message)}</span>` : ''}
          </div>

          <div class="field">
            <label class="field-label" for="opt-max-${option.id}">Maks unit</label>
            <input
              id="opt-max-${option.id}"
              type="number"
              min="1"
              max="20"
              inputmode="numeric"
              class="input tabular"
              value="${option.maxQuantity}"
              data-opt-field="maxQuantity"
              data-opt-id="${option.id}"
              data-opt-scope="${scope}"
              ${maxErr ? 'aria-invalid="true"' : ''}${disAttr}
            />
            ${maxErr ? `<span class="field-error">${escapeHtml(maxErr.message)}</span>` : ''}
          </div>
        </div>

        ${renderOptionExtrasHtml(option, scope, daysErr, disAttr)}
      </div>
    `
  }

  function renderPolicyRuleRowHtml(key, title, policyObj) {
    const isPending = state.uiState === 'pending'
    const disAttr = isPending ? ' disabled' : ''
    const isOverride = policyObj.mode === 'override'
    return `
      <div class="policy-rule-row">
        <div class="policy-rule-top">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <span class="policy-rule-name">${escapeHtml(title)}</span>
            <span class="status-pill${isOverride ? ' is-accent' : ''}">
              ${isOverride ? 'Khusus layanan ini' : 'Ikut default workspace'}
            </span>
          </div>
          <button type="button" class="btn btn-sm btn-subtle" data-toggle-policy="${key}"${disAttr}>
            ${isOverride ? 'Kembalikan ke default workspace' : 'Ubah khusus layanan ini'}
          </button>
        </div>
        ${
          isOverride
            ? `
              <label class="sr-only" for="field-policy-${key}">${escapeHtml(title)} khusus layanan</label>
              <textarea
                id="field-policy-${key}"
                class="textarea"
                rows="2"
                data-policy-text="${key}"${disAttr}
              >${escapeHtml(policyObj.overrideText)}</textarea>
              <span class="field-hint">Aturan khusus ini tetap bertahan meski default workspace kamu ubah nanti.</span>
            `
            : `<div class="policy-inherited-box">${escapeHtml(policyObj.workspaceDefault)}</div>`
        }
      </div>
    `
  }

  function renderLexicalSectionHtml(svc) {
    const isPending = state.uiState === 'pending'
    const disAttr = isPending ? ' disabled' : ''
    const unsupported = findDynamicTokens(svc.termsText).filter(t => !t.supported)
    const hasTermsError = unsupported.length > 0
    const unsupportedLabel = unsupported.map(t => t.raw).join(', ')

    return `
      <div class="policy-rule-row">
        <div class="policy-rule-top">
          <label class="policy-rule-name" for="field-terms-editor">Ketentuan layanan (rich-text)</label>
          <span class="field-hint">Arah editor Lexical · nilai dinamis ilustratif</span>
        </div>

        <div class="lexical-shell${hasTermsError ? ' is-invalid' : ''}">
          <div class="lexical-toolbar" role="toolbar" aria-label="Format ketentuan layanan">
            <div class="lexical-btn-group">
              <button type="button" class="tool-btn" data-terms-action="bold" aria-label="Tebalkan teks"${disAttr}>Tebal</button>
              <button type="button" class="tool-btn" data-terms-action="italic" aria-label="Miringkan teks"${disAttr}>Miring</button>
              <button type="button" class="tool-btn" data-terms-action="heading" aria-label="Tambah subjudul"${disAttr}>Subjudul</button>
              <button type="button" class="tool-btn" data-terms-action="bullet" aria-label="Tambah daftar poin"${disAttr}>Daftar poin</button>
              <button type="button" class="tool-btn" data-terms-action="link" aria-label="Sisipkan tautan"${disAttr}>Tautan</button>
            </div>
            <div class="lexical-btn-group">
              <button type="button" class="tool-btn is-chip" data-terms-insert="{{harga_dasar}}"${disAttr}>+ Harga dasar</button>
              <button type="button" class="tool-btn is-chip" data-terms-insert="{{estimasi_hari_kerja}}"${disAttr}>+ Estimasi hari</button>
            </div>
          </div>

          <textarea
            id="field-terms-editor"
            class="lexical-textarea"
            rows="5"
            placeholder="Tulis ketentuan layanan untuk klien. Gunakan tombol di atas untuk menyisipkan nilai dinamis."
            data-service-field="termsText"
            ${hasTermsError ? 'aria-invalid="true" aria-describedby="terms-unsupported-alert"' : ''}${disAttr}
          >${escapeHtml(svc.termsText)}</textarea>

          ${
            hasTermsError
              ? `
                <div class="lexical-alert" id="terms-unsupported-alert" role="alert">
                  <span>
                    Field <strong>${escapeHtml(unsupportedLabel)}</strong> belum didukung dan perlu diperbaiki sebelum disimpan.
                  </span>
                  <div class="lexical-alert-actions">
                    <button type="button" class="btn btn-sm btn-danger-ghost" data-terms-fix="remove"${disAttr}>Hapus field ini</button>
                    <button type="button" class="btn btn-sm" data-terms-fix="replace"${disAttr}>Ganti ke estimasi hari</button>
                  </div>
                </div>
              `
              : ''
          }

          <div class="lexical-footnote">
            Nilai dinamis seperti {{harga_dasar}} dan {{estimasi_hari_kerja}} di sini adalah contoh ilustratif; daftar resmi masih menunggu ketetapan tim.
          </div>
        </div>
      </div>
    `
  }

  function renderStatusBannersHtml() {
    const parts = []
    if (state.uiState === 'pending') {
      parts.push(`
        <div class="pending-banner" role="status" aria-live="polite">
          <span class="spinner" aria-hidden="true"></span>
          <span>Menyimpan draft layanan... Perubahan sedang diperiksa sebelum tersimpan.</span>
        </div>
      `)
    }
    if (state.uiState === 'saved') {
      parts.push(`
        <div class="saved-banner" role="status" aria-live="polite">
          <span><strong>Draft tersimpan pada ${escapeHtml(state.savedAtLabel)}.</strong> Perubahan berlaku untuk brief baru.</span>
        </div>
      `)
    }
    if (state.validationErrors.length > 0) {
      parts.push(`
        <div class="error-summary" role="alert" id="editor-error-summary" tabindex="-1">
          <p class="error-summary-title">Perbaiki ${state.validationErrors.length} bagian berikut sebelum menyimpan draft:</p>
          <ul>
            ${state.validationErrors
              .map(
                err =>
                  `<li><button type="button" class="error-jump-link" data-focus-field="${escapeHtml(err.fieldId)}">${escapeHtml(err.message)}</button></li>`,
              )
              .join('')}
          </ul>
        </div>
      `)
    }
    return parts.join('')
  }

  function renderEmptyEditorHtml() {
    return `
      <div class="editor-intro">
        <div class="editor-title-row">
          <h1 id="view-heading" class="editor-h1" tabindex="-1">Buat draft layanan baru</h1>
          <span class="status-pill">Draft kosong · Belum tayang</span>
        </div>
        <p class="editor-subtitle">
          Layanan ini belum punya harga dasar, grup pilihan, atau ketentuan. Mulai isi dari awal atau muat contoh paket untuk melihat cara hitungnya.
        </p>
      </div>

      <div class="empty-state-sheet">
        <h2 class="empty-state-title">Siapkan satu layanan siap terima brief</h2>
        <ol class="empty-state-steps">
          <li>Tentukan harga dasar dan estimasi pengerjaan awal dalam hari kerja.</li>
          <li>Susun grup pilihan wajib dan add-on opsional yang boleh dipilih klien.</li>
          <li>Tambahkan hak pakai, ketentuan layanan, serta item khusus Quote atau panduan privat Agent jika perlu.</li>
        </ol>
        <div class="empty-state-actions">
          <button type="button" class="btn btn-primary" data-start-blank>Mulai isi dari kosong</button>
          <button type="button" class="btn" data-load-standard>Muat contoh Poster Konser A3</button>
        </div>
      </div>
    `
  }

  function renderGroupsSectionHtml(svc) {
    const isPending = state.uiState === 'pending'
    const disAttr = isPending ? ' disabled' : ''

    return `
      <section class="sheet" id="sec-opsi-klien" aria-labelledby="sec-opsi-title">
        <div class="sheet-head">
          <div>
            <h2 id="sec-opsi-title" class="sheet-title">Grup pilihan &amp; add-on klien</h2>
            <p class="sheet-desc">Muncul di halaman publik klien sebagai dasar estimasi sementara. Menambah biaya tidak mempercepat jadwal selesai.</p>
          </div>
          <span class="status-pill is-accent">Terlihat di halaman klien</span>
        </div>

        ${
          svc.groups.length === 0
            ? '<p class="field-hint">Belum ada grup pilihan. Tambahkan grup wajib atau add-on opsional di bawah.</p>'
            : svc.groups
                .map(
                  (group, gIdx) => `
                  <div class="group-block">
                    <div class="group-meta-bar">
                      <label class="sr-only" for="group-title-${group.id}">Nama grup pilihan</label>
                      <input
                        id="group-title-${group.id}"
                        type="text"
                        class="input group-title-input"
                        value="${escapeHtml(group.label)}"
                        data-group-field="label"
                        data-group-id="${group.id}"${disAttr}
                      />
                      <div class="group-actions">
                        <button
                          type="button"
                          class="icon-btn icon-btn-sm"
                          data-move-group="${group.id}"
                          data-move-dir="-1"
                          aria-label="Naikkan grup ${escapeHtml(group.label)}"
                          ${gIdx === 0 || isPending ? 'disabled' : ''}
                        >${svgIcon('arrowUp')}</button>
                        <button
                          type="button"
                          class="icon-btn icon-btn-sm"
                          data-move-group="${group.id}"
                          data-move-dir="1"
                          aria-label="Turunkan grup ${escapeHtml(group.label)}"
                          ${gIdx === svc.groups.length - 1 || isPending ? 'disabled' : ''}
                        >${svgIcon('arrowDown')}</button>
                        <button
                          type="button"
                          class="btn btn-sm btn-subtle"
                          data-ask-remove-group="${group.id}"${disAttr}
                        >Hapus grup</button>
                      </div>
                    </div>

                    <div class="group-settings-strip">
                      <label class="switch-label" for="grp-req-${group.id}">
                        <input
                          id="grp-req-${group.id}"
                          type="checkbox"
                          class="switch-input"
                          ${group.required ? 'checked' : ''}
                          data-group-field="required"
                          data-group-id="${group.id}"${disAttr}
                        />
                        <span>Wajib dipilih klien</span>
                      </label>

                      <label style="display:inline-flex;align-items:center;gap:6px;" for="grp-mode-${group.id}">
                        <span>Mode pilih</span>
                        <select
                          id="grp-mode-${group.id}"
                          class="select"
                          style="width:auto;min-height:30px;padding:3px 8px;font-size:0.8125rem;"
                          data-group-field="selectionMode"
                          data-group-id="${group.id}"${disAttr}
                        >
                          <option value="single"${group.selectionMode === 'single' ? ' selected' : ''}>Pilih 1 opsi</option>
                          <option value="multiple"${group.selectionMode === 'multiple' ? ' selected' : ''}>Bisa pilih beberapa</option>
                        </select>
                      </label>
                    </div>

                    <div class="option-list">
                      ${
                        group.options.length === 0
                          ? '<p class="field-error">Grup ini belum memiliki opsi. Tambahkan minimal 1 opsi.</p>'
                          : group.options
                              .map((opt, oIdx) =>
                                renderOptionEditorRow(
                                  opt,
                                  'public',
                                  group.id,
                                  oIdx,
                                  group.options.length,
                                ),
                              )
                              .join('')
                      }
                    </div>

                    <div style="padding-top:10px;">
                      <button
                        type="button"
                        class="btn btn-sm"
                        data-add-option="${group.id}"
                        data-add-scope="public"${disAttr}
                      >${svgIcon('plus')} Tambah opsi</button>
                    </div>
                  </div>
                `,
                )
                .join('')
        }

        <div class="sheet-footer-actions">
          <button type="button" class="btn btn-sm" data-add-group${disAttr}>
            ${svgIcon('plus')} Tambah grup pilihan
          </button>
        </div>
      </section>
    `
  }

  function renderEditorSectionsHtml() {
    if (state.uiState === 'empty') {
      return renderEmptyEditorHtml()
    }

    const svc = state.service
    const isPending = state.uiState === 'pending'
    const disAttr = isPending ? ' disabled' : ''
    const titleErr = getFieldError('field-service-title')
    const priceErr = getFieldError('field-base-price')
    const daysErr = getFieldError('field-base-turnaround')

    return `
      <div class="editor-intro">
        <div class="editor-title-row">
          <h1 id="view-heading" class="editor-h1" tabindex="-1">${escapeHtml(svc.title || 'Atur layanan')}</h1>
          <span class="status-pill is-warning">Draft · Belum tayang</span>
        </div>
        <p class="editor-subtitle">
          Susun harga dasar, pilihan add-on klien, ketentuan layanan, dan panduan privat untuk satu layanan ini.
        </p>
      </div>

      <nav class="section-jump-nav" aria-label="Lompat ke bagian editor">
        <a class="jump-pill" href="#sec-harga">1. Harga &amp; estimasi</a>
        <a class="jump-pill" href="#sec-opsi-klien">2. Grup &amp; add-on</a>
        <a class="jump-pill" href="#sec-ketentuan">3. Ketentuan &amp; hak pakai</a>
        <a class="jump-pill" href="#sec-privat">4. Quote-only &amp; panduan Agent</a>
      </nav>

      <div class="impact-note">
        ${svgIcon('shield')}
        <p>
          Perubahan di halaman ini hanya berlaku untuk brief baru. Project berjalan dan proposal yang sudah terkirim tetap memakai harga dan ketentuan lamanya.
        </p>
      </div>

      ${renderStatusBannersHtml()}

      <div class="editor-sections">
        <section class="sheet" id="sec-harga" aria-labelledby="sec-harga-title">
          <div class="sheet-head">
            <div>
              <h2 id="sec-harga-title" class="sheet-title">Harga dasar &amp; estimasi kerja</h2>
              <p class="sheet-desc">Menjadi dasar hitung semua pilihan persen di bawah, tidak ditumpuk.</p>
            </div>
            <span class="status-pill is-accent">Terlihat di halaman klien</span>
          </div>

          <div class="field-grid">
            <div class="field" style="grid-column: 1 / -1;">
              <label class="field-label" for="field-service-title">Nama layanan</label>
              <input
                id="field-service-title"
                type="text"
                class="input"
                placeholder="Contoh: Poster Konser A3 · 300 DPI"
                value="${escapeHtml(svc.title)}"
                data-service-field="title"
                ${titleErr ? 'aria-invalid="true" aria-describedby="err-service-title"' : ''}${disAttr}
              />
              ${titleErr ? `<span class="field-error" id="err-service-title">${escapeHtml(titleErr.message)}</span>` : ''}
            </div>

            <div class="field" style="grid-column: 1 / -1;">
              <label class="field-label" for="field-service-summary">Ringkasan singkat layanan</label>
              <textarea
                id="field-service-summary"
                class="textarea"
                rows="2"
                placeholder="Jelaskan hasil utama yang diterima klien."
                data-service-field="summary"${disAttr}
              >${escapeHtml(svc.summary)}</textarea>
            </div>

            <div class="field">
              <label class="field-label" for="field-base-price">Harga dasar</label>
              <div class="input-affix${priceErr ? ' is-invalid' : ''}">
                <span class="affix-prefix">Rp</span>
                <input
                  id="field-base-price"
                  type="text"
                  inputmode="numeric"
                  class="tabular"
                  placeholder="500.000"
                  value="${escapeHtml(formatIdrInput(svc.basePrice))}"
                  data-service-field="basePrice"
                  ${priceErr ? 'aria-invalid="true" aria-describedby="err-base-price"' : ''}${disAttr}
                />
              </div>
              ${priceErr ? `<span class="field-error" id="err-base-price">${escapeHtml(priceErr.message)}</span>` : ''}
              <span class="field-hint">Persen add-on dihitung dari harga dasar saja (tidak ditumpuk). Pembulatan setengah ke atas per unit.</span>
            </div>

            <div class="field">
              <label class="field-label" for="field-base-turnaround">Estimasi pengerjaan awal</label>
              <div class="input-affix${daysErr ? ' is-invalid' : ''}">
                <input
                  id="field-base-turnaround"
                  type="number"
                  min="1"
                  max="90"
                  inputmode="numeric"
                  class="tabular"
                  placeholder="5"
                  value="${svc.baseTurnaroundDays}"
                  data-service-field="baseTurnaroundDays"
                  ${daysErr ? 'aria-invalid="true" aria-describedby="err-base-turnaround"' : ''}${disAttr}
                />
                <span class="affix-suffix">hari kerja</span>
              </div>
              ${daysErr ? `<span class="field-error" id="err-base-turnaround">${escapeHtml(daysErr.message)}</span>` : ''}
              <span class="field-hint">Dihitung dari tanggal mulai yang disepakati, bukan tanggal brief masuk.</span>
            </div>
          </div>
        </section>

        ${renderGroupsSectionHtml(svc)}

        <section class="sheet" id="sec-ketentuan" aria-labelledby="sec-ketentuan-title">
          <div class="sheet-head">
            <div>
              <h2 id="sec-ketentuan-title" class="sheet-title">Hak pakai, aturan workspace &amp; ketentuan layanan</h2>
              <p class="sheet-desc">Atur izin pakai yang kamu tawarkan terpisah dari rencana pemakaian klien di brief.</p>
            </div>
            <span class="status-pill is-accent">Terlihat di halaman klien</span>
          </div>

          ${
            state.workspaceDefaultEditedCount > 0
              ? `
                <div class="workspace-sync-note" role="status">
                  Default workspace baru saja diperbarui. Aturan yang mengikuti default ikut berubah, sementara aturan khusus layanan ini tetap bertahan.
                </div>
              `
              : ''
          }

          <div class="field" style="margin-bottom:14px;">
            <label class="field-label" for="field-usage-rights">Hak pakai yang ditawarkan</label>
            <textarea
              id="field-usage-rights"
              class="textarea"
              rows="2"
              placeholder="Contoh: Publikasi digital dan cetak poster hingga 500 lembar untuk 1 acara."
              data-service-field="offeredUsageRights"${disAttr}
            >${escapeHtml(svc.offeredUsageRights)}</textarea>
            <span class="field-hint">
              Rencana pemakaian klien hanya menjadi catatan niat di brief. Beresin tidak menerapkan biaya personal, komersial, atau biaya rush secara otomatis.
            </span>
          </div>

          ${renderPolicyRuleRowHtml('revision', 'Aturan revisi', svc.policies.revision)}
          ${renderPolicyRuleRowHtml('delivery', 'Aturan pengiriman file', svc.policies.delivery)}
          ${renderLexicalSectionHtml(svc)}
        </section>

        <section class="sheet is-private" id="sec-privat" aria-labelledby="sec-privat-title">
          <div class="sheet-head">
            <div>
              <h2 id="sec-privat-title" class="sheet-title">Item khusus Quote &amp; panduan privat Agent</h2>
              <p class="sheet-desc">Bagian ini tidak pernah tampil di halaman publik klien dan hanya dipakai saat kamu menyusun Quote.</p>
            </div>
            <span class="status-pill is-private">${svgIcon('eye-off')} Privat · Tidak tampil ke klien</span>
          </div>

          <div class="group-block">
            <div class="group-meta-bar">
              <span class="policy-rule-name">Add-on khusus Quote Desainer</span>
              <span class="status-pill is-private">Khusus Quote</span>
            </div>
            <div class="option-list">
              ${
                svc.quoteOnlyItems.length === 0
                  ? '<p class="field-hint">Belum ada item khusus Quote. Tambahkan bila ada pekerjaan internal yang hanya ditawarkan saat membuat Quote.</p>'
                  : svc.quoteOnlyItems
                      .map((item, idx) =>
                        renderOptionEditorRow(item, 'quote', '', idx, svc.quoteOnlyItems.length),
                      )
                      .join('')
              }
            </div>
            <div style="padding-top:10px;">
              <button type="button" class="btn btn-sm" data-add-option="" data-add-scope="quote"${disAttr}>
                ${svgIcon('plus')} Tambah item Quote-only
              </button>
            </div>
          </div>

          <div class="group-block">
            <div class="field">
              <label class="field-label" for="field-agent-guidance">Panduan privat Agent untuk layanan ini</label>
              <textarea
                id="field-agent-guidance"
                class="textarea"
                rows="3"
                placeholder="Catat hal yang perlu dicek asisten saat membaca brief masuk."
                data-service-field="serviceAgentGuidance"${disAttr}
              >${escapeHtml(svc.serviceAgentGuidance)}</textarea>
              <span class="field-hint">
                Asisten hanya boleh menandai saran berdasarkan ketentuan. Biaya baru hanya masuk ke Quote setelah kamu konfirmasi sendiri untuk project tersebut.
              </span>
            </div>
          </div>
        </section>

        <div class="scope-off-row">
          <div>
            <strong>Publikasi layanan belum aktif.</strong>
            <div>Penayangan halaman publik, penyusunan form brief, dan pengiriman proposal diatur terpisah.</div>
          </div>
          <span class="status-pill">Belum tayang</span>
        </div>
      </div>
    `
  }

  function renderEstimateBoxHtml(svc, estimate) {
    if (!estimate.valid) {
      return `
        <div class="preview-estimate-box is-error" aria-live="polite">
          <strong style="color:var(--status-danger-fg);">Estimasi belum bisa dihitung</strong>
          ${
            estimate.issues.length > 0
              ? estimate.issues
                  .map(iss => `<p class="field-error">${escapeHtml(iss.message)}</p>`)
                  .join('')
              : '<p class="field-error">Lengkapi harga dasar dan estimasi hari kerja di editor terlebih dahulu.</p>'
          }
        </div>
      `
    }

    const lineRows = estimate.lines
      .filter(l => l.lineAmount > 0 || l.extraDays > 0)
      .map(
        l => `
          <div class="estimate-row">
            <span>${escapeHtml(l.label)}${l.quantity > 1 ? ` ×${l.quantity}` : ''}</span>
            <span class="tabular">+${escapeHtml(formatRupiah(l.lineAmount))}${l.extraDays > 0 ? ` · +${l.extraDays} hr` : ''}</span>
          </div>
        `,
      )
      .join('')

    return `
      <div class="preview-estimate-box" aria-live="polite">
        <div class="estimate-row">
          <span>Harga dasar</span>
          <span class="tabular">${escapeHtml(formatRupiah(Number(svc.basePrice) || 0))}</span>
        </div>
        ${lineRows}
        <div class="estimate-total-row">
          <div>
            <strong>Estimasi sementara</strong>
            <div class="field-hint tabular">Total ${estimate.totalWorkingDays} hari kerja (+${estimate.additionalWorkingDays} hari tambahan)</div>
          </div>
          <span class="estimate-total-amount tabular">${escapeHtml(formatRupiah(estimate.totalAmount))}</span>
        </div>
        <p class="estimate-disclaimer">
          Estimasi sementara, bukan quote final atau komitmen tanggal. Pilihan klien baru ditinjau desainer setelah brief dikirim.
        </p>
      </div>
    `
  }

  function renderPreviewGroupHtml(svc, group) {
    if (group.selectionMode === 'single') {
      const selectedId =
        group.id === 'grp-required'
          ? state.preview.requiredOptionId
          : state.preview.singleGroupChoices?.[group.id] || ''
      return `
        <fieldset class="preview-section">
          <div class="preview-section-head">
            <legend class="preview-section-title">${escapeHtml(group.label)}</legend>
            <span class="status-pill${group.required ? ' is-accent' : ''}">${group.required ? 'Wajib pilih 1' : 'Pilih 1'}</span>
          </div>
          <div class="choice-list">
            ${group.options
              .map(opt => {
                const unitRes = resolveOptionUnitAmount(svc.basePrice, opt)
                const selected = selectedId === opt.id
                const metaParts = [
                  unitRes.amount === 0 ? 'Termasuk (Rp0)' : `+${formatRupiah(unitRes.amount)}`,
                ]
                if (opt.extraDaysEnabled) metaParts.push(`+${opt.extraDaysPerUnit} hari kerja`)
                return `
                  <div class="choice-item${selected ? ' is-selected' : ''}">
                    <label class="choice-main" for="prev-single-${opt.id}">
                      <input
                        id="prev-single-${opt.id}"
                        type="radio"
                        name="prev-group-${group.id}"
                        value="${opt.id}"
                        ${selected ? 'checked' : ''}
                        data-preview-single-group="${group.id}"
                        data-preview-single-opt="${opt.id}"
                      />
                      <span class="choice-text">
                        <span class="choice-name">${escapeHtml(opt.label)}</span>
                        <span class="choice-meta tabular">${escapeHtml(metaParts.join(' · '))}</span>
                      </span>
                    </label>
                  </div>
                `
              })
              .join('')}
          </div>
        </fieldset>
      `
    }

    return `
      <fieldset class="preview-section">
        <div class="preview-section-head">
          <legend class="preview-section-title">${escapeHtml(group.label)}</legend>
          <span class="status-pill">${group.required ? 'Wajib minimal 1' : 'Opsional'}</span>
        </div>
        <div class="choice-list">
          ${group.options
            .map(opt => {
              const unitRes = resolveOptionUnitAmount(svc.basePrice, opt)
              const qty = state.preview.optionalQuantities[opt.id] || 0
              const selected = qty > 0
              const overLimit = qty > opt.maxQuantity
              const metaParts = [`+${formatRupiah(unitRes.amount)}/unit`, `maks ${opt.maxQuantity}`]
              if (opt.extraDaysEnabled) metaParts.push(`+${opt.extraDaysPerUnit} hari kerja/unit`)
              const itemClass = overLimit ? ' is-invalid' : selected ? ' is-selected' : ''
              return `
                <div class="choice-item${itemClass}">
                  <label class="choice-main" for="prev-opt-${opt.id}">
                    <input
                      id="prev-opt-${opt.id}"
                      type="checkbox"
                      ${selected ? 'checked' : ''}
                      data-preview-opt-toggle="${opt.id}"
                    />
                    <span class="choice-text">
                      <span class="choice-name">${escapeHtml(opt.label)}</span>
                      <span class="choice-meta tabular">${escapeHtml(metaParts.join(' · '))}</span>
                    </span>
                  </label>
                  ${
                    selected
                      ? `
                        <div class="qty-stepper" aria-label="Jumlah ${escapeHtml(opt.label)}">
                          <button
                            type="button"
                            class="qty-btn"
                            data-preview-qty-step="${opt.id}"
                            data-delta="-1"
                            aria-label="Kurangi jumlah ${escapeHtml(opt.label)}"
                          >-</button>
                          <span class="qty-val tabular">${qty}</span>
                          <button
                            type="button"
                            class="qty-btn"
                            data-preview-qty-step="${opt.id}"
                            data-delta="1"
                            ${qty >= opt.maxQuantity ? 'disabled' : ''}
                            aria-label="Tambah jumlah ${escapeHtml(opt.label)}"
                          >+</button>
                        </div>
                      `
                      : ''
                  }
                </div>
              `
            })
            .join('')}
        </div>
      </fieldset>
    `
  }

  function renderFullPreviewHtml() {
    const svc = state.service
    const estimate = computePublicPreviewEstimate()
    const activeRevisionText =
      svc.policies.revision.mode === 'override'
        ? svc.policies.revision.overrideText
        : svc.policies.revision.workspaceDefault
    const activeDeliveryText =
      svc.policies.delivery.mode === 'override'
        ? svc.policies.delivery.overrideText
        : svc.policies.delivery.workspaceDefault

    return `
      <div class="full-preview-wrap">
        <div class="full-preview-inner">
          <div class="preview-mode-banner">
            <span><strong>Mode preview klien · Layanan belum tayang.</strong> Menampilkan halaman publik layanan sesuai pengaturan saat ini.</span>
          </div>

          <h1 id="view-heading" class="sr-only" tabindex="-1">Preview halaman klien untuk ${escapeHtml(svc.title || 'layanan')}</h1>

          <div class="full-preview-columns">
            <div class="preview-frame">
              <div class="preview-artwork">
                <img src="./assets/sample-poster-konser.svg" alt="Contoh karya Poster Konser A3 300 DPI" />
              </div>
              <div class="preview-body">
                <div>
                  <h2 class="preview-service-title">${escapeHtml(svc.title || 'Nama layanan belum diisi')}</h2>
                  <p class="preview-creator">Oleh ${escapeHtml(svc.designerName)} · ${escapeHtml(svc.workspaceName)}</p>
                </div>
                <p class="editor-subtitle">${escapeHtml(svc.summary || 'Ringkasan layanan belum diisi.')}</p>

                <div class="preview-section">
                  <h3 class="preview-section-title">Hak pakai yang ditawarkan</h3>
                  <p class="preview-terms-rendered">${escapeHtml(svc.offeredUsageRights || 'Belum ditentukan.')}</p>
                </div>

                <div class="preview-section">
                  <h3 class="preview-section-title">Ketentuan layanan</h3>
                  <div class="preview-terms-rendered">
                    ${renderRichTermsHtml(svc.termsText, svc)}
                    <p><strong>Revisi.</strong> ${escapeHtml(activeRevisionText)}</p>
                    <p><strong>Pengiriman file.</strong> ${escapeHtml(activeDeliveryText)}</p>
                  </div>
                </div>

                <div class="preview-privacy-note">
                  Tampilan ini hanya memuat pilihan publik klien. Item khusus Quote dan panduan privat Agent tidak muncul di sini.
                </div>
              </div>
            </div>

            <div class="preview-sticky-col">
              <div class="preview-frame">
                <div class="preview-body">
                  <div class="preview-base-row">
                    <div>
                      <span class="field-hint">Harga dasar</span>
                      <div class="preview-price-figure tabular">${escapeHtml(formatRupiah(Number(svc.basePrice) || 0))}</div>
                    </div>
                    <span class="preview-turnaround-tag tabular">Estimasi awal ${Number(svc.baseTurnaroundDays) || 0} hari kerja</span>
                  </div>

                  ${svc.groups.map(group => renderPreviewGroupHtml(svc, group)).join('')}

                  <div class="preview-section">
                    <label class="preview-section-title" for="prev-intended-use">Rencana pemakaian klien (contoh di brief)</label>
                    <input
                      id="prev-intended-use"
                      type="text"
                      class="input"
                      value="${escapeHtml(state.preview.intendedUseNote)}"
                      data-preview-intended-use
                    />
                    <span class="field-hint">Mengubah rencana pemakaian tidak menambah biaya otomatis. Izin pakai resmi ditetapkan desainer di proposal.</span>
                  </div>

                  ${renderEstimateBoxHtml(svc, estimate)}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    `
  }

  function renderHeaderStatusPill() {
    if (state.uiState === 'empty') {
      return '<span class="status-pill header-status-desktop">Draft kosong</span>'
    }
    if (state.uiState === 'pending') {
      return '<span class="status-pill is-accent header-status-desktop">Menyimpan draft...</span>'
    }
    if (state.uiState === 'validation_error') {
      return '<span class="status-pill is-danger header-status-desktop">Perlu perbaikan</span>'
    }
    if (state.uiState === 'saved') {
      return `<span class="status-pill is-success header-status-desktop">Tersimpan · ${escapeHtml(state.savedAtLabel)}</span>`
    }
    return '<span class="status-pill header-status-desktop">Belum disimpan</span>'
  }

  function renderHeaderHtml() {
    const isPending = state.uiState === 'pending'
    return `
      <header class="slim-header">
        <div class="header-start">
          <button
            type="button"
            class="icon-btn mobile-menu-btn"
            data-open-nav-drawer
            aria-label="Buka menu workspace"
          >
            ${svgIcon('menu')}
          </button>

          <button
            type="button"
            class="icon-btn desktop-collapse-btn"
            data-toggle-sidebar
            aria-label="${state.sidebarExpanded ? 'Lipat sidebar menjadi ikon' : 'Perluas sidebar navigasi'}"
            aria-expanded="${state.sidebarExpanded ? 'true' : 'false'}"
          >
            ${svgIcon('panel')}
          </button>

          <a class="brand-lockup" href="#main-stage" aria-label="Beresin Workspace">
            <img class="brand-mark" src="./assets/beresin-mark.svg" alt="" />
            <span class="brand-wordmark">beresin</span>
          </a>

          <span class="header-divider" aria-hidden="true"></span>

          <div class="breadcrumb" aria-label="Lokasi halaman">
            <span class="breadcrumb-root">Layanan</span>
            <span class="breadcrumb-sep" aria-hidden="true">/</span>
            <span class="breadcrumb-current">${escapeHtml(state.service.title || 'Draft layanan baru')}</span>
            <span class="breadcrumb-mobile-short">Atur layanan</span>
          </div>
        </div>

        <div class="header-end">
          ${renderHeaderStatusPill()}
          <button
            type="button"
            class="btn btn-primary"
            data-save-draft
            ${isPending ? 'disabled' : ''}
          >${isPending ? 'Menyimpan...' : 'Simpan draft'}</button>
        </div>
      </header>
    `
  }

  function renderQuickEstimateBarHtml() {
    if (state.mode !== 'editor' || state.uiState === 'empty') return ''
    const estimate = computePublicPreviewEstimate()
    const summaryText = estimate.valid
      ? `<strong>${escapeHtml(formatRupiah(estimate.totalAmount))}</strong> <span class="quick-estimate-sep">·</span> <span class="tabular">${estimate.totalWorkingDays} hari kerja</span> <span class="quick-estimate-sep">·</span> <span>Item privat disembunyikan</span>`
      : '<strong style="color:var(--status-danger-fg);">Pilihan preview perlu dicek</strong>'

    return `
      <div class="quick-estimate-bar" aria-label="Ringkasan preview cepat">
        <span>Preview cepat: ${summaryText}</span>
        <button type="button" class="btn btn-sm" data-set-mode="preview">Lihat preview</button>
      </div>
    `
  }

  function renderInspectorBodyHtml() {
    const stateItems = [
      { id: 'empty', desc: 'Draft layanan baru sebelum diisi', label: '1. Empty (Draft kosong)' },
      {
        id: 'edited',
        desc: 'Contoh standar M04.1 belum disimpan',
        label: '2. Edited (Belum disimpan)',
      },
      {
        id: 'pending',
        desc: 'Proses simpan berjalan, kontrol terkunci',
        label: '3. Pending (Menyimpan...)',
      },
      {
        id: 'validation_error',
        desc: 'Harga 0 + field {{diskon_otomatis}} + fokus error',
        label: '4. Validation failure (Multi-error)',
      },
      { id: 'saved', desc: 'Tersimpan in-memory dengan waktu WIB', label: '5. Saved (Tersimpan)' },
    ]

    const scenarioItems = [
      {
        id: 'rounding_half_up',
        desc: 'Rp50.005 + 10% × 2 = Rp10.002 → Rp60.007',
        label: 'Uji pembulatan half-up per unit',
      },
      {
        id: 'workspace_default_edit',
        desc: 'Buktikan override bertahan saat default berubah',
        label: 'Simulasikan ubah default workspace',
      },
      {
        id: 'preview_missing_required',
        desc: 'Buka preview tanpa pilihan wajib',
        label: 'Preview: Pilihan wajib kosong',
      },
      {
        id: 'preview_over_limit',
        desc: 'Buka preview dengan jumlah melebihi batas',
        label: 'Preview: Jumlah melebihi batas',
      },
      {
        id: 'reset_all',
        desc: 'Kembali ke contoh standar awal',
        label: 'Reset semua contoh',
      },
    ]

    return `
      <div class="inspector-group">
        <div class="inspector-group-title">5 State Wajib</div>
        ${stateItems
          .map(
            item => `
            <button
              type="button"
              class="inspector-btn${state.activePreset === item.id ? ' is-active' : ''}"
              data-inspector-preset="${item.id}"
            >
              <span>${escapeHtml(item.label)}</span>
              <small>${escapeHtml(item.desc)}</small>
            </button>
          `,
          )
          .join('')}
      </div>

      <div class="inspector-group">
        <div class="inspector-group-title">Skenario Aturan &amp; Preview</div>
        ${scenarioItems
          .map(
            item => `
            <button
              type="button"
              class="inspector-btn${state.activePreset === item.id ? ' is-active' : ''}"
              data-inspector-preset="${item.id}"
            >
              <span>${escapeHtml(item.label)}</span>
              <small>${escapeHtml(item.desc)}</small>
            </button>
          `,
          )
          .join('')}
      </div>
    `
  }

  function captureFocusSnapshot(preserveFocus) {
    if (!preserveFocus) return null
    const el = document.activeElement
    if (!el || !el.id) return null
    const hasSelection = typeof el.selectionStart === 'number'
    return {
      id: el.id,
      end: hasSelection ? el.selectionEnd : null,
      start: hasSelection ? el.selectionStart : null,
    }
  }

  function restoreFocusSnapshot(focusTargetId, snapshot) {
    if (focusTargetId) {
      const target = document.getElementById(focusTargetId)
      if (target) target.focus()
      return
    }
    if (!snapshot) return
    const restored = document.getElementById(snapshot.id)
    if (!restored) return
    restored.focus()
    if (
      snapshot.start !== null &&
      snapshot.end !== null &&
      typeof restored.setSelectionRange === 'function'
    ) {
      try {
        restored.setSelectionRange(snapshot.start, snapshot.end)
      } catch {
        // Number inputs do not support text selection ranges
      }
    }
  }

  function render(options) {
    const opts = options || {}
    const snapshot = captureFocusSnapshot(Boolean(opts.preserveFocus))
    const isPending = state.uiState === 'pending'

    appRoot.innerHTML = `
      <div class="work-shell">
        ${renderHeaderHtml()}
        <div class="shell-body">
          <aside
            class="work-sidebar${state.sidebarExpanded ? ' is-expanded' : ''}"
            aria-label="Navigasi workspace"
          >
            ${renderNavItemsHtml()}
          </aside>
          <main id="main-stage" class="work-main" tabindex="-1" ${isPending ? 'aria-busy="true"' : ''}>
            <div class="mode-bar">
              <div class="segmented" role="tablist" aria-label="Mode tampilan layanan">
                <button
                  type="button"
                  class="segmented-tab"
                  role="tab"
                  id="tab-editor"
                  aria-selected="${state.mode === 'editor' ? 'true' : 'false'}"
                  data-set-mode="editor"
                >Editor layanan</button>
                <button
                  type="button"
                  class="segmented-tab"
                  role="tab"
                  id="tab-preview"
                  aria-selected="${state.mode === 'preview' ? 'true' : 'false'}"
                  data-set-mode="preview"
                >Lihat preview klien</button>
              </div>
              ${renderQuickEstimateBarHtml()}
            </div>

            ${
              state.mode === 'preview'
                ? renderFullPreviewHtml()
                : `<div class="focused-editor-wrap">${renderEditorSectionsHtml()}</div>`
            }
          </main>
        </div>
      </div>
    `

    if (navDrawerBody) navDrawerBody.innerHTML = renderNavItemsHtml()
    if (inspectorBody) inspectorBody.innerHTML = renderInspectorBodyHtml()

    restoreFocusSnapshot(opts.focusTargetId, snapshot)
  }

  function openDialog(backdrop, dialog, trigger) {
    lastTriggerEl = trigger || document.activeElement
    if (!backdrop || !dialog) return
    backdrop.hidden = false
    if (backdrop === inspectorBackdrop && inspectorTrigger) {
      inspectorTrigger.setAttribute('aria-expanded', 'true')
    }
    dialog.focus()
  }

  function closeAllOverlays() {
    if (navDrawerBackdrop && !navDrawerBackdrop.hidden) navDrawerBackdrop.hidden = true
    if (inspectorBackdrop && !inspectorBackdrop.hidden) {
      inspectorBackdrop.hidden = true
      if (inspectorTrigger) inspectorTrigger.setAttribute('aria-expanded', 'false')
    }
    if (confirmBackdrop && !confirmBackdrop.hidden) {
      confirmBackdrop.hidden = true
      state.pendingConfirm = null
    }
    if (lastTriggerEl && typeof lastTriggerEl.focus === 'function') {
      lastTriggerEl.focus()
      lastTriggerEl = null
    }
  }

  function findOptionById(scope, id) {
    if (scope === 'quote') {
      return state.service.quoteOnlyItems.find(item => item.id === id) || null
    }
    for (const group of state.service.groups) {
      const found = group.options.find(opt => opt.id === id)
      if (found) return found
    }
    return null
  }

  function handleSaveDraft() {
    if (pendingTimer) {
      window.clearTimeout(pendingTimer)
      pendingTimer = null
    }
    if (state.uiState === 'empty') {
      state.uiState = 'edited'
    }
    const errors = validateEditor()
    state.validationErrors = errors
    if (errors.length > 0) {
      state.uiState = 'validation_error'
      state.activePreset = 'validation_error'
      state.mode = 'editor'
      render({ focusTargetId: errors[0].fieldId })
      showToast('Draft belum disimpan. Perbaiki bagian yang ditandai merah.', { isError: true })
      announce(errors[0].message)
      return
    }

    state.uiState = 'pending'
    state.activePreset = 'pending'
    render()
    announce('Menyimpan draft layanan...')

    pendingTimer = window.setTimeout(() => {
      pendingTimer = null
      const now = new Date()
      const hh = String(now.getHours()).padStart(2, '0')
      const mm = String(now.getMinutes()).padStart(2, '0')
      state.savedAtLabel = `${hh}.${mm} WIB`
      state.uiState = 'saved'
      state.activePreset = 'saved'
      render()
      showToast('Draft layanan tersimpan untuk brief baru.')
      announce('Draft layanan tersimpan.')
    }, 550)
  }

  function applyInspectorPreset(presetId) {
    if (pendingTimer) {
      window.clearTimeout(pendingTimer)
      pendingTimer = null
    }
    if (toastRegion) toastRegion.innerHTML = ''
    state.activePreset = presetId
    state.validationErrors = []

    if (presetId === 'empty') {
      state.service = buildEmptyService()
      state.uiState = 'empty'
      state.mode = 'editor'
      closeAllOverlays()
      render({ focusTargetId: 'view-heading' })
      return
    }

    if (presetId === 'edited' || presetId === 'reset_all') {
      state.service = buildStandardService()
      state.preview = {
        intendedUseNote: 'Poster acara musik kampus untuk unggahan Instagram dan cetak 200 lembar.',
        optionalQuantities: { 'opt-ban': 1, 'opt-var': 1 },
        requiredOptionId: 'opt-std',
      }
      state.workspaceDefaultEditedCount = 0
      state.uiState = 'edited'
      state.mode = 'editor'
      closeAllOverlays()
      render({ focusTargetId: 'view-heading' })
      return
    }

    if (presetId === 'pending') {
      if (state.uiState === 'empty') state.service = buildStandardService()
      state.uiState = 'pending'
      state.mode = 'editor'
      closeAllOverlays()
      render({ focusTargetId: 'view-heading' })
      return
    }

    if (presetId === 'validation_error') {
      state.service = buildStandardService()
      state.service.basePrice = 0
      state.service.termsText = `${state.service.termsText}\nDiskon khusus {{diskon_otomatis}} diterapkan saat peninjauan.`
      state.validationErrors = validateEditor()
      state.uiState = 'validation_error'
      state.mode = 'editor'
      closeAllOverlays()
      render({ focusTargetId: state.validationErrors[0]?.fieldId || 'editor-error-summary' })
      return
    }

    if (presetId === 'saved') {
      if (state.uiState === 'empty') state.service = buildStandardService()
      state.uiState = 'saved'
      state.savedAtLabel = '14.32 WIB'
      state.mode = 'editor'
      closeAllOverlays()
      render({ focusTargetId: 'view-heading' })
      return
    }

    applyScenarioPreset(presetId)
  }

  function applyScenarioPreset(presetId) {
    if (presetId === 'rounding_half_up') {
      state.service = buildStandardService()
      state.service.basePrice = 50005
      state.service.baseTurnaroundDays = 4
      state.preview.requiredOptionId = 'opt-std'
      state.preview.optionalQuantities = { 'opt-var': 2 }
      state.uiState = 'edited'
      state.mode = 'preview'
      closeAllOverlays()
      render({ focusTargetId: 'view-heading' })
      showToast('Contoh pembulatan half-up per unit: Rp50.005 + (Rp5.001 × 2) = Rp60.007.')
      return
    }

    if (presetId === 'workspace_default_edit') {
      if (state.uiState === 'empty') state.service = buildStandardService()
      state.workspaceDefaultEditedCount += 1
      const revNum = state.workspaceDefaultEditedCount + 2
      state.service.policies.revision.workspaceDefault = `Termasuk ${revNum} kali revisi minor (diperbarui dari pengaturan default workspace).`
      state.service.policies.delivery.workspaceDefault =
        'File final dikirim melalui tautan privat project (diperbarui dari default workspace).'
      state.uiState = 'edited'
      state.mode = 'editor'
      closeAllOverlays()
      render({ focusTargetId: 'sec-ketentuan-title' })
      showToast('Default workspace diperbarui. Aturan khusus layanan ini tetap terjaga.')
      return
    }

    if (presetId === 'preview_missing_required') {
      if (state.uiState === 'empty') state.service = buildStandardService()
      state.preview.requiredOptionId = ''
      state.mode = 'preview'
      closeAllOverlays()
      render({ focusTargetId: 'view-heading' })
      return
    }

    if (presetId === 'preview_over_limit') {
      if (state.uiState === 'empty') state.service = buildStandardService()
      state.preview.requiredOptionId = 'opt-std'
      state.preview.optionalQuantities = { 'opt-var': 5 }
      state.mode = 'preview'
      closeAllOverlays()
      render({ focusTargetId: 'view-heading' })
    }
  }

  function applyTermsFormat(action) {
    const snippets = {
      bold: '**Catatan penting untuk klien.**',
      bullet: '- Poin ketentuan baru.',
      heading: '### Ketentuan tambahan',
      italic: '*Penyesuaian kecil dibahas lewat halaman project.*',
      link: 'Lihat [panduan warna cetak](https://beresin.id/panduan-cetak).',
    }
    const snippet = snippets[action]
    if (!snippet) return
    state.service.termsText = state.service.termsText
      ? `${state.service.termsText}\n${snippet}`
      : snippet
    state.uiState = 'edited'
    render({ focusTargetId: 'field-terms-editor' })
  }

  function fixUnsupportedTerms(mode) {
    const replacement = mode === 'remove' ? '' : '{{estimasi_hari_kerja}}'
    state.service.termsText = state.service.termsText.replace(/\{\{([^{}]+)\}\}/g, (raw, inner) =>
      ALLOWED_DYNAMIC_FIELDS.has(inner.trim()) ? raw : replacement,
    )
    state.validationErrors = validateEditor()
    state.uiState = state.validationErrors.length > 0 ? 'validation_error' : 'edited'
    render({ focusTargetId: 'field-terms-editor' })
    announce('Field dinamis yang tidak didukung telah diperbaiki.')
  }

  function mutateAddOption(scope, groupId) {
    state.nextIdCounter += 1
    const newId = `${scope === 'quote' ? 'q' : 'opt'}-${state.nextIdCounter}`
    const newOpt = {
      id: newId,
      basisPoints: 1000,
      description: '',
      extraDaysEnabled: false,
      extraDaysPerUnit: 1,
      label: scope === 'quote' ? 'Item Quote baru' : 'Add-on baru',
      maxQuantity: 2,
      unitAmount: 50000,
      unitKind: 'fixed',
    }
    if (scope === 'quote') {
      newOpt.agentGuidance = 'Tambahkan panduan singkat kapan item ini disarankan.'
      state.service.quoteOnlyItems.push(newOpt)
    } else {
      const grp = state.service.groups.find(g => g.id === groupId)
      if (!grp) return
      grp.options.push(newOpt)
    }
    state.uiState = 'edited'
    render({ focusTargetId: `opt-label-${newId}` })
  }

  function mutateRemoveOption(scope, groupId, optId) {
    state.undoSnapshot = structuredClone(state.service)
    if (scope === 'quote') {
      state.service.quoteOnlyItems = state.service.quoteOnlyItems.filter(o => o.id !== optId)
    } else {
      const grp = state.service.groups.find(g => g.id === groupId)
      if (!grp) return
      grp.options = grp.options.filter(o => o.id !== optId)
      delete state.preview.optionalQuantities[optId]
      if (state.preview.requiredOptionId === optId) {
        state.preview.requiredOptionId = grp.options[0]?.id || ''
      }
    }
    state.uiState = 'edited'
    render()
    showToast('Opsi dihapus.', { allowUndo: true })
  }

  function mutateMoveOption(scope, groupId, optId, dir) {
    const list =
      scope === 'quote'
        ? state.service.quoteOnlyItems
        : state.service.groups.find(g => g.id === groupId)?.options
    if (!list) return
    const idx = list.findIndex(o => o.id === optId)
    const nextIdx = idx + dir
    if (idx < 0 || nextIdx < 0 || nextIdx >= list.length) return
    const [item] = list.splice(idx, 1)
    list.splice(nextIdx, 0, item)
    state.uiState = 'edited'
    render()
  }

  function mutateAddGroup() {
    state.nextIdCounter += 1
    const groupId = `grp-${state.nextIdCounter}`
    const optId = `opt-${state.nextIdCounter}-1`
    state.service.groups.push({
      id: groupId,
      label: 'Grup pilihan baru',
      required: false,
      selectionMode: 'multiple',
      options: [
        {
          id: optId,
          basisPoints: 1000,
          description: '',
          extraDaysEnabled: false,
          extraDaysPerUnit: 1,
          label: 'Opsi pertama',
          maxQuantity: 2,
          unitAmount: 50000,
          unitKind: 'fixed',
        },
      ],
    })
    state.uiState = 'edited'
    render({ focusTargetId: `group-title-${groupId}` })
  }

  function mutateMoveGroup(groupId, dir) {
    const groups = state.service.groups
    const idx = groups.findIndex(g => g.id === groupId)
    const nextIdx = idx + dir
    if (idx < 0 || nextIdx < 0 || nextIdx >= groups.length) return
    const [item] = groups.splice(idx, 1)
    groups.splice(nextIdx, 0, item)
    state.uiState = 'edited'
    render()
  }

  function askRemoveGroup(groupId, trigger) {
    const group = state.service.groups.find(g => g.id === groupId)
    if (!group || !confirmDesc) return
    state.pendingConfirm = { type: 'remove-group', groupId }
    confirmDesc.textContent = `Grup "${group.label}" beserta ${group.options.length} opsi di dalamnya akan dihapus dari draft layanan ini.`
    openDialog(confirmBackdrop, confirmDialog, trigger)
    if (confirmCancelBtn) confirmCancelBtn.focus()
  }

  function executeConfirmAction() {
    if (!state.pendingConfirm) return
    if (state.pendingConfirm.type === 'remove-group') {
      const gid = state.pendingConfirm.groupId
      state.undoSnapshot = structuredClone(state.service)
      state.service.groups = state.service.groups.filter(g => g.id !== gid)
      state.uiState = 'edited'
      closeAllOverlays()
      render()
      showToast('Grup pilihan dihapus.', { allowUndo: true })
    }
  }

  function handleOverlayClick(target) {
    if (target.closest('#inspector-trigger')) {
      openDialog(inspectorBackdrop, inspectorDrawer, inspectorTrigger)
      return true
    }
    if (
      target.closest('[data-close-inspector]') ||
      target === inspectorBackdrop ||
      target.closest('[data-close-nav-drawer]') ||
      target === navDrawerBackdrop ||
      target.closest('[data-confirm-cancel]') ||
      target === confirmBackdrop
    ) {
      closeAllOverlays()
      return true
    }
    if (target.closest('[data-confirm-accept]')) {
      executeConfirmAction()
      return true
    }
    const presetBtn = target.closest('[data-inspector-preset]')
    if (presetBtn) {
      applyInspectorPreset(presetBtn.getAttribute('data-inspector-preset'))
      return true
    }
    if (target.closest('[data-toast-close]')) {
      if (toastRegion) toastRegion.innerHTML = ''
      return true
    }
    if (target.closest('[data-toast-undo]') && state.undoSnapshot) {
      state.service = state.undoSnapshot
      state.undoSnapshot = null
      if (toastRegion) toastRegion.innerHTML = ''
      render()
      announce('Perubahan dibatalkan.')
      return true
    }
    return false
  }

  function handleShellClick(target) {
    if (target.closest('[data-toggle-sidebar]')) {
      state.sidebarExpanded = !state.sidebarExpanded
      render()
      return true
    }
    const openNav = target.closest('[data-open-nav-drawer]')
    if (openNav) {
      openDialog(navDrawerBackdrop, navDrawer, openNav)
      return true
    }
    if (target.closest('[data-save-draft]')) {
      handleSaveDraft()
      return true
    }
    const modeBtn = target.closest('[data-set-mode]')
    if (modeBtn) {
      state.mode = modeBtn.getAttribute('data-set-mode') || 'editor'
      render({ focusTargetId: state.mode === 'editor' ? 'tab-editor' : 'tab-preview' })
      return true
    }
    const focusLink = target.closest('[data-focus-field]')
    if (focusLink) {
      const fid = focusLink.getAttribute('data-focus-field')
      const el = fid ? document.getElementById(fid) : null
      if (el) el.focus()
      return true
    }
    const navItem = target.closest('[data-nav-item]')
    if (navItem) {
      closeAllOverlays()
      if (navItem.getAttribute('data-nav-item') !== 'services') {
        showToast('Referensi desain ini difokuskan pada editor satu layanan.')
      }
      return true
    }
    return false
  }

  function handleEditorActionClick(target) {
    if (target.closest('[data-start-blank]')) {
      state.service = buildEmptyService()
      state.service.groups = [
        {
          id: 'grp-required',
          label: 'Paket file utama',
          required: true,
          selectionMode: 'single',
          options: [
            {
              id: 'opt-blank-1',
              basisPoints: 0,
              description: '',
              extraDaysEnabled: false,
              extraDaysPerUnit: 1,
              label: 'Paket standar',
              maxQuantity: 1,
              unitAmount: 0,
              unitKind: 'fixed',
            },
          ],
        },
      ]
      state.uiState = 'edited'
      render({ focusTargetId: 'field-service-title' })
      return true
    }
    if (target.closest('[data-load-standard]')) {
      applyInspectorPreset('edited')
      return true
    }
    if (target.closest('[data-add-group]')) {
      mutateAddGroup()
      return true
    }
    const removeGrp = target.closest('[data-ask-remove-group]')
    if (removeGrp) {
      askRemoveGroup(removeGrp.getAttribute('data-ask-remove-group'), removeGrp)
      return true
    }
    const moveGrp = target.closest('[data-move-group]')
    if (moveGrp) {
      mutateMoveGroup(
        moveGrp.getAttribute('data-move-group'),
        Number(moveGrp.getAttribute('data-move-dir') || '0'),
      )
      return true
    }
    const addOpt = target.closest('[data-add-option]')
    if (addOpt) {
      mutateAddOption(
        addOpt.getAttribute('data-add-scope') || 'public',
        addOpt.getAttribute('data-add-option') || '',
      )
      return true
    }
    return handleOptionAndTermsClick(target)
  }

  function handleOptionAndTermsClick(target) {
    const removeOpt = target.closest('[data-remove-option]')
    if (removeOpt) {
      mutateRemoveOption(
        removeOpt.getAttribute('data-remove-scope') || 'public',
        removeOpt.getAttribute('data-remove-group') || '',
        removeOpt.getAttribute('data-remove-option') || '',
      )
      return true
    }
    const moveOpt = target.closest('[data-move-option]')
    if (moveOpt) {
      mutateMoveOption(
        moveOpt.getAttribute('data-move-scope') || 'public',
        moveOpt.getAttribute('data-move-group') || '',
        moveOpt.getAttribute('data-move-option') || '',
        Number(moveOpt.getAttribute('data-move-dir') || '0'),
      )
      return true
    }
    return handleTermsAndPreviewClick(target)
  }

  function handlePreviewQtyClick(target) {
    const qtyBtn = target.closest('[data-preview-qty-step]')
    if (!qtyBtn) return false
    const optId = qtyBtn.getAttribute('data-preview-qty-step')
    const delta = Number(qtyBtn.getAttribute('data-delta') || '0')
    const opt = findOptionById('public', optId)
    if (opt) {
      const current = state.preview.optionalQuantities[optId] || 0
      const next = Math.max(0, Math.min(opt.maxQuantity, current + delta))
      if (next === 0) delete state.preview.optionalQuantities[optId]
      else state.preview.optionalQuantities[optId] = next
      render()
    }
    return true
  }

  function handleTermsAndPreviewClick(target) {
    const policyToggle = target.closest('[data-toggle-policy]')
    if (policyToggle) {
      const key = policyToggle.getAttribute('data-toggle-policy')
      const entry = key ? state.service.policies[key] : null
      if (entry) {
        entry.mode = entry.mode === 'override' ? 'inherit' : 'override'
        state.uiState = 'edited'
        render()
      }
      return true
    }
    const termsAction = target.closest('[data-terms-action]')
    if (termsAction) {
      applyTermsFormat(termsAction.getAttribute('data-terms-action'))
      return true
    }
    const termsInsert = target.closest('[data-terms-insert]')
    if (termsInsert) {
      const token = termsInsert.getAttribute('data-terms-insert') || ''
      state.service.termsText = `${state.service.termsText.trimEnd()} ${token}`
      state.uiState = 'edited'
      render({ focusTargetId: 'field-terms-editor' })
      return true
    }
    const termsFix = target.closest('[data-terms-fix]')
    if (termsFix) {
      fixUnsupportedTerms(termsFix.getAttribute('data-terms-fix'))
      return true
    }
    return handlePreviewQtyClick(target)
  }

  function handleOptionFieldInput(target, optField) {
    const opt = findOptionById(
      target.getAttribute('data-opt-scope') || 'public',
      target.getAttribute('data-opt-id'),
    )
    if (!opt) return

    if (target instanceof HTMLInputElement && target.type === 'checkbox') {
      opt[optField] = target.checked
    } else if (target instanceof HTMLSelectElement) {
      opt[optField] = target.value
    } else if (target instanceof HTMLInputElement) {
      if (optField === 'label' || optField === 'agentGuidance') {
        opt[optField] = target.value
      } else if (optField === 'unitAmount') {
        opt[optField] = parseIdrDigits(target.value) || 0
      } else {
        opt[optField] = Number.parseInt(target.value, 10) || 0
      }
    }
    state.uiState = 'edited'
    render({ preserveFocus: true })
  }

  function handleGroupFieldInput(target, grpField) {
    const grp = state.service.groups.find(g => g.id === target.getAttribute('data-group-id'))
    if (!grp) return
    if (target instanceof HTMLInputElement && target.type === 'checkbox') {
      grp[grpField] = target.checked
    } else if (target instanceof HTMLSelectElement || target instanceof HTMLInputElement) {
      grp[grpField] = target.value
    }
    state.uiState = 'edited'
    render({ preserveFocus: true })
  }

  document.addEventListener('click', event => {
    const target = event.target instanceof Element ? event.target : null
    if (!target) return
    if (handleOverlayClick(target)) return
    if (handleShellClick(target)) return
    handleEditorActionClick(target)
  })

  function handleServiceFieldInput(target, svcField) {
    if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) return
    if (svcField === 'basePrice') {
      state.service[svcField] = parseIdrDigits(target.value)
    } else if (svcField === 'baseTurnaroundDays') {
      state.service[svcField] = target.value ? Number.parseInt(target.value, 10) || 0 : ''
    } else {
      state.service[svcField] = target.value
    }
    state.uiState = 'edited'
    render({ preserveFocus: true })
  }

  document.addEventListener('input', event => {
    const target = event.target
    if (!(target instanceof HTMLElement)) return

    const svcField = target.getAttribute('data-service-field')
    if (svcField) {
      handleServiceFieldInput(target, svcField)
      return
    }

    const policyKey = target.getAttribute('data-policy-text')
    if (policyKey && target instanceof HTMLTextAreaElement && state.service.policies[policyKey]) {
      state.service.policies[policyKey].overrideText = target.value
      state.uiState = 'edited'
      render({ preserveFocus: true })
      return
    }

    const grpField = target.getAttribute('data-group-field')
    if (grpField) {
      handleGroupFieldInput(target, grpField)
      return
    }

    const optField = target.getAttribute('data-opt-field')
    if (optField) {
      handleOptionFieldInput(target, optField)
      return
    }

    if (target.hasAttribute('data-preview-intended-use') && target instanceof HTMLInputElement) {
      state.preview.intendedUseNote = target.value
    }
  })

  document.addEventListener('change', event => {
    const target = event.target
    if (!(target instanceof HTMLInputElement)) return

    const singleGroupId = target.getAttribute('data-preview-single-group')
    if (singleGroupId) {
      const optId = target.getAttribute('data-preview-single-opt') || ''
      if (singleGroupId === 'grp-required') {
        state.preview.requiredOptionId = optId
      } else {
        state.preview.singleGroupChoices = state.preview.singleGroupChoices || {}
        state.preview.singleGroupChoices[singleGroupId] = optId
      }
      render({ preserveFocus: true })
      return
    }

    const optToggleId = target.getAttribute('data-preview-opt-toggle')
    if (optToggleId) {
      if (target.checked) state.preview.optionalQuantities[optToggleId] = 1
      else delete state.preview.optionalQuantities[optToggleId]
      render({ preserveFocus: true })
    }
  })

  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      closeAllOverlays()
      return
    }
    if (event.altKey && event.key.toLowerCase() === 'p') {
      event.preventDefault()
      if (inspectorBackdrop && !inspectorBackdrop.hidden) {
        closeAllOverlays()
      } else {
        openDialog(inspectorBackdrop, inspectorDrawer, inspectorTrigger)
      }
      return
    }

    const target = event.target instanceof Element ? event.target : null
    if (!target || target.getAttribute('role') !== 'tab') return
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault()
      state.mode = state.mode === 'editor' ? 'preview' : 'editor'
      render({ focusTargetId: state.mode === 'editor' ? 'tab-editor' : 'tab-preview' })
    }
  })

  render()
})()
