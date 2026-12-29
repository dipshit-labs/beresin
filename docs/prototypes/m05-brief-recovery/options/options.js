;(() => {
  'use strict'

  const CURRENCY_FORMATTER = new Intl.NumberFormat('id-ID')
  const MAX_FILES_TOTAL = 5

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

  const SHARED_LINKED_ADDONS = {
    addon_editable_source: {
      id: 'addon_editable_source',
      amount: 75000,
      kind: 'fixed',
      label: 'File sumber siap edit',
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
          placeholder: 'Contoh: Konser Akustik Taman Kota',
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
          description: 'Isi angka antara 1 sampai 10 varian ukuran atau layout.',
          label: 'Jumlah varian poster',
          max: 10,
          min: 1,
          required: true,
          unitLabel: 'poster',
        },
        {
          id: 'event_date',
          type: 'date',
          description: 'Opsional, bantu desainer memahami linimasa acara kamu.',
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
          placeholder: 'Contoh: Konser Akustik Taman Kota',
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
          description: 'Isi angka antara 1 sampai 10 varian ukuran atau layout.',
          label: 'Jumlah varian poster',
          max: 10,
          min: 1,
          required: true,
          unitLabel: 'poster',
        },
        {
          id: 'event_date',
          type: 'date',
          description: 'Opsional, bantu desainer memahami linimasa acara kamu.',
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

  const createInitialAttachments = () => [
    {
      id: 'att-1',
      name: 'moodboard-konser.pdf',
      expired: false,
      fieldId: 'style_refs',
      meta: 'PDF · 4,2 MB',
      uploadDoneAfterLinkTimeout: true,
    },
    {
      id: 'att-2',
      name: 'sketsa-awal.png',
      expired: false,
      fieldId: 'style_refs',
      meta: 'PNG · 1,8 MB',
      uploadDoneAfterLinkTimeout: false,
    },
    {
      id: 'att-3',
      name: 'denah-panggung.webp',
      expired: false,
      fieldId: 'venue_layout',
      meta: 'WebP · 820 KB',
      uploadDoneAfterLinkTimeout: false,
    },
    {
      id: 'att-4',
      name: 'palet-warna.jpg',
      expired: false,
      fieldId: null,
      meta: 'JPG · 640 KB',
      uploadDoneAfterLinkTimeout: false,
    },
  ]

  const state = {
    option: 'a',
    reconfirmedChange: false,
    sampleCounter: 0,
    scenario: 'normal',
    step: 1,
    submitted: false,
    validationErrors: {},
    draft: {
      attachments: createInitialAttachments(),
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
      description:
        'Ilustrasi poster konser akustik malam di taman kota, nuansa hangat dengan judul huruf tangan dan aksen instrumen.',
      standaloneQty: {
        addon_print_layers: 0,
        addon_rush_handling: 1,
      },
    },
  }

  const getActiveService = () =>
    state.scenario === 'changed' ? SERVICE_REVISIONS.rev3 : SERVICE_REVISIONS.rev2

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
    const choiceFields = service.fields.filter(f => f.type === 'choice')

    for (const field of choiceFields) {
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

  let toastTimer = null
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

  const applyScenario = scenario => {
    state.scenario = scenario
    state.submitted = false
    state.validationErrors = {}
    state.reconfirmedChange = false

    for (const att of state.draft.attachments) {
      att.expired = false
    }

    if (scenario === 'expired') {
      const target = state.draft.attachments.find(att => att.id === 'att-2')
      if (target) target.expired = true
      if (state.option === 'b') state.step = 4
      announceStatus('Simulasi aktif: 1 klaim lampiran kedaluwarsa, file lain tetap tersimpan.')
    } else if (scenario === 'changed') {
      if (state.option === 'b') state.step = 4
      announceStatus(
        'Simulasi aktif: Layanan diperbarui desainer, perlu tinjau dan konfirmasi ulang.',
      )
    } else {
      announceStatus('Simulasi kembali ke kondisi normal.')
    }
  }

  const syncCompareButtons = () => {
    document.querySelectorAll('[data-option]').forEach(btn => {
      btn.setAttribute('aria-pressed', String(btn.dataset.option === state.option))
    })
    document.querySelectorAll('[data-scenario]').forEach(btn => {
      btn.setAttribute('aria-pressed', String(btn.dataset.scenario === state.scenario))
    })
  }

  const renderExpiredBanner = (affected, context) => {
    const jumpAction =
      context === 'option-b-step'
        ? `<button type="button" class="btn btn-danger-outline btn-sm" data-goto-step="3">Buka langkah lampiran</button>`
        : `<button type="button" class="btn btn-danger-outline btn-sm" data-jump-target="file-item-${affected.id}">Lihat file terdampak</button>`
    return `
      <section class="banner banner--danger" aria-label="Pemulihan lampiran">
        <div class="banner-head">
          <h2 class="banner-title">1 dari 2 file referensi perlu diunggah ulang</h2>
          <span class="tag tag--danger">Batas simpan 30 menit lewat</span>
        </div>
        <p class="banner-body">
          Waktu simpan untuk <strong>${escapeHtml(affected.name)}</strong> sudah habis saat kamu menunda kirim. Jawaban brief dan file lain yang sudah selesai diunggah tetap aman dan tidak perlu diunggah ulang.
        </p>
        <div class="banner-actions">
          <button type="button" class="btn btn-primary btn-sm" data-reupload-file="${affected.id}">
            Unggah ulang ${escapeHtml(affected.name)}
          </button>
          ${jumpAction}
        </div>
      </section>
    `
  }

  const renderChangedBanner = context => {
    const droppedFiles = getDroppedAttachments()
    const missingNewField = !state.draft.answers.print_size.trim()
    const isStepContext = context === 'option-b-review' || context === 'option-b-step'
    let jumpAction = ''
    if (missingNewField) {
      jumpAction = isStepContext
        ? `<button type="button" class="btn btn-secondary btn-sm" data-goto-step="1" data-focus-after="field-print_size">Isi pertanyaan wajib baru (Langkah 1)</button>`
        : `<button type="button" class="btn btn-secondary btn-sm" data-jump-target="field-print_size">Lompat ke pertanyaan wajib baru</button>`
    }
    const droppedNote =
      droppedFiles.length > 0
        ? `${escapeHtml(droppedFiles[0].name)} (pertanyaan denah sudah dihapus, tidak perlu unggah ulang).`
        : 'Tidak ada file tambahan yang dilepas.'

    return `
      <section class="banner banner--warning" aria-label="Perubahan layanan dari desainer">
        <div class="banner-head">
          <h2 class="banner-title">Nadia memperbarui detail layanan ini</h2>
          <span class="tag tag--warning">Perlu konfirmasi ulang</span>
        </div>
        <p class="banner-body">
          Beresin menjaga jawaban dan file yang masih sesuai. Periksa perubahan di bawah, lengkapi pertanyaan wajib baru, lalu konfirmasi ulang sebelum mengirim.
        </p>
        <div class="diff-grid">
          <div class="diff-box">
            <span class="diff-box-title">Perubahan harga &amp; formulir</span>
            <ul class="diff-list">
              <li>Harga dasar: <span class="tabular-nums">Rp500.000</span> menjadi <strong class="tabular-nums">Rp600.000</strong></li>
              <li>Estimasi dasar: <span class="tabular-nums">5</span> menjadi <strong class="tabular-nums">6 hari kerja</strong></li>
              <li>Pertanyaan wajib baru: <strong>Ukuran cetak utama</strong></li>
              <li>Opsi dihapus: Baliho luar ruang &amp; Denah panggung</li>
            </ul>
          </div>
          <div class="diff-box">
            <span class="diff-box-title">Status draft kamu</span>
            <ul class="diff-list">
              <li><strong>Dipertahankan:</strong> Ringkasan, lisensi komersial, 5 jawaban cocok, dan <span class="tabular-nums">${getActiveAttachments().length}</span> file privat aktif.</li>
              <li><strong>Dilepas otomatis:</strong> ${droppedNote}</li>
            </ul>
          </div>
        </div>
        ${jumpAction ? `<div class="banner-actions">${jumpAction}</div>` : ''}
      </section>
    `
  }

  const renderRecoveryBanner = context => {
    if (state.submitted) {
      return `
        <section class="banner banner--success" aria-label="Status pengiriman brief">
          <div class="banner-head">
            <h2 class="banner-title">Brief terkirim ke Nadia Pratama</h2>
            <span class="tag tag--accent">Simulasi kirim</span>
          </div>
          <p class="banner-body">
            Tanda terima siap dibuka di halaman komisi privat kamu. Pengiriman ini belum mengunci harga final atau tanggal selesai sampai desainer mengirim proposal resmi.
          </p>
        </section>
      `
    }

    const expiredFiles = getExpiredAttachments()
    if (expiredFiles.length > 0) {
      return renderExpiredBanner(expiredFiles[0], context)
    }

    if (state.scenario === 'changed') {
      return renderChangedBanner(context)
    }

    return ''
  }

  const renderFileItem = att => {
    let statusText = 'Upload selesai · File tersimpan privat'
    if (att.expired) {
      statusText = 'Waktu simpan habis · Perlu unggah ulang file ini saja'
    } else if (att.uploadDoneAfterLinkTimeout) {
      statusText = 'Upload selesai · File tersimpan privat (tetap aman dipakai)'
    }

    const iconPath = att.expired
      ? '<circle cx="12" cy="12" r="9"/><path d="M12 8v4"/><path d="M12 16h.01"/>'
      : '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="m9 15 2 2 4-4"/>'

    return `
      <div class="file-item ${att.expired ? 'file-item--expired' : ''}" id="file-item-${att.id}">
        <div class="file-item-main">
          <svg
            class="file-icon"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.75"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            ${iconPath}
          </svg>
          <div class="file-meta-col">
            <span class="file-name">${escapeHtml(att.name)} <span class="file-rules">(${escapeHtml(att.meta)})</span></span>
            <span class="file-status ${att.expired ? 'file-status--expired' : ''}">${escapeHtml(statusText)}</span>
          </div>
        </div>
        <div class="file-actions">
          ${
            att.expired
              ? `<button type="button" class="btn btn-primary btn-sm" data-reupload-file="${att.id}">Unggah ulang</button>`
              : ''
          }
          <button
            type="button"
            class="btn btn-secondary btn-sm"
            data-remove-file="${att.id}"
            aria-label="Hapus ${escapeHtml(att.name)}"
          >
            Hapus
          </button>
        </div>
      </div>
    `
  }

  const renderFieldTag = field => {
    if (field.isNewRequired) {
      return '<span class="field-tag field-tag--new">Wajib baru</span>'
    }
    const cls = field.required ? 'field-tag field-tag--required' : 'field-tag'
    return `<span class="${cls}">${field.required ? 'Wajib' : 'Opsional'}</span>`
  }

  const renderTextField = (field, err, helpId, errId) => {
    const val = state.draft.answers[field.id] || ''
    const describedBy = `${helpId}${err ? ` ${errId}` : ''}`
    const invalidAttr = err ? 'aria-invalid="true"' : ''
    let highlightClass = ''
    if (err) highlightClass = 'field--highlight-error'
    else if (field.isNewRequired) highlightClass = 'field--highlight-new'

    const control =
      field.textStyle === 'long_text'
        ? `<textarea id="field-${field.id}" name="${field.id}" class="textarea" placeholder="${escapeHtml(field.placeholder || '')}" data-answer-text="${field.id}" aria-describedby="${describedBy}" ${invalidAttr}>${escapeHtml(val)}</textarea>`
        : `<input id="field-${field.id}" name="${field.id}" type="text" class="input" value="${escapeHtml(val)}" placeholder="${escapeHtml(field.placeholder || '')}" data-answer-text="${field.id}" aria-describedby="${describedBy}" ${invalidAttr} />`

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
            class="input tabular-nums"
            value="${escapeHtml(val)}"
            data-answer-text="${field.id}"
            aria-describedby="${helpId}${err ? ` ${errId}` : ''}"
            ${err ? 'aria-invalid="true"' : ''}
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
      const subParts = ['Ditagih sekali']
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
    const totalFiles = getActiveAttachments().length
    const canAddMore = fieldFiles.length < field.maxFiles && totalFiles < MAX_FILES_TOTAL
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
              ${canAddMore ? '' : 'data-limit-reached="true"'}
            >
              + Tambah file
            </button>
          </div>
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
          data-core-field="description"
          aria-describedby="help-core-desc${descErr ? ' err-core-desc' : ''}"
          ${descErr ? 'aria-invalid="true"' : ''}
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
              <span class="tag tag--accent">Dari jawaban form · ditagih sekali</span>
            </div>
            <span class="addon-meta">
              Otomatis aktif dari "${escapeHtml(item.sourceQuestion)}". Ubah langsung di pertanyaan terkait agar tidak ganda.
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
                  ${qty <= 0 ? 'disabled' : ''}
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
                  ${qty >= addOn.maxQuantity ? 'disabled' : ''}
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

    return `
      <div class="quota-bar-wrap">
        <div class="quota-bar-top">
          <span>Total lampiran brief (kontekstual + umum)</span>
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
            ${totalFiles < MAX_FILES_TOTAL ? '' : 'data-limit-reached="true"'}
          >
            + Tambah lampiran umum
          </button>
        </div>
        ${
          generalFiles.length > 0
            ? `<div class="file-list">${generalFiles.map(renderFileItem).join('')}</div>`
            : '<p class="file-rules">Belum ada lampiran umum. Opsional jika semua referensi sudah masuk di pertanyaan di atas.</p>'
        }
      </div>
    `
  }

  const renderSummaryCard = estimate => {
    const service = getActiveService()
    const totalFiles = getActiveAttachments().length
    const expiredCount = getExpiredAttachments().length
    const isChanged = state.scenario === 'changed'
    const reconfirmErr = state.validationErrors.reconfirm

    const linkedLines = estimate.derivedLinked
      .map(item => {
        const subLabel = item.priceRuleNote
          ? `${item.priceRuleNote} · Dari form · 1×`
          : 'Dari form · 1×'
        return `
        <div class="price-line">
          <span class="price-line-label">
            <span>${escapeHtml(item.label)}</span>
            <span class="price-line-sub">${escapeHtml(subLabel)}</span>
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

    const ctaLabel = isChanged ? 'Konfirmasi perubahan & kirim brief' : 'Kirim brief'

    return `
      <aside class="summary-card" id="summary-panel" aria-label="Ringkasan layanan dan estimasi sementara">
        <div class="service-mini">
          <img src="../assets/service-poster-konser.svg" alt="" width="52" height="40" class="service-thumb" />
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
            <strong>Tersimpan otomatis</strong>
          </div>
          <div class="status-row-item">
            <span>Lampiran privat</span>
            <strong class="tabular-nums">
              ${totalFiles} / ${MAX_FILES_TOTAL} file${expiredCount > 0 ? ' · 1 kedaluwarsa' : ''}
            </strong>
          </div>
        </div>

        ${
          isChanged
            ? `
          <label class="reconfirm-check" for="reconfirm-checkbox">
            <input id="reconfirm-checkbox" type="checkbox" data-reconfirm-toggle ${state.reconfirmedChange ? 'checked' : ''} />
            <span>Saya sudah meninjau perubahan harga dan pertanyaan layanan terbaru.</span>
          </label>
          ${reconfirmErr ? `<p class="field-error">${escapeHtml(reconfirmErr)}</p>` : ''}
        `
            : ''
        }

        <button type="button" class="btn btn-primary btn-full" data-submit-brief>
          ${escapeHtml(ctaLabel)}
        </button>

        <p class="file-rules">
          Login dulu untuk kirim brief. Draft dan file privat tetap tersimpan saat kamu kembali.
        </p>
      </aside>
    `
  }

  const renderOptionA = () => {
    const service = getActiveService()
    const estimate = computeEstimate()
    const totalFiles = getActiveAttachments().length

    return `
      <div class="wrap-a">
        <div class="page-head">
          <a href="#main-content" class="back-link" data-noop-link>← Kembali ke detail layanan</a>
          <h1 tabindex="-1" id="page-heading">Tulis brief · ${escapeHtml(service.serviceTitle)}</h1>
          <div class="page-meta-row">
            <span class="meta-item">Layanan oleh <strong>${escapeHtml(service.designerName)}</strong></span>
            <span class="meta-item">Draft tersimpan di perangkat ini</span>
            <span class="meta-item tabular-nums">${totalFiles} / ${MAX_FILES_TOTAL} lampiran privat</span>
          </div>
        </div>

        <div class="layout-a-grid">
          <div class="composer-column">
            ${renderRecoveryBanner('option-a')}

            <section class="form-section" aria-labelledby="sec-core">
              <div>
                <h2 id="sec-core">Ringkasan kebutuhan</h2>
                <p class="section-desc">Bagian inti untuk menjelaskan tujuan proyek sebelum menjawab pertanyaan spesifik dari desainer.</p>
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
                <p class="section-desc">Add-on yang sudah aktif dari jawaban pertanyaan di atas ditampilkan sebagai pengingat dan tidak dihitung dua kali.</p>
              </div>
              ${renderAddOnsBlock(estimate)}
            </section>

            <section class="form-section" aria-labelledby="sec-general-files">
              <div>
                <h2 id="sec-general-files">Lampiran umum</h2>
                <p class="section-desc">Batas maksimal 5 file berlaku gabungan untuk seluruh lampiran pertanyaan dan lampiran umum.</p>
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

  const renderStepReview = (service, estimate, totalFiles) => {
    const isChanged = state.scenario === 'changed'
    const licenseField = service.fields.find(f => f.id === 'usage_license')
    const licenseOpt = licenseField?.options.find(o => o.id === state.draft.answers.usage_license)
    const channelsField = service.fields.find(f => f.id === 'channels')
    const selectedChannels = (state.draft.answers.channels || [])
      .map(id => channelsField?.options.find(o => o.id === id)?.label)
      .filter(Boolean)
    const printSizeRow = isChanged
      ? `
        <dt>Ukuran cetak utama (wajib baru)</dt>
        <dd>${
          state.draft.answers.print_size.trim()
            ? escapeHtml(state.draft.answers.print_size)
            : '<span class="field-error">Belum diisi · lengkapi di Langkah 1</span>'
        }</dd>
      `
      : ''

    return `
      <section class="step-card" aria-labelledby="step-heading">
        <div>
          <h2 id="step-heading">4. Tinjau brief dan kirim</h2>
          <p class="section-desc">Periksa kembali semua jawaban, lampiran privat, dan estimasi sementara sebelum dikirim.</p>
        </div>

        ${renderRecoveryBanner('option-b-review')}

        <div class="review-group">
          <div class="review-group-head">
            <h3>Detail &amp; jawaban</h3>
            <button type="button" class="btn btn-secondary btn-sm" data-goto-step="1">Ubah</button>
          </div>
          <dl class="review-dl">
            <dt>Judul proyek</dt>
            <dd>${escapeHtml(state.draft.answers.project_title || 'Belum diisi')}</dd>
            ${printSizeRow}
            <dt>Target tanggal</dt>
            <dd class="tabular-nums">${escapeHtml(state.draft.preferredDeadline || 'Fleksibel')}</dd>
            <dt>Jumlah varian</dt>
            <dd class="tabular-nums">${escapeHtml(state.draft.answers.poster_count || '1')} poster</dd>
          </dl>
        </div>

        <div class="review-group">
          <div class="review-group-head">
            <h3>Pilihan &amp; add-on</h3>
            <button type="button" class="btn btn-secondary btn-sm" data-goto-step="2">Ubah</button>
          </div>
          <dl class="review-dl">
            <dt>Lisensi penggunaan</dt>
            <dd>${escapeHtml(licenseOpt?.label || 'Belum dipilih')} (terhubung ke add-on, ditagih sekali)</dd>
            <dt>Kebutuhan hasil akhir</dt>
            <dd>${escapeHtml(selectedChannels.join(', ') || 'Belum dipilih')}</dd>
          </dl>
        </div>

        <div class="review-group">
          <div class="review-group-head">
            <h3>Lampiran privat (<span class="tabular-nums">${totalFiles} / ${MAX_FILES_TOTAL}</span>)</h3>
            <button type="button" class="btn btn-secondary btn-sm" data-goto-step="3">Kelola file</button>
          </div>
          <div class="file-list">${getActiveAttachments().map(renderFileItem).join('')}</div>
        </div>

        ${renderSummaryCard(estimate)}

        <div class="step-footer">
          <button type="button" class="btn btn-secondary" data-goto-step="3">← Kembali ke Lampiran</button>
          <span class="file-rules">Tidak ada pengiriman otomatis setelah login.</span>
        </div>
      </section>
    `
  }

  const renderStepContent = (service, estimate, totalFiles) => {
    if (state.step === 1) {
      const fields = service.fields.filter(f => ['text', 'number', 'date'].includes(f.type))
      return `
        <section class="step-card" aria-labelledby="step-heading">
          <div>
            <h2 id="step-heading">1. Ringkasan dan detail proyek</h2>
            <p class="section-desc">Ceritakan inti proyek serta isi pertanyaan teks, angka, dan tanggal dari desainer.</p>
          </div>
          ${renderCoreFields()}
          ${fields.map(renderField).join('')}
          <div class="step-footer">
            <span class="file-rules">Draft tersimpan otomatis di perangkat ini.</span>
            <button type="button" class="btn btn-primary" data-goto-step="2">Lanjut ke Pilihan &amp; add-on →</button>
          </div>
        </section>
      `
    }

    if (state.step === 2) {
      const fields = service.fields.filter(f => f.type === 'choice')
      return `
        <section class="step-card" aria-labelledby="step-heading">
          <div>
            <h2 id="step-heading">2. Pilihan layanan dan add-on</h2>
            <p class="section-desc">Pilihan bertanda sudah langsung masuk estimasi sementara dan tidak bisa digandakan sebagai add-on mandiri.</p>
          </div>
          ${fields.map(renderField).join('')}
          <div class="form-section">
            <div>
              <h3>Tambahan opsional (Add-on)</h3>
              <p class="section-desc">Sesuaikan jumlah tambahan mandiri bila diperlukan.</p>
            </div>
            ${renderAddOnsBlock(estimate)}
          </div>
          <div class="step-footer">
            <button type="button" class="btn btn-secondary" data-goto-step="1">← Kembali</button>
            <button type="button" class="btn btn-primary" data-goto-step="3">Lanjut ke Lampiran (${totalFiles}/${MAX_FILES_TOTAL}) →</button>
          </div>
        </section>
      `
    }

    if (state.step === 3) {
      const fields = service.fields.filter(f => f.type === 'files')
      return `
        <section class="step-card" aria-labelledby="step-heading">
          <div>
            <h2 id="step-heading">3. Lampiran referensi (maks. ${MAX_FILES_TOTAL} file)</h2>
            <p class="section-desc">File pertanyaan layanan dan lampiran umum berbagi batas 5 file total. Setiap file disimpan privat.</p>
          </div>
          ${fields.map(renderField).join('')}
          ${renderGeneralFilesBlock()}
          <div class="step-footer">
            <button type="button" class="btn btn-secondary" data-goto-step="2">← Kembali</button>
            <button type="button" class="btn btn-primary" data-goto-step="4">Lanjut ke Tinjau &amp; kirim →</button>
          </div>
        </section>
      `
    }

    return renderStepReview(service, estimate, totalFiles)
  }

  const buildStepMeta = (totalFiles, expiredCount, isChanged) => {
    const missingNewField = isChanged && !state.draft.answers.print_size.trim()
    let reviewBadge = ''
    if (isChanged) reviewBadge = 'Periksa'
    else if (expiredCount > 0) reviewBadge = 'Perlu aksi'

    return [
      {
        badge: missingNewField ? '1 baru' : '',
        badgeType: 'warning',
        label: 'Detail & jawaban',
        num: 1,
      },
      { badge: '', badgeType: '', label: 'Pilihan & add-on', num: 2 },
      {
        badge: expiredCount > 0 ? '1 ulang' : '',
        badgeType: 'danger',
        label: `Lampiran (${totalFiles}/${MAX_FILES_TOTAL})`,
        num: 3,
      },
      {
        badge: reviewBadge,
        badgeType: expiredCount > 0 ? 'danger' : 'warning',
        label: 'Tinjau & kirim',
        num: 4,
      },
    ]
  }

  const renderStepTab = item => {
    const dotClass =
      item.badgeType === 'danger' ? 'step-alert-dot step-alert-dot--danger' : 'step-alert-dot'
    return `
      <button
        type="button"
        class="step-tab"
        data-goto-step="${item.num}"
        ${state.step === item.num ? 'aria-current="step"' : ''}
      >
        <span class="step-tab-num tabular-nums">
          <span>Langkah ${item.num}</span>
          ${item.badge ? `<span class="${dotClass}">${escapeHtml(item.badge)}</span>` : ''}
        </span>
        <span class="step-tab-label">${escapeHtml(item.label)}</span>
      </button>
    `
  }

  const renderOptionB = () => {
    const service = getActiveService()
    const estimate = computeEstimate()
    const totalFiles = getActiveAttachments().length
    const steps = buildStepMeta(
      totalFiles,
      getExpiredAttachments().length,
      state.scenario === 'changed',
    )
    const progressPct = Math.round((state.step / 4) * 100)

    return `
      <div class="wrap-b">
        <div class="page-head">
          <a href="#main-content" class="back-link" data-noop-link>← Kembali ke detail layanan</a>
          <h1 tabindex="-1" id="page-heading">Tulis brief · ${escapeHtml(service.serviceTitle)}</h1>
          <div class="page-meta-row">
            <span class="meta-item">Layanan oleh <strong>${escapeHtml(service.designerName)}</strong></span>
            <span class="meta-item tabular-nums">Langkah ${state.step} dari 4</span>
          </div>
        </div>

        <div class="stepper-shell">
          <div class="step-progress-track" aria-hidden="true">
            <div class="step-progress-fill" style="width: ${progressPct}%"></div>
          </div>

          <nav class="step-tabs" aria-label="Tahapan penyusunan brief">
            ${steps.map(renderStepTab).join('')}
          </nav>

          <div class="live-strip" aria-label="Ringkasan estimasi berjalan">
            <div class="live-strip-main">
              <span class="live-strip-label">Estimasi sementara</span>
              <span class="live-strip-price tabular-nums" id="summary-total-price">${formatRupiah(estimate.totalAmount)}</span>
              <span class="live-strip-meta tabular-nums">· ${estimate.totalTurnaroundDays} hari kerja</span>
            </div>
            <span class="live-strip-meta tabular-nums">
              Bukan Quote final · ${totalFiles}/${MAX_FILES_TOTAL} file
            </span>
          </div>

          ${state.step !== 4 ? renderRecoveryBanner('option-b-step') : ''}
          ${renderStepContent(service, estimate, totalFiles)}
        </div>
      </div>
    `
  }

  const render = (focusTargetId = null) => {
    syncCompareButtons()
    const main = document.getElementById('main-content')
    if (!main) return
    main.innerHTML = state.option === 'a' ? renderOptionA() : renderOptionB()

    if (focusTargetId) {
      const target = document.getElementById(focusTargetId)
      if (target) {
        target.scrollIntoView({ behavior: 'auto', block: 'center' })
        if (typeof target.focus === 'function') {
          target.focus()
        }
      }
    }
  }

  const updateLiveEstimateOnly = () => {
    const estimate = computeEstimate()
    const priceEl = document.getElementById('summary-total-price')
    const daysEl = document.getElementById('summary-total-days')
    if (priceEl) priceEl.textContent = formatRupiah(estimate.totalAmount)
    if (daysEl) daysEl.textContent = `${estimate.totalTurnaroundDays} hari kerja`
  }

  const collectValidationErrors = () => {
    const service = getActiveService()
    const errors = {}
    let firstFocusId = null

    if (!state.draft.description.trim()) {
      errors.description = 'Isi ringkasan karya yang kamu butuhkan dulu.'
      firstFocusId = 'core-description'
    }

    for (const field of service.fields.filter(f => f.required)) {
      if (field.type === 'text') {
        const val = (state.draft.answers[field.id] || '').trim()
        if (val.length < (field.minLength || 1)) {
          errors[field.id] =
            `Isi ${field.label.toLowerCase()} minimal ${field.minLength || 1} karakter.`
          firstFocusId = firstFocusId || `field-${field.id}`
        }
      } else if (field.type === 'files') {
        const count = getActiveAttachments().filter(att => att.fieldId === field.id).length
        if (count === 0) {
          errors[field.id] = 'Unggah minimal 1 file untuk pertanyaan ini.'
          firstFocusId = firstFocusId || `field-${field.id}`
        }
      }
    }

    if (state.scenario === 'changed' && !state.reconfirmedChange) {
      errors.reconfirm = 'Centang konfirmasi perubahan layanan sebelum mengirim.'
      firstFocusId = firstFocusId || 'reconfirm-checkbox'
    }

    return { errors, firstFocusId }
  }

  const handleSubmit = () => {
    const expired = getExpiredAttachments()
    if (expired.length > 0) {
      announceAlert(`Unggah ulang ${expired[0].name} dulu sebelum mengirim brief.`)
      showToast(`Unggah ulang ${expired[0].name} dulu. File lain tetap aman.`, true)
      if (state.option === 'b') state.step = 4
      render(`file-item-${expired[0].id}`)
      return
    }

    const { errors, firstFocusId } = collectValidationErrors()
    if (Object.keys(errors).length > 0) {
      state.validationErrors = errors
      announceAlert('Masih ada bagian yang perlu dilengkapi sebelum brief dikirim.')
      if (
        state.option === 'b' &&
        (errors.description || errors.print_size || errors.project_title)
      ) {
        state.step = 1
      }
      render(firstFocusId)
      return
    }

    state.validationErrors = {}
    state.submitted = true
    announceStatus('Simulasi pengiriman brief berhasil.')
    showToast('Brief terkirim (simulasi Tahap 1).')
    render('page-heading')
  }

  const handleAddonStep = (addOnId, delta) => {
    const def = getActiveService().standaloneAddOns.find(a => a.id === addOnId)
    if (!def) return
    const current = state.draft.standaloneQty[addOnId] || 0
    const next = Math.max(0, Math.min(def.maxQuantity, current + delta))
    state.draft.standaloneQty[addOnId] = next
    state.submitted = false
    render()
    announceStatus(`${def.label} diubah menjadi ${next}.`)
  }

  const handleReuploadFile = fileId => {
    const att = state.draft.attachments.find(item => item.id === fileId)
    if (!att) return
    att.expired = false
    att.uploadDoneAfterLinkTimeout = false
    state.submitted = false
    showToast(`${att.name} selesai diunggah ulang. File lain tetap utuh.`)
    announceStatus(`${att.name} berhasil diunggah ulang dan tersimpan privat.`)
    render(`file-item-${att.id}`)
  }

  const handleRemoveFile = fileId => {
    const removed = state.draft.attachments.find(item => item.id === fileId)
    state.draft.attachments = state.draft.attachments.filter(item => item.id !== fileId)
    state.submitted = false
    if (removed) {
      showToast(`${removed.name} dihapus dari draft.`)
      announceStatus(`${removed.name} dihapus.`)
    }
    render()
  }

  const handleAddFile = scope => {
    if (getActiveAttachments().length >= MAX_FILES_TOTAL) {
      showToast('Batas 5 file tercapai. Hapus satu file dulu kalau ingin mengganti.', true)
      announceAlert('Batas maksimal 5 file per brief sudah tercapai.')
      return
    }
    const fieldId = scope === 'general' ? null : scope
    if (fieldId) {
      const field = getActiveService().fields.find(f => f.id === fieldId)
      const countInField = getActiveAttachments().filter(a => a.fieldId === fieldId).length
      if (field && countInField >= field.maxFiles) {
        showToast(`Maksimal ${field.maxFiles} file untuk pertanyaan ${field.label}.`, true)
        return
      }
    }
    const sample = SAMPLE_EXTRA_FILES[state.sampleCounter % SAMPLE_EXTRA_FILES.length]
    state.sampleCounter += 1
    state.draft.attachments.push({
      id: `att-added-${state.sampleCounter}`,
      name: sample.name,
      expired: false,
      fieldId,
      meta: sample.meta,
      uploadDoneAfterLinkTimeout: false,
    })
    state.submitted = false
    showToast(`${sample.name} tersimpan privat.`)
    announceStatus(`${sample.name} berhasil ditambahkan.`)
    render()
  }

  const handleSwitchOption = option => {
    state.option = option
    if (option === 'b' && (state.scenario === 'expired' || state.scenario === 'changed')) {
      state.step = 4
    }
    render('page-heading')
    announceStatus(
      option === 'a'
        ? 'Menampilkan Opsi A: 2 kolom dengan ringkasan sticky.'
        : 'Menampilkan Opsi B: 4 langkah terpandu.',
    )
  }

  const handleGotoStep = (stepStr, focusAfter) => {
    const nextStep = Number(stepStr)
    if (nextStep < 1 || nextStep > 4) return
    state.step = nextStep
    render(focusAfter || 'page-heading')
    announceStatus(`Pindah ke langkah ${nextStep} dari 4.`)
  }

  const handleNavAction = target => {
    if (target.hasAttribute('data-noop-link')) {
      showToast('Tautan kembali ke halaman detail layanan (simulasi Tahap 1).')
      return true
    }
    if (target.hasAttribute('data-dismiss-toast')) {
      const region = document.getElementById('toast-region')
      if (region) region.innerHTML = ''
      return true
    }
    if (target.dataset.option) {
      handleSwitchOption(target.dataset.option)
      return true
    }
    if (target.dataset.scenario) {
      applyScenario(target.dataset.scenario)
      render('page-heading')
      return true
    }
    if (target.dataset.gotoStep) {
      handleGotoStep(target.dataset.gotoStep, target.dataset.focusAfter)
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

  const handleClick = event => {
    const target = event.target.closest('button, a')
    if (!target) return
    if (target.hasAttribute('data-noop-link')) event.preventDefault()
    if (handleNavAction(target)) return

    if (target.dataset.addonStep) {
      handleAddonStep(target.dataset.addonStep, Number(target.dataset.delta || 0))
    } else if (target.dataset.reuploadFile) {
      handleReuploadFile(target.dataset.reuploadFile)
    } else if (target.dataset.removeFile) {
      handleRemoveFile(target.dataset.removeFile)
    } else if (target.dataset.addFile) {
      handleAddFile(target.dataset.addFile)
    } else if (target.hasAttribute('data-submit-brief')) {
      handleSubmit()
    }
  }

  const handleChoiceChange = target => {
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
    state.submitted = false
    render()
    const estimate = computeEstimate()
    announceStatus(
      `Estimasi sementara diperbarui menjadi ${formatRupiah(estimate.totalAmount)} dan ${estimate.totalTurnaroundDays} hari kerja.`,
    )
  }

  const handleChange = event => {
    const target = event.target
    if (!(target instanceof HTMLInputElement)) return

    if (target.hasAttribute('data-reconfirm-toggle')) {
      state.reconfirmedChange = target.checked
      delete state.validationErrors.reconfirm
      state.submitted = false
      render()
      return
    }

    if (target.dataset.answerChoice) {
      handleChoiceChange(target)
    }
  }

  document.addEventListener('click', handleClick)
  document.addEventListener('change', handleChange)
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
      state.submitted = false
      return
    }
    if (target.dataset.answerText) {
      state.draft.answers[target.dataset.answerText] = target.value
      delete state.validationErrors[target.dataset.answerText]
      state.submitted = false
      updateLiveEstimateOnly()
    }
  })

  const params = new URLSearchParams(window.location.search)
  const initialOption = params.get('option')
  const initialScenario = params.get('scenario')
  const initialStep = Number(params.get('step'))
  if (initialOption === 'a' || initialOption === 'b') state.option = initialOption
  if (
    initialScenario === 'normal' ||
    initialScenario === 'expired' ||
    initialScenario === 'changed'
  ) {
    applyScenario(initialScenario)
  }
  if (state.option === 'b' && initialStep >= 1 && initialStep <= 4) state.step = initialStep

  render()
})()
