;(function initServiceAuthoringOptions() {
  'use strict'

  const idrFormatter = new Intl.NumberFormat('id-ID')
  const MAX_SAFE_BIGINT = 9007199254740991n
  const ALLOWED_DYNAMIC_FIELDS = new Set(['harga_dasar', 'estimasi_hari_kerja'])

  function formatRupiah(amount) {
    const safe = Number.isFinite(amount) ? Math.max(0, Math.trunc(amount)) : 0
    return `Rp${idrFormatter.format(safe)}`
  }

  function formatIdrInput(amount) {
    if (!Number.isFinite(amount) || amount <= 0) return '0'
    return idrFormatter.format(Math.trunc(amount))
  }

  function parseIdrDigits(raw) {
    const digits = String(raw || '').replace(/\D/g, '')
    return digits ? Number.parseInt(digits, 10) : 0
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
    const base = BigInt(Math.max(0, Math.trunc(basePrice || 0)))
    const bps = BigInt(Math.max(0, Math.trunc(basisPoints || 0)))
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
    const amt = Math.max(0, Math.trunc(option.unitAmount || 0))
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
      matches.push({
        key,
        raw,
        supported: ALLOWED_DYNAMIC_FIELDS.has(key),
      })
      m = regex.exec(text)
    }
    return matches
  }

  function formatInlineTerms(line, serviceState) {
    let html = escapeHtml(line)
    html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    html = html.replace(/\*([^*]+)\*/g, '<em>$1</em>')
    return html.replace(/\{\{([^{}]+)\}\}/g, (_match, inner) => {
      const key = inner.trim()
      if (key === 'harga_dasar') {
        return `<span class="dynamic-resolved-pill tabular">${escapeHtml(formatRupiah(serviceState.basePrice))}</span>`
      }
      if (key === 'estimasi_hari_kerja') {
        return `<span class="dynamic-resolved-pill tabular">${escapeHtml(`${serviceState.baseTurnaroundDays} hari kerja`)}</span>`
      }
      return `<span class="dynamic-error-pill">Field tidak didukung: ${escapeHtml(key)}</span>`
    })
  }

  function renderRichTermsHtml(rawText, serviceState) {
    const lines = String(rawText || '').split('\n')
    const blocks = []
    let listType = null
    let listItems = []

    function flushList() {
      if (listType && listItems.length > 0) {
        const tag = listType === 'ol' ? 'ol' : 'ul'
        blocks.push(`<${tag}>${listItems.join('')}</${tag}>`)
      }
      listType = null
      listItems = []
    }

    for (const rawLine of lines) {
      const line = rawLine.trim()
      if (!line) {
        flushList()
        continue
      }
      if (line.startsWith('- ')) {
        if (listType !== 'ul') {
          flushList()
          listType = 'ul'
        }
        listItems.push(`<li>${formatInlineTerms(line.slice(2), serviceState)}</li>`)
        continue
      }
      const olPrefix = /^\d+\.\s+/.exec(line)
      if (olPrefix) {
        if (listType !== 'ol') {
          flushList()
          listType = 'ol'
        }
        listItems.push(
          `<li>${formatInlineTerms(line.slice(olPrefix[0].length), serviceState)}</li>`,
        )
        continue
      }
      flushList()
      blocks.push(`<p>${formatInlineTerms(line, serviceState)}</p>`)
    }
    flushList()
    return blocks.join('')
  }

  function createInitialState() {
    const params = new URLSearchParams(window.location.search)
    const optParam = params.get('option')
    const modeParam = params.get('mode')
    const captureParam = params.get('capture')

    if (captureParam === 'clean') {
      document.body.classList.add('capture-clean')
    }

    return {
      activeOption: optParam === 'b' ? 'b' : 'a',
      optionAMobilePane: modeParam === 'preview' ? 'preview' : 'editor',
      optionBMode: modeParam === 'preview' ? 'preview' : 'editor',
      saveState: 'edited',
      sidebarExpanded: false,
      validationErrors: [],
      preview: {
        intendedUseNote: 'Poster acara musik kampus untuk unggahan Instagram dan cetak 200 lembar.',
        requiredOptionId: 'opt-std',
        optionalQuantities: {
          'opt-ban': 1,
          'opt-var': 1,
        },
      },
      service: {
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
            basisPoints: 2000,
            extraDaysEnabled: false,
            extraDaysPerUnit: 1,
            label: 'Penyiapan arsip kompleks studio',
            maxQuantity: 2,
            unitAmount: 100000,
            unitKind: 'fixed',
            agentGuidance:
              'Pakai untuk kebutuhan pengarsipan berlapis banyak di luar paket standar.',
          },
        ],
        serviceAgentGuidance:
          'Cek apakah brief menyebut cetak fisik jumlah besar atau jadwal mepet. Jika ada ketentuan di luar daftar add-on, tampilkan sebagai saran untuk dikonfirmasi desainer tanpa mengubah total otomatis.',
        summary:
          'Desain poster acara musik siap cetak A3 300 DPI dengan komposisi tipografi dan ilustrasi khusus.',
        termsText: [
          'Harga dasar layanan ini **{{harga_dasar}}** dengan estimasi awal **{{estimasi_hari_kerja}}** dihitung sejak tanggal mulai yang disepakati.',
          '- Klien menerima file sesuai paket cetak yang dipilih saat mengirim brief.',
          '- Tambahan di luar paket disepakati tertulis sebelum pekerjaan dimulai.',
        ].join('\n'),
      },
    }
  }

  const state = createInitialState()
  let lastFocusedTrigger = null

  const appRoot = document.getElementById('app-root')
  const liveStatus = document.getElementById('live-status')
  const toastRegion = document.getElementById('toast-region')
  const drawerBackdrop = document.getElementById('drawer-backdrop')
  const mobileDrawer = document.getElementById('mobile-drawer')
  const mobileDrawerBody = document.getElementById('mobile-drawer-body')
  const switchBtnA = document.getElementById('switch-option-a')
  const switchBtnB = document.getElementById('switch-option-b')

  function announce(message) {
    if (!liveStatus) return
    liveStatus.textContent = ''
    window.setTimeout(() => {
      liveStatus.textContent = message
    }, 30)
  }

  function showToast(message, isError) {
    if (!toastRegion) return
    toastRegion.innerHTML = ''
    const toast = document.createElement('div')
    toast.className = `toast${isError ? ' is-error' : ''}`
    toast.setAttribute('role', isError ? 'alert' : 'status')
    toast.innerHTML = `<span>${escapeHtml(message)}</span><button type="button" class="toast-close" aria-label="Tutup notifikasi">Tutup</button>`
    const closeBtn = toast.querySelector('.toast-close')
    if (closeBtn) {
      closeBtn.addEventListener('click', () => {
        toast.remove()
      })
    }
    toastRegion.appendChild(toast)
    if (!isError) {
      window.setTimeout(() => {
        if (toast.isConnected) toast.remove()
      }, 4200)
    }
  }

  function validateSingleOption(basePrice, opt, errors) {
    if (!Number.isInteger(opt.maxQuantity) || opt.maxQuantity < 1) {
      errors.push({
        fieldId: `opt-max-${opt.id}`,
        message: `Batas maksimal untuk "${opt.label}" harus minimal 1 unit.`,
      })
    }
    if (resolveOptionUnitAmount(basePrice, opt).overflow) {
      errors.push({
        fieldId: `opt-val-${opt.id}`,
        message: `Perhitungan harga "${opt.label}" melebihi batas aman angka.`,
      })
    }
    if (
      opt.extraDaysEnabled &&
      (!Number.isInteger(opt.extraDaysPerUnit) || opt.extraDaysPerUnit < 1)
    ) {
      errors.push({
        fieldId: `opt-days-${opt.id}`,
        message: `Tambahan hari kerja untuk "${opt.label}" harus minimal 1 hari saat diaktifkan.`,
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
    if (!Number.isInteger(svc.basePrice) || svc.basePrice <= 0) {
      errors.push({
        fieldId: 'field-base-price',
        message: 'Masukkan harga dasar berupa angka bulat lebih dari Rp0.',
      })
    }
    if (!Number.isInteger(svc.baseTurnaroundDays) || svc.baseTurnaroundDays < 1) {
      errors.push({
        fieldId: 'field-base-turnaround',
        message: 'Isi estimasi awal minimal 1 hari kerja.',
      })
    }

    for (const group of svc.groups) {
      for (const opt of group.options) {
        validateSingleOption(svc.basePrice, opt, errors)
      }
    }

    const unsupportedTokens = findDynamicTokens(svc.termsText).filter(t => !t.supported)
    if (unsupportedTokens.length > 0) {
      const names = unsupportedTokens.map(t => t.raw).join(', ')
      errors.push({
        fieldId: 'field-terms-editor',
        message: `Field dinamis belum didukung (${names}). Hapus atau ganti ke nilai yang tersedia sebelum menyimpan.`,
      })
    }

    return errors
  }

  function evaluateRequiredGroup(svc, issues, lines) {
    const reqGroup = svc.groups[0]
    const reqOption = reqGroup.options.find(o => o.id === state.preview.requiredOptionId)
    if (!reqOption) {
      issues.push({
        code: 'missing_required',
        message: `Pilih 1 opsi di "${reqGroup.label}" untuk melihat estimasi sementara.`,
      })
      return
    }
    const unitRes = resolveOptionUnitAmount(svc.basePrice, reqOption)
    if (unitRes.overflow) {
      issues.push({
        code: 'overflow',
        message: `Nominal "${reqOption.label}" melebihi batas perhitungan aman.`,
      })
      return
    }
    lines.push({
      id: reqOption.id,
      extraDays: reqOption.extraDaysEnabled ? reqOption.extraDaysPerUnit : 0,
      label: reqOption.label,
      lineAmount: unitRes.amount,
      quantity: 1,
      unitAmount: unitRes.amount,
    })
  }

  function evaluateOptionalGroup(svc, issues, lines) {
    const optGroup = svc.groups[1]
    for (const opt of optGroup.options) {
      const qty = state.preview.optionalQuantities[opt.id] || 0
      if (qty <= 0) continue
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
  }

  function computePublicPreviewEstimate() {
    const svc = state.service
    const issues = []
    const lines = []

    evaluateRequiredGroup(svc, issues, lines)
    evaluateOptionalGroup(svc, issues, lines)

    const addOnsSubtotal = lines.reduce((sum, line) => sum + line.lineAmount, 0)
    const additionalWorkingDays = lines.reduce((sum, line) => sum + line.extraDays, 0)

    return {
      additionalWorkingDays,
      addOnsSubtotal,
      issues,
      lines,
      totalAmount: svc.basePrice + addOnsSubtotal,
      totalWorkingDays: svc.baseTurnaroundDays + additionalWorkingDays,
      valid: issues.length === 0,
    }
  }

  function svgIcon(name) {
    const common =
      'aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" width="18" height="18"'
    const paths = {
      eye: '<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
      menu: '<line x1="4" x2="20" y1="6" y2="6"/><line x1="4" x2="20" y1="12" y2="12"/><line x1="4" x2="20" y1="18" y2="18"/>',
      panel: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18"/>',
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
        '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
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

  function renderOptionEditorRow(option, scope) {
    const resolved = resolveOptionUnitAmount(state.service.basePrice, option)
    const resolvedLabel = formatResolvedOptionLabel(option, resolved)

    const valueInputHtml =
      option.unitKind === 'percentage'
        ? `
          <div class="input-affix">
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
            />
            <span class="affix-suffix">bps</span>
          </div>
          <span class="field-hint">1000 bps = 10% dari harga dasar saja.</span>
        `
        : `
          <div class="input-affix">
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
            />
          </div>
          <span class="field-hint">Nominal tetap per unit.</span>
        `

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
              data-opt-scope="quote"
            />
          </div>
        `
        : ''

    return `
      <div class="option-row">
        <div class="option-row-head">
          <div>
            <div class="option-title">${escapeHtml(option.label)}</div>
            ${option.description ? `<p class="field-hint">${escapeHtml(option.description)}</p>` : ''}
          </div>
          <span class="option-resolved tabular">${escapeHtml(resolvedLabel)}</span>
        </div>

        <div class="option-controls">
          <div class="field">
            <label class="field-label" for="opt-kind-${option.id}">Tipe harga</label>
            <select
              id="opt-kind-${option.id}"
              class="select"
              data-opt-field="unitKind"
              data-opt-id="${option.id}"
              data-opt-scope="${scope}"
            >
              <option value="fixed"${option.unitKind === 'fixed' ? ' selected' : ''}>Nominal tetap (Rp)</option>
              <option value="percentage"${option.unitKind === 'percentage' ? ' selected' : ''}>Persen harga dasar</option>
            </select>
          </div>

          <div class="field">
            <label class="field-label" for="opt-val-${option.id}">
              ${option.unitKind === 'percentage' ? 'Persentase (basis points)' : 'Harga per unit'}
            </label>
            ${valueInputHtml}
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
            />
          </div>
        </div>

        <div class="turnaround-row">
          <label class="switch-label" for="opt-turn-toggle-${option.id}">
            <input
              id="opt-turn-toggle-${option.id}"
              type="checkbox"
              class="switch-input"
              ${option.extraDaysEnabled ? 'checked' : ''}
              data-opt-field="extraDaysEnabled"
              data-opt-id="${option.id}"
              data-opt-scope="${scope}"
            />
            <span>Tambah estimasi hari kerja</span>
          </label>
          ${turnaroundInputHtml}
        </div>
        ${guidanceHtml}
      </div>
    `
  }

  function renderPolicyRuleRowHtml(key, title, policyObj) {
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
          <button type="button" class="btn btn-sm btn-subtle" data-toggle-policy="${key}">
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
                data-policy-text="${key}"
              >${escapeHtml(policyObj.overrideText)}</textarea>
              <span class="field-hint">Aturan khusus ini tetap bertahan meski default workspace kamu ubah nanti.</span>
            `
            : `<div class="policy-inherited-box">${escapeHtml(policyObj.workspaceDefault)}</div>`
        }
      </div>
    `
  }

  function renderLexicalSectionHtml(svc) {
    const unsupportedTokens = findDynamicTokens(svc.termsText).filter(t => !t.supported)
    const hasTermsError = unsupportedTokens.length > 0
    const unsupportedLabel = unsupportedTokens.map(t => t.raw).join(', ')

    return `
      <div class="policy-rule-row">
        <div class="policy-rule-top">
          <label class="policy-rule-name" for="field-terms-editor">Ketentuan layanan (rich-text)</label>
          <span class="field-hint">Arah editor Lexical · nilai dinamis ilustratif</span>
        </div>

        <div class="lexical-shell${hasTermsError ? ' is-invalid' : ''}">
          <div class="lexical-toolbar" role="toolbar" aria-label="Format ketentuan layanan">
            <div class="lexical-btn-group">
              <button type="button" class="tool-btn" data-terms-action="bold" aria-label="Tebalkan teks">Tebal</button>
              <button type="button" class="tool-btn" data-terms-action="italic" aria-label="Miringkan teks">Miring</button>
              <button type="button" class="tool-btn" data-terms-action="bullet" aria-label="Tambah daftar poin">Daftar poin</button>
              <button type="button" class="tool-btn" data-terms-action="number" aria-label="Tambah daftar angka">Daftar angka</button>
            </div>
            <div class="lexical-btn-group">
              <button type="button" class="tool-btn is-chip" data-terms-insert="{{harga_dasar}}">+ Harga dasar</button>
              <button type="button" class="tool-btn is-chip" data-terms-insert="{{estimasi_hari_kerja}}">+ Estimasi hari</button>
              <button type="button" class="tool-btn is-warn" data-terms-insert="{{diskon_otomatis}}">Uji field tidak didukung</button>
            </div>
          </div>

          <textarea
            id="field-terms-editor"
            class="lexical-textarea"
            rows="5"
            data-service-field="termsText"
            ${hasTermsError ? 'aria-invalid="true" aria-describedby="terms-unsupported-alert"' : ''}
          >${escapeHtml(svc.termsText)}</textarea>

          ${
            hasTermsError
              ? `
                <div class="lexical-alert" id="terms-unsupported-alert" role="alert">
                  <span>
                    Field <strong>${escapeHtml(unsupportedLabel)}</strong> belum didukung dan perlu diperbaiki sebelum disimpan.
                  </span>
                  <div class="lexical-alert-actions">
                    <button type="button" class="btn btn-sm btn-danger-ghost" data-terms-fix="remove">Hapus field ini</button>
                    <button type="button" class="btn btn-sm" data-terms-fix="replace">Ganti ke estimasi hari</button>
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

  function renderEditorSectionsHtml(includeJumpNav) {
    const svc = state.service

    const jumpNavHtml = includeJumpNav
      ? `
        <nav class="section-jump-nav" aria-label="Lompat ke bagian editor">
          <a class="jump-pill" href="#sec-harga">1. Harga &amp; estimasi</a>
          <a class="jump-pill" href="#sec-opsi-klien">2. Grup &amp; add-on klien</a>
          <a class="jump-pill" href="#sec-ketentuan">3. Hak pakai &amp; ketentuan</a>
          <a class="jump-pill" href="#sec-privat">4. Quote-only &amp; panduan Agent</a>
        </nav>
      `
      : ''

    const errorSummaryHtml =
      state.validationErrors.length > 0
        ? `
          <div class="error-summary" role="alert" id="editor-error-summary">
            <p class="error-summary-title">Perbaiki bagian berikut sebelum menyimpan draft:</p>
            <ul>
              ${state.validationErrors.map(err => `<li>${escapeHtml(err.message)}</li>`).join('')}
            </ul>
          </div>
        `
        : ''

    return `
      <div class="editor-intro">
        <div class="editor-title-row">
          <h1 id="view-heading" class="editor-h1" tabindex="-1">Atur layanan</h1>
          <span class="status-pill is-warning">Draft · Belum tayang</span>
        </div>
        <p class="editor-subtitle">
          Susun harga dasar, pilihan add-on klien, ketentuan layanan, dan panduan privat untuk satu layanan ini.
        </p>
      </div>

      ${jumpNavHtml}

      <div class="impact-note">
        ${svgIcon('shield')}
        <p>
          Perubahan di halaman ini hanya berlaku untuk brief baru. Project berjalan dan proposal yang sudah terkirim tetap memakai harga dan ketentuan lamanya.
        </p>
      </div>

      ${errorSummaryHtml}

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
                value="${escapeHtml(svc.title)}"
                data-service-field="title"
                ${svc.title.trim() ? '' : 'aria-invalid="true"'}
              />
            </div>

            <div class="field">
              <label class="field-label" for="field-base-price">Harga dasar</label>
              <div class="input-affix${svc.basePrice <= 0 ? ' is-invalid' : ''}">
                <span class="affix-prefix">Rp</span>
                <input
                  id="field-base-price"
                  type="text"
                  inputmode="numeric"
                  class="tabular"
                  value="${escapeHtml(formatIdrInput(svc.basePrice))}"
                  data-service-field="basePrice"
                  ${svc.basePrice <= 0 ? 'aria-invalid="true"' : ''}
                />
              </div>
              <span class="field-hint">Persen add-on dihitung dari harga dasar saja (tidak ditumpuk). Pembulatan setengah ke atas per unit.</span>
            </div>

            <div class="field">
              <label class="field-label" for="field-base-turnaround">Estimasi pengerjaan awal</label>
              <div class="input-affix${svc.baseTurnaroundDays < 1 ? ' is-invalid' : ''}">
                <input
                  id="field-base-turnaround"
                  type="number"
                  min="1"
                  max="90"
                  inputmode="numeric"
                  class="tabular"
                  value="${svc.baseTurnaroundDays}"
                  data-service-field="baseTurnaroundDays"
                  ${svc.baseTurnaroundDays < 1 ? 'aria-invalid="true"' : ''}
                />
                <span class="affix-suffix">hari kerja</span>
              </div>
              <span class="field-hint">Dihitung dari tanggal mulai yang disepakati, bukan tanggal brief masuk.</span>
            </div>
          </div>
        </section>

        <section class="sheet" id="sec-opsi-klien" aria-labelledby="sec-opsi-title">
          <div class="sheet-head">
            <div>
              <h2 id="sec-opsi-title" class="sheet-title">Grup pilihan &amp; add-on klien</h2>
              <p class="sheet-desc">Muncul di halaman publik klien sebagai dasar estimasi sementara. Menambah biaya tidak mempercepat jadwal selesai.</p>
            </div>
            <span class="status-pill is-accent">Terlihat di halaman klien</span>
          </div>

          ${svc.groups
            .map(
              group => `
              <div class="group-block">
                <div class="group-meta-bar">
                  <span class="group-name">${escapeHtml(group.label)}</span>
                  <div style="display:flex;gap:6px;flex-wrap:wrap;">
                    <span class="status-pill">${group.required ? 'Wajib dipilih' : 'Opsional'}</span>
                    <span class="status-pill">${group.selectionMode === 'single' ? 'Pilih 1 opsi' : 'Bisa pilih beberapa'}</span>
                  </div>
                </div>
                <div class="option-list">
                  ${group.options.map(opt => renderOptionEditorRow(opt, 'public')).join('')}
                </div>
              </div>
            `,
            )
            .join('')}
        </section>

        <section class="sheet" id="sec-ketentuan" aria-labelledby="sec-ketentuan-title">
          <div class="sheet-head">
            <div>
              <h2 id="sec-ketentuan-title" class="sheet-title">Hak pakai, aturan workspace &amp; ketentuan layanan</h2>
              <p class="sheet-desc">Atur izin pakai yang kamu tawarkan terpisah dari rencana pemakaian klien di brief.</p>
            </div>
            <span class="status-pill is-accent">Terlihat di halaman klien</span>
          </div>

          <div class="field" style="margin-bottom:14px;">
            <label class="field-label" for="field-usage-rights">Hak pakai yang ditawarkan</label>
            <textarea
              id="field-usage-rights"
              class="textarea"
              rows="2"
              data-service-field="offeredUsageRights"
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
              <span class="group-name">Add-on khusus Quote Desainer</span>
              <span class="status-pill is-private">Khusus Quote</span>
            </div>
            <div class="option-list">
              ${svc.quoteOnlyItems.map(item => renderOptionEditorRow(item, 'quote')).join('')}
            </div>
          </div>

          <div class="group-block">
            <div class="field">
              <label class="field-label" for="field-agent-guidance">Panduan privat Agent untuk layanan ini</label>
              <textarea
                id="field-agent-guidance"
                class="textarea"
                rows="3"
                data-service-field="serviceAgentGuidance"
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
          ${estimate.issues.map(iss => `<p class="field-error">${escapeHtml(iss.message)}</p>`).join('')}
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
          <span class="tabular">${escapeHtml(formatRupiah(svc.basePrice))}</span>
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

  function renderRequiredPreviewGroupHtml(svc) {
    const reqGroup = svc.groups[0]
    return `
      <fieldset class="preview-section">
        <div class="preview-section-head">
          <legend class="preview-section-title">${escapeHtml(reqGroup.label)}</legend>
          <span class="status-pill is-accent">Wajib pilih 1</span>
        </div>
        <div class="choice-list">
          ${reqGroup.options
            .map(opt => {
              const unitRes = resolveOptionUnitAmount(svc.basePrice, opt)
              const selected = state.preview.requiredOptionId === opt.id
              const metaParts = [
                unitRes.amount === 0 ? 'Termasuk (Rp0)' : `+${formatRupiah(unitRes.amount)}`,
              ]
              if (opt.extraDaysEnabled) metaParts.push(`+${opt.extraDaysPerUnit} hari kerja`)
              return `
                <div class="choice-item${selected ? ' is-selected' : ''}">
                  <label class="choice-main" for="prev-req-${opt.id}">
                    <input
                      id="prev-req-${opt.id}"
                      type="radio"
                      name="preview-required-group"
                      value="${opt.id}"
                      ${selected ? 'checked' : ''}
                      data-preview-required="${opt.id}"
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

  function renderOptionalPreviewGroupHtml(svc) {
    const optGroup = svc.groups[1]
    return `
      <fieldset class="preview-section">
        <div class="preview-section-head">
          <legend class="preview-section-title">${escapeHtml(optGroup.label)}</legend>
          <span class="status-pill">Opsional</span>
        </div>
        <div class="choice-list">
          ${optGroup.options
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

  function renderPreviewTermsBlocksHtml(svc) {
    const activeRevisionText =
      svc.policies.revision.mode === 'override'
        ? svc.policies.revision.overrideText
        : svc.policies.revision.workspaceDefault
    const activeDeliveryText =
      svc.policies.delivery.mode === 'override'
        ? svc.policies.delivery.overrideText
        : svc.policies.delivery.workspaceDefault

    return `
      <div class="preview-section">
        <h3 class="preview-section-title">Hak pakai yang ditawarkan</h3>
        <p class="preview-terms-rendered">${escapeHtml(svc.offeredUsageRights)}</p>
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
    `
  }

  function renderPreviewTestControlsHtml() {
    return `
      <div class="preview-test-strip" aria-label="Uji kondisi validasi preview">
        <button type="button" class="btn btn-sm btn-subtle" data-preview-test="clear-required">
          Uji tanpa pilihan wajib
        </button>
        <button type="button" class="btn btn-sm btn-subtle" data-preview-test="over-limit">
          Uji jumlah berlebih
        </button>
        <button type="button" class="btn btn-sm btn-subtle" data-preview-test="reset">
          Reset pilihan contoh
        </button>
      </div>
    `
  }

  function renderIntendedUsePreviewHtml() {
    return `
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
    `
  }

  function renderPublicPreviewCardHtml(isFullMode) {
    const svc = state.service
    const estimate = computePublicPreviewEstimate()

    const baseRowHtml = `
      <div class="preview-base-row">
        <div>
          <span class="field-hint">Harga dasar</span>
          <div class="preview-price-figure tabular">${escapeHtml(formatRupiah(svc.basePrice))}</div>
        </div>
        <span class="preview-turnaround-tag tabular">Estimasi awal ${svc.baseTurnaroundDays} hari kerja</span>
      </div>
    `

    if (isFullMode) {
      return `
        <div class="full-preview-inner">
          <div class="preview-mode-banner">
            <span><strong>Mode preview klien · Layanan belum tayang.</strong> Menampilkan halaman publik layanan sesuai pengaturan saat ini.</span>
          </div>
          <div class="full-preview-columns">
            <div class="preview-frame">
              <div class="preview-artwork">
                <img src="../assets/sample-poster-konser.svg" alt="Contoh karya Poster Konser A3 300 DPI" />
              </div>
              <div class="preview-body">
                <div>
                  <h2 class="preview-service-title">${escapeHtml(svc.title || 'Nama layanan belum diisi')}</h2>
                  <p class="preview-creator">Oleh ${escapeHtml(svc.designerName)} · ${escapeHtml(svc.workspaceName)}</p>
                </div>
                <p class="editor-subtitle">${escapeHtml(svc.summary)}</p>
                ${renderPreviewTermsBlocksHtml(svc)}
              </div>
            </div>

            <div class="preview-frame">
              <div class="preview-body">
                ${baseRowHtml}
                ${renderRequiredPreviewGroupHtml(svc)}
                ${renderOptionalPreviewGroupHtml(svc)}
                ${renderIntendedUsePreviewHtml()}
                ${renderEstimateBoxHtml(svc, estimate)}
                ${renderPreviewTestControlsHtml()}
              </div>
            </div>
          </div>
        </div>
      `
    }

    return `
      <div class="preview-head-bar">
        <span class="preview-label" style="display:inline-flex;align-items:center;gap:6px;">${svgIcon('eye')} Live preview klien</span>
        <span class="status-pill">Berubah seketika</span>
      </div>
      <div class="preview-frame">
        <div class="preview-artwork is-compact">
          <img src="../assets/sample-poster-konser.svg" alt="Contoh karya Poster Konser A3 300 DPI" />
        </div>
        <div class="preview-body">
          <div>
            <h2 class="preview-service-title">${escapeHtml(svc.title || 'Nama layanan belum diisi')}</h2>
            <p class="preview-creator">Oleh ${escapeHtml(svc.designerName)} · ${escapeHtml(svc.workspaceName)}</p>
          </div>
          ${baseRowHtml}
          ${renderEstimateBoxHtml(svc, estimate)}
          ${renderRequiredPreviewGroupHtml(svc)}
          ${renderOptionalPreviewGroupHtml(svc)}
          ${renderIntendedUsePreviewHtml()}
          ${renderPreviewTermsBlocksHtml(svc)}
          ${renderPreviewTestControlsHtml()}
        </div>
      </div>
    `
  }

  function renderHeaderHtml() {
    const savePill =
      state.saveState === 'saved'
        ? '<span class="status-pill is-success header-status-desktop">Draft tersimpan</span>'
        : state.saveState === 'error'
          ? '<span class="status-pill is-danger header-status-desktop">Perlu perbaikan</span>'
          : '<span class="status-pill header-status-desktop">Belum disimpan</span>'

    return `
      <header class="slim-header">
        <div class="header-start">
          <button
            type="button"
            class="icon-btn mobile-menu-btn"
            data-open-drawer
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
            <img class="brand-mark" src="../assets/beresin-mark.svg" alt="" />
            <span class="brand-wordmark">beresin</span>
          </a>

          <span class="header-divider" aria-hidden="true"></span>

          <div class="breadcrumb" aria-label="Lokasi halaman">
            <span class="breadcrumb-root">Layanan</span>
            <span class="breadcrumb-sep" aria-hidden="true">/</span>
            <span class="breadcrumb-current">${escapeHtml(state.service.title || 'Layanan tanpa nama')}</span>
            <span class="breadcrumb-mobile-short">Atur layanan</span>
          </div>
        </div>

        <div class="header-end">
          ${savePill}
          <button type="button" class="btn btn-primary" data-save-draft>Simpan draft</button>
        </div>
      </header>
    `
  }

  function renderMainContentHtml() {
    if (state.activeOption === 'a') {
      return `
        <div class="mode-bar mode-bar-option-a-mobile">
          <div class="segmented" role="tablist" aria-label="Beralih antara editor dan preview klien">
            <button
              type="button"
              class="segmented-tab"
              role="tab"
              id="tab-a-editor"
              aria-selected="${state.optionAMobilePane === 'editor' ? 'true' : 'false'}"
              data-set-a-pane="editor"
            >
              Editor
            </button>
            <button
              type="button"
              class="segmented-tab"
              role="tab"
              id="tab-a-preview"
              aria-selected="${state.optionAMobilePane === 'preview' ? 'true' : 'false'}"
              data-set-a-pane="preview"
            >
              Preview klien
            </button>
          </div>
        </div>

        <div class="split-grid" data-mobile-pane="${state.optionAMobilePane}">
          <div class="split-editor-pane">
            ${renderEditorSectionsHtml(false)}
          </div>
          <aside class="split-preview-pane" aria-label="Live preview halaman klien">
            ${renderPublicPreviewCardHtml(false)}
          </aside>
        </div>
      `
    }

    return `
      <div class="mode-bar">
        <div class="segmented" role="tablist" aria-label="Mode tampilan layanan">
          <button
            type="button"
            class="segmented-tab"
            role="tab"
            id="tab-b-editor"
            aria-selected="${state.optionBMode === 'editor' ? 'true' : 'false'}"
            data-set-b-mode="editor"
          >
            Editor layanan
          </button>
          <button
            type="button"
            class="segmented-tab"
            role="tab"
            id="tab-b-preview"
            aria-selected="${state.optionBMode === 'preview' ? 'true' : 'false'}"
            data-set-b-mode="preview"
          >
            Lihat preview klien
          </button>
        </div>
      </div>

      ${
        state.optionBMode === 'preview'
          ? `<div class="full-preview-wrap">${renderPublicPreviewCardHtml(true)}</div>`
          : `<div class="focused-editor-wrap">${renderEditorSectionsHtml(true)}</div>`
      }
    `
  }

  function syncCompareButtons() {
    if (switchBtnA) {
      switchBtnA.setAttribute('aria-pressed', state.activeOption === 'a' ? 'true' : 'false')
    }
    if (switchBtnB) {
      switchBtnB.setAttribute('aria-pressed', state.activeOption === 'b' ? 'true' : 'false')
    }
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
    syncCompareButtons()
    const snapshot = captureFocusSnapshot(Boolean(opts.preserveFocus))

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
          <main id="main-stage" class="work-main" tabindex="-1">
            ${renderMainContentHtml()}
          </main>
        </div>
      </div>
    `

    if (mobileDrawerBody) {
      mobileDrawerBody.innerHTML = renderNavItemsHtml()
    }

    restoreFocusSnapshot(opts.focusTargetId, snapshot)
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

  function openDrawer(trigger) {
    lastFocusedTrigger = trigger || document.activeElement
    if (!drawerBackdrop || !mobileDrawer) return
    drawerBackdrop.hidden = false
    mobileDrawer.focus()
  }

  function closeDrawer() {
    if (!drawerBackdrop || drawerBackdrop.hidden) return
    drawerBackdrop.hidden = true
    if (lastFocusedTrigger && typeof lastFocusedTrigger.focus === 'function') {
      lastFocusedTrigger.focus()
    }
  }

  function handleSaveDraft() {
    const errors = validateEditor()
    state.validationErrors = errors
    if (errors.length > 0) {
      state.saveState = 'error'
      if (state.activeOption === 'b') state.optionBMode = 'editor'
      if (state.activeOption === 'a') state.optionAMobilePane = 'editor'
      render({ focusTargetId: errors[0].fieldId })
      showToast('Draft belum disimpan. Perbaiki bagian yang ditandai merah.', true)
      announce(errors[0].message)
      return
    }
    state.saveState = 'saved'
    render()
    showToast('Draft layanan tersimpan untuk brief baru.', false)
    announce('Draft layanan tersimpan.')
  }

  function applyTermsFormat(action) {
    const snippets = {
      bold: '**Catatan penting untuk klien.**',
      bullet: '- Poin ketentuan baru.',
      italic: '*Penyesuaian kecil dibahas lewat halaman project.*',
      number: '1. Tahap persetujuan sketsa awal.',
    }
    const snippet = snippets[action]
    if (!snippet) return
    state.service.termsText = `${state.service.termsText}\n${snippet}`
    state.saveState = 'edited'
    render({ focusTargetId: 'field-terms-editor' })
  }

  function fixUnsupportedTerms(mode) {
    const replacement = mode === 'remove' ? '' : '{{estimasi_hari_kerja}}'
    state.service.termsText = state.service.termsText.replace(/\{\{([^{}]+)\}\}/g, (raw, inner) =>
      ALLOWED_DYNAMIC_FIELDS.has(inner.trim()) ? raw : replacement,
    )
    state.validationErrors = validateEditor()
    state.saveState = 'edited'
    render({ focusTargetId: 'field-terms-editor' })
    announce('Field dinamis yang tidak didukung telah diperbaiki.')
  }

  function handleShellClick(target) {
    const compareBtn = target.closest('[data-option]')
    if (compareBtn) {
      const nextOpt = compareBtn.getAttribute('data-option')
      if (nextOpt === 'a' || nextOpt === 'b') {
        state.activeOption = nextOpt
        render({ focusTargetId: 'view-heading' })
        announce(
          nextOpt === 'a'
            ? 'Menampilkan Opsi A: Editor dan preview berdampingan.'
            : 'Menampilkan Opsi B: Editor satu kolom dan mode preview terpisah.',
        )
      }
      return true
    }
    if (target.closest('[data-toggle-sidebar]')) {
      state.sidebarExpanded = !state.sidebarExpanded
      render()
      return true
    }
    const openDrawerBtn = target.closest('[data-open-drawer]')
    if (openDrawerBtn) {
      openDrawer(openDrawerBtn)
      return true
    }
    if (target.closest('[data-close-drawer]') || target === drawerBackdrop) {
      closeDrawer()
      return true
    }
    if (target.closest('[data-save-draft]')) {
      handleSaveDraft()
      return true
    }
    const navItem = target.closest('[data-nav-item]')
    if (navItem) {
      closeDrawer()
      if (navItem.getAttribute('data-nav-item') !== 'services') {
        showToast('Perbandingan tahap ini difokuskan pada editor satu layanan.', false)
      }
      return true
    }
    return false
  }

  function handleModeClick(target) {
    const paneBtn = target.closest('[data-set-a-pane]')
    if (paneBtn) {
      state.optionAMobilePane = paneBtn.getAttribute('data-set-a-pane') || 'editor'
      render({
        focusTargetId: state.optionAMobilePane === 'editor' ? 'tab-a-editor' : 'tab-a-preview',
      })
      return true
    }
    const modeBtn = target.closest('[data-set-b-mode]')
    if (modeBtn) {
      state.optionBMode = modeBtn.getAttribute('data-set-b-mode') || 'editor'
      render({ focusTargetId: state.optionBMode === 'editor' ? 'tab-b-editor' : 'tab-b-preview' })
      return true
    }
    return false
  }

  function handlePolicyAndTermsClick(target) {
    const policyToggle = target.closest('[data-toggle-policy]')
    if (policyToggle) {
      const key = policyToggle.getAttribute('data-toggle-policy')
      const entry = key ? state.service.policies[key] : null
      if (entry) {
        entry.mode = entry.mode === 'override' ? 'inherit' : 'override'
        state.saveState = 'edited'
        render()
        announce(
          entry.mode === 'override'
            ? 'Aturan diubah menjadi khusus layanan ini.'
            : 'Aturan dikembalikan mengikuti default workspace.',
        )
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
      state.saveState = 'edited'
      render({ focusTargetId: 'field-terms-editor' })
      return true
    }
    const termsFix = target.closest('[data-terms-fix]')
    if (termsFix) {
      fixUnsupportedTerms(termsFix.getAttribute('data-terms-fix'))
      return true
    }
    return false
  }

  function handlePreviewClick(target) {
    const qtyBtn = target.closest('[data-preview-qty-step]')
    if (qtyBtn) {
      const optId = qtyBtn.getAttribute('data-preview-qty-step')
      const delta = Number(qtyBtn.getAttribute('data-delta') || '0')
      const opt = findOptionById('public', optId)
      if (opt) {
        const current = state.preview.optionalQuantities[optId] || 0
        const next = Math.max(0, Math.min(opt.maxQuantity, current + delta))
        if (next === 0) {
          delete state.preview.optionalQuantities[optId]
        } else {
          state.preview.optionalQuantities[optId] = next
        }
        render()
      }
      return true
    }

    const previewTestBtn = target.closest('[data-preview-test]')
    if (!previewTestBtn) return false

    const kind = previewTestBtn.getAttribute('data-preview-test')
    if (kind === 'clear-required') {
      state.preview.requiredOptionId = ''
      announce('Pilihan wajib dikosongkan untuk menguji validasi estimasi.')
    } else if (kind === 'over-limit') {
      state.preview.optionalQuantities['opt-var'] = 5
      announce('Jumlah varian warna disetel melebihi batas maksimal untuk menguji validasi.')
    } else {
      state.preview.requiredOptionId = 'opt-std'
      state.preview.optionalQuantities = { 'opt-ban': 1, 'opt-var': 1 }
      announce('Pilihan contoh dikembalikan.')
    }
    render()
    return true
  }

  function handleOptionFieldInput(target, optField) {
    const optId = target.getAttribute('data-opt-id')
    const scope = target.getAttribute('data-opt-scope') || 'public'
    const opt = findOptionById(scope, optId)
    if (!opt) return

    if (target instanceof HTMLInputElement && target.type === 'checkbox') {
      opt[optField] = target.checked
    } else if (target instanceof HTMLSelectElement) {
      opt[optField] = target.value
    } else if (target instanceof HTMLInputElement) {
      if (optField === 'agentGuidance') {
        opt[optField] = target.value
      } else if (optField === 'unitAmount') {
        opt[optField] = parseIdrDigits(target.value)
      } else {
        opt[optField] = Number.parseInt(target.value, 10) || 0
      }
    }
    state.saveState = 'edited'
    render({ preserveFocus: true })
  }

  function handleTabArrowKey(event) {
    const target = event.target instanceof Element ? event.target : null
    if (!target || target.getAttribute('role') !== 'tab') return
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return

    event.preventDefault()
    if (state.activeOption === 'a') {
      state.optionAMobilePane = state.optionAMobilePane === 'editor' ? 'preview' : 'editor'
      render({
        focusTargetId: state.optionAMobilePane === 'editor' ? 'tab-a-editor' : 'tab-a-preview',
      })
      return
    }
    state.optionBMode = state.optionBMode === 'editor' ? 'preview' : 'editor'
    render({ focusTargetId: state.optionBMode === 'editor' ? 'tab-b-editor' : 'tab-b-preview' })
  }

  document.addEventListener('click', event => {
    const target = event.target instanceof Element ? event.target : null
    if (!target) return
    if (handleShellClick(target)) return
    if (handleModeClick(target)) return
    if (handlePolicyAndTermsClick(target)) return
    handlePreviewClick(target)
  })

  document.addEventListener('input', event => {
    const target = event.target
    if (!(target instanceof HTMLElement)) return

    const svcField = target.getAttribute('data-service-field')
    if (svcField && (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) {
      if (svcField === 'basePrice') {
        state.service[svcField] = parseIdrDigits(target.value)
      } else if (svcField === 'baseTurnaroundDays') {
        state.service[svcField] = Number.parseInt(target.value, 10) || 0
      } else {
        state.service[svcField] = target.value
      }
      state.saveState = 'edited'
      render({ preserveFocus: true })
      return
    }

    const policyKey = target.getAttribute('data-policy-text')
    if (policyKey && target instanceof HTMLTextAreaElement && state.service.policies[policyKey]) {
      state.service.policies[policyKey].overrideText = target.value
      state.saveState = 'edited'
      render({ preserveFocus: true })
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

    const reqId = target.getAttribute('data-preview-required')
    if (reqId) {
      state.preview.requiredOptionId = reqId
      render({ preserveFocus: true })
      return
    }

    const optToggleId = target.getAttribute('data-preview-opt-toggle')
    if (optToggleId) {
      if (target.checked) {
        state.preview.optionalQuantities[optToggleId] = 1
      } else {
        delete state.preview.optionalQuantities[optToggleId]
      }
      render({ preserveFocus: true })
    }
  })

  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      closeDrawer()
      return
    }
    handleTabArrowKey(event)
  })

  render()
})()
