;(() => {
  'use strict'

  const CURRENCY_FORMATTER = new Intl.NumberFormat('id-ID')
  const MAX_FILES_TOTAL = 5
  const MAX_FILE_BYTES = 10000000

  const formatRupiah = amount => `Rp${CURRENCY_FORMATTER.format(amount)}`
  const formatDigitsId = raw => {
    const digits = String(raw || '').replace(/\D+/g, '')
    return digits ? CURRENCY_FORMATTER.format(Number(digits)) : ''
  }

  const calcPercentageUnit = (baseAmount, basisPoints) =>
    Math.floor((baseAmount * basisPoints + 5000) / 10000)

  const escapeHtml = value =>
    String(value)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;')

  // Grounded catalog & Request Form v2 fixtures matching contracts/request-form/v2 & contracts/pricing/v2
  const SHARED_LINKED_ADDONS = {
    addon_editable_source: {
      id: 'addon_editable_source',
      amount: 75000,
      kind: 'fixed',
      label: 'File sumber siap edit',
      priceRuleNote: '',
      sourceQuestion: 'Kebutuhan hasil akhir',
      turnaroundDays: 0,
    },
    addon_license_commercial: {
      id: 'addon_license_commercial',
      basisPoints: 2000,
      kind: 'percentage',
      label: 'Lisensi pemakaian komersial',
      priceRuleNote: '20% harga dasar',
      sourceQuestion: 'Lisensi penggunaan',
      turnaroundDays: 2,
    },
    addon_license_personal: {
      id: 'addon_license_personal',
      amount: 0,
      kind: 'fixed',
      label: 'Lisensi pemakaian pribadi',
      priceRuleNote: '',
      sourceQuestion: 'Lisensi penggunaan',
      turnaroundDays: 0,
    },
  }

  const SHARED_STANDALONE_ADDONS = [
    {
      id: 'addon_rush_handling',
      amount: 100000,
      description: 'Biaya penanganan prioritas. Tidak otomatis memendekkan estimasi hari kerja.',
      kind: 'fixed',
      label: 'Prioritas antrean studio',
      maxQuantity: 3,
      turnaroundDaysPerUnit: 0,
      turnaroundEnabled: false,
    },
    {
      id: 'addon_print_layers',
      amount: 75000,
      description: 'Menambah 1 hari kerja per paket warna untuk persiapan cetak.',
      kind: 'fixed',
      label: 'Paket pisah warna cetak sablon',
      maxQuantity: 2,
      turnaroundDaysPerUnit: 1,
      turnaroundEnabled: true,
    },
  ]

  const SERVICE_REVISIONS = {
    rev2: {
      basePrice: 500000,
      baseTurnaroundDays: 5,
      designerName: 'Nadia Pratama',
      linkedAddOns: SHARED_LINKED_ADDONS,
      revision: 2,
      serviceTitle: 'Poster Konser A3 · 300 DPI',
      standaloneAddOns: SHARED_STANDALONE_ADDONS,
      fields: [
        {
          id: 'project_title',
          type: 'text',
          description: 'Nama singkat untuk acara atau karya yang ingin dibuat.',
          label: 'Judul proyek',
          maxLength: 120,
          minLength: 3,
          placeholder: 'Contoh: Konser Akustik Ruang Terbuka',
          required: true,
          textStyle: 'short_text',
        },
        {
          id: 'mood_notes',
          type: 'text',
          label: 'Catatan suasana dan warna',
          maxLength: 500,
          minLength: 1,
          placeholder: 'Contoh: Nuansa malam hangat dengan tinta manual dan aksen koral',
          required: false,
          textStyle: 'long_text',
          description:
            'Ceritakan nuansa warna, era referensi, atau elemen visual yang wajib masuk.',
        },
        {
          id: 'usage_license',
          type: 'choice',
          label: 'Lisensi penggunaan',
          required: true,
          selectionMode: 'single',
          description:
            'Opsi lisensi ini diatur oleh Nadia untuk layanan ini, bukan biaya otomatis bawaan Beresin.',
          options: [
            {
              id: 'personal',
              description: 'Untuk pajangan pribadi atau acara komunitas nonkomersial.',
              label: 'Pemakaian pribadi',
              linkedAddOnId: 'addon_license_personal',
            },
            {
              id: 'commercial',
              description: 'Mencakup cetak berbayar, tiket acara, dan promosi kampanye.',
              label: 'Pemakaian komersial',
              linkedAddOnId: 'addon_license_commercial',
            },
          ],
        },
        {
          id: 'channels',
          type: 'choice',
          description: 'Pilih 1 sampai 3 format tayang yang kamu butuhkan.',
          label: 'Kebutuhan hasil akhir',
          maxSelections: 3,
          minSelections: 1,
          required: true,
          selectionMode: 'multiple',
          options: [
            { id: 'print_poster', label: 'Poster cetak A3' },
            { id: 'social_media', label: 'Format media sosial' },
            {
              id: 'editable_source',
              description: 'Termasuk file layer rapi untuk penyesuaian teks di kemudian hari.',
              label: 'File sumber siap edit',
              linkedAddOnId: 'addon_editable_source',
            },
            { id: 'billboard', label: 'Baliho luar ruang' },
          ],
        },
        {
          id: 'poster_count',
          type: 'number',
          description: 'Isi bilangan bulat antara 1 sampai 10 varian ukuran atau layout.',
          integerOnly: true,
          label: 'Jumlah varian poster',
          max: 10,
          min: 1,
          required: true,
          unitLabel: 'poster',
        },
        {
          id: 'event_date',
          type: 'date',
          description: 'Opsional, rentang jadwal acara antara 10 Jan 2027 sampai 30 Jun 2027.',
          label: 'Tanggal acara',
          maxDate: '2027-06-30',
          minDate: '2027-01-10',
          required: false,
        },
        {
          id: 'style_refs',
          type: 'files',
          allowedLabel: 'PNG, JPG, WebP, PDF',
          description: 'Unggah 1 sampai 2 contoh gaya ilustrasi, palet, atau moodboard.',
          label: 'Referensi gaya visual',
          maxFiles: 2,
          maxSizeLabel: 'maks. 10 MB/file',
          required: true,
        },
        {
          id: 'venue_layout',
          type: 'files',
          allowedLabel: 'WebP, PDF',
          description: 'Opsional, berguna bila poster memuat peta lokasi acara.',
          label: 'Denah panggung atau venue',
          maxFiles: 1,
          maxSizeLabel: 'maks. 5 MB/file',
          required: false,
        },
      ],
    },
    rev3: {
      basePrice: 600000,
      baseTurnaroundDays: 6,
      designerName: 'Nadia Pratama',
      linkedAddOns: SHARED_LINKED_ADDONS,
      revision: 3,
      serviceTitle: 'Poster Konser A3 · 300 DPI',
      standaloneAddOns: SHARED_STANDALONE_ADDONS,
      fields: [
        {
          id: 'project_title',
          type: 'text',
          description: 'Nama singkat untuk acara atau karya yang ingin dibuat.',
          label: 'Judul proyek',
          maxLength: 120,
          minLength: 3,
          placeholder: 'Contoh: Konser Akustik Ruang Terbuka',
          required: true,
          textStyle: 'short_text',
        },
        {
          id: 'print_size',
          type: 'text',
          description: 'Pertanyaan wajib baru dari pembaruan layanan desainer.',
          isNewRequired: true,
          label: 'Ukuran cetak utama',
          maxLength: 80,
          minLength: 2,
          placeholder: 'Contoh: A3 potret (29,7 x 42 cm)',
          required: true,
          textStyle: 'short_text',
        },
        {
          id: 'mood_notes',
          type: 'text',
          label: 'Catatan suasana dan warna',
          maxLength: 500,
          minLength: 1,
          placeholder: 'Contoh: Nuansa malam hangat dengan tinta manual dan aksen koral',
          required: false,
          textStyle: 'long_text',
          description:
            'Ceritakan nuansa warna, era referensi, atau elemen visual yang wajib masuk.',
        },
        {
          id: 'usage_license',
          type: 'choice',
          label: 'Lisensi penggunaan',
          required: true,
          selectionMode: 'single',
          description:
            'Opsi lisensi ini diatur oleh Nadia untuk layanan ini, bukan biaya otomatis bawaan Beresin.',
          options: [
            {
              id: 'personal',
              description: 'Untuk pajangan pribadi atau acara komunitas nonkomersial.',
              label: 'Pemakaian pribadi',
              linkedAddOnId: 'addon_license_personal',
            },
            {
              id: 'commercial',
              description: 'Mencakup cetak berbayar, tiket acara, dan promosi kampanye.',
              label: 'Pemakaian komersial',
              linkedAddOnId: 'addon_license_commercial',
            },
          ],
        },
        {
          id: 'channels',
          type: 'choice',
          label: 'Kebutuhan hasil akhir',
          maxSelections: 3,
          minSelections: 1,
          required: true,
          selectionMode: 'multiple',
          description:
            'Pilih 1 sampai 3 format tayang. Opsi baliho luar ruang sudah dihapus desainer.',
          options: [
            { id: 'print_poster', label: 'Poster cetak A3' },
            { id: 'social_media', label: 'Format media sosial' },
            {
              id: 'editable_source',
              description: 'Termasuk file layer rapi untuk penyesuaian teks di kemudian hari.',
              label: 'File sumber siap edit',
              linkedAddOnId: 'addon_editable_source',
            },
          ],
        },
        {
          id: 'poster_count',
          type: 'number',
          description: 'Isi bilangan bulat antara 1 sampai 10 varian ukuran atau layout.',
          integerOnly: true,
          label: 'Jumlah varian poster',
          max: 10,
          min: 1,
          required: true,
          unitLabel: 'poster',
        },
        {
          id: 'event_date',
          type: 'date',
          description: 'Opsional, rentang jadwal acara antara 10 Jan 2027 sampai 30 Jun 2027.',
          label: 'Tanggal acara',
          maxDate: '2027-06-30',
          minDate: '2027-01-10',
          required: false,
        },
        {
          id: 'style_refs',
          type: 'files',
          allowedLabel: 'PNG, JPG, WebP, PDF',
          description: 'Unggah 1 sampai 2 contoh gaya ilustrasi, palet, atau moodboard.',
          label: 'Referensi gaya visual',
          maxFiles: 2,
          maxSizeLabel: 'maks. 10 MB/file',
          required: true,
        },
      ],
    },
  }

  const SAMPLE_EXTRA_FILES = [
    { name: 'referensi-tipografi.png', meta: 'PNG · 1,1 MB' },
    { name: 'catatan-cetak.pdf', meta: 'PDF · 2,4 MB' },
    { name: 'contoh-warna.webp', meta: 'WebP · 540 KB' },
  ]

  const createFilledDraft = () => ({
    budget: '750.000',
    preferredDeadline: '2027-02-01',
    answers: {
      channels: ['print_poster', 'editable_source'],
      event_date: '2027-02-12',
      poster_count: '2',
      print_size: '',
      project_title: 'Konser Akustik Ruang Terbuka',
      usage_license: 'commercial',
      mood_notes:
        'Nuansa malam hangat dengan tinta manual, hijau hutan, krem kertas, dan aksen koral.',
    },
    attachments: [
      {
        id: 'att-1',
        name: 'moodboard-konser.pdf',
        expired: false,
        fieldId: 'style_refs',
        meta: 'PDF · 4,2 MB',
        uploadCompletedAfterPutExpiry: true,
        uploading: false,
      },
      {
        id: 'att-2',
        name: 'sketsa-awal.png',
        expired: false,
        fieldId: 'style_refs',
        meta: 'PNG · 1,8 MB',
        uploadCompletedAfterPutExpiry: false,
        uploading: false,
      },
      {
        id: 'att-3',
        name: 'denah-panggung.webp',
        expired: false,
        fieldId: 'venue_layout',
        meta: 'WebP · 820 KB',
        uploadCompletedAfterPutExpiry: false,
        uploading: false,
      },
      {
        id: 'att-4',
        name: 'palet-warna.jpg',
        expired: false,
        fieldId: null,
        meta: 'JPG · 640 KB',
        uploadCompletedAfterPutExpiry: false,
        uploading: false,
      },
    ],
    description:
      'Ilustrasi poster konser akustik malam di taman kota, nuansa hangat dengan judul huruf tangan dan aksen instrumen.',
    standaloneQty: {
      addon_print_layers: 0,
      addon_rush_handling: 1,
    },
  })

  const createEmptyDraft = () => ({
    attachments: [],
    budget: '',
    description: '',
    preferredDeadline: '',
    answers: {
      channels: [],
      event_date: '',
      mood_notes: '',
      poster_count: '',
      print_size: '',
      project_title: '',
      usage_license: '',
    },
    standaloneQty: {
      addon_print_layers: 0,
      addon_rush_handling: 0,
    },
  })

  const state = {
    activePreset: 'compose',
    authReturnNote: '',
    authTab: 'login', // 'login' | 'verify' | 'expired_session'
    draft: createFilledDraft(),
    fileError: null, // { scope, title, detail }
    intakeOpen: true,
    keyLabel: 'Kunci pengiriman #1 (siap)',
    lostResponse: false,
    lostResponseConflict: null, // null | 'body_conflict' | 'other_account'
    ownerSelfSubmitAttempted: false,
    pendingMode: false,
    receipt: null,
    reconfirmedChange: false,
    sampleCounter: 0,
    serviceChanged: false,
    session: 'anonymous', // 'anonymous' | 'verified_client' | 'owner_preview'
    validationErrors: {},
    view: 'brief', // 'brief' | 'auth_handoff' | 'receipt'
  }

  let inspectorTriggerEl = null
  let toastTimer = null

  const getActiveService = () =>
    state.serviceChanged ? SERVICE_REVISIONS.rev3 : SERVICE_REVISIONS.rev2

  const getValidFileFieldIds = () =>
    new Set(
      getActiveService()
        .fields.filter(f => f.type === 'files')
        .map(f => f.id),
    )

  const getActiveAttachments = () => {
    const validIds = getValidFileFieldIds()
    return state.draft.attachments.filter(att => att.fieldId === null || validIds.has(att.fieldId))
  }

  const getDroppedAttachments = () => {
    const validIds = getValidFileFieldIds()
    return state.draft.attachments.filter(att => att.fieldId !== null && !validIds.has(att.fieldId))
  }

  const getExpiredAttachments = () => getActiveAttachments().filter(att => att.expired)

  const getSelectedChoiceIds = fieldId => {
    const raw = state.draft.answers[fieldId]
    if (Array.isArray(raw)) return raw
    return raw ? [raw] : []
  }

  const resolveUnitAmount = (basePrice, rule) =>
    rule.kind === 'percentage' ? calcPercentageUnit(basePrice, rule.basisPoints) : rule.amount

  const deriveLinkedAddOns = service => {
    const derived = []
    const seen = new Set()
    for (const field of service.fields.filter(f => f.type === 'choice')) {
      const selectedIds = getSelectedChoiceIds(field.id)
      const matched = field.options.filter(
        opt => opt.linkedAddOnId && selectedIds.includes(opt.id) && !seen.has(opt.linkedAddOnId),
      )
      for (const opt of matched) {
        const addOn = service.linkedAddOns[opt.linkedAddOnId]
        if (!addOn) continue
        seen.add(opt.linkedAddOnId)
        const unitAmount = resolveUnitAmount(service.basePrice, addOn)
        derived.push({
          id: addOn.id,
          label: addOn.label,
          lineAmount: unitAmount,
          priceRuleNote: addOn.priceRuleNote || '',
          selectionSource: 'linked_choice',
          sourceQuestion: addOn.sourceQuestion,
          turnaroundDays: addOn.turnaroundDays,
          unitAmount,
        })
      }
    }
    return derived
  }

  const computeStandaloneLines = service => {
    const lines = []
    for (const addOn of service.standaloneAddOns) {
      const qty = state.draft.standaloneQty[addOn.id] || 0
      if (qty <= 0) continue
      const unitAmount = resolveUnitAmount(service.basePrice, addOn)
      lines.push({
        id: addOn.id,
        label: addOn.label,
        lineAmount: unitAmount * qty,
        qty,
        selectionSource: 'standalone',
        turnaroundDays: addOn.turnaroundEnabled ? addOn.turnaroundDaysPerUnit * qty : 0,
        turnaroundEnabled: addOn.turnaroundEnabled,
        unitAmount,
      })
    }
    return lines
  }

  const computeEstimate = () => {
    const service = getActiveService()
    const derivedLinked = deriveLinkedAddOns(service)
    const standaloneLines = computeStandaloneLines(service)
    const addOnsSubtotal =
      derivedLinked.reduce((sum, item) => sum + item.lineAmount, 0) +
      standaloneLines.reduce((sum, item) => sum + item.lineAmount, 0)
    const additionalDays =
      derivedLinked.reduce((sum, item) => sum + item.turnaroundDays, 0) +
      standaloneLines.reduce((sum, item) => sum + item.turnaroundDays, 0)

    return {
      additionalDays,
      addOnsSubtotal,
      basePrice: service.basePrice,
      baseTurnaroundDays: service.baseTurnaroundDays,
      derivedLinked,
      standaloneLines,
      totalAmount: service.basePrice + addOnsSubtotal,
      totalTurnaroundDays: service.baseTurnaroundDays + additionalDays,
    }
  }

  const announce = (id, msg) => {
    const el = document.getElementById(id)
    if (!el) return
    el.textContent = ''
    window.setTimeout(() => {
      el.textContent = msg
    }, 20)
  }

  const announceStatus = msg => announce('live-status', msg)
  const announceAlert = msg => announce('live-alert', msg)

  const showToast = (message, sticky = false) => {
    const region = document.getElementById('toast-region')
    if (!region) return
    if (toastTimer) {
      window.clearTimeout(toastTimer)
      toastTimer = null
    }
    region.innerHTML = `
      <div class="toast" role="status">
        <span>${escapeHtml(message)}</span>
        <button type="button" class="toast-close" data-dismiss-toast aria-label="Tutup notifikasi">Tutup</button>
      </div>
    `
    if (!sticky) {
      toastTimer = window.setTimeout(() => {
        region.innerHTML = ''
      }, 4500)
    }
  }

  const resetTransientFlags = () => {
    state.authReturnNote = ''
    state.fileError = null
    state.intakeOpen = true
    state.lostResponse = false
    state.lostResponseConflict = null
    state.ownerSelfSubmitAttempted = false
    state.pendingMode = false
    state.reconfirmedChange = false
    state.receipt = null
    state.serviceChanged = false
    state.validationErrors = {}
    state.view = 'brief'
  }

  const applyPreset = presetId => {
    state.activePreset = presetId
    resetTransientFlags()

    if (presetId === 'compose') {
      state.session = 'anonymous'
      state.draft = createFilledDraft()
      state.keyLabel = 'Kunci pengiriman #1 (siap)'
    } else if (presetId === 'empty') {
      state.session = 'anonymous'
      state.draft = createEmptyDraft()
      state.keyLabel = 'Draft kosong (belum dikirim)'
    } else if (presetId === 'pending') {
      state.session = 'verified_client'
      state.draft = createFilledDraft()
      state.draft.attachments[1].uploading = true
      state.pendingMode = true
      state.keyLabel = 'Kunci pengiriman #1 (sedang dikirim)'
    } else if (presetId === 'file_limits_error') {
      state.session = 'verified_client'
      state.draft = createFilledDraft()
      state.draft.answers.project_title = ''
      state.draft.answers.poster_count = '2.5'
      state.draft.attachments.push({
        id: 'att-5',
        name: 'referensi-tipografi.png',
        expired: false,
        fieldId: null,
        meta: 'PNG · 1,1 MB',
        uploadCompletedAfterPutExpiry: false,
        uploading: false,
      })
      state.fileError = {
        scope: 'general',
        title: 'File ke-6 atau format tidak didukung tidak bisa ditambahkan',
        detail:
          'Lampiran dibatasi maksimal 5 file gabungan (PNG, JPG, WebP, PDF, maks. 10 MB/file). File baru ditolak tanpa menghapus file lain yang sudah valid.',
      }
      state.validationErrors = {
        poster_count: 'Isi bilangan bulat antara 1 sampai 10.',
        project_title: 'Isi judul proyek minimal 3 karakter.',
      }
      state.keyLabel = 'Ditolak (0 klaim hangus)'
    } else if (presetId === 'owner_preview') {
      state.session = 'owner_preview'
      state.draft = createFilledDraft()
      state.keyLabel = 'Pratinjau pemilik (non-submit)'
    } else if (presetId === 'auth_handoff') {
      state.session = 'anonymous'
      state.draft = createFilledDraft()
      state.view = 'auth_handoff'
      state.authTab = 'login'
      state.keyLabel = 'Menunggu login (#93)'
    } else if (presetId === 'expired_claim') {
      state.session = 'verified_client'
      state.draft = createFilledDraft()
      state.draft.attachments[1].expired = true
      state.authReturnNote =
        'Kamu kembali dari login. Jawaban brief tetap tersimpan dan belum dikirim otomatis.'
      state.keyLabel = 'Kunci baru diperlukan setelah unggah ulang'
    } else if (presetId === 'service_changed') {
      state.session = 'verified_client'
      state.draft = createFilledDraft()
      state.serviceChanged = true
      state.keyLabel = 'Menunggu konfirmasi ulang + kunci baru'
    } else if (presetId === 'intake_closed') {
      state.session = 'verified_client'
      state.draft = createFilledDraft()
      state.intakeOpen = false
      state.keyLabel = 'Diblokir (layanan sedang tutup)'
    } else if (presetId === 'lost_response') {
      state.session = 'verified_client'
      state.draft = createFilledDraft()
      state.lostResponse = true
      state.keyLabel = 'Kunci #1 dipertahankan untuk kirim ulang sama persis'
    } else if (presetId === 'receipt') {
      state.session = 'verified_client'
      state.draft = createFilledDraft()
      state.view = 'receipt'
      state.receipt = {
        briefVersion: 1,
        commissionCode: 'KM-2027-0143',
        commissionUrl: '/commissions/22000000-0000-4000-8000-000000000143',
        recoveredViaRetry: false,
      }
      state.keyLabel = 'Terkomit (1 receipt stabil)'
    }

    announceStatus('Skenario prototipe diperbarui.')
  }

  const renderHeaderRight = () => {
    const el = document.getElementById('header-right')
    const ctx = document.getElementById('header-context-label')
    if (ctx) {
      if (state.view === 'auth_handoff') ctx.textContent = 'Login sebelum kirim'
      else if (state.view === 'receipt') ctx.textContent = 'Brief terkirim'
      else if (state.session === 'owner_preview') ctx.textContent = 'Pratinjau layanan'
      else ctx.textContent = 'Tulis brief'
    }
    if (!el) return
    if (state.session === 'owner_preview') {
      el.innerHTML = `<span class="tag tag--neutral">Pratinjau pemilik</span>`
    } else if (state.session === 'verified_client') {
      el.innerHTML = `<span class="header-account"><span class="hide-narrow">Raka Wijaya · Terverifikasi</span><span class="show-narrow">Raka Wijaya</span></span>`
    } else {
      el.innerHTML = `
        <span class="header-account hide-narrow">Draft lokal</span>
        <button type="button" class="header-account-btn" data-open-auth="login">Login</button>
      `
    }
  }

  const renderErrorSummaryBanner = () => {
    const keys = Object.keys(state.validationErrors)
    if (keys.length === 0 && !state.fileError) return ''
    const items = keys
      .map(key => {
        const targetId =
          key === 'description'
            ? 'core-description'
            : key === 'reconfirm'
              ? 'reconfirm-checkbox'
              : `field-${key}`
        return `
          <li>
            <button type="button" class="error-jump-btn" data-jump-target="${targetId}">
              ${escapeHtml(state.validationErrors[key])}
            </button>
          </li>
        `
      })
      .join('')
    const fileItem = state.fileError
      ? `
        <li>
          <button type="button" class="error-jump-btn" data-jump-target="general-file-error">
            ${escapeHtml(state.fileError.title)}. ${escapeHtml(state.fileError.detail)}
          </button>
        </li>
      `
      : ''
    return `
      <section class="banner banner--danger" id="error-summary" role="alert" tabindex="-1" aria-labelledby="error-summary-title">
        <div class="banner-head">
          <h2 class="banner-title" id="error-summary-title">Lengkapi bagian ini sebelum mengirim brief</h2>
          <span class="tag tag--danger">Belum terkirim</span>
        </div>
        <p class="banner-body">
          Pengiriman atau unggahan ditolak sebelum diproses. File yang sudah valid tetap aman dan tidak hangus.
        </p>
        <ul class="error-jump-list">${items}${fileItem}</ul>
      </section>
    `
  }

  const renderOwnerPreviewBanner = () => `
    <section class="banner banner--info" aria-label="Mode pratinjau pemilik layanan">
      <div class="banner-head">
        <h2 class="banner-title">Pratinjau pemilik layanan (tidak bisa dikirim)</h2>
        <span class="tag tag--neutral">Nadia Pratama</span>
      </div>
      <p class="banner-body">
        Kamu melihat halaman brief ini persis seperti yang dilihat klien. Akun pemilik layanan tidak bisa mengirim brief ke workspace sendiri, dan mode pratinjau tidak membuat request atau menahan file.
      </p>
      ${
        state.ownerSelfSubmitAttempted
          ? '<p class="field-error" role="alert">Pengiriman langsung ke layanan milik sendiri ditolak. Tidak ada brief, entri inbox, atau klaim file yang dibuat.</p>'
          : ''
      }
      <div class="banner-actions">
        <button type="button" class="btn btn-secondary btn-sm" data-noop-link="Kembali ke pengelolaan layanan Nadia (simulasi).">
          ← Kembali ke pengaturan layanan
        </button>
      </div>
    </section>
  `

  const renderIntakeClosedBanner = () => `
    <section class="banner banner--warning" role="alert" aria-label="Layanan sedang tidak menerima brief">
      <div class="banner-head">
        <h2 class="banner-title">Layanan ini sedang tidak menerima brief baru</h2>
        <span class="tag tag--warning">Intake tutup</span>
      </div>
      <p class="banner-body">
        Nadia sedang menutup penerimaan brief untuk sementara. Draft jawaban kamu tetap tersimpan aman di perangkat ini, namun brief tidak bisa dikirim atau dikonfirmasi ulang sampai layanan dibuka lagi.
      </p>
    </section>
  `

  const renderLostResponseBanner = () => {
    let conflictHtml = ''
    if (state.lostResponseConflict === 'body_conflict') {
      conflictHtml = `
        <div class="file-error-alert" role="alert">
          <strong>Isi brief berubah dari pengiriman sebelumnya</strong>
          <span>Kirim ulang dengan kunci sama hanya berlaku untuk isi brief yang persis sama. Mulai pengiriman baru jika kamu mengubah jawaban.</span>
        </div>
      `
    } else if (state.lostResponseConflict === 'other_account') {
      conflictHtml = `
        <div class="file-error-alert" role="alert">
          <strong>Akses tanda terima ditolak</strong>
          <span>Akun yang berbeda tidak bisa memulihkan tanda terima milik akun lain. Login dengan akun pengirim awal untuk mencoba lagi.</span>
        </div>
      `
    }

    return `
      <section class="banner banner--warning" id="lost-response-panel" role="alert" tabindex="-1" aria-label="Pemulihan respons pengiriman terputus">
        <div class="banner-head">
          <h2 class="banner-title">Koneksi terputus sebelum konfirmasi diterima</h2>
          <span class="tag tag--warning">Status belum pasti</span>
        </div>
        <p class="banner-body">
          Brief kamu mungkin sudah tercatat di server Nadia. Berbeda dari penolakan form, kamu bisa mengirim ulang paket yang persis sama agar tanda terima asli muncul tanpa membuat brief ganda, meski layanan baru saja tutup sesudah terkirim.
        </p>
        ${conflictHtml}
        <div class="banner-actions">
          <button type="button" class="btn btn-primary btn-sm" data-retry-same-key>
            Coba kirim ulang (isi sama)
          </button>
          <button type="button" class="btn btn-secondary btn-sm" data-open-auth="expired_session">
            Login ulang dengan akun sama
          </button>
        </div>
      </section>
    `
  }

  const renderExpiredClaimBanner = affected => `
    <section class="banner banner--danger" id="expired-claim-panel" role="alert" tabindex="-1" aria-label="Pemulihan lampiran kedaluwarsa">
      <div class="banner-head">
        <h2 class="banner-title">1 dari 2 file referensi perlu diunggah ulang</h2>
        <span class="tag tag--danger">Batas simpan 30 menit lewat</span>
      </div>
      <p class="banner-body">
        Waktu simpan privat untuk <strong>${escapeHtml(affected.name)}</strong> sudah habis. Jawaban brief dan file lain yang sudah selesai diunggah tetap aman tanpa perlu unggah ulang.
      </p>
      <div class="diff-grid">
        <div class="diff-box">
          <span class="diff-box-title">Perlu unggah ulang (1 file)</span>
          <p><strong>${escapeHtml(affected.name)}</strong> · Batas simpan 30 menit sudah lewat.</p>
        </div>
        <div class="diff-box">
          <span class="diff-box-title">Tetap valid dan siap dikirim</span>
          <p><strong>moodboard-konser.pdf</strong> · Upload selesai, tetap valid meski tautan unggah awal sudah lewat.</p>
        </div>
      </div>
      <div class="banner-actions">
        <button type="button" class="btn btn-primary btn-sm" data-reupload-file="${affected.id}">
          Unggah ulang ${escapeHtml(affected.name)}
        </button>
        <button type="button" class="btn btn-danger-outline btn-sm" data-jump-target="file-item-${affected.id}">
          Lihat file terdampak
        </button>
      </div>
    </section>
  `

  const renderServiceChangedBanner = () => {
    const droppedFiles = getDroppedAttachments()
    const missingNewField = !state.draft.answers.print_size.trim()
    const droppedText =
      droppedFiles.length > 0
        ? `${escapeHtml(droppedFiles[0].name)} (pertanyaan denah dihapus, tidak perlu unggah ulang).`
        : 'Tidak ada file tambahan yang dilepas.'

    return `
      <section class="banner banner--warning" id="service-changed-panel" role="alert" tabindex="-1" aria-label="Perubahan layanan dari desainer">
        <div class="banner-head">
          <h2 class="banner-title">Nadia memperbarui detail layanan ini</h2>
          <span class="tag tag--warning">Perlu konfirmasi ulang</span>
        </div>
        <p class="banner-body">
          Beresin tidak mengubah brief kamu diam-diam. Jawaban dan file yang cocok tetap dipertahankan. Periksa perbedaannya, lengkapi pertanyaan wajib baru, lalu centang konfirmasi sebelum mengirim ulang.
        </p>
        <div class="diff-grid">
          <div class="diff-box">
            <span class="diff-box-title">Perubahan harga dan pertanyaan</span>
            <ul class="diff-list">
              <li>Harga dasar: <span class="tabular-nums">Rp500.000</span> menjadi <strong class="tabular-nums">Rp600.000</strong></li>
              <li>Estimasi dasar: <span class="tabular-nums">5</span> menjadi <strong class="tabular-nums">6 hari kerja</strong></li>
              <li>Pertanyaan wajib baru: <strong>Ukuran cetak utama</strong></li>
              <li>Dihapus: opsi Baliho luar ruang dan pertanyaan Denah panggung</li>
            </ul>
          </div>
          <div class="diff-box">
            <span class="diff-box-title">Status draft kamu</span>
            <ul class="diff-list">
              <li><strong>Dipertahankan:</strong> Ringkasan, lisensi komersial, 5 jawaban cocok, dan <span class="tabular-nums">${getActiveAttachments().length}</span> file privat valid.</li>
              <li><strong>Dilepas otomatis:</strong> ${droppedText}</li>
            </ul>
          </div>
        </div>
        ${
          missingNewField
            ? `
          <div class="banner-actions">
            <button type="button" class="btn btn-secondary btn-sm" data-jump-target="field-print_size">
              Lompat ke pertanyaan wajib baru
            </button>
          </div>
        `
            : ''
        }
      </section>
    `
  }

  const renderTopBanners = () => {
    const parts = []

    if (state.session === 'owner_preview') {
      parts.push(renderOwnerPreviewBanner())
    }
    if (state.authReturnNote) {
      parts.push(`
        <section class="banner banner--success" aria-label="Status kembali dari login">
          <div class="banner-head">
            <h2 class="banner-title">Draft brief kamu kembali utuh</h2>
            <span class="tag tag--accent">Belum dikirim otomatis</span>
          </div>
          <p class="banner-body">${escapeHtml(state.authReturnNote)}</p>
        </section>
      `)
    }
    if (!state.intakeOpen) {
      parts.push(renderIntakeClosedBanner())
    }
    if (state.lostResponse) {
      parts.push(renderLostResponseBanner())
    }
    const expired = getExpiredAttachments()
    if (expired.length > 0) {
      parts.push(renderExpiredClaimBanner(expired[0]))
    }
    if (state.serviceChanged) {
      parts.push(renderServiceChangedBanner())
    }
    parts.push(renderErrorSummaryBanner())
    return parts.filter(Boolean).join('')
  }

  const renderFileItem = att => {
    let statusClass = 'file-status'
    let statusText = 'Upload selesai · File tersimpan privat'
    let subNote = ''

    if (att.uploading) {
      statusClass = 'file-status file-status--uploading'
      statusText = 'Sedang mengunggah file privat...'
    } else if (att.expired) {
      statusClass = 'file-status file-status--expired'
      statusText = 'Waktu simpan 30 menit habis · Perlu unggah ulang file ini saja'
    } else if (att.uploadCompletedAfterPutExpiry) {
      statusText = 'Upload selesai · File tersimpan privat dan siap dikirim'
      subNote =
        'Tautan unggah awal sudah lewat, tetapi unggahan sudah selesai sehingga file tetap valid dalam batas 30 menit.'
    }

    const iconHtml = att.uploading
      ? '<span class="spinner spinner--accent" aria-hidden="true"></span>'
      : `
        <svg class="file-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          ${
            att.expired
              ? '<circle cx="12" cy="12" r="9"/><path d="M12 8v4"/><path d="M12 16h.01"/>'
              : '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="m9 15 2 2 4-4"/>'
          }
        </svg>
      `

    const itemMod = att.expired ? 'file-item--expired' : att.uploading ? 'file-item--uploading' : ''

    return `
      <div class="file-item ${itemMod}" id="file-item-${att.id}">
        <div class="file-item-main">
          ${iconHtml}
          <div class="file-meta-col">
            <span class="file-name">${escapeHtml(att.name)} <span class="file-rules">(${escapeHtml(att.meta)})</span></span>
            <span class="${statusClass}">${escapeHtml(statusText)}</span>
            ${subNote ? `<span class="file-note-put">${escapeHtml(subNote)}</span>` : ''}
          </div>
        </div>
        <div class="file-actions">
          ${
            att.expired
              ? `<button type="button" class="btn btn-primary btn-sm" data-reupload-file="${att.id}">Unggah ulang</button>`
              : ''
          }
          ${
            att.uploading || state.session === 'owner_preview'
              ? ''
              : `<button type="button" class="btn btn-secondary btn-sm" data-remove-file="${att.id}" aria-label="Hapus ${escapeHtml(att.name)}">Hapus</button>`
          }
        </div>
      </div>
    `
  }

  const renderFieldTag = field => {
    if (field.isNewRequired) return '<span class="field-tag field-tag--new">Wajib baru</span>'
    const cls = field.required ? 'field-tag field-tag--required' : 'field-tag'
    return `<span class="${cls}">${field.required ? 'Wajib' : 'Opsional'}</span>`
  }

  const renderTextField = (field, err, helpId, errId) => {
    const val = state.draft.answers[field.id] || ''
    const describedBy = `${helpId}${err ? ` ${errId}` : ''}`
    const invalidAttr = err ? 'aria-invalid="true"' : ''
    const disabledAttr = state.pendingMode ? 'disabled' : ''
    const highlightClass = err
      ? 'field--highlight-error'
      : field.isNewRequired
        ? 'field--highlight-new'
        : ''

    const control =
      field.textStyle === 'long_text'
        ? `<textarea id="field-${field.id}" name="${field.id}" class="textarea" placeholder="${escapeHtml(field.placeholder || '')}" data-answer-text="${field.id}" aria-describedby="${describedBy}" ${invalidAttr} ${disabledAttr}>${escapeHtml(val)}</textarea>`
        : `<input id="field-${field.id}" name="${field.id}" type="text" class="input" value="${escapeHtml(val)}" placeholder="${escapeHtml(field.placeholder || '')}" data-answer-text="${field.id}" aria-describedby="${describedBy}" ${invalidAttr} ${disabledAttr} />`

    return `
      <div class="field ${highlightClass}">
        <div class="field-label-row">
          <label class="field-label" for="field-${field.id}">${escapeHtml(field.label)}</label>
          ${renderFieldTag(field)}
        </div>
        <p class="field-help" id="${helpId}">${escapeHtml(field.description)}</p>
        ${control}
        ${err ? `<p class="field-error" id="${errId}">${escapeHtml(err)}</p>` : ''}
      </div>
    `
  }

  const renderNumberField = (field, err, helpId, errId) => {
    const val = state.draft.answers[field.id] || ''
    return `
      <div class="field ${err ? 'field--highlight-error' : ''}">
        <div class="field-label-row">
          <label class="field-label" for="field-${field.id}">${escapeHtml(field.label)}</label>
          ${renderFieldTag(field)}
        </div>
        <p class="field-help" id="${helpId}">${escapeHtml(field.description)}</p>
        <div class="input-prefix-wrap">
          <input
            id="field-${field.id}"
            name="${field.id}"
            type="number"
            inputmode="numeric"
            min="${field.min}"
            max="${field.max}"
            step="${field.integerOnly ? '1' : 'any'}"
            class="input tabular-nums"
            placeholder="Contoh: 2"
            value="${escapeHtml(val)}"
            data-answer-text="${field.id}"
            aria-describedby="${helpId}${err ? ` ${errId}` : ''}"
            ${err ? 'aria-invalid="true"' : ''}
            ${state.pendingMode ? 'disabled' : ''}
          />
          <span class="input-affix">${escapeHtml(field.unitLabel || '')}</span>
        </div>
        ${err ? `<p class="field-error" id="${errId}">${escapeHtml(err)}</p>` : ''}
      </div>
    `
  }

  const renderDateField = (field, err, helpId, errId) => {
    const val = state.draft.answers[field.id] || ''
    return `
      <div class="field ${err ? 'field--highlight-error' : ''}">
        <div class="field-label-row">
          <label class="field-label" for="field-${field.id}">${escapeHtml(field.label)}</label>
          ${renderFieldTag(field)}
        </div>
        <p class="field-help" id="${helpId}">${escapeHtml(field.description)}</p>
        <input
          id="field-${field.id}"
          name="${field.id}"
          type="date"
          class="input tabular-nums"
          min="${field.minDate}"
          max="${field.maxDate}"
          value="${escapeHtml(val)}"
          data-answer-text="${field.id}"
          aria-describedby="${helpId}${err ? ` ${errId}` : ''}"
          ${err ? 'aria-invalid="true"' : ''}
          ${state.pendingMode ? 'disabled' : ''}
        />
        ${err ? `<p class="field-error" id="${errId}">${escapeHtml(err)}</p>` : ''}
      </div>
    `
  }

  const renderChoiceOption = (field, opt, selectedSet, service) => {
    const inputType = field.selectionMode === 'single' ? 'radio' : 'checkbox'
    const isSelected = selectedSet.has(opt.id)
    const linked = opt.linkedAddOnId ? service.linkedAddOns[opt.linkedAddOnId] : null
    let priceHtml = ''
    if (linked) {
      const unit = resolveUnitAmount(service.basePrice, linked)
      const mainText = unit === 0 ? 'Termasuk' : `+${formatRupiah(unit)}`
      const subParts = ['Masuk estimasi · 1×']
      if (linked.turnaroundDays > 0) subParts.push(`+${linked.turnaroundDays} hari kerja`)
      priceHtml = `
        <span class="choice-price">
          <span class="choice-price-main tabular-nums">${escapeHtml(mainText)}</span>
          <span class="choice-price-sub">${escapeHtml(subParts.join(' · '))}</span>
        </span>
      `
    }

    return `
      <label class="choice-row" data-selected="${isSelected}">
        <span class="choice-row-lead">
          <input
            type="${inputType}"
            name="choice-${field.id}"
            value="${opt.id}"
            data-answer-choice="${field.id}"
            data-choice-mode="${field.selectionMode}"
            ${isSelected ? 'checked' : ''}
            ${state.pendingMode ? 'disabled' : ''}
          />
          <span class="choice-copy">
            <span class="choice-title">${escapeHtml(opt.label)}</span>
            ${opt.description ? `<span class="choice-desc">${escapeHtml(opt.description)}</span>` : ''}
          </span>
        </span>
        ${priceHtml}
      </label>
    `
  }

  const renderChoiceField = (field, err) => {
    const service = getActiveService()
    const selectedSet = new Set(getSelectedChoiceIds(field.id))
    const optionsHtml = field.options
      .map(opt => renderChoiceOption(field, opt, selectedSet, service))
      .join('')

    return `
      <fieldset class="choice-fieldset ${err ? 'field--highlight-error' : ''}" id="field-${field.id}">
        <legend class="choice-legend">
          <span class="field-label-row">
            <span class="field-label">${escapeHtml(field.label)}</span>
            ${renderFieldTag(field)}
          </span>
        </legend>
        <p class="field-help">${escapeHtml(field.description)}</p>
        <div class="choice-list">${optionsHtml}</div>
        ${err ? `<p class="field-error">${escapeHtml(err)}</p>` : ''}
      </fieldset>
    `
  }

  const renderFilesField = (field, err) => {
    const fieldFiles = getActiveAttachments().filter(att => att.fieldId === field.id)
    const showFieldFileErr = state.fileError && state.fileError.scope === field.id
    return `
      <div class="field ${err ? 'field--highlight-error' : ''}" id="field-${field.id}">
        <div class="field-label-row">
          <span class="field-label">${escapeHtml(field.label)}</span>
          <span class="field-tag ${field.required ? 'field-tag--required' : ''}">
            ${field.required ? 'Wajib' : 'Opsional'} · <span class="tabular-nums">${fieldFiles.length}/${field.maxFiles}</span> file
          </span>
        </div>
        <p class="field-help">${escapeHtml(field.description)}</p>
        <div class="file-box">
          <div class="file-box-head">
            <span class="file-rules">Format: ${escapeHtml(field.allowedLabel)} · ${escapeHtml(field.maxSizeLabel)}</span>
            <button
              type="button"
              class="btn btn-secondary btn-sm"
              data-add-file="${field.id}"
              ${state.pendingMode || state.session === 'owner_preview' ? 'disabled' : ''}
            >
              + Tambah file
            </button>
          </div>
          ${
            showFieldFileErr
              ? `<div class="file-error-alert" role="alert"><strong>${escapeHtml(state.fileError.title)}</strong><span>${escapeHtml(state.fileError.detail)}</span></div>`
              : ''
          }
          ${
            fieldFiles.length > 0
              ? `<div class="file-list">${fieldFiles.map(renderFileItem).join('')}</div>`
              : '<p class="file-rules">Belum ada file di pertanyaan ini. Lampiran umum tidak otomatis mengisi kolom ini.</p>'
          }
        </div>
        ${err ? `<p class="field-error">${escapeHtml(err)}</p>` : ''}
      </div>
    `
  }

  const renderField = field => {
    const err = state.validationErrors[field.id]
    const errId = `err-${field.id}`
    const helpId = `help-${field.id}`
    if (field.type === 'text') return renderTextField(field, err, helpId, errId)
    if (field.type === 'number') return renderNumberField(field, err, helpId, errId)
    if (field.type === 'date') return renderDateField(field, err, helpId, errId)
    if (field.type === 'choice') return renderChoiceField(field, err)
    if (field.type === 'files') return renderFilesField(field, err)
    return ''
  }

  const renderCoreFields = () => {
    const descErr = state.validationErrors.description
    const disabledAttr = state.pendingMode ? 'disabled' : ''
    return `
      <div class="field ${descErr ? 'field--highlight-error' : ''}">
        <div class="field-label-row">
          <label class="field-label" for="core-description">Ceritakan karya yang kamu butuhkan</label>
          <span class="field-tag field-tag--required">Wajib</span>
        </div>
        <p class="field-help" id="help-core-desc">Jelaskan tujuan karya, konteks acara, dan detail penting agar desainer bisa meninjau ruang lingkupnya.</p>
        <textarea
          id="core-description"
          name="description"
          class="textarea"
          placeholder="Contoh: Poster konser akustik malam di taman kota, ukuran A3 cetak, warna hangat."
          data-core-field="description"
          aria-describedby="help-core-desc${descErr ? ' err-core-desc' : ''}"
          ${descErr ? 'aria-invalid="true"' : ''}
          ${disabledAttr}
        >${escapeHtml(state.draft.description)}</textarea>
        ${descErr ? `<p class="field-error" id="err-core-desc">${escapeHtml(descErr)}</p>` : ''}
      </div>

      <div class="field-grid-2">
        <div class="field">
          <div class="field-label-row">
            <label class="field-label" for="core-deadline">Target tanggal selesai</label>
            <span class="field-tag">Opsional</span>
          </div>
          <p class="field-help" id="help-core-deadline">Patokan keinginanmu, bukan janji tanggal final.</p>
          <input
            id="core-deadline"
            name="preferredDeadline"
            type="date"
            class="input tabular-nums"
            value="${escapeHtml(state.draft.preferredDeadline)}"
            data-core-field="preferredDeadline"
            aria-describedby="help-core-deadline"
            ${disabledAttr}
          />
        </div>

        <div class="field">
          <div class="field-label-row">
            <label class="field-label" for="core-budget">Perkiraan anggaran</label>
            <span class="field-tag">Opsional</span>
          </div>
          <p class="field-help" id="help-core-budget">Dalam Rupiah, tidak mengubah hitungan harga layanan.</p>
          <div class="input-prefix-wrap">
            <span class="input-affix">Rp</span>
            <input
              id="core-budget"
              name="budget"
              type="text"
              inputmode="numeric"
              class="input tabular-nums"
              placeholder="Contoh: 750.000"
              value="${escapeHtml(state.draft.budget)}"
              data-core-field="budget"
              aria-describedby="help-core-budget"
              ${disabledAttr}
            />
          </div>
        </div>
      </div>
    `
  }

  const renderAddOnsBlock = estimate => {
    const service = getActiveService()
    const linkedHtml = estimate.derivedLinked
      .map(
        item => `
        <div class="addon-row addon-row--linked">
          <div class="addon-info">
            <div class="addon-name-row">
              <span class="addon-name">${escapeHtml(item.label)}</span>
              <span class="tag tag--accent">Dari form · ditagih sekali</span>
            </div>
            <span class="addon-meta">
              Aktif dari "${escapeHtml(item.sourceQuestion)}"${item.priceRuleNote ? ` (${escapeHtml(item.priceRuleNote)})` : ''}. Ubah langsung di pertanyaan terkait agar tidak ganda.
            </span>
          </div>
          <div class="addon-controls">
            <span class="choice-price-main tabular-nums">
              ${item.lineAmount === 0 ? 'Termasuk' : `+${formatRupiah(item.lineAmount)}`}
            </span>
          </div>
        </div>
      `,
      )
      .join('')

    const standaloneHtml = service.standaloneAddOns
      .map(addOn => {
        const qty = state.draft.standaloneQty[addOn.id] || 0
        const unitLabel = `+${formatRupiah(addOn.amount)}/unit`
        const dayLabel = addOn.turnaroundEnabled
          ? `+${addOn.turnaroundDaysPerUnit} hari kerja/unit`
          : '0 hari tambahan'
        return `
          <div class="addon-row">
            <div class="addon-info">
              <div class="addon-name-row">
                <span class="addon-name">${escapeHtml(addOn.label)}</span>
                <span class="tag tag--neutral">Add-on mandiri · maks. ${addOn.maxQuantity}</span>
              </div>
              <span class="addon-meta">${escapeHtml(addOn.description)}</span>
              <span class="addon-meta tabular-nums">${escapeHtml(unitLabel)} · ${escapeHtml(dayLabel)}</span>
            </div>
            <div class="addon-controls">
              <div class="stepper" role="group" aria-label="Jumlah ${escapeHtml(addOn.label)}">
                <button
                  type="button"
                  class="stepper-btn"
                  data-addon-step="${addOn.id}"
                  data-delta="-1"
                  aria-label="Kurangi ${escapeHtml(addOn.label)}"
                  ${qty <= 0 || state.pendingMode ? 'disabled' : ''}
                >
                  −
                </button>
                <span class="stepper-val tabular-nums" aria-live="polite">${qty}</span>
                <button
                  type="button"
                  class="stepper-btn"
                  data-addon-step="${addOn.id}"
                  data-delta="1"
                  aria-label="Tambah ${escapeHtml(addOn.label)}"
                  ${qty >= addOn.maxQuantity || state.pendingMode ? 'disabled' : ''}
                >
                  +
                </button>
              </div>
            </div>
          </div>
        `
      })
      .join('')

    return `<div class="addon-list">${linkedHtml}${standaloneHtml}</div>`
  }

  const renderGeneralFilesBlock = () => {
    const generalFiles = getActiveAttachments().filter(att => att.fieldId === null)
    const totalFiles = getActiveAttachments().length
    const pct = Math.min(100, Math.round((totalFiles / MAX_FILES_TOTAL) * 100))
    const showGenErr = state.fileError && state.fileError.scope === 'general'

    return `
      <div class="quota-bar-wrap">
        <div class="quota-bar-top">
          <span>Total lampiran brief (kontekstual dan umum)</span>
          <strong class="tabular-nums">${totalFiles} / ${MAX_FILES_TOTAL} file</strong>
        </div>
        <div class="quota-track" aria-hidden="true">
          <div class="quota-fill" style="width: ${pct}%"></div>
        </div>
      </div>

      <div class="file-box">
        <div class="file-box-head">
          <div>
            <h3>Lampiran umum tambahan</h3>
            <p class="file-rules">PNG, JPG, WebP, atau PDF · maks. 10 MB per file · disimpan privat.</p>
          </div>
          <button
            type="button"
            class="btn btn-secondary btn-sm"
            data-add-file="general"
            ${state.pendingMode || state.session === 'owner_preview' ? 'disabled' : ''}
          >
            + Tambah lampiran umum
          </button>
        </div>
        ${
          showGenErr
            ? `<div class="file-error-alert" id="general-file-error" role="alert"><strong>${escapeHtml(state.fileError.title)}</strong><span>${escapeHtml(state.fileError.detail)}</span></div>`
            : ''
        }
        ${
          generalFiles.length > 0
            ? `<div class="file-list">${generalFiles.map(renderFileItem).join('')}</div>`
            : '<p class="file-rules">Belum ada lampiran umum. Opsional jika semua referensi sudah masuk di pertanyaan di atas.</p>'
        }
      </div>
    `
  }

  const getSubmitButtonSpec = () => {
    if (state.session === 'owner_preview') {
      return { disabled: true, label: 'Tidak bisa kirim (pratinjau pemilik)', pending: false }
    }
    if (!state.intakeOpen) {
      return { disabled: true, label: 'Layanan sedang tutup', pending: false }
    }
    if (state.pendingMode) {
      return { disabled: true, label: 'Sedang mengirim brief...', pending: true }
    }
    if (state.lostResponse) {
      return { disabled: false, label: 'Coba kirim ulang (isi sama)', pending: false }
    }
    if (state.serviceChanged) {
      return { disabled: false, label: 'Konfirmasi perubahan & kirim brief', pending: false }
    }
    if (state.session === 'anonymous') {
      return { disabled: false, label: 'Login & kirim brief', pending: false }
    }
    return { disabled: false, label: 'Kirim brief', pending: false }
  }

  const getSummaryHelperCopy = () => {
    if (state.session === 'owner_preview') {
      return 'Pemilik layanan hanya melihat pratinjau. Pengiriman tidak diaktifkan.'
    }
    if (!state.intakeOpen) {
      return 'Draft tetap aman. Pengiriman terbuka kembali setelah Nadia membuka layanan.'
    }
    if (state.session === 'anonymous') {
      return 'Login dulu untuk kirim brief. Draft dan file privat tetap tersimpan saat kamu kembali.'
    }
    return 'Brief dikirim setelah kamu menekan tombol ini. Tidak ada pengiriman otomatis.'
  }

  const renderSummaryCard = estimate => {
    const service = getActiveService()
    const totalFiles = getActiveAttachments().length
    const expiredCount = getExpiredAttachments().length
    const reconfirmErr = state.validationErrors.reconfirm
    const submitSpec = getSubmitButtonSpec()

    const linkedLines = estimate.derivedLinked
      .map(item => {
        const subText = item.priceRuleNote
          ? `${item.priceRuleNote} · Dari form · 1×`
          : 'Dari form · 1×'
        return `
        <div class="price-line">
          <span class="price-line-label">
            <span>${escapeHtml(item.label)}</span>
            <span class="price-line-sub">${escapeHtml(subText)}</span>
          </span>
          <span class="price-line-val tabular-nums">${item.lineAmount === 0 ? 'Rp0' : `+${formatRupiah(item.lineAmount)}`}</span>
        </div>
      `
      })
      .join('')

    const standaloneLines = estimate.standaloneLines
      .map(
        item => `
        <div class="price-line">
          <span class="price-line-label">
            <span>${escapeHtml(item.label)}</span>
            <span class="price-line-sub">Add-on mandiri · ×${item.qty}</span>
          </span>
          <span class="price-line-val tabular-nums">+${formatRupiah(item.lineAmount)}</span>
        </div>
      `,
      )
      .join('')

    const helperCopy = getSummaryHelperCopy()

    return `
      <aside class="summary-card" id="summary-panel" aria-label="Ringkasan layanan dan estimasi sementara">
        <div class="service-mini">
          <img src="./assets/service-poster-konser.svg" alt="" width="52" height="40" class="service-thumb" />
          <div class="service-mini-copy">
            <span class="service-mini-title">${escapeHtml(service.serviceTitle)}</span>
            <span class="service-mini-by">oleh ${escapeHtml(service.designerName)}</span>
          </div>
        </div>

        <div class="price-lines">
          <div class="price-line">
            <span class="price-line-label">Harga dasar layanan</span>
            <span class="price-line-val tabular-nums">${formatRupiah(estimate.basePrice)}</span>
          </div>
          ${linkedLines}
          ${standaloneLines}
        </div>

        <div>
          <div class="price-total-row">
            <span class="price-total-label">Estimasi sementara</span>
            <span class="price-total-val tabular-nums" id="summary-total-price">${formatRupiah(estimate.totalAmount)}</span>
          </div>
          <div class="price-turnaround">
            <span>Perkiraan pengerjaan</span>
            <strong class="tabular-nums" id="summary-total-days">${estimate.totalTurnaroundDays} hari kerja</strong>
          </div>
        </div>

        <p class="disclaimer-note">
          Estimasi sementara mengikuti aturan harga layanan saat ini. Bukan Quote final atau janji tanggal selesai.
        </p>

        <div class="status-pills-row">
          <div class="status-row-item">
            <span>Penyimpanan draft</span>
            <strong>${state.pendingMode ? 'Mengirim...' : 'Tersimpan otomatis'}</strong>
          </div>
          <div class="status-row-item">
            <span>Lampiran privat</span>
            <strong class="tabular-nums">
              ${totalFiles} / ${MAX_FILES_TOTAL} file${expiredCount > 0 ? ' · 1 kedaluwarsa' : ''}
            </strong>
          </div>
        </div>

        ${
          state.serviceChanged && state.intakeOpen
            ? `
          <label class="reconfirm-check" for="reconfirm-checkbox">
            <input id="reconfirm-checkbox" type="checkbox" data-reconfirm-toggle ${state.reconfirmedChange ? 'checked' : ''} />
            <span>Saya sudah membaca perubahan harga dan pertanyaan layanan terbaru.</span>
          </label>
          ${reconfirmErr ? `<p class="field-error">${escapeHtml(reconfirmErr)}</p>` : ''}
        `
            : ''
        }

        <button
          type="button"
          class="btn btn-primary btn-full"
          data-submit-brief
          ${submitSpec.disabled ? 'disabled' : ''}
        >
          ${submitSpec.pending ? '<span class="spinner" aria-hidden="true"></span>' : ''}
          <span>${escapeHtml(submitSpec.label)}</span>
        </button>

        <p class="file-rules">${escapeHtml(helperCopy)}</p>
      </aside>
    `
  }

  const renderBriefView = () => {
    const service = getActiveService()
    const estimate = computeEstimate()
    const totalFiles = getActiveAttachments().length
    const isEmpty =
      !state.draft.description.trim() &&
      !state.draft.answers.project_title.trim() &&
      totalFiles === 0

    return `
      <div class="wrap">
        <div class="page-head">
          <a href="#main-content" class="back-link" data-noop-link="Kembali ke halaman detail layanan Nadia (simulasi).">
            ← Kembali ke detail layanan
          </a>
          <h1 tabindex="-1" id="page-heading">Tulis brief · ${escapeHtml(service.serviceTitle)}</h1>
          <div class="page-meta-row">
            <span class="meta-item">Layanan oleh <strong>${escapeHtml(service.designerName)}</strong></span>
            <span class="meta-item">${isEmpty ? 'Draft baru belum diisi' : 'Draft tersimpan di perangkat ini'}</span>
            <span class="meta-item tabular-nums">${totalFiles} / ${MAX_FILES_TOTAL} lampiran privat</span>
          </div>
        </div>

        <div class="composer-grid">
          <div class="composer-column">
            ${renderTopBanners()}

            <section class="form-section" aria-labelledby="sec-core">
              <div>
                <h2 id="sec-core">Ringkasan kebutuhan</h2>
                <p class="section-desc">Ceritakan proyek kamu terlebih dulu sebelum menjawab pertanyaan khusus dari desainer.</p>
              </div>
              ${renderCoreFields()}
            </section>

            <section class="form-section" aria-labelledby="sec-questions">
              <div>
                <h2 id="sec-questions">Pertanyaan layanan</h2>
                <p class="section-desc">Pilihan bertanda sudah langsung masuk estimasi sementara.</p>
              </div>
              ${service.fields.map(renderField).join('')}
            </section>

            <section class="form-section" aria-labelledby="sec-addons">
              <div>
                <h2 id="sec-addons">Tambahan opsional (Add-on)</h2>
                <p class="section-desc">Add-on dari jawaban pertanyaan di atas ditampilkan sebagai pengingat dan hanya dihitung sekali.</p>
              </div>
              ${renderAddOnsBlock(estimate)}
            </section>

            <section class="form-section" aria-labelledby="sec-general-files">
              <div>
                <h2 id="sec-general-files">Lampiran umum</h2>
                <p class="section-desc">Batas 5 file berlaku gabungan untuk seluruh lampiran pertanyaan dan lampiran umum.</p>
              </div>
              ${renderGeneralFilesBlock()}
            </section>
          </div>

          <div class="summary-column">
            ${renderSummaryCard(estimate)}
          </div>
        </div>
      </div>

      <div class="mobile-summary-bar" aria-label="Ringkasan cepat estimasi">
        <div class="mobile-summary-copy">
          <span class="mobile-summary-price tabular-nums">${formatRupiah(estimate.totalAmount)}</span>
          <span class="mobile-summary-meta tabular-nums">
            ${estimate.totalTurnaroundDays} hari kerja · ${totalFiles}/${MAX_FILES_TOTAL} file
          </span>
        </div>
        <button type="button" class="btn btn-primary btn-sm" data-jump-target="summary-panel">
          Ringkasan &amp; kirim
        </button>
      </div>
    `
  }

  const renderAuthHandoffView = () => {
    const totalFiles = getActiveAttachments().length
    const tabs = [
      { id: 'login', label: 'Login akun' },
      { id: 'verify', label: 'Verifikasi email' },
      { id: 'expired_session', label: 'Sesi kedaluwarsa' },
    ]
    const tabsHtml = tabs
      .map(
        tab => `
        <button
          type="button"
          class="tab-btn"
          role="tab"
          id="auth-tab-${tab.id}"
          aria-selected="${String(state.authTab === tab.id)}"
          tabindex="${state.authTab === tab.id ? '0' : '-1'}"
          data-auth-tab="${tab.id}"
        >
          ${escapeHtml(tab.label)}
        </button>
      `,
      )
      .join('')

    let tabBody = ''
    if (state.authTab === 'login') {
      tabBody = `
        <p class="banner-body">
          Bagian ini memakai ulang layar login yang sudah disetujui untuk alur masuk akun. Setelah selesai login, kamu kembali ke halaman brief yang sama tanpa mengirim otomatis.
        </p>
        <div class="banner-actions">
          <button type="button" class="btn btn-primary" data-complete-auth="login">
            Lanjutkan sebagai Raka Wijaya (kembali ke brief)
          </button>
          <button type="button" class="btn btn-secondary" data-back-to-brief>
            Kembali mengedit tanpa login
          </button>
        </div>
      `
    } else if (state.authTab === 'verify') {
      tabBody = `
        <p class="banner-body">
          Email akun perlu diverifikasi lewat tautan 24 jam sebelum mengirim brief. Setelah verifikasi selesai dan login segar, draft serta <strong>${totalFiles} file privat</strong> tetap aman dan menunggu klik kirim dari kamu.
        </p>
        <div class="banner-actions">
          <button type="button" class="btn btn-primary" data-complete-auth="verify">
            Selesai verifikasi &amp; kembali ke brief
          </button>
          <button type="button" class="btn btn-secondary" data-back-to-brief>
            Kembali ke brief
          </button>
        </div>
      `
    } else {
      tabBody = `
        <p class="banner-body">
          Sesi akun kamu sudah berakhir saat menyusun brief. Login ulang dengan akun yang sama agar jawaban dan file privat yang masih valid tetap tersambung tanpa mengulang dari awal.
        </p>
        <div class="banner-actions">
          <button type="button" class="btn btn-primary" data-complete-auth="expired_session">
            Login ulang &amp; kembali ke brief
          </button>
          <button type="button" class="btn btn-secondary" data-back-to-brief>
            Kembali ke brief
          </button>
        </div>
      `
    }

    return `
      <div class="wrap-narrow">
        <div class="page-head">
          <a href="#main-content" class="back-link" data-back-to-brief>← Kembali ke draft brief</a>
          <h1 tabindex="-1" id="page-heading">Login dulu untuk kirim brief</h1>
          <p class="section-desc">
            Draft brief dan <span class="tabular-nums">${totalFiles}</span> lampiran privat tetap tersimpan selama proses login atau verifikasi.
          </p>
        </div>

        <section class="surface-card" aria-label="Referensi terpadu alur akun">
          <div class="banner banner--info">
            <div class="banner-head">
              <h2 class="banner-title">Memakai ulang alur akun yang sudah disetujui</h2>
              <span class="tag tag--neutral">Referensi terpadu</span>
            </div>
            <p class="banner-body">
              Pengalaman form login, daftar, verifikasi email, dan pemulihan kata sandi tetap mengikuti rancangan masuk akun yang sudah ada dan tidak dirancang ulang di layar ini.
            </p>
          </div>

          <div class="tablist" role="tablist" aria-label="Simulasi jalur kembali dari autentikasi">
            ${tabsHtml}
          </div>

          <div role="tabpanel" aria-labelledby="auth-tab-${state.authTab}" class="composer-column">
            ${tabBody}
          </div>
        </section>
      </div>
    `
  }

  const renderReceiptView = () => {
    const service = getActiveService()
    const totalFiles = getActiveAttachments().length
    const r = state.receipt || {
      briefVersion: 1,
      commissionCode: 'KM-2027-0143',
      commissionUrl: '/commissions/22000000-0000-4000-8000-000000000143',
      recoveredViaRetry: false,
    }

    return `
      <div class="wrap-narrow">
        <div class="page-head">
          <a href="#main-content" class="back-link" data-back-to-brief>← Kembali ke ringkasan brief</a>
          <h1 tabindex="-1" id="page-heading">Brief kamu sudah diterima Nadia</h1>
          <p class="section-desc">
            ${
              r.recoveredViaRetry
                ? 'Tanda terima asli berhasil dipulihkan dari pengiriman sebelumnya tanpa membuat brief ganda.'
                : 'Simpan halaman komisi privat ini untuk memantau balasan dan proposal resmi dari desainer.'
            }
          </p>
        </div>

        <section class="surface-card" aria-label="Tanda terima brief">
          <div class="banner banner--success">
            <div class="banner-head">
              <h2 class="banner-title">Tercatat 1 permintaan brief</h2>
              <span class="tag tag--accent tabular-nums">${escapeHtml(r.commissionCode)}</span>
            </div>
            <p class="banner-body">
              Pengiriman ini belum mengunci harga final atau tanggal selesai. Nadia akan meninjau brief kamu lebih dulu sebelum mengirim proposal resmi untuk kamu setujui.
            </p>
          </div>

          <div class="receipt-meta-grid">
            <div class="receipt-meta-item">
              <span class="receipt-meta-label">Layanan</span>
              <span class="receipt-meta-val">${escapeHtml(service.serviceTitle)}</span>
            </div>
            <div class="receipt-meta-item">
              <span class="receipt-meta-label">Desainer</span>
              <span class="receipt-meta-val">${escapeHtml(service.designerName)}</span>
            </div>
            <div class="receipt-meta-item">
              <span class="receipt-meta-label">Versi brief tersimpan</span>
              <span class="receipt-meta-val tabular-nums">Brief v${r.briefVersion}</span>
            </div>
            <div class="receipt-meta-item">
              <span class="receipt-meta-label">Lampiran privat terlampir</span>
              <span class="receipt-meta-val tabular-nums">${totalFiles} file privat</span>
            </div>
          </div>

          <div class="receipt-url-pill">
            <div>
              <div class="receipt-meta-label">Tujuan komisi privat stabil (memerlukan login akun kamu)</div>
              <div class="receipt-path">${escapeHtml(r.commissionUrl)}</div>
            </div>
            <span class="tag tag--neutral">Privat</span>
          </div>

          <div class="banner-actions">
            <button
              type="button"
              class="btn btn-primary"
              data-noop-link="Membuka halaman komisi privat kamu (simulasi)."
            >
              Buka halaman komisi privat
            </button>
            <button
              type="button"
              class="btn btn-secondary"
              data-noop-link="Membuka daftar komisi di dashboard klien (simulasi)."
            >
              Ke dashboard klien
            </button>
          </div>
        </section>
      </div>
    `
  }

  const renderInspectorBody = () => {
    const body = document.getElementById('inspector-body')
    if (!body) return
    const service = getActiveService()
    const presets = [
      {
        id: 'compose',
        label: '1. Draft terisi (sebelum login)',
        sub: 'Semua 6 tipe field + linked add-on 1× + 4/5 file',
      },
      {
        id: 'empty',
        label: '2. State empty (draft baru)',
        sub: 'Form kosong sebelum diisi (0/5 file)',
      },
      {
        id: 'pending',
        label: '3. State pending (upload & kirim)',
        sub: 'File sedang diunggah + tombol kirim diproses',
      },
      {
        id: 'file_limits_error',
        label: '4. State error (validasi & batas file)',
        sub: 'Error field + file ke-6/tipe/byte ditolak + fokus',
      },
      {
        id: 'owner_preview',
        label: '5. Pratinjau pemilik layanan',
        sub: 'Non-submitting preview untuk Nadia Pratama',
      },
      {
        id: 'auth_handoff',
        label: '6. Interupsi login / verifikasi (#93)',
        sub: 'Kembali ke brief sama tanpa auto-submit',
      },
      {
        id: 'expired_claim',
        label: '7. 1 dari 2 klaim kedaluwarsa + PUT valid',
        sub: 'Unggah ulang selektif, file valid tetap aman',
      },
      {
        id: 'service_changed',
        label: '8. Service berubah (konfirmasi ulang)',
        sub: 'Diff harga/field + dipertahankan vs dilepas',
      },
      {
        id: 'intake_closed',
        label: '9. Intake ditutup (draft tetap aman)',
        sub: 'Kirim dan rekonfirmasi diblokir',
      },
      {
        id: 'lost_response',
        label: '10. Respons hilang (kirim ulang kunci sama)',
        sub: 'Pulihkan 1 receipt asli vs konflik payload',
      },
      {
        id: 'receipt',
        label: '11. Receipt privat stabil (successful)',
        sub: '1 receipt tanpa janji harga/tanggal/status worker',
      },
    ]

    const presetHtml = presets
      .map(
        p => `
        <button
          type="button"
          class="preset-btn"
          data-preset="${p.id}"
          aria-pressed="${String(state.activePreset === p.id)}"
        >
          <span>${escapeHtml(p.label)}</span>
          <span class="preset-btn-sub">${escapeHtml(p.sub)}</span>
        </button>
      `,
      )
      .join('')

    body.innerHTML = `
      <div class="inspector-section">
        <span class="inspector-label">Status protokol (simulasi)</span>
        <div class="inspector-kv">
          <div class="inspector-kv-row"><span>Layar aktif</span><strong>${escapeHtml(state.view)}</strong></div>
          <div class="inspector-kv-row"><span>Sesi akun</span><strong>${escapeHtml(state.session)}</strong></div>
          <div class="inspector-kv-row"><span>Revisi layanan</span><strong class="tabular-nums">Rev ${service.revision}</strong></div>
          <div class="inspector-kv-row"><span>Status intake</span><strong>${state.intakeOpen ? 'Terbuka' : 'Tutup'}</strong></div>
          <div class="inspector-kv-row"><span>Kunci pengiriman</span><strong>${escapeHtml(state.keyLabel)}</strong></div>
        </div>
      </div>

      <div class="inspector-section">
        <span class="inspector-label">Preset skenario uji</span>
        <div class="preset-list">${presetHtml}</div>
      </div>

      <div class="inspector-section">
        <span class="inspector-label">Pemicu batas upload &amp; edge case (simulasi)</span>
        <div class="sim-grid">
          <button type="button" class="btn btn-secondary btn-sm" data-sim-action="reject_6th">Tolak file ke-6</button>
          <button type="button" class="btn btn-secondary btn-sm" data-sim-action="reject_mime">Tolak tipe .svg</button>
          <button type="button" class="btn btn-secondary btn-sm" data-sim-action="reject_size">Tolak > 10 MB</button>
          <button type="button" class="btn btn-secondary btn-sm" data-sim-action="reject_mismatch">Metadata beda</button>
          <button type="button" class="btn btn-secondary btn-sm" data-sim-action="self_commission">403 Pemilik kirim</button>
          <button type="button" class="btn btn-secondary btn-sm" data-sim-action="key_conflict">409 Body beda</button>
          <button type="button" class="btn btn-secondary btn-sm" data-sim-action="other_account">Akun lain retry</button>
          <button type="button" class="btn btn-secondary btn-sm" data-sim-action="closed_after_commit">Tutup pasca kirim</button>
        </div>
      </div>
    `
  }

  const render = (focusTargetId = null) => {
    renderHeaderRight()
    renderInspectorBody()
    const main = document.getElementById('main-content')
    if (!main) return

    if (state.view === 'auth_handoff') main.innerHTML = renderAuthHandoffView()
    else if (state.view === 'receipt') main.innerHTML = renderReceiptView()
    else main.innerHTML = renderBriefView()

    if (focusTargetId) {
      const target = document.getElementById(focusTargetId)
      if (target) {
        target.scrollIntoView({ behavior: 'auto', block: 'center' })
        if (typeof target.focus === 'function') target.focus()
      }
    }
  }

  const openInspector = () => {
    const backdrop = document.getElementById('inspector-backdrop')
    const fab = document.getElementById('inspector-toggle')
    const closeBtn = document.getElementById('inspector-close')
    if (!backdrop) return
    inspectorTriggerEl = document.activeElement
    backdrop.hidden = false
    if (fab) fab.setAttribute('aria-expanded', 'true')
    renderInspectorBody()
    if (closeBtn) closeBtn.focus()
  }

  const closeInspector = () => {
    const backdrop = document.getElementById('inspector-backdrop')
    const fab = document.getElementById('inspector-toggle')
    if (!backdrop || backdrop.hidden) return
    backdrop.hidden = true
    if (fab) fab.setAttribute('aria-expanded', 'false')
    if (inspectorTriggerEl && typeof inspectorTriggerEl.focus === 'function') {
      inspectorTriggerEl.focus()
    }
  }

  const validateTextOrChoiceField = (field, errors) => {
    if (field.type === 'text') {
      const val = (state.draft.answers[field.id] || '').trim()
      if (field.required && val.length < (field.minLength || 1)) {
        errors[field.id] =
          `Isi ${field.label.toLowerCase()} minimal ${field.minLength || 1} karakter.`
      }
    } else if (field.type === 'choice' && field.required) {
      const count = getSelectedChoiceIds(field.id).length
      if (count < (field.minSelections || 1)) {
        errors[field.id] =
          `Pilih minimal ${field.minSelections || 1} opsi untuk ${field.label.toLowerCase()}.`
      } else if (field.maxSelections && count > field.maxSelections) {
        errors[field.id] =
          `Pilih maksimal ${field.maxSelections} opsi untuk ${field.label.toLowerCase()}.`
      }
    }
  }

  const validateNumberValue = (field, errors) => {
    const raw = String(state.draft.answers[field.id] || '').trim()
    if (field.required && !raw) {
      errors[field.id] = `Isi ${field.label.toLowerCase()} terlebih dulu.`
      return
    }
    if (!raw) return
    const num = Number(raw)
    const invalidInt = field.integerOnly && !Number.isInteger(num)
    if (Number.isNaN(num) || num < field.min || num > field.max || invalidInt) {
      errors[field.id] = `Isi bilangan bulat antara ${field.min} sampai ${field.max}.`
    }
  }

  const validateNumDateFileField = (field, errors) => {
    if (field.type === 'number') {
      validateNumberValue(field, errors)
    } else if (field.type === 'date') {
      const raw = String(state.draft.answers[field.id] || '').trim()
      if (
        raw &&
        ((field.minDate && raw < field.minDate) || (field.maxDate && raw > field.maxDate))
      ) {
        errors[field.id] = `Pilih tanggal antara ${field.minDate} sampai ${field.maxDate}.`
      }
    } else if (field.type === 'files' && field.required) {
      const count = getActiveAttachments().filter(att => att.fieldId === field.id).length
      if (count === 0) {
        errors[field.id] = `Unggah minimal 1 file untuk ${field.label.toLowerCase()}.`
      }
    }
  }

  const collectValidationErrors = () => {
    const errors = {}
    if (!state.draft.description.trim()) {
      errors.description = 'Isi ringkasan karya yang kamu butuhkan dulu.'
    }
    for (const field of getActiveService().fields) {
      validateTextOrChoiceField(field, errors)
      validateNumDateFileField(field, errors)
    }
    if (state.serviceChanged && !state.reconfirmedChange) {
      errors.reconfirm = 'Centang konfirmasi perubahan layanan sebelum mengirim.'
    }
    return errors
  }

  const handleRetrySameKey = () => {
    state.lostResponse = false
    state.lostResponseConflict = null
    state.receipt = {
      briefVersion: 1,
      commissionCode: 'KM-2027-0143',
      commissionUrl: '/commissions/22000000-0000-4000-8000-000000000143',
      recoveredViaRetry: true,
    }
    state.keyLabel = 'Receipt asli dipulihkan (kunci #1 sama persis)'
    state.view = 'receipt'
    announceStatus('Tanda terima asli berhasil dipulihkan tanpa membuat brief ganda.')
    render('page-heading')
  }

  const handleSubmit = () => {
    if (state.session === 'owner_preview' || !state.intakeOpen || state.pendingMode) return

    if (state.lostResponse) {
      handleRetrySameKey()
      return
    }

    const expired = getExpiredAttachments()
    if (expired.length > 0) {
      announceAlert(`Unggah ulang ${expired[0].name} dulu sebelum mengirim brief.`)
      showToast(`Unggah ulang ${expired[0].name} dulu. File lain tetap aman.`, true)
      render(`file-item-${expired[0].id}`)
      return
    }

    const errors = collectValidationErrors()
    const errorKeys = Object.keys(errors)
    if (errorKeys.length > 0) {
      state.validationErrors = errors
      state.keyLabel = 'Ditolak validasi (0 klaim hangus)'
      announceAlert('Masih ada bagian yang perlu dilengkapi sebelum brief dikirim.')
      render('error-summary')
      return
    }

    if (state.session === 'anonymous') {
      state.view = 'auth_handoff'
      state.authTab = 'login'
      state.keyLabel = 'Menunggu login (#93)'
      announceStatus('Login dulu untuk mengirim brief. Draft tetap tersimpan.')
      render('page-heading')
      return
    }

    state.validationErrors = {}
    state.receipt = {
      briefVersion: 1,
      commissionCode: 'KM-2027-0143',
      commissionUrl: '/commissions/22000000-0000-4000-8000-000000000143',
      recoveredViaRetry: false,
    }
    state.keyLabel = state.serviceChanged
      ? 'Terkomit (kunci segar pasca perubahan)'
      : 'Terkomit (1 receipt stabil)'
    state.view = 'receipt'
    announceStatus('Brief berhasil dikirim ke Nadia Pratama.')
    render('page-heading')
  }

  const handleCompleteAuth = kind => {
    state.session = 'verified_client'
    state.view = 'brief'
    if (kind === 'verify') {
      state.authReturnNote =
        'Email kamu sudah terverifikasi. Draft dan file privat kembali utuh dan belum dikirim otomatis.'
    } else if (kind === 'expired_session') {
      state.authReturnNote =
        'Sesi login kamu sudah diperbarui. Draft dan file privat yang masih valid tetap terjaga. Tekan Kirim brief saat siap.'
    } else {
      state.authReturnNote =
        'Kamu sudah login sebagai Raka Wijaya. Draft dan lampiran privat tetap tersimpan dan belum dikirim otomatis.'
    }
    state.keyLabel = state.lostResponse
      ? 'Kunci #1 siap dipakai ulang (akun sama)'
      : 'Kunci pengiriman #1 (siap)'
    announceStatus('Kembali ke brief yang sama tanpa pengiriman otomatis.')
    render('page-heading')
  }

  const handleAddFile = scope => {
    const total = getActiveAttachments().length
    if (total >= MAX_FILES_TOTAL) {
      state.fileError = {
        scope: scope === 'general' ? 'general' : scope,
        title: 'File ke-6 ditolak (batas 5 file tercapai)',
        detail:
          'Batas maksimal 5 file gabungan per brief sudah penuh. Hapus satu file dulu kalau ingin mengganti.',
      }
      announceAlert('Batas maksimal 5 file per brief sudah tercapai.')
      render()
      return
    }

    const fieldId = scope === 'general' ? null : scope
    if (fieldId) {
      const field = getActiveService().fields.find(f => f.id === fieldId)
      const countInField = getActiveAttachments().filter(a => a.fieldId === fieldId).length
      if (field && countInField >= field.maxFiles) {
        state.fileError = {
          detail: `Pertanyaan "${field.label}" dibatasi maksimal ${field.maxFiles} file. Kamu bisa menaruh file tambahan di Lampiran umum.`,
          scope: fieldId,
          title: `Batas ${field.maxFiles} file pada pertanyaan ini tercapai`,
        }
        announceAlert(`Maksimal ${field.maxFiles} file untuk pertanyaan ${field.label}.`)
        render()
        return
      }
    }

    state.fileError = null
    const sample = SAMPLE_EXTRA_FILES[state.sampleCounter % SAMPLE_EXTRA_FILES.length]
    state.sampleCounter += 1
    state.draft.attachments.push({
      id: `att-added-${state.sampleCounter}`,
      name: sample.name,
      expired: false,
      fieldId,
      meta: sample.meta,
      uploadCompletedAfterPutExpiry: false,
      uploading: false,
    })
    showToast(`${sample.name} selesai diunggah dan disimpan privat.`)
    announceStatus(`${sample.name} berhasil ditambahkan.`)
    render()
  }

  const handleSimAction = action => {
    closeInspector()
    if (action === 'reject_6th') {
      state.view = 'brief'
      state.fileError = {
        detail: `Total lampiran dibatasi ${MAX_FILES_TOTAL} file gabungan (kontekstual dan umum). Hapus satu file dulu untuk mengganti.`,
        scope: 'general',
        title: 'File ke-6 ditolak',
      }
      render('general-file-error')
    } else if (action === 'reject_mime') {
      state.view = 'brief'
      state.fileError = {
        detail: 'Format poster-vektor.svg tidak didukung. Gunakan file PNG, JPG, WebP, atau PDF.',
        scope: 'general',
        title: 'Format file tidak didukung',
      }
      render('general-file-error')
    } else if (action === 'reject_size') {
      state.view = 'brief'
      state.fileError = {
        detail: `Ukuran katalog-cetak.pdf (11,4 MB) melebihi batas maksimal 10 MB (${CURRENCY_FORMATTER.format(MAX_FILE_BYTES)} byte). Kompres file lalu coba lagi.`,
        scope: 'general',
        title: 'Ukuran file melebihi 10 MB',
      }
      render('general-file-error')
    } else if (action === 'reject_mismatch') {
      state.view = 'brief'
      state.fileError = {
        scope: 'general',
        title: 'File tidak cocok saat diperiksa',
        detail:
          'Isi atau ukuran file tidak sesuai dengan data unggahan awal. Pilih ulang file yang benar dan unggah kembali.',
      }
      render('general-file-error')
    } else if (action === 'self_commission') {
      applyPreset('owner_preview')
      state.ownerSelfSubmitAttempted = true
      render('page-heading')
    } else if (action === 'key_conflict') {
      applyPreset('lost_response')
      state.lostResponseConflict = 'body_conflict'
      render('lost-response-panel')
    } else if (action === 'other_account') {
      applyPreset('lost_response')
      state.lostResponseConflict = 'other_account'
      render('lost-response-panel')
    } else if (action === 'closed_after_commit') {
      applyPreset('lost_response')
      state.intakeOpen = true
      state.keyLabel = 'Kunci #1 (layanan tutup sesudah commit di server)'
      showToast(
        'Simulasi: Layanan ditutup setelah commit. Kirim ulang isi sama tetap memulihkan 1 receipt.',
        true,
      )
      render('lost-response-panel')
    }
  }

  const handleUtilityClick = target => {
    if (target.id === 'inspector-toggle') {
      openInspector()
      return true
    }
    if (target.id === 'inspector-close') {
      closeInspector()
      return true
    }
    if (target.hasAttribute('data-noop-link')) {
      showToast(target.getAttribute('data-noop-link') || 'Tautan simulasi.')
      return true
    }
    if (target.hasAttribute('data-dismiss-toast')) {
      const region = document.getElementById('toast-region')
      if (region) region.innerHTML = ''
      return true
    }
    if (target.dataset.preset) {
      applyPreset(target.dataset.preset)
      closeInspector()
      render('page-heading')
      return true
    }
    if (target.dataset.simAction) {
      handleSimAction(target.dataset.simAction)
      return true
    }
    return false
  }

  const handleFlowClick = target => {
    if (target.dataset.openAuth) {
      state.view = 'auth_handoff'
      state.authTab = target.dataset.openAuth
      render('page-heading')
      return true
    }
    if (target.dataset.authTab) {
      state.authTab = target.dataset.authTab
      render(`auth-tab-${state.authTab}`)
      return true
    }
    if (target.dataset.completeAuth) {
      handleCompleteAuth(target.dataset.completeAuth)
      return true
    }
    if (target.hasAttribute('data-back-to-brief')) {
      state.view = 'brief'
      render('page-heading')
      return true
    }
    if (target.hasAttribute('data-retry-same-key')) {
      handleRetrySameKey()
      return true
    }
    if (target.dataset.jumpTarget) {
      const el = document.getElementById(target.dataset.jumpTarget)
      if (el) {
        el.scrollIntoView({ behavior: 'auto', block: 'center' })
        if (typeof el.focus === 'function') el.focus()
      }
      return true
    }
    return false
  }

  const handleBriefEditClick = target => {
    if (target.dataset.addonStep) {
      const id = target.dataset.addonStep
      const delta = Number(target.dataset.delta || 0)
      const def = getActiveService().standaloneAddOns.find(a => a.id === id)
      if (!def) return
      const next = Math.max(
        0,
        Math.min(def.maxQuantity, (state.draft.standaloneQty[id] || 0) + delta),
      )
      state.draft.standaloneQty[id] = next
      render()
      announceStatus(`${def.label} diubah menjadi ${next}.`)
    } else if (target.dataset.reuploadFile) {
      const att = state.draft.attachments.find(item => item.id === target.dataset.reuploadFile)
      if (!att) return
      att.expired = false
      att.uploadCompletedAfterPutExpiry = false
      state.keyLabel = 'Kunci baru siap setelah unggah ulang selektif'
      showToast(`${att.name} selesai diunggah ulang. File lain tetap utuh.`)
      announceStatus(`${att.name} berhasil diunggah ulang dan tersimpan privat.`)
      render(`file-item-${att.id}`)
    } else if (target.dataset.removeFile) {
      const removed = state.draft.attachments.find(item => item.id === target.dataset.removeFile)
      state.draft.attachments = state.draft.attachments.filter(
        item => item.id !== target.dataset.removeFile,
      )
      state.fileError = null
      if (removed) showToast(`${removed.name} dihapus dari draft.`)
      render()
    } else if (target.dataset.addFile) {
      handleAddFile(target.dataset.addFile)
    } else if (target.hasAttribute('data-submit-brief')) {
      handleSubmit()
    }
  }

  document.addEventListener('click', event => {
    if (event.target === document.getElementById('inspector-backdrop')) {
      closeInspector()
      return
    }
    const target = event.target.closest('button, a')
    if (!target) return
    if (target.hasAttribute('data-noop-link') || target.hasAttribute('data-back-to-brief')) {
      event.preventDefault()
    }
    if (handleUtilityClick(target)) return
    if (handleFlowClick(target)) return
    handleBriefEditClick(target)
  })

  document.addEventListener('keydown', event => {
    if (event.altKey && event.key.toLowerCase() === 'p') {
      event.preventDefault()
      const backdrop = document.getElementById('inspector-backdrop')
      if (backdrop && backdrop.hidden) openInspector()
      else closeInspector()
      return
    }
    if (event.key === 'Escape') {
      closeInspector()
      return
    }
    const tab = event.target instanceof HTMLElement ? event.target.closest('[role="tab"]') : null
    if (tab && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
      event.preventDefault()
      const order = ['login', 'verify', 'expired_session']
      const idx = order.indexOf(state.authTab)
      let nextIdx = idx
      if (event.key === 'ArrowRight') nextIdx = (idx + 1) % order.length
      else if (event.key === 'ArrowLeft') nextIdx = (idx - 1 + order.length) % order.length
      else if (event.key === 'Home') nextIdx = 0
      else if (event.key === 'End') nextIdx = order.length - 1
      state.authTab = order[nextIdx]
      render(`auth-tab-${state.authTab}`)
    }
  })

  document.addEventListener('input', event => {
    const target = event.target
    if (!(target instanceof HTMLElement)) return
    if (target.dataset.coreField) {
      if (target.dataset.coreField === 'budget' && target instanceof HTMLInputElement) {
        const formatted = formatDigitsId(target.value)
        target.value = formatted
        state.draft.budget = formatted
      } else {
        state.draft[target.dataset.coreField] = target.value
      }
      delete state.validationErrors[target.dataset.coreField]
    } else if (target.dataset.answerText) {
      state.draft.answers[target.dataset.answerText] = target.value
      delete state.validationErrors[target.dataset.answerText]
    }
  })

  document.addEventListener('change', event => {
    const target = event.target
    if (!(target instanceof HTMLInputElement)) return
    if (target.hasAttribute('data-reconfirm-toggle')) {
      state.reconfirmedChange = target.checked
      delete state.validationErrors.reconfirm
      render()
      return
    }
    if (target.dataset.answerChoice) {
      const fieldId = target.dataset.answerChoice
      if (target.dataset.choiceMode === 'single') {
        state.draft.answers[fieldId] = target.value
      } else {
        const current = [...getSelectedChoiceIds(fieldId)]
        const idx = current.indexOf(target.value)
        if (target.checked && idx < 0) current.push(target.value)
        else if (!target.checked && idx >= 0) current.splice(idx, 1)
        state.draft.answers[fieldId] = current
      }
      delete state.validationErrors[fieldId]
      render()
      const est = computeEstimate()
      announceStatus(
        `Estimasi sementara diperbarui menjadi ${formatRupiah(est.totalAmount)} dan ${est.totalTurnaroundDays} hari kerja.`,
      )
    }
  })

  // Initialize from URL query parameters (?preset=...&capture=clean)
  const params = new URLSearchParams(window.location.search)
  if (params.get('capture') === 'clean') {
    const fab = document.getElementById('inspector-toggle')
    if (fab) fab.hidden = true
  }
  const initialPreset = params.get('preset')
  if (initialPreset) {
    applyPreset(initialPreset)
  }

  render()
})()
