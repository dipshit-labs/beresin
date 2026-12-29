;(function initRequestFormBuilderPrototype() {
  'use strict'

  const idrFormatter = new Intl.NumberFormat('id-ID')
  const MAX_TOTAL_BRIEF_FILES = 5
  const MAX_FILE_SIZE_BYTES = 10000000
  const MAX_TEXT_LEN = 10000

  const ALLOWED_MIMES = [
    { label: 'PNG', value: 'image/png' },
    { label: 'JPG', value: 'image/jpeg' },
    { label: 'WebP', value: 'image/webp' },
    { label: 'PDF', value: 'application/pdf' },
  ]

  const FIELD_TYPES = [
    { key: 'short_text', answerType: 'text', label: 'Teks singkat', textStyle: 'short_text' },
    { key: 'long_text', answerType: 'text', label: 'Teks panjang', textStyle: 'long_text' },
    {
      key: 'single_choice',
      answerType: 'choice',
      label: 'Pilihan tunggal',
      selectionMode: 'single',
    },
    {
      key: 'multiple_choice',
      answerType: 'choice',
      label: 'Pilihan ganda',
      selectionMode: 'multiple',
    },
    { key: 'number', answerType: 'number', label: 'Angka' },
    { key: 'date', answerType: 'date', label: 'Tanggal' },
    { key: 'files', answerType: 'files', label: 'Upload file' },
  ]

  const CORE_BRIEF_FIELDS = [
    { name: 'Ringkasan kebutuhan', hint: 'Deskripsi utama proyek dari klien' },
    { name: 'Target tanggal selesai', hint: 'Tanggal harapan selesai (opsional)' },
    { name: 'Perkiraan anggaran', hint: 'Angka IDR dari klien (opsional)' },
    { name: 'Lampiran umum brief', hint: 'Berbagi kuota gabungan 5 file per brief' },
    { name: 'Identitas akun & revisi layanan', hint: 'Diisi otomatis dari akun klien dan sistem' },
  ]

  // Read-only Service catalog pricing basis (configured in Service authoring #123; never edited here).
  // Private quote_only options and agentGuidance are excluded from the picker and Client preview.
  const SERVICE_INFO = {
    basePrice: 500000,
    baseTurnaroundDays: 5,
    designerName: 'Nadia Prasetyo',
    excludedPrivateCount: 2,
    serviceId: '21000000-0000-4000-8000-000000000001',
    serviceRevision: 2,
    title: 'Poster Konser A3 · 300 DPI',
    workspaceName: 'Studio Nadia',
    publicAddOns: [
      {
        addOnId: '61000000-0000-4000-8000-000000000001',
        amount: 0,
        extraDays: 0,
        groupId: '60000000-0000-4000-8000-000000000001',
        groupLabel: 'Lisensi pemakaian',
        groupRequired: true,
        groupSelectionMode: 'single',
        label: 'Pemakaian personal',
        priceSummary: 'Termasuk di harga dasar',
        unitKind: 'fixed',
      },
      {
        addOnId: '61000000-0000-4000-8000-000000000002',
        basisPoints: 2000,
        extraDays: 2,
        groupId: '60000000-0000-4000-8000-000000000001',
        groupLabel: 'Lisensi pemakaian',
        groupRequired: true,
        groupSelectionMode: 'single',
        label: 'Pemakaian komersial',
        priceSummary: '+20% dari harga dasar · +2 hari kerja',
        unitKind: 'percentage',
      },
      {
        addOnId: '61000000-0000-4000-8000-000000000003',
        amount: 75000,
        extraDays: 0,
        groupId: '60000000-0000-4000-8000-000000000002',
        groupLabel: 'Tambahan opsional',
        groupRequired: false,
        groupSelectionMode: 'multiple',
        label: 'File sumber siap edit (AI/PSD)',
        priceSummary: '+Rp75.000',
        unitKind: 'fixed',
      },
      {
        addOnId: '61000000-0000-4000-8000-000000000004',
        amount: 100000,
        extraDays: 0,
        groupId: '60000000-0000-4000-8000-000000000002',
        groupLabel: 'Tambahan opsional',
        groupRequired: false,
        groupSelectionMode: 'multiple',
        label: 'Penanganan cepat',
        priceSummary: '+Rp100.000',
        unitKind: 'fixed',
      },
    ],
  }

  function createBaselineFields() {
    return [
      {
        answerType: 'text',
        constraints: { maxLength: 120, minLength: 3 },
        description: 'Nama singkat acara atau rilis untuk poster.',
        fieldId: '30000000-0000-4000-8000-000000000001',
        label: 'Judul proyek',
        presentation: { placeholder: 'Poster Konser Akustik Sore', textStyle: 'short_text' },
        required: true,
      },
      {
        answerType: 'choice',
        description: 'Pilih cakupan pemakaian agar terhubung ke add-on publik layanan.',
        fieldId: '30000000-0000-4000-8000-000000000003',
        label: 'Lisensi pemakaian',
        presentation: { helpText: 'Terhubung ke add-on publik yang kamu atur di layanan.' },
        required: true,
        selectionMode: 'single',
        options: [
          {
            description: 'Untuk unggahan non-komersial atau dokumentasi pribadi.',
            label: 'Pemakaian personal',
            linkedAddOnId: '61000000-0000-4000-8000-000000000001',
            optionId: '40000000-0000-4000-8000-000000000001',
          },
          {
            description: 'Termasuk cetak berbayar dan promosi tiket acara.',
            label: 'Pemakaian komersial',
            linkedAddOnId: '61000000-0000-4000-8000-000000000002',
            optionId: '40000000-0000-4000-8000-000000000002',
          },
        ],
      },
      {
        answerType: 'choice',
        constraints: { maxSelections: 3, minSelections: 1 },
        description: 'Pilih format atau kanal yang akan dipakai klien.',
        fieldId: '30000000-0000-4000-8000-000000000004',
        label: 'Kebutuhan kanal & file',
        presentation: { helpText: 'Pilih 1 sampai 3 kebutuhan.' },
        required: true,
        selectionMode: 'multiple',
        options: [
          {
            description: '',
            label: 'Poster cetak A3',
            linkedAddOnId: '',
            optionId: '40000000-0000-4000-8000-000000000011',
          },
          {
            description: '',
            label: 'Aset media sosial',
            linkedAddOnId: '',
            optionId: '40000000-0000-4000-8000-000000000012',
          },
          {
            description: 'Opsi ini otomatis mengaktifkan add-on terkait satu kali.',
            label: 'File sumber siap edit',
            linkedAddOnId: '61000000-0000-4000-8000-000000000003',
            optionId: '40000000-0000-4000-8000-000000000013',
          },
        ],
      },
      {
        answerType: 'number',
        constraints: { integerOnly: true, max: 10, min: 1 },
        description: 'Jumlah variasi ukuran atau komposisi yang diminta.',
        fieldId: '30000000-0000-4000-8000-000000000005',
        label: 'Jumlah varian poster',
        presentation: { placeholder: '2', unitLabel: 'poster' },
        required: true,
      },
      {
        answerType: 'text',
        constraints: { maxLength: 500, minLength: 1 },
        description: 'Ceritakan suasana visual, palet warna, atau tipografi yang disukai.',
        fieldId: '30000000-0000-4000-8000-000000000002',
        label: 'Catatan nuansa & warna',
        required: false,
        presentation: {
          placeholder: 'Nuansa senja hangat dengan huruf tulisan tangan yang kontras',
          textStyle: 'long_text',
        },
      },
      {
        answerType: 'date',
        constraints: { maxDate: '2027-06-30', minDate: '2027-01-10' },
        description: 'Tanggal publikasi atau pelaksanaan acara.',
        fieldId: '30000000-0000-4000-8000-000000000006',
        label: 'Tanggal acara',
        presentation: { placeholder: 'YYYY-MM-DD' },
        required: false,
      },
      {
        answerType: 'files',
        description: 'Unggah moodboard, sketsa awal, atau contoh warna.',
        fieldId: '30000000-0000-4000-8000-000000000007',
        label: 'Referensi visual & gaya',
        presentation: { helpText: 'Maksimal 2 file, berbagi kuota gabungan 5 file per brief.' },
        required: true,
        constraints: {
          allowedContentTypes: ['image/png', 'image/jpeg', 'image/webp', 'application/pdf'],
          maxFiles: 2,
          maxSizeBytes: 10000000,
        },
      },
    ]
  }

  function clone(obj) {
    return JSON.parse(JSON.stringify(obj))
  }

  function formatRupiah(amount) {
    const safe = Number.isFinite(amount) ? Math.max(0, Math.trunc(amount)) : 0
    return `Rp${idrFormatter.format(safe)}`
  }

  function resolveAddOnUnitAmount(addOn) {
    if (!addOn) return 0
    if (addOn.unitKind === 'percentage') {
      return Math.floor((SERVICE_INFO.basePrice * addOn.basisPoints + 5000) / 10000)
    }
    return addOn.amount || 0
  }

  function escapeHtml(text) {
    return String(text ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;')
  }

  function getFieldTypeKey(field) {
    if (field.answerType === 'text') {
      return field.presentation && field.presentation.textStyle === 'long_text'
        ? 'long_text'
        : 'short_text'
    }
    if (field.answerType === 'choice') {
      return field.selectionMode === 'multiple' ? 'multiple_choice' : 'single_choice'
    }
    return field.answerType
  }

  function getFieldTypeLabel(field) {
    const key = getFieldTypeKey(field)
    const found = FIELD_TYPES.find(item => item.key === key)
    return found ? found.label : 'Pertanyaan'
  }

  function getPublicAddOn(addOnId) {
    if (!addOnId) return null
    return SERVICE_INFO.publicAddOns.find(item => item.addOnId === addOnId) || null
  }

  function createPseudoUuid(prefix, seq) {
    return `${prefix}-0000-4000-8000-${String(seq).padStart(12, '0')}`
  }

  function iconSvg(name, size) {
    const s = size || 16
    const paths = {
      arrowDown: '<path d="m6 9 6 6 6-6"/>',
      arrowUp: '<path d="m18 15-6-6-6 6"/>',
      chevronDown: '<path d="m6 9 6 6 6-6"/>',
      eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
      link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
      lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
      menu: '<path d="M4 7h16"/><path d="M4 12h16"/><path d="M4 17h16"/>',
      panelLeft: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
      plus: '<path d="M12 5v14"/><path d="M5 12h14"/>',
      briefcase:
        '<rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"/>',
      gitCompare:
        '<circle cx="18" cy="18" r="3"/><circle cx="6" cy="6" r="3"/><path d="M13 6h3a2 2 0 0 1 2 2v7"/><path d="M11 18H8a2 2 0 0 1-2-2V9"/>',
      inbox:
        '<polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
      layers:
        '<polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/>',
      settings:
        '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
      trash:
        '<polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>',
      upload:
        '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>',
    }
    return `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" width="${s}" height="${s}">${paths[name] || ''}</svg>`
  }

  function createDefaultPreviewAnswers() {
    return {
      '30000000-0000-4000-8000-000000000001': 'Poster Konser Akustik Sore',
      '30000000-0000-4000-8000-000000000002': 'Nuansa hangat dengan ilustrasi gitar akustik.',
      '30000000-0000-4000-8000-000000000003': ['40000000-0000-4000-8000-000000000002'],
      '30000000-0000-4000-8000-000000000005': '2',
      '30000000-0000-4000-8000-000000000006': '2027-02-14',
      '30000000-0000-4000-8000-000000000004': [
        '40000000-0000-4000-8000-000000000011',
        '40000000-0000-4000-8000-000000000013',
      ],
    }
  }

  function createInitialState() {
    const params = new URLSearchParams(window.location.search)
    if (params.get('capture') === 'clean') {
      document.body.classList.add('capture-clean')
    }
    const baselineFields = createBaselineFields()
    const fields = clone(baselineFields)

    return {
      activePreset: 'default',
      baselineFields,
      coreFieldsOpen: false,
      desktopTab: 'edit',
      fields,
      intakeOpen: true,
      lastDeleted: null,
      mobilePane: 'list',
      newFieldType: 'short_text',
      nextSeq: 30,
      pendingDeleteFieldId: null,
      previewAnswers: createDefaultPreviewAnswers(),
      previewStandaloneRush: false,
      savedTimeLabel: '',
      saveState: 'edited',
      selectedFieldId: fields[1].fieldId,
      showValidationSummary: false,
      sidebarExpanded: false,
    }
  }

  const state = createInitialState()
  const appRoot = document.getElementById('app-root')
  const liveStatus = document.getElementById('live-status')
  const toastRegion = document.getElementById('toast-region')
  const drawerBackdrop = document.getElementById('drawer-backdrop')
  const mobileDrawer = document.getElementById('mobile-drawer')
  const mobileDrawerBody = document.getElementById('mobile-drawer-body')
  const deleteBackdrop = document.getElementById('delete-backdrop')
  const deleteDialog = document.getElementById('delete-dialog')
  const deleteDialogTitle = document.getElementById('delete-dialog-title')
  const deleteDialogDesc = document.getElementById('delete-dialog-desc')
  const inspectorFab = document.getElementById('inspector-fab')
  const inspectorBackdrop = document.getElementById('inspector-backdrop')
  const inspectorDrawer = document.getElementById('inspector-drawer')
  const inspectorBody = document.getElementById('inspector-body')

  let lastOverlayTrigger = null
  let saveTimer = null

  function announce(message) {
    liveStatus.textContent = ''
    window.requestAnimationFrame(() => {
      liveStatus.textContent = message
    })
  }

  function showToast(message, undoHandler) {
    toastRegion.innerHTML = ''
    const el = document.createElement('div')
    el.className = 'toast'
    const undoBtnHtml = undoHandler
      ? '<button type="button" class="toast-action-btn" data-toast-undo>Urungkan</button>'
      : ''
    el.innerHTML = `
      <span>${escapeHtml(message)}</span>
      <span class="toast-actions">
        ${undoBtnHtml}
        <button type="button" class="toast-close" aria-label="Tutup notifikasi">Tutup</button>
      </span>
    `
    if (undoHandler) {
      el.querySelector('[data-toast-undo]').addEventListener('click', () => {
        el.remove()
        undoHandler()
      })
    }
    el.querySelector('.toast-close').addEventListener('click', () => el.remove())
    toastRegion.appendChild(el)
    announce(message)
  }

  function collectChoiceLinksForField(field, usageMap, unavailableRefs) {
    if (field.answerType !== 'choice' || !Array.isArray(field.options)) return
    for (const opt of field.options) {
      if (!opt.linkedAddOnId) continue
      if (!getPublicAddOn(opt.linkedAddOnId)) {
        unavailableRefs.add(`${field.fieldId}:${opt.optionId}`)
        continue
      }
      const list = usageMap.get(opt.linkedAddOnId) || []
      list.push({
        fieldId: field.fieldId,
        fieldLabel: field.label || 'Pertanyaan tanpa judul',
        optionId: opt.optionId,
        optionLabel: opt.label || 'Opsi tanpa label',
      })
      usageMap.set(opt.linkedAddOnId, list)
    }
  }

  function analyzeAddOnLinks() {
    const usageMap = new Map()
    const unavailableRefs = new Set()
    for (const field of state.fields) {
      collectChoiceLinksForField(field, usageMap, unavailableRefs)
    }
    const duplicateOptionKeys = new Set()
    for (const refs of usageMap.values()) {
      if (refs.length <= 1) continue
      for (const ref of refs) {
        duplicateOptionKeys.add(`${ref.fieldId}:${ref.optionId}`)
      }
    }
    return { duplicateOptionKeys, unavailableRefs, usageMap }
  }

  function computeFileBudget() {
    let contextualTotal = 0
    let fileFieldCount = 0
    for (const field of state.fields) {
      if (field.answerType === 'files') {
        fileFieldCount += 1
        contextualTotal += Math.max(0, Number(field.constraints && field.constraints.maxFiles) || 0)
      }
    }
    return {
      contextualTotal,
      fileFieldCount,
      generalRemaining: Math.max(0, MAX_TOTAL_BRIEF_FILES - contextualTotal),
      isOver: contextualTotal > MAX_TOTAL_BRIEF_FILES,
    }
  }

  function validateTextField(field, errors) {
    const c = field.constraints || {}
    const min = Number(c.minLength)
    const max = Number(c.maxLength)
    if (c.minLength !== '' && (min < 1 || min > MAX_TEXT_LEN)) {
      errors.range = 'Minimal karakter harus antara 1 sampai 10.000.'
    } else if (c.maxLength !== '' && (max < 1 || max > MAX_TEXT_LEN)) {
      errors.range = 'Maksimal karakter harus antara 1 sampai 10.000.'
    } else if (min > 0 && max > 0 && min > max) {
      errors.range = 'Batas minimal karakter tidak boleh melebihi batas maksimal.'
    }
  }

  function validateChoiceField(field, errors, linksAnalysis) {
    const opts = field.options || []
    if (opts.length < 1) {
      errors.options = 'Tambahkan minimal 1 opsi pilihan.'
    }
    if (opts.some(o => !String(o.label || '').trim())) {
      errors.optionLabels = 'Semua opsi pilihan wajib punya label.'
    }
    if (field.selectionMode === 'multiple' && field.constraints) {
      const min = Number(field.constraints.minSelections || 0)
      const max = Number(field.constraints.maxSelections || 0)
      if (min < 1 || max < 1) {
        errors.range = 'Minimal dan maksimal pilihan minimal bernilai 1.'
      } else if (min > max) {
        errors.range = 'Minimal pilihan tidak boleh melebihi maksimal pilihan.'
      } else if (max > opts.length) {
        errors.range = `Maksimal pilihan (${max}) melebihi jumlah opsi tersedia (${opts.length}).`
      }
    }
    for (const opt of opts) {
      const key = `${field.fieldId}:${opt.optionId}`
      if (linksAnalysis.duplicateOptionKeys.has(key)) {
        errors.links = 'Ada add-on publik yang ditautkan ganda di lebih dari satu opsi.'
      } else if (linksAnalysis.unavailableRefs.has(key)) {
        errors.links = 'Ada opsi yang masih menautkan add-on yang sudah tidak tersedia.'
      }
    }
  }

  function validateFilesField(field, errors) {
    const c = field.constraints || {}
    if (!Array.isArray(c.allowedContentTypes) || c.allowedContentTypes.length === 0) {
      errors.mimes = 'Pilih minimal 1 format file (PNG, JPG, WebP, atau PDF).'
    }
    const maxF = Number(c.maxFiles || 0)
    if (maxF < 1 || maxF > 5) {
      errors.range = 'Maksimal file per pertanyaan harus antara 1 sampai 5.'
    }
    const bytes = Number(c.maxSizeBytes || 0)
    if (bytes < 1 || bytes > MAX_FILE_SIZE_BYTES) {
      errors.size = 'Batas ukuran file harus antara 1 byte sampai 10 MB (10.000.000 byte).'
    }
  }

  function validateField(field, linksAnalysis) {
    const errors = {}
    if (!String(field.label || '').trim()) {
      errors.label = 'Tulis judul pertanyaan terlebih dulu.'
    }
    if (field.answerType === 'text') {
      validateTextField(field, errors)
    } else if (field.answerType === 'choice') {
      validateChoiceField(field, errors, linksAnalysis)
    } else if (field.answerType === 'files') {
      validateFilesField(field, errors)
    } else if (field.answerType === 'number') {
      const c = field.constraints || {}
      if (c.min !== '' && c.max !== '' && Number(c.min) > Number(c.max)) {
        errors.range = 'Batas angka minimal tidak boleh lebih besar dari maksimal.'
      }
    } else if (field.answerType === 'date') {
      const c = field.constraints || {}
      if (c.minDate && c.maxDate && c.minDate > c.maxDate) {
        errors.range = 'Tanggal paling awal tidak boleh setelah tanggal paling akhir.'
      }
    }
    return errors
  }

  function collectFormValidationIssues(linksAnalysis) {
    const issues = []
    const budget = computeFileBudget()
    if (budget.isOver) {
      const firstFileField = state.fields.find(f => f.answerType === 'files')
      issues.push({
        fieldId: firstFileField ? firstFileField.fieldId : null,
        focusTarget: firstFileField ? `#files-max-${firstFileField.fieldId}` : null,
        message: `Total batas upload di form (${budget.contextualTotal} file) melewati kuota gabungan 5 file per brief.`,
      })
    }
    for (const field of state.fields) {
      const errs = validateField(field, linksAnalysis)
      const firstMsg = Object.values(errs)[0]
      if (!firstMsg) continue
      issues.push({
        fieldId: field.fieldId,
        focusTarget: errs.label ? `#label-${field.fieldId}` : `#editor-panel`,
        message: `${field.label || 'Pertanyaan tanpa judul'}: ${firstMsg}`,
      })
    }
    return issues
  }

  function diffChoiceOptions(base, curr, compatible, breaking) {
    const currOpts = new Map((curr.options || []).map(o => [o.optionId, o]))
    for (const baseOpt of base.options || []) {
      const nextOpt = currOpts.get(baseOpt.optionId)
      if (!nextOpt) {
        breaking.push(
          `Opsi "${baseOpt.label}" pada "${curr.label}" dihapus. Klien yang memilihnya harus memilih ulang.`,
        )
      } else if ((baseOpt.linkedAddOnId || '') !== (nextOpt.linkedAddOnId || '')) {
        breaking.push(
          `Tautan add-on opsi "${nextOpt.label}" berubah. Klien perlu konfirmasi ulang dengan key pengiriman baru.`,
        )
      } else if (baseOpt.label !== nextOpt.label) {
        compatible.push(`Label opsi "${nextOpt.label}" diperbarui tanpa mengubah identitas opsi.`)
      }
    }
  }

  function diffTightenedConstraints(base, curr, breaking) {
    const bc = base.constraints || {}
    const cc = curr.constraints || {}
    if (
      base.answerType === 'choice' &&
      base.selectionMode === 'multiple' &&
      (cc.minSelections > bc.minSelections || cc.maxSelections < bc.maxSelections)
    ) {
      breaking.push(`Batas jumlah pilihan pada "${curr.label}" diperketat.`)
    }
    if (
      base.answerType === 'files' &&
      (cc.maxFiles < bc.maxFiles ||
        cc.maxSizeBytes < bc.maxSizeBytes ||
        bc.allowedContentTypes.some(m => !cc.allowedContentTypes.includes(m)))
    ) {
      breaking.push(`Batas upload pada "${curr.label}" diperketat. Lampiran lama bisa gugur.`)
    }
    if (
      base.answerType === 'number' &&
      ((bc.min !== '' && cc.min > bc.min) ||
        (bc.max !== '' && cc.max < bc.max) ||
        (!bc.integerOnly && cc.integerOnly))
    ) {
      breaking.push(`Rentang angka pada "${curr.label}" diperketat.`)
    }
    if (
      base.answerType === 'text' &&
      (cc.minLength > bc.minLength || cc.maxLength < bc.maxLength)
    ) {
      breaking.push(`Batas panjang karakter pada "${curr.label}" diperketat.`)
    }
    if (
      base.answerType === 'date' &&
      ((bc.minDate && cc.minDate > bc.minDate) || (bc.maxDate && cc.maxDate < bc.maxDate))
    ) {
      breaking.push(`Rentang tanggal pada "${curr.label}" diperketat.`)
    }
  }

  function diffExistingField(base, curr, compatible, breaking) {
    const typeChanged =
      base.answerType !== curr.answerType ||
      (base.answerType === 'choice' && base.selectionMode !== curr.selectionMode)
    if (typeChanged) {
      breaking.push(
        `Tipe "${curr.label}" berubah. Jawaban lama klien tidak kompatibel dan harus diisi ulang.`,
      )
      return
    }
    if (base.label !== curr.label || (base.description || '') !== (curr.description || '')) {
      compatible.push(
        `Label atau catatan "${curr.label}" diperbarui. Nilai jawaban draft klien tetap aman.`,
      )
    }
    if (base.answerType === 'text' && base.presentation.textStyle !== curr.presentation.textStyle) {
      compatible.push(
        `Tampilan "${curr.label}" ditukar antara teks singkat dan panjang. Teks draft tetap aman.`,
      )
    }
    if (!base.required && curr.required) {
      breaking.push(
        `Pertanyaan "${curr.label}" diubah menjadi wajib. Klien yang belum mengisi harus melengkapinya.`,
      )
    }
    if (base.answerType === 'choice') {
      diffChoiceOptions(base, curr, compatible, breaking)
    }
    diffTightenedConstraints(base, curr, breaking)
  }

  function computeRevisionDiff() {
    const baseById = new Map(state.baselineFields.map(f => [f.fieldId, f]))
    const currById = new Map(state.fields.map(f => [f.fieldId, f]))
    const compatible = []
    const breaking = []

    const baseOrder = state.baselineFields.filter(f => currById.has(f.fieldId)).map(f => f.fieldId)
    const currOrder = state.fields.filter(f => baseById.has(f.fieldId)).map(f => f.fieldId)
    if (baseOrder.join(',') !== currOrder.join(',')) {
      compatible.push(
        'Urutan pertanyaan diubah. Jawaban draft klien tetap cocok lewat identitas field stabil.',
      )
    }

    for (const [id, base] of baseById.entries()) {
      const curr = currById.get(id)
      if (!curr) {
        breaking.push(`Pertanyaan "${base.label}" dihapus. Jawaban draft klien akan dilepas.`)
      } else {
        diffExistingField(base, curr, compatible, breaking)
      }
    }

    for (const [id, curr] of currById.entries()) {
      if (baseById.has(id)) continue
      if (curr.required) {
        breaking.push(
          `Pertanyaan wajib baru "${curr.label}" ditambahkan. Klien harus melengkapinya sebelum kirim ulang.`,
        )
      } else {
        compatible.push(`Pertanyaan opsional baru "${curr.label}" ditambahkan.`)
      }
    }

    return { breaking, compatible }
  }

  function collectDerivedAddOnsFromField(field, derivedMap) {
    if (field.answerType !== 'choice') return
    const selectedIds = state.previewAnswers[field.fieldId] || []
    for (const opt of field.options || []) {
      if (!selectedIds.includes(opt.optionId) || !opt.linkedAddOnId) continue
      const addOn = getPublicAddOn(opt.linkedAddOnId)
      if (!addOn || derivedMap.has(addOn.addOnId)) continue
      derivedMap.set(addOn.addOnId, {
        addOn,
        amount: resolveAddOnUnitAmount(addOn),
        extraDays: addOn.extraDays || 0,
        source: 'linked_choice',
      })
    }
  }

  function computePreviewEstimate() {
    const derivedMap = new Map()
    for (const field of state.fields) {
      collectDerivedAddOnsFromField(field, derivedMap)
    }
    const lines = Array.from(derivedMap.values())
    const rushAddOn = getPublicAddOn('61000000-0000-4000-8000-000000000004')
    const rushAlreadyLinked = Boolean(rushAddOn && derivedMap.has(rushAddOn.addOnId))
    if (state.previewStandaloneRush && rushAddOn && !rushAlreadyLinked) {
      lines.push({
        addOn: rushAddOn,
        amount: resolveAddOnUnitAmount(rushAddOn),
        extraDays: rushAddOn.extraDays || 0,
        source: 'standalone',
      })
    }
    const addOnsSubtotal = lines.reduce((sum, item) => sum + item.amount, 0)
    const extraDaysTotal = lines.reduce((sum, item) => sum + item.extraDays, 0)
    return {
      lines,
      rushAlreadyLinked,
      totalAmount: SERVICE_INFO.basePrice + addOnsSubtotal,
      totalDays: SERVICE_INFO.baseTurnaroundDays + extraDaysTotal,
    }
  }

  function renderNavItemsHtml() {
    const items = [
      { active: false, icon: 'inbox', label: 'Inbox' },
      { active: false, icon: 'briefcase', label: 'Project' },
      { active: true, icon: 'layers', label: 'Layanan' },
      { active: false, icon: 'settings', label: 'Pengaturan' },
    ]
    return items
      .map(
        item => `
      <button
        type="button"
        class="nav-item${item.active ? ' is-active' : ''}"
        ${item.active ? 'aria-current="page"' : ''}
        data-nav-stub="${item.label}"
        title="${item.label}"
      >
        ${iconSvg(item.icon, 18)}
        <span class="nav-label">${item.label}</span>
      </button>
    `,
      )
      .join('')
  }

  function renderHeaderStatusBadgeHtml() {
    if (state.saveState === 'pending') {
      return '<span class="status-pill header-status-desktop"><span class="spinner" aria-hidden="true"></span>Menyimpan...</span>'
    }
    if (state.saveState === 'saved') {
      return `<span class="status-pill is-success header-status-desktop">Tersimpan · ${escapeHtml(state.savedTimeLabel || '14.20 WIB')}</span>`
    }
    if (state.saveState === 'error') {
      return '<span class="status-pill is-danger header-status-desktop">Perlu perbaikan</span>'
    }
    return '<span class="status-pill header-status-desktop">Belum disimpan · Rev 2</span>'
  }

  function renderHeaderHtml() {
    const isPending = state.saveState === 'pending'
    return `
      <header class="slim-header">
        <div class="header-left">
          <button
            type="button"
            class="icon-btn mobile-menu-btn"
            id="open-mobile-drawer"
            aria-label="Buka menu workspace"
            aria-controls="mobile-drawer"
            aria-expanded="false"
          >
            ${iconSvg('menu', 18)}
          </button>
          <a class="brand-link" href="#main-stage" aria-label="Beresin Workspace">
            <img class="brand-mark" src="./assets/beresin-mark.svg" alt="" width="26" height="26" />
            <span class="brand-wordmark">beresin</span>
          </a>
          <button
            type="button"
            class="icon-btn desktop-collapse-btn"
            id="toggle-sidebar"
            aria-label="${state.sidebarExpanded ? 'Lipat sidebar' : 'Perluas sidebar'}"
            aria-expanded="${state.sidebarExpanded ? 'true' : 'false'}"
          >
            ${iconSvg('panelLeft', 18)}
          </button>
          <span class="header-divider" aria-hidden="true"></span>
          <nav class="breadcrumb" aria-label="Lokasi halaman">
            <span class="breadcrumb-root">Layanan</span>
            <span class="breadcrumb-sep" aria-hidden="true">/</span>
            <span class="breadcrumb-current">${escapeHtml(SERVICE_INFO.title)} · Request Form</span>
            <span class="breadcrumb-mobile-short">Request Form</span>
          </nav>
        </div>
        <div class="header-right" id="header-right-slot">
          ${renderHeaderStatusBadgeHtml()}
          <button
            type="button"
            class="btn btn-primary btn-sm"
            id="btn-save-draft"
            ${isPending ? 'disabled' : ''}
          >
            ${isPending ? '<span class="spinner" aria-hidden="true"></span><span>Menyimpan...</span>' : 'Simpan draft'}
          </button>
        </div>
      </header>
    `
  }

  let shellMounted = false

  function ensureShellMounted() {
    if (shellMounted) return
    appRoot.innerHTML = `
      ${renderHeaderHtml()}
      <div class="work-layout">
        <aside id="work-sidebar" class="work-sidebar" aria-label="Navigasi workspace">
          ${renderNavItemsHtml()}
        </aside>
        <main id="main-stage" class="work-main"></main>
      </div>
    `
    mobileDrawerBody.innerHTML = renderNavItemsHtml()
    shellMounted = true
  }

  function renderStateBannerHtml(issues) {
    if (state.saveState === 'pending') {
      return `
        <div class="state-banner is-pending" role="status" aria-live="polite">
          <span><span class="spinner" aria-hidden="true"></span> Menyimpan draft Request Form ke memori lokal...</span>
        </div>
      `
    }
    if (state.saveState === 'saved') {
      return `
        <div class="state-banner is-saved" role="status" aria-live="polite">
          <span>Draft tersimpan lokal (${escapeHtml(state.savedTimeLabel || '14.20 WIB')}). Simulasi ini belum mengirim ke API backend.</span>
        </div>
      `
    }
    if (state.showValidationSummary && issues.length > 0) {
      return `
        <div id="error-summary" class="error-summary" role="alert" tabindex="-1">
          <div class="error-summary-head">
            <span>Perbaiki ${issues.length} masalah sebelum menyimpan draft</span>
          </div>
          <ul class="error-summary-list">
            ${issues
              .map(
                (issue, idx) => `
              <li class="error-summary-item">
                <span>${escapeHtml(issue.message)}</span>
                ${
                  issue.fieldId
                    ? `<button type="button" class="btn-link" data-jump-issue="${idx}" data-jump-field="${escapeHtml(issue.fieldId)}">Perbaiki</button>`
                    : ''
                }
              </li>
            `,
              )
              .join('')}
          </ul>
        </div>
      `
    }
    return ''
  }

  function renderCoreDisclosureHtml() {
    const open = state.coreFieldsOpen
    return `
      <div class="core-disclosure" data-open="${open ? 'true' : 'false'}">
        <button
          type="button"
          class="core-disclosure-btn"
          id="toggle-core-fields"
          aria-expanded="${open ? 'true' : 'false'}"
          aria-controls="core-fields-panel"
        >
          <span class="core-disclosure-left">
            ${iconSvg('lock', 14)}
            <span>5 field inti otomatis · Di luar form</span>
          </span>
          <span class="core-disclosure-chevron">${iconSvg('chevronDown', 15)}</span>
        </button>
        ${
          open
            ? `
          <div id="core-fields-panel" class="core-disclosure-panel">
            <p class="form-help">Lima bagian ini selalu tampil untuk klien dan dikelola sistem, jadi tidak perlu dibuat ulang di daftar pertanyaan.</p>
            <ul class="core-plain-list">
              ${CORE_BRIEF_FIELDS.map(
                item => `
                <li class="core-plain-item">
                  <span class="core-plain-name">${escapeHtml(item.name)}</span>
                  <span class="core-plain-hint">${escapeHtml(item.hint)}</span>
                </li>
              `,
              ).join('')}
            </ul>
          </div>
        `
            : ''
        }
      </div>
    `
  }

  function renderBudgetStripHtml() {
    const budget = computeFileBudget()
    const dots = []
    for (let i = 0; i < MAX_TOTAL_BRIEF_FILES; i += 1) {
      let cls = 'budget-dot'
      if (i < budget.contextualTotal) {
        cls = budget.isOver ? 'budget-dot is-over' : 'budget-dot is-used'
      }
      dots.push(`<span class="${cls}" aria-hidden="true"></span>`)
    }
    const text = budget.isOver
      ? `Alokasi upload form ${budget.contextualTotal}/5 file melewati batas gabungan 5 file per brief.`
      : `Kuota gabungan upload: ${budget.contextualTotal}/5 file di form, sisa ${budget.generalRemaining} slot untuk lampiran umum brief.`

    return `
      <div class="budget-strip${budget.isOver ? ' is-over' : ''}">
        <div class="budget-meter">
          <div class="budget-dots">${dots.join('')}</div>
          <span class="tabular">${escapeHtml(text)}</span>
        </div>
        <span class="tabular">${budget.fileFieldCount} pertanyaan upload</span>
      </div>
    `
  }

  function renderAddFieldBarHtml() {
    const disabled = state.saveState === 'pending' ? 'disabled' : ''
    return `
      <div class="add-field-bar">
        <label class="sr-only" for="new-field-type">Pilih tipe pertanyaan baru</label>
        <select id="new-field-type" class="add-field-select" data-new-field-type ${disabled}>
          ${FIELD_TYPES.map(
            ft =>
              `<option value="${ft.key}"${state.newFieldType === ft.key ? ' selected' : ''}>${escapeHtml(ft.label)}</option>`,
          ).join('')}
        </select>
        <button type="button" class="btn btn-soft" id="btn-add-field" ${disabled}>
          ${iconSvg('plus', 15)}
          <span>Tambah pertanyaan</span>
        </button>
      </div>
    `
  }

  function renderFieldListHtml(selectedField, linksAnalysis) {
    const disabled = state.saveState === 'pending'
    if (state.fields.length === 0) {
      return `
        <div class="empty-box">
          <h2 class="editor-section-title">Belum ada pertanyaan tambahan</h2>
          <p class="form-help">Form kosong tetap valid. Klien tetap mengisi 5 field inti brief secara otomatis.</p>
          <button type="button" class="btn btn-primary" id="btn-add-first-field" ${disabled ? 'disabled' : ''}>
            ${iconSvg('plus', 15)}
            <span>Tambah pertanyaan pertama</span>
          </button>
        </div>
      `
    }

    return `
      <div class="field-list" role="list" aria-label="Daftar urutan pertanyaan Request Form">
        ${state.fields
          .map((field, idx) => {
            const isSelected = Boolean(selectedField && selectedField.fieldId === field.fieldId)
            const fid = escapeHtml(field.fieldId)
            const errs = validateField(field, linksAnalysis)
            const hasErr = Object.keys(errs).length > 0
            const linkedCount = (field.options || []).filter(o => Boolean(o.linkedAddOnId)).length
            return `
              <div class="field-row${isSelected ? ' is-selected' : ''}${hasErr ? ' has-error' : ''}" role="listitem">
                <button
                  type="button"
                  class="field-row-select"
                  data-select-field="${fid}"
                  aria-current="${isSelected ? 'true' : 'false'}"
                >
                  <span class="field-order-num tabular">${String(idx + 1).padStart(2, '0')}</span>
                  <span class="field-row-meta">
                    <span class="field-row-title">${escapeHtml(field.label || 'Pertanyaan tanpa judul')}</span>
                    <span class="field-row-tags">
                      <span class="status-pill">${escapeHtml(getFieldTypeLabel(field))}</span>
                      ${field.required ? '<span class="status-pill is-accent">Wajib</span>' : ''}
                      ${linkedCount > 0 ? `<span class="status-pill is-success tabular">${linkedCount} add-on</span>` : ''}
                      ${hasErr ? '<span class="status-pill is-danger">Perlu dicek</span>' : ''}
                    </span>
                  </span>
                </button>
                <div class="field-row-actions">
                  <button
                    type="button"
                    class="icon-btn sm bordered"
                    data-move-up="${fid}"
                    aria-label="Naikkan posisi ${escapeHtml(field.label || 'pertanyaan')}"
                    ${idx === 0 || disabled ? 'disabled' : ''}
                  >
                    ${iconSvg('arrowUp', 15)}
                  </button>
                  <button
                    type="button"
                    class="icon-btn sm bordered"
                    data-move-down="${fid}"
                    aria-label="Turunkan posisi ${escapeHtml(field.label || 'pertanyaan')}"
                    ${idx === state.fields.length - 1 || disabled ? 'disabled' : ''}
                  >
                    ${iconSvg('arrowDown', 15)}
                  </button>
                  <button
                    type="button"
                    class="icon-btn sm bordered danger-subtle"
                    data-request-delete="${fid}"
                    aria-label="Hapus pertanyaan ${escapeHtml(field.label || 'pertanyaan')}"
                    ${disabled ? 'disabled' : ''}
                  >
                    ${iconSvg('trash', 15)}
                  </button>
                </div>
              </div>
            `
          })
          .join('')}
      </div>
    `
  }

  function renderTextConfigHtml(field, fid, errors, dis) {
    const style = field.presentation.textStyle
    return `
      <div class="form-grid">
        <div class="form-group">
          <label class="form-label" for="text-style-${fid}">Gaya input teks</label>
          <select id="text-style-${fid}" class="select" data-field-id="${fid}" data-prop="textStyle" ${dis}>
            <option value="short_text"${style === 'short_text' ? ' selected' : ''}>Teks singkat (1 baris)</option>
            <option value="long_text"${style === 'long_text' ? ' selected' : ''}>Teks panjang (multi-baris)</option>
          </select>
        </div>
        <div class="form-group">
          <label class="form-label" for="placeholder-${fid}">Contoh isian</label>
          <input
            id="placeholder-${fid}"
            type="text"
            class="input"
            value="${escapeHtml(field.presentation.placeholder || '')}"
            data-field-id="${fid}"
            data-prop="placeholder"
            ${dis}
          />
        </div>
      </div>
      <div class="form-grid">
        <div class="form-group">
          <label class="form-label" for="min-len-${fid}">Minimal karakter (1 sampai 10.000)</label>
          <input
            id="min-len-${fid}"
            type="number"
            min="1"
            max="10000"
            class="input tabular"
            value="${field.constraints.minLength ?? ''}"
            aria-invalid="${errors.range ? 'true' : 'false'}"
            data-field-id="${fid}"
            data-prop="minLength"
            ${dis}
          />
        </div>
        <div class="form-group">
          <label class="form-label" for="max-len-${fid}">Maksimal karakter (1 sampai 10.000)</label>
          <input
            id="max-len-${fid}"
            type="number"
            min="1"
            max="10000"
            class="input tabular"
            value="${field.constraints.maxLength ?? ''}"
            aria-invalid="${errors.range ? 'true' : 'false'}"
            data-field-id="${fid}"
            data-prop="maxLength"
            ${dis}
          />
        </div>
      </div>
      ${errors.range ? `<p class="inline-error" role="alert">${escapeHtml(errors.range)}</p>` : ''}
    `
  }

  function renderOptionLinkNoticeHtml(fid, opt, isUnavailable, isDuplicate, linkedAddOn, dis) {
    if (isUnavailable) {
      return `
        <div class="alert-banner is-warning">
          <span>Add-on yang ditautkan sudah tidak tersedia di revisi layanan ini. Lepas atau pilih add-on publik lain.</span>
          <div class="alert-actions">
            <button type="button" class="btn btn-sm" data-clear-link="${fid}" data-option-id="${escapeHtml(opt.optionId)}" ${dis}>
              Lepas tautan
            </button>
          </div>
        </div>
      `
    }
    if (isDuplicate && linkedAddOn) {
      return `
        <div class="alert-banner is-danger" role="alert">
          <span>Tautan duplikat: "${escapeHtml(linkedAddOn.label)}" dipakai oleh lebih dari satu opsi. Satu add-on hanya boleh ditautkan ke satu opsi agar tidak terhitung ganda.</span>
          <div class="alert-actions">
            <button type="button" class="btn btn-sm" data-clear-link="${fid}" data-option-id="${escapeHtml(opt.optionId)}" ${dis}>
              Lepas di opsi ini
            </button>
            <button type="button" class="btn btn-sm btn-soft" data-claim-link="${fid}" data-option-id="${escapeHtml(opt.optionId)}" ${dis}>
              Pindahkan ke opsi ini
            </button>
          </div>
        </div>
      `
    }
    if (linkedAddOn) {
      return `
        <div class="addon-ref-meta">
          <span class="status-pill is-accent">${iconSvg('link', 12)} Terhubung ke add-on layanan</span>
          <span class="tabular">${escapeHtml(linkedAddOn.priceSummary)} · Harga diatur di layanan</span>
        </div>
      `
    }
    return ''
  }

  function renderChoiceOptionRowHtml(field, fid, opt, optIdx, linksAnalysis, dis) {
    const optKey = `${field.fieldId}:${opt.optionId}`
    const isUnavailable = linksAnalysis.unavailableRefs.has(optKey)
    const isDuplicate = linksAnalysis.duplicateOptionKeys.has(optKey)
    const linkedAddOn = getPublicAddOn(opt.linkedAddOnId)
    let rowClass = 'option-editor-row'
    if (isDuplicate) rowClass = 'option-editor-row has-conflict'
    else if (isUnavailable) rowClass = 'option-editor-row has-issue'

    const selectOptions = SERVICE_INFO.publicAddOns
      .map(addOn => {
        const usedBy = linksAnalysis.usageMap.get(addOn.addOnId) || []
        const usedElsewhere = usedBy.some(
          ref => !(ref.fieldId === field.fieldId && ref.optionId === opt.optionId),
        )
        const suffix = usedElsewhere ? ' (sudah dipakai opsi lain)' : ''
        return `<option value="${addOn.addOnId}"${opt.linkedAddOnId === addOn.addOnId ? ' selected' : ''}>${escapeHtml(addOn.label)} · ${escapeHtml(addOn.groupLabel)}${suffix}</option>`
      })
      .join('')

    const unavailableOptionTag = isUnavailable
      ? `<option value="${escapeHtml(opt.linkedAddOnId)}" selected>Cetak laminasi doff (tidak tersedia di layanan)</option>`
      : ''

    return `
      <div class="${rowClass}">
        <div class="option-top-line">
          <label class="sr-only" for="opt-label-${escapeHtml(opt.optionId)}">Label opsi ${optIdx + 1}</label>
          <input
            id="opt-label-${escapeHtml(opt.optionId)}"
            type="text"
            class="input"
            value="${escapeHtml(opt.label)}"
            placeholder="Nama pilihan"
            aria-invalid="${!String(opt.label || '').trim() ? 'true' : 'false'}"
            data-option-label="${fid}"
            data-option-id="${escapeHtml(opt.optionId)}"
            ${dis}
          />
          <button
            type="button"
            class="icon-btn sm bordered danger-subtle"
            data-delete-option="${fid}"
            data-option-id="${escapeHtml(opt.optionId)}"
            aria-label="Hapus opsi ${escapeHtml(opt.label || String(optIdx + 1))}"
            ${field.options.length <= 1 || dis ? 'disabled' : ''}
          >
            ${iconSvg('trash', 15)}
          </button>
        </div>
        <div class="addon-link-row">
          <label class="form-label" for="opt-addon-${escapeHtml(opt.optionId)}">Tautkan add-on publik layanan (opsional)</label>
          <select
            id="opt-addon-${escapeHtml(opt.optionId)}"
            class="select"
            aria-invalid="${isDuplicate || isUnavailable ? 'true' : 'false'}"
            data-option-addon="${fid}"
            data-option-id="${escapeHtml(opt.optionId)}"
            ${dis}
          >
            <option value="">Tanpa tautan add-on</option>
            ${unavailableOptionTag}
            ${selectOptions}
          </select>
          ${renderOptionLinkNoticeHtml(fid, opt, isUnavailable, isDuplicate, linkedAddOn, dis)}
        </div>
      </div>
    `
  }

  function renderChoiceConfigHtml(field, fid, errors, linksAnalysis, dis) {
    const optionsHtml = (field.options || [])
      .map((opt, idx) => renderChoiceOptionRowHtml(field, fid, opt, idx, linksAnalysis, dis))
      .join('')

    const multiBoundsHtml =
      field.selectionMode === 'multiple'
        ? `
          <div class="form-grid">
            <div class="form-group">
              <label class="form-label" for="min-sel-${fid}">Minimal pilihan</label>
              <input
                id="min-sel-${fid}"
                type="number"
                min="1"
                max="100"
                class="input tabular"
                value="${field.constraints ? field.constraints.minSelections : 1}"
                aria-invalid="${errors.range ? 'true' : 'false'}"
                data-field-id="${fid}"
                data-prop="minSelections"
                ${dis}
              />
            </div>
            <div class="form-group">
              <label class="form-label" for="max-sel-${fid}">Maksimal pilihan</label>
              <input
                id="max-sel-${fid}"
                type="number"
                min="1"
                max="100"
                class="input tabular"
                value="${field.constraints ? field.constraints.maxSelections : field.options.length}"
                aria-invalid="${errors.range ? 'true' : 'false'}"
                data-field-id="${fid}"
                data-prop="maxSelections"
                ${dis}
              />
            </div>
          </div>
          ${errors.range ? `<p class="inline-error" role="alert">${escapeHtml(errors.range)}</p>` : ''}
        `
        : ''

    return `
      ${multiBoundsHtml}
      <div class="options-block">
        <div class="options-head">
          <span class="form-label">Daftar opsi (${field.options.length})</span>
          <button type="button" class="btn btn-sm" data-add-option="${fid}" ${dis}>
            ${iconSvg('plus', 14)}
            <span>Tambah opsi</span>
          </button>
        </div>
        ${errors.options ? `<p class="inline-error" role="alert">${escapeHtml(errors.options)}</p>` : ''}
        ${errors.optionLabels ? `<p class="inline-error" role="alert">${escapeHtml(errors.optionLabels)}</p>` : ''}
        ${optionsHtml}
        <div class="alert-banner is-info">
          <span>
            Tautan merujuk identitas add-on publik yang kamu atur di Layanan tanpa menyalin harga ke form. ${SERVICE_INFO.excludedPrivateCount} item privat khusus quote dan panduan agent disembunyikan otomatis.
          </span>
        </div>
      </div>
    `
  }

  function renderNumberConfigHtml(field, fid, errors, dis) {
    return `
      <div class="form-grid-3">
        <div class="form-group">
          <label class="form-label" for="num-min-${fid}">Batas minimal</label>
          <input
            id="num-min-${fid}"
            type="number"
            class="input tabular"
            value="${field.constraints.min ?? ''}"
            aria-invalid="${errors.range ? 'true' : 'false'}"
            data-field-id="${fid}"
            data-prop="numMin"
            ${dis}
          />
        </div>
        <div class="form-group">
          <label class="form-label" for="num-max-${fid}">Batas maksimal</label>
          <input
            id="num-max-${fid}"
            type="number"
            class="input tabular"
            value="${field.constraints.max ?? ''}"
            aria-invalid="${errors.range ? 'true' : 'false'}"
            data-field-id="${fid}"
            data-prop="numMax"
            ${dis}
          />
        </div>
        <div class="form-group">
          <label class="form-label" for="num-unit-${fid}">Satuan</label>
          <input
            id="num-unit-${fid}"
            type="text"
            class="input"
            placeholder="poster"
            value="${escapeHtml((field.presentation && field.presentation.unitLabel) || '')}"
            data-field-id="${fid}"
            data-prop="unitLabel"
            ${dis}
          />
        </div>
      </div>
      ${errors.range ? `<p class="inline-error" role="alert">${escapeHtml(errors.range)}</p>` : ''}
      <div class="toggle-row">
        <label class="toggle-label">
          <input
            type="checkbox"
            ${field.constraints.integerOnly ? 'checked' : ''}
            data-field-id="${fid}"
            data-prop="integerOnly"
            ${dis}
          />
          <span>Hanya terima bilangan bulat (tanpa desimal)</span>
        </label>
      </div>
    `
  }

  function renderDateConfigHtml(field, fid, errors, dis) {
    return `
      <div class="form-grid">
        <div class="form-group">
          <label class="form-label" for="date-min-${fid}">Tanggal paling awal</label>
          <input
            id="date-min-${fid}"
            type="date"
            class="input tabular"
            value="${escapeHtml(field.constraints.minDate || '')}"
            aria-invalid="${errors.range ? 'true' : 'false'}"
            data-field-id="${fid}"
            data-prop="minDate"
            ${dis}
          />
        </div>
        <div class="form-group">
          <label class="form-label" for="date-max-${fid}">Tanggal paling akhir</label>
          <input
            id="date-max-${fid}"
            type="date"
            class="input tabular"
            value="${escapeHtml(field.constraints.maxDate || '')}"
            aria-invalid="${errors.range ? 'true' : 'false'}"
            data-field-id="${fid}"
            data-prop="maxDate"
            ${dis}
          />
        </div>
      </div>
      ${errors.range ? `<p class="inline-error" role="alert">${escapeHtml(errors.range)}</p>` : ''}
    `
  }

  function renderFilesConfigHtml(field, fid, errors, dis) {
    const maxMb = Number(((field.constraints.maxSizeBytes || 0) / 1000000).toFixed(1))
    return `
      <div class="form-grid">
        <div class="form-group">
          <label class="form-label" for="files-max-${fid}">Maksimal file di pertanyaan ini (1 sampai 5)</label>
          <input
            id="files-max-${fid}"
            type="number"
            min="1"
            max="5"
            class="input tabular"
            value="${field.constraints.maxFiles}"
            aria-invalid="${errors.range ? 'true' : 'false'}"
            data-field-id="${fid}"
            data-prop="maxFiles"
            ${dis}
          />
        </div>
        <div class="form-group">
          <label class="form-label" for="files-size-${fid}">Batas ukuran per file (MB, maks 10 MB)</label>
          <input
            id="files-size-${fid}"
            type="number"
            min="1"
            max="10"
            step="0.5"
            class="input tabular"
            value="${maxMb}"
            aria-invalid="${errors.size ? 'true' : 'false'}"
            data-field-id="${fid}"
            data-prop="maxSizeMb"
            ${dis}
          />
        </div>
      </div>
      ${errors.range ? `<p class="inline-error" role="alert">${escapeHtml(errors.range)}</p>` : ''}
      ${errors.size ? `<p class="inline-error" role="alert">${escapeHtml(errors.size)}</p>` : ''}
      <div class="form-group">
        <span class="form-label">Format file yang diizinkan</span>
        <div class="mime-checks">
          ${ALLOWED_MIMES.map(mime => {
            const checked = field.constraints.allowedContentTypes.includes(mime.value)
            return `
              <label class="mime-check">
                <input
                  type="checkbox"
                  ${checked ? 'checked' : ''}
                  data-field-id="${fid}"
                  data-mime="${mime.value}"
                  ${dis}
                />
                <span>${mime.label}</span>
              </label>
            `
          }).join('')}
        </div>
        ${errors.mimes ? `<p class="inline-error" role="alert">${escapeHtml(errors.mimes)}</p>` : ''}
        <p class="form-help">Seluruh pertanyaan upload dan lampiran umum berbagi kuota gabungan 5 file per brief.</p>
      </div>
    `
  }

  function renderFieldEditorHtml(field, linksAnalysis) {
    if (!field) {
      return `
        <div class="empty-box" id="editor-panel">
          <h2 class="editor-section-title">Belum ada pertanyaan dipilih</h2>
          <p class="form-help">Tambahkan pertanyaan di panel daftar atau lihat Preview klien untuk mengecek tampilan form kosong.</p>
        </div>
      `
    }

    const fieldIndex = state.fields.findIndex(f => f.fieldId === field.fieldId)
    const errors = validateField(field, linksAnalysis)
    const fid = escapeHtml(field.fieldId)
    const dis = state.saveState === 'pending' ? 'disabled' : ''

    let typeSpecificHtml = ''
    if (field.answerType === 'text')
      typeSpecificHtml = renderTextConfigHtml(field, fid, errors, dis)
    else if (field.answerType === 'choice')
      typeSpecificHtml = renderChoiceConfigHtml(field, fid, errors, linksAnalysis, dis)
    else if (field.answerType === 'number')
      typeSpecificHtml = renderNumberConfigHtml(field, fid, errors, dis)
    else if (field.answerType === 'date')
      typeSpecificHtml = renderDateConfigHtml(field, fid, errors, dis)
    else if (field.answerType === 'files')
      typeSpecificHtml = renderFilesConfigHtml(field, fid, errors, dis)

    return `
      <div id="editor-panel" tabindex="-1">
        <div class="editor-section-head">
          <h2 class="editor-section-title">Pertanyaan ${String(fieldIndex + 1).padStart(2, '0')} · ${escapeHtml(getFieldTypeLabel(field))}</h2>
          <span class="status-pill">${field.required ? 'Wajib diisi' : 'Opsional'}</span>
        </div>
      </div>

      <div class="form-group">
        <label class="form-label" for="label-${fid}">Judul pertanyaan</label>
        <input
          id="label-${fid}"
          type="text"
          class="input"
          value="${escapeHtml(field.label)}"
          aria-invalid="${errors.label ? 'true' : 'false'}"
          data-field-id="${fid}"
          data-prop="label"
          ${dis}
        />
        ${errors.label ? `<p class="inline-error" role="alert">${escapeHtml(errors.label)}</p>` : ''}
      </div>

      <div class="form-group">
        <label class="form-label" for="desc-${fid}">Deskripsi bantuan untuk klien (opsional)</label>
        <textarea
          id="desc-${fid}"
          class="textarea"
          data-field-id="${fid}"
          data-prop="description"
          ${dis}
        >${escapeHtml(field.description || '')}</textarea>
      </div>

      <div class="toggle-row">
        <label class="toggle-label">
          <input
            type="checkbox"
            ${field.required ? 'checked' : ''}
            data-field-id="${fid}"
            data-prop="required"
            ${dis}
          />
          <span>Wajib diisi klien sebelum mengirim brief</span>
        </label>
      </div>

      ${typeSpecificHtml}
    `
  }

  function renderPreviewChoiceControlHtml(field, fid, val) {
    const selectedIds = Array.isArray(val) ? val : []
    const inputType = field.selectionMode === 'single' ? 'radio' : 'checkbox'
    return `
      <div class="preview-choice-list">
        ${(field.options || [])
          .map(opt => {
            const checked = selectedIds.includes(opt.optionId)
            const addOn = getPublicAddOn(opt.linkedAddOnId)
            let addOnBadge = ''
            if (addOn) {
              addOnBadge = `<span class="status-pill is-accent tabular">${escapeHtml(addOn.priceSummary)}</span>`
            } else if (opt.linkedAddOnId) {
              addOnBadge = '<span class="status-pill is-warning">Add-on tidak tersedia</span>'
            }
            return `
              <label class="preview-choice-item${checked ? ' is-checked' : ''}">
                <span class="preview-choice-left">
                  <input
                    type="${inputType}"
                    name="preview-choice-${fid}"
                    ${checked ? 'checked' : ''}
                    data-preview-choice="${fid}"
                    data-preview-option="${escapeHtml(opt.optionId)}"
                    data-selection-mode="${field.selectionMode}"
                  />
                  <span class="preview-choice-meta">
                    <span class="preview-choice-title">${escapeHtml(opt.label || 'Opsi tanpa label')}</span>
                    ${opt.description ? `<span class="preview-choice-desc">${escapeHtml(opt.description)}</span>` : ''}
                  </span>
                </span>
                ${addOnBadge}
              </label>
            `
          })
          .join('')}
      </div>
    `
  }

  function renderPreviewFieldControlHtml(field, fid, val) {
    if (field.answerType === 'text') {
      if (field.presentation.textStyle === 'long_text') {
        return `
          <textarea
            class="textarea"
            aria-label="${escapeHtml(field.label)}"
            placeholder="${escapeHtml(field.presentation.placeholder || '')}"
            data-preview-input="${fid}"
          >${escapeHtml(val || '')}</textarea>
          <span class="form-help tabular">Batas ${field.constraints.minLength || 1} sampai ${field.constraints.maxLength || 1000} karakter.</span>
        `
      }
      return `
        <input
          type="text"
          class="input"
          aria-label="${escapeHtml(field.label)}"
          placeholder="${escapeHtml(field.presentation.placeholder || '')}"
          value="${escapeHtml(val || '')}"
          data-preview-input="${fid}"
        />
      `
    }
    if (field.answerType === 'choice') {
      return renderPreviewChoiceControlHtml(field, fid, val)
    }
    if (field.answerType === 'number') {
      const unit = field.presentation && field.presentation.unitLabel
      return `
        <input
          type="number"
          class="input tabular"
          aria-label="${escapeHtml(field.label)}"
          value="${escapeHtml(val || '')}"
          placeholder="${escapeHtml((field.presentation && field.presentation.placeholder) || '1')}"
          data-preview-input="${fid}"
        />
        <span class="form-help tabular">Rentang ${field.constraints.min ?? 0} sampai ${field.constraints.max ?? 100}${unit ? ` ${escapeHtml(unit)}` : ''}${field.constraints.integerOnly ? ' · Bilangan bulat' : ''}.</span>
      `
    }
    if (field.answerType === 'date') {
      return `
        <input
          type="date"
          class="input tabular"
          aria-label="${escapeHtml(field.label)}"
          value="${escapeHtml(val || '')}"
          data-preview-input="${fid}"
        />
        <span class="form-help tabular">Rentang ${escapeHtml(field.constraints.minDate || 'bebas')} sampai ${escapeHtml(field.constraints.maxDate || 'bebas')}.</span>
      `
    }
    const mimes = (field.constraints.allowedContentTypes || [])
      .map(m => {
        const hit = ALLOWED_MIMES.find(x => x.value === m)
        return hit ? hit.label : m
      })
      .join(', ')
    const maxMb = Number(((field.constraints.maxSizeBytes || 0) / 1000000).toFixed(1))
    return `
      <div class="preview-upload-box">
        <div class="upload-box-head">
          ${iconSvg('upload', 15)}
          <strong>Area upload referensi</strong>
        </div>
        <span class="tabular">Maksimal ${field.constraints.maxFiles} file · ${escapeHtml(mimes || 'Belum dipilih')} · Maks ${maxMb} MB per file.</span>
        <span>Contoh lampiran klien: moodboard-konser.pdf, referensi-tipografi.png</span>
      </div>
    `
  }

  function renderClientPreviewHtml() {
    const estimate = computePreviewEstimate()
    const budget = computeFileBudget()

    const fieldsHtml =
      state.fields.length === 0
        ? `
          <div class="empty-box">
            <h3 class="editor-section-title">Tidak ada pertanyaan tambahan</h3>
            <p class="form-help">Klien hanya mengisi 5 field inti brief di atas sebelum mengirim brief.</p>
          </div>
        `
        : state.fields
            .map((field, idx) => {
              const fid = escapeHtml(field.fieldId)
              const reqPill = field.required
                ? '<span class="status-pill is-accent">Wajib</span>'
                : '<span class="status-pill">Opsional</span>'
              return `
                <div class="preview-field" data-preview-field-order="${idx + 1}">
                  <div class="preview-field-head">
                    <span class="preview-field-label">
                      <span class="tabular">${String(idx + 1).padStart(2, '0')}.</span> ${escapeHtml(field.label || 'Pertanyaan tanpa judul')}
                    </span>
                    ${reqPill}
                  </div>
                  ${field.description ? `<p class="form-help">${escapeHtml(field.description)}</p>` : ''}
                  ${renderPreviewFieldControlHtml(field, fid, state.previewAnswers[field.fieldId])}
                </div>
              `
            })
            .join('')

    const estimateLinesHtml = estimate.lines
      .map(line => {
        const tag =
          line.source === 'linked_choice'
            ? '<span class="status-pill is-accent">1× via pilihan form</span>'
            : '<span class="status-pill">Add-on mandiri</span>'
        return `
          <div class="estimate-row">
            <span>${escapeHtml(line.addOn.label)} ${tag}</span>
            <span class="tabular">${line.amount > 0 ? `+${formatRupiah(line.amount)}` : 'Termasuk'}</span>
          </div>
        `
      })
      .join('')

    return `
      <div class="preview-notice">
        Preview tampilan klien · Tidak mengirim brief dan item privat disembunyikan.
      </div>

      <article class="preview-card" aria-label="Preview formulir klien">
        <div class="preview-service-head">
          <div>
            <div class="preview-service-kicker">${escapeHtml(SERVICE_INFO.workspaceName)} · ${escapeHtml(SERVICE_INFO.designerName)}</div>
            <h2 class="preview-service-title">${escapeHtml(SERVICE_INFO.title)}</h2>
          </div>
          <div class="preview-service-price">
            <div class="preview-price-value tabular">${formatRupiah(SERVICE_INFO.basePrice)}</div>
            <div class="preview-price-sub tabular">Mulai · ${SERVICE_INFO.baseTurnaroundDays} hari kerja</div>
          </div>
        </div>

        <p class="preview-section-label">Bagian 1 · Field inti brief (otomatis)</p>
        <div class="preview-core-grid">
          <div class="preview-core-item is-full">
            <span class="preview-core-name">Ringkasan kebutuhan (Wajib)</span>
            <span class="preview-core-hint">Ceritakan tujuan proyek dan hasil utama yang diharapkan.</span>
          </div>
          <div class="preview-core-item">
            <span class="preview-core-name">Target tanggal selesai</span>
            <span class="preview-core-hint">Opsional, diisi klien</span>
          </div>
          <div class="preview-core-item">
            <span class="preview-core-name">Perkiraan anggaran</span>
            <span class="preview-core-hint">Opsional, dalam IDR</span>
          </div>
          <div class="preview-core-item is-full">
            <span class="preview-core-name">Lampiran umum brief</span>
            <span class="preview-core-hint tabular">Tersedia ${budget.generalRemaining} slot tersisa dari kuota gabungan 5 file per brief.</span>
          </div>
        </div>

        <p class="preview-section-label">Bagian 2 · Pertanyaan khusus layanan (${state.fields.length})</p>
        <div class="preview-fields-stack">
          ${fieldsHtml}
        </div>
      </article>

      <section class="preview-estimate-box" aria-label="Estimasi sementara dan tautan add-on">
        <div class="revision-head">
          <h3 class="revision-title">Estimasi sementara (bukan quote final)</h3>
          <span class="status-pill is-success">Add-on terkait dihitung 1×</span>
        </div>
        <div class="estimate-row">
          <span>Harga dasar layanan</span>
          <span class="tabular">${formatRupiah(SERVICE_INFO.basePrice)}</span>
        </div>
        ${estimateLinesHtml}
        ${
          !estimate.rushAlreadyLinked
            ? `
          <label class="toggle-label">
            <input
              type="checkbox"
              ${state.previewStandaloneRush ? 'checked' : ''}
              data-preview-standalone-rush
            />
            <span>Simulasi tambah add-on mandiri: Penanganan cepat (+Rp100.000)</span>
          </label>
        `
            : ''
        }
        <div class="estimate-row is-total">
          <span>Perkiraan total (${estimate.totalDays} hari kerja)</span>
          <span class="estimate-total-num tabular">${formatRupiah(estimate.totalAmount)}</span>
        </div>
        <p class="form-help">
          Pilihan form yang terhubung ke add-on otomatis dihitung sekali (1×) dan tidak bisa dipilih ganda di daftar add-on mandiri.
        </p>
      </section>
    `
  }

  function renderRevisionChangesHtml() {
    const diff = computeRevisionDiff()
    const hasLive = diff.compatible.length > 0 || diff.breaking.length > 0

    const compatibleItems =
      diff.compatible.length > 0
        ? diff.compatible.map(msg => `<li>${escapeHtml(msg)}</li>`).join('')
        : `
          <li><strong>Urut ulang pertanyaan</strong>: jawaban draft klien tetap cocok lewat identitas field.</li>
          <li><strong>Ubah label atau deskripsi</strong>: nilai jawaban klien tetap dipertahankan.</li>
          <li><strong>Tukar teks singkat dan panjang</strong>: tetap aman selama masih masuk batas karakter.</li>
          <li><strong>Tambah pertanyaan opsional</strong>: tidak memutus draft klien yang sedang diisi.</li>
        `

    const breakingItems =
      diff.breaking.length > 0
        ? diff.breaking.map(msg => `<li>${escapeHtml(msg)}</li>`).join('')
        : `
          <li><strong>Hapus pertanyaan atau opsi terpilih</strong>: jawaban lama klien dilepas dan perlu konfirmasi ulang.</li>
          <li><strong>Perketat batas atau ubah tipe</strong>: rentang karakter, pilihan, angka, tanggal, atau file yang lebih ketat menggugurkan jawaban lama.</li>
          <li><strong>Tambah pertanyaan wajib atau ubah tautan add-on</strong>: klien diminta konfirmasi ulang dengan key pengiriman baru.</li>
        `

    let statusPill = '<span class="status-pill">Belum ada perubahan dari Rev 2</span>'
    if (hasLive) {
      statusPill =
        diff.breaking.length > 0
          ? `<span class="status-pill is-warning tabular">${diff.breaking.length} berdampak · ${diff.compatible.length} kompatibel</span>`
          : `<span class="status-pill is-success tabular">${diff.compatible.length} perubahan kompatibel</span>`
    }

    return `
      <div class="revision-section">
        <div class="revision-head">
          <div>
            <h2 class="editor-section-title">Cek dampak perubahan terhadap Revisi 2</h2>
            <p class="form-help">
              ${
                hasLive
                  ? 'Perbandingan langsung antara draft saat ini dan Revisi 2 yang sedang tayang.'
                  : 'Saat ini belum ada selisih dari Revisi 2. Daftar di bawah merangkum aturan kompatibilitas revisi.'
              }
            </p>
          </div>
          ${statusPill}
        </div>

        <div class="revision-group is-compatible">
          <h3 class="revision-group-title">Kompatibel (jawaban draft klien bertahan)</h3>
          <ul class="revision-list">${compatibleItems}</ul>
        </div>

        <div class="revision-group is-breaking">
          <h3 class="revision-group-title">Berdampak (butuh konfirmasi ulang klien)</h3>
          <ul class="revision-list">${breakingItems}</ul>
        </div>

        <div class="revision-rule-box">
          <strong>Aturan konfirmasi ulang dan Intake</strong>
          <p>
            Jika ada perubahan berdampak, klien perlu mengonfirmasi ulang ringkasan brief dan mengirim ulang dengan key pengiriman baru. Konfirmasi ulang tidak bisa memintas status Intake yang sedang ditutup.
          </p>
          <label class="toggle-label">
            <input
              type="checkbox"
              ${!state.intakeOpen ? 'checked' : ''}
              data-toggle-intake-closed
            />
            <span>Simulasikan Intake layanan sedang ditutup</span>
          </label>
          ${
            !state.intakeOpen
              ? '<div class="alert-banner is-warning"><span>Intake sedang ditutup: klien yang melihat revisi baru tidak bisa mengirim ulang brief sampai kamu membuka Intake kembali.</span></div>'
              : ''
          }
        </div>
      </div>
    `
  }

  function renderMobileTabBarHtml(totalDiff) {
    const tabs = [
      { id: 'list', count: state.fields.length, label: 'Daftar' },
      { id: 'edit', count: null, label: 'Atur' },
      { id: 'preview', count: null, label: 'Preview' },
      { id: 'changes', count: totalDiff > 0 ? totalDiff : null, label: 'Revisi' },
    ]
    return `
      <div class="mode-bar">
        <div class="tab-strip" role="tablist" aria-label="Tampilan mobile Request Form Builder">
          ${tabs
            .map(
              t => `
            <button
              type="button"
              class="tab-btn"
              role="tab"
              id="mob-tab-${t.id}"
              aria-selected="${state.mobilePane === t.id ? 'true' : 'false'}"
              tabindex="${state.mobilePane === t.id ? '0' : '-1'}"
              data-mobile-pane="${t.id}"
            >
              ${t.label}${t.count === null ? '' : ` <span class="tab-count tabular">${t.count}</span>`}
            </button>
          `,
            )
            .join('')}
        </div>
      </div>
    `
  }

  function renderDesktopRightTabsHtml(totalDiff, breakingCount) {
    const tab = state.desktopTab
    return `
      <div class="detail-tabs-header">
        <div class="tab-strip" role="tablist" aria-label="Panel kanan Request Form Builder">
          <button
            type="button"
            class="tab-btn"
            role="tab"
            id="tab-edit"
            aria-selected="${tab === 'edit' ? 'true' : 'false'}"
            tabindex="${tab === 'edit' ? '0' : '-1'}"
            data-desktop-tab="edit"
          >
            Atur pertanyaan
          </button>
          <button
            type="button"
            class="tab-btn"
            role="tab"
            id="tab-preview"
            aria-selected="${tab === 'preview' ? 'true' : 'false'}"
            tabindex="${tab === 'preview' ? '0' : '-1'}"
            data-desktop-tab="preview"
          >
            ${iconSvg('eye', 15)}
            <span>Preview klien</span>
          </button>
          <button
            type="button"
            class="tab-btn"
            role="tab"
            id="tab-changes"
            aria-selected="${tab === 'changes' ? 'true' : 'false'}"
            tabindex="${tab === 'changes' ? '0' : '-1'}"
            data-desktop-tab="changes"
          >
            ${iconSvg('gitCompare', 15)}
            <span>Cek perubahan</span>
            ${
              totalDiff > 0
                ? `<span class="tab-count tabular${breakingCount > 0 ? ' is-warning' : ''}">${totalDiff}</span>`
                : ''
            }
          </button>
        </div>
        <span class="form-help tabular">${state.fields.length} pertanyaan</span>
      </div>
    `
  }

  function renderInspectorContentHtml() {
    const selectedField = state.fields.find(f => f.fieldId === state.selectedFieldId) || null
    const presets = [
      { id: 'empty', label: '1. Form kosong (empty)' },
      { id: 'default', label: '2. Default · 7 tipe field (edited)' },
      { id: 'addon_conflict', label: '3. Konflik & Add-on tak tersedia' },
      { id: 'invalid_bounds', label: '4. Validasi invalid & kuota >5 file' },
      { id: 'pending', label: '5. Simpan tertunda (save pending)' },
      { id: 'error_recovery', label: '6. Error recovery + fokus otomatis' },
      { id: 'saved', label: '7. Tersimpan lokal (saved)' },
    ]
    return `
      <div class="inspector-group">
        <span class="inspector-group-title">Preset skenario & state wajib</span>
        ${presets
          .map(
            p => `
          <button
            type="button"
            class="btn btn-sm inspector-btn${state.activePreset === p.id ? ' is-active' : ''}"
            data-preset="${p.id}"
          >
            ${escapeHtml(p.label)}
          </button>
        `,
          )
          .join('')}
      </div>

      <div class="inspector-group">
        <span class="inspector-group-title">Simulasi perubahan revisi</span>
        <button type="button" class="btn btn-sm inspector-btn" data-sim-diff="compatible">
          Simulasikan perubahan kompatibel
        </button>
        <button type="button" class="btn btn-sm inspector-btn" data-sim-diff="breaking">
          Simulasikan perubahan berdampak
        </button>
        <button type="button" class="btn btn-sm inspector-btn" data-sim-diff="reset">
          Reset ke Revisi 2
        </button>
      </div>

      <div class="inspector-group">
        <span class="inspector-group-title">Inspeksi kontrak (v2)</span>
        <div class="inspector-meta-box tabular">
          <span>schemaVersion: 2 · serviceRevision: ${SERVICE_INFO.serviceRevision}</span>
          <span>serviceId: ${SERVICE_INFO.serviceId}</span>
          <span>field terpilih: ${selectedField ? selectedField.fieldId : 'tidak ada'}</span>
          <span>item privat (quote_only): ${SERVICE_INFO.excludedPrivateCount} dikecualikan</span>
        </div>
      </div>

      <div class="inspector-group">
        <span class="inspector-group-title">Arsip perbandingan Tahap 1</span>
        <a class="btn btn-sm inspector-btn" href="./options/index.html">
          Buka perbandingan Opsi A vs Opsi B
        </a>
      </div>
    `
  }

  function syncShellChrome() {
    ensureShellMounted()
    const sidebarEl = document.getElementById('work-sidebar')
    sidebarEl.className = `work-sidebar${state.sidebarExpanded ? ' is-expanded' : ''}`
    const toggleBtn = document.getElementById('toggle-sidebar')
    toggleBtn.setAttribute(
      'aria-label',
      state.sidebarExpanded ? 'Lipat sidebar' : 'Perluas sidebar',
    )
    toggleBtn.setAttribute('aria-expanded', state.sidebarExpanded ? 'true' : 'false')
    const isPending = state.saveState === 'pending'
    document.getElementById('header-right-slot').innerHTML = `
      ${renderHeaderStatusBadgeHtml()}
      <button
        type="button"
        class="btn btn-primary btn-sm"
        id="btn-save-draft"
        ${isPending ? 'disabled' : ''}
      >
        ${isPending ? '<span class="spinner" aria-hidden="true"></span><span>Menyimpan...</span>' : 'Simpan draft'}
      </button>
    `
  }

  function render(focusSelector) {
    const linksAnalysis = analyzeAddOnLinks()
    const issues = collectFormValidationIssues(linksAnalysis)
    const diff = computeRevisionDiff()
    const totalDiff = diff.compatible.length + diff.breaking.length
    const selectedField =
      state.fields.find(f => f.fieldId === state.selectedFieldId) || state.fields[0] || null
    if (selectedField && state.selectedFieldId !== selectedField.fieldId) {
      state.selectedFieldId = selectedField.fieldId
    }

    const isNarrow = window.innerWidth <= 1020
    const activeRightView = isNarrow
      ? state.mobilePane === 'list'
        ? 'edit'
        : state.mobilePane
      : state.desktopTab

    let rightPanelHtml = ''
    if (activeRightView === 'preview') rightPanelHtml = renderClientPreviewHtml()
    else if (activeRightView === 'changes') rightPanelHtml = renderRevisionChangesHtml()
    else rightPanelHtml = renderFieldEditorHtml(selectedField, linksAnalysis)

    syncShellChrome()

    document.getElementById('main-stage').innerHTML = `
      ${renderMobileTabBarHtml(totalDiff)}
      <div class="split-grid" data-mobile-pane="${state.mobilePane}">
        <section class="split-list-pane" aria-label="Daftar pertanyaan Request Form">
          <div class="page-title-block">
            <h1 id="main-heading" class="page-title" tabindex="-1">Request Form · ${escapeHtml(SERVICE_INFO.title)}</h1>
            <p class="page-subtitle">Susun pertanyaan brief khusus untuk layanan ini.</p>
          </div>
          ${renderStateBannerHtml(issues)}
          ${renderCoreDisclosureHtml()}
          ${renderBudgetStripHtml()}
          ${renderAddFieldBarHtml()}
          ${renderFieldListHtml(selectedField, linksAnalysis)}
        </section>

        <section
          class="split-detail-pane${activeRightView === 'preview' ? ' is-preview-bg' : ''}"
          aria-label="Panel pengaturan pertanyaan, preview klien, dan cek perubahan"
        >
          ${renderDesktopRightTabsHtml(totalDiff, diff.breaking.length)}
          <div class="detail-body">
            ${rightPanelHtml}
          </div>
        </section>
      </div>
    `

    inspectorBody.innerHTML = renderInspectorContentHtml()

    if (focusSelector) {
      const target = document.querySelector(focusSelector)
      if (target) target.focus()
    }
  }

  function clearSaveTimer() {
    if (saveTimer !== null) {
      window.clearTimeout(saveTimer)
      saveTimer = null
    }
  }

  function openOverlay(backdrop, dialogEl, triggerEl) {
    lastOverlayTrigger = triggerEl || document.activeElement
    backdrop.hidden = false
    if (triggerEl && triggerEl.hasAttribute('aria-expanded')) {
      triggerEl.setAttribute('aria-expanded', 'true')
    }
    dialogEl.focus()
  }

  function closeAllOverlays() {
    let closed = false
    if (!drawerBackdrop.hidden) {
      drawerBackdrop.hidden = true
      const openBtn = document.getElementById('open-mobile-drawer')
      if (openBtn) openBtn.setAttribute('aria-expanded', 'false')
      closed = true
    }
    if (!inspectorBackdrop.hidden) {
      inspectorBackdrop.hidden = true
      inspectorFab.setAttribute('aria-expanded', 'false')
      closed = true
    }
    if (!deleteBackdrop.hidden) {
      deleteBackdrop.hidden = true
      state.pendingDeleteFieldId = null
      closed = true
    }
    if (closed && lastOverlayTrigger && document.contains(lastOverlayTrigger)) {
      lastOverlayTrigger.focus()
    }
  }

  function openDeleteConfirm(fieldId, triggerEl) {
    const field = state.fields.find(f => f.fieldId === fieldId)
    if (!field) return
    state.pendingDeleteFieldId = fieldId
    deleteDialogTitle.textContent = `Hapus pertanyaan "${field.label || 'Tanpa judul'}"?`
    const hasLinked = (field.options || []).some(o => Boolean(o.linkedAddOnId))
    deleteDialogDesc.textContent = hasLinked
      ? 'Pertanyaan ini punya tautan add-on. Menghapusnya akan melepas jawaban draft klien pada revisi baru. Kamu masih bisa membatalkannya lewat Urungkan.'
      : 'Menghapus pertanyaan ini akan melepas jawaban klien pada revisi baru. Kamu masih bisa membatalkannya lewat tombol Urungkan.'
    openOverlay(deleteBackdrop, deleteDialog, triggerEl)
  }

  function confirmDeleteField() {
    const fieldId = state.pendingDeleteFieldId
    deleteBackdrop.hidden = true
    state.pendingDeleteFieldId = null
    const idx = state.fields.findIndex(f => f.fieldId === fieldId)
    if (idx < 0) return
    const [removed] = state.fields.splice(idx, 1)
    state.lastDeleted = { field: removed, index: idx }
    state.saveState = 'edited'
    const nextField = state.fields[idx] || state.fields[idx - 1] || null
    if (state.selectedFieldId === fieldId) {
      state.selectedFieldId = nextField ? nextField.fieldId : null
    }
    const focusSel = nextField
      ? `[data-select-field="${nextField.fieldId}"]`
      : '#btn-add-first-field'
    render(focusSel)
    showToast(`Pertanyaan "${removed.label}" dihapus.`, () => {
      if (!state.lastDeleted) return
      const restored = state.lastDeleted
      state.lastDeleted = null
      state.fields.splice(restored.index, 0, restored.field)
      state.selectedFieldId = restored.field.fieldId
      state.saveState = 'edited'
      render(`[data-select-field="${restored.field.fieldId}"]`)
      announce(`Pertanyaan ${restored.field.label} dikembalikan.`)
    })
  }

  function buildNewFieldObject(typeSpec, fieldId) {
    if (typeSpec.answerType === 'text') {
      const isLong = typeSpec.textStyle === 'long_text'
      return {
        answerType: 'text',
        constraints: { maxLength: isLong ? 500 : 120, minLength: 1 },
        description: '',
        fieldId,
        label: isLong ? 'Catatan tambahan klien' : 'Judul singkat tambahan',
        required: false,
        presentation: {
          placeholder: isLong ? 'Tulis detail tambahan di sini' : 'Contoh: Tema musik akustik',
          textStyle: typeSpec.textStyle,
        },
      }
    }
    if (typeSpec.answerType === 'choice') {
      state.nextSeq += 1
      const opt1 = createPseudoUuid('40000000', state.nextSeq)
      state.nextSeq += 1
      const opt2 = createPseudoUuid('40000000', state.nextSeq)
      const isMulti = typeSpec.selectionMode === 'multiple'
      const choiceField = {
        answerType: 'choice',
        description: '',
        fieldId,
        label: isMulti ? 'Pilihan gaya tambahan' : 'Pilihan format utama',
        presentation: { helpText: '' },
        required: false,
        selectionMode: typeSpec.selectionMode,
        options: [
          { description: '', label: 'Pilihan 1', linkedAddOnId: '', optionId: opt1 },
          { description: '', label: 'Pilihan 2', linkedAddOnId: '', optionId: opt2 },
        ],
      }
      if (isMulti) choiceField.constraints = { maxSelections: 2, minSelections: 1 }
      return choiceField
    }
    if (typeSpec.answerType === 'number') {
      return {
        answerType: 'number',
        constraints: { integerOnly: true, max: 10, min: 1 },
        description: '',
        fieldId,
        label: 'Jumlah aset tambahan',
        presentation: { placeholder: '1', unitLabel: 'buah' },
        required: false,
      }
    }
    if (typeSpec.answerType === 'date') {
      return {
        answerType: 'date',
        constraints: { maxDate: '2027-08-31', minDate: '2027-01-10' },
        description: '',
        fieldId,
        label: 'Tanggal rilis materi',
        presentation: { placeholder: 'YYYY-MM-DD' },
        required: false,
      }
    }
    return {
      answerType: 'files',
      description: 'Unggah contoh layout atau aset pendukung.',
      fieldId,
      label: 'Lampiran referensi tambahan',
      presentation: { helpText: 'Berbagi kuota gabungan 5 file per brief.' },
      required: false,
      constraints: {
        allowedContentTypes: ['image/png', 'image/jpeg', 'application/pdf'],
        maxFiles: 1,
        maxSizeBytes: 5000000,
      },
    }
  }

  function addNewField() {
    const typeSpec = FIELD_TYPES.find(t => t.key === state.newFieldType) || FIELD_TYPES[0]
    state.nextSeq += 1
    const fieldId = createPseudoUuid('30000000', state.nextSeq)
    const newField = buildNewFieldObject(typeSpec, fieldId)
    state.fields.push(newField)
    state.selectedFieldId = fieldId
    state.desktopTab = 'edit'
    state.mobilePane = 'edit'
    state.saveState = 'edited'
    render(`#label-${fieldId}`)
    announce(`Pertanyaan ${newField.label} ditambahkan di urutan ${state.fields.length}.`)
  }

  function moveField(fieldId, delta) {
    const idx = state.fields.findIndex(f => f.fieldId === fieldId)
    const targetIdx = idx + delta
    if (idx < 0 || targetIdx < 0 || targetIdx >= state.fields.length) return
    const [moved] = state.fields.splice(idx, 1)
    state.fields.splice(targetIdx, 0, moved)
    state.saveState = 'edited'
    const btnAttr = delta < 0 ? 'data-move-up' : 'data-move-down'
    const fallbackAttr = delta < 0 ? 'data-move-down' : 'data-move-up'
    const canKeepSame =
      (delta < 0 && targetIdx > 0) || (delta > 0 && targetIdx < state.fields.length - 1)
    render(`[${canKeepSame ? btnAttr : fallbackAttr}="${fieldId}"]`)
    announce(`${moved.label} dipindahkan ke urutan ${targetIdx + 1}.`)
  }

  function triggerSaveDraft() {
    clearSaveTimer()
    const linksAnalysis = analyzeAddOnLinks()
    const issues = collectFormValidationIssues(linksAnalysis)
    if (issues.length > 0) {
      state.showValidationSummary = true
      state.saveState = 'error'
      state.mobilePane = 'list'
      if (issues[0].fieldId) state.selectedFieldId = issues[0].fieldId
      render('#error-summary')
      announce(`Gagal menyimpan. Perbaiki ${issues.length} masalah pada form.`)
      return
    }
    state.showValidationSummary = false
    state.saveState = 'pending'
    render('#btn-save-draft')
    announce('Menyimpan draft Request Form...')
    saveTimer = window.setTimeout(() => {
      state.saveState = 'saved'
      state.savedTimeLabel = '14.20 WIB'
      render('#btn-save-draft')
      showToast('Draft Request Form tersimpan lokal di memori tab.')
    }, 650)
  }

  function buildConflictFields() {
    const fields = createBaselineFields()
    // Duplicate link on option 1 + unavailable add-on on option 2 (both visible together)
    fields[2].options[0].linkedAddOnId = '61000000-0000-4000-8000-000000000003'
    fields[2].options.splice(1, 0, {
      description: 'Opsi dengan add-on lama yang sudah dihapus dari layanan.',
      label: 'Cetak laminasi doff',
      linkedAddOnId: '61000000-0000-4000-8000-000000000099',
      optionId: '40000000-0000-4000-8000-000000000014',
    })
    return fields
  }

  function buildInvalidBoundsFields() {
    const fields = createBaselineFields()
    fields[0].constraints = { maxLength: 10, minLength: 40 }
    fields[2].constraints = { maxSelections: 5, minSelections: 2 }
    fields[3].constraints = { integerOnly: true, max: 2, min: 8 }
    fields[5].constraints = { maxDate: '2027-01-10', minDate: '2027-06-30' }
    fields[6].constraints = {
      allowedContentTypes: [],
      maxFiles: 4,
      maxSizeBytes: 12000000,
    }
    fields.push({
      answerType: 'files',
      description: 'Lampiran layout tambahan untuk menguji kuota gabungan 5 file.',
      fieldId: '30000000-0000-4000-8000-000000000008',
      label: 'Denah panggung & venue',
      presentation: { helpText: 'Maksimal 2 file.' },
      required: false,
      constraints: {
        allowedContentTypes: ['image/webp', 'application/pdf'],
        maxFiles: 2,
        maxSizeBytes: 5000000,
      },
    })
    return fields
  }

  function applyPreset(presetId, isInitialLoad) {
    clearSaveTimer()
    state.activePreset = presetId
    state.showValidationSummary = false
    state.intakeOpen = true
    state.previewAnswers = createDefaultPreviewAnswers()
    state.desktopTab = 'edit'
    state.mobilePane = 'list'

    if (presetId === 'empty') {
      state.fields = []
      state.selectedFieldId = null
      state.saveState = 'edited'
    } else if (presetId === 'addon_conflict') {
      state.fields = buildConflictFields()
      state.selectedFieldId = state.fields[2].fieldId
      state.saveState = 'edited'
    } else if (presetId === 'invalid_bounds' || presetId === 'error_recovery') {
      state.fields = buildInvalidBoundsFields()
      state.selectedFieldId = state.fields[6].fieldId
      state.showValidationSummary = true
      state.saveState = 'error'
    } else if (presetId === 'pending') {
      state.fields = createBaselineFields()
      state.selectedFieldId = state.fields[1].fieldId
      state.saveState = 'pending'
    } else if (presetId === 'saved') {
      state.fields = createBaselineFields()
      state.selectedFieldId = state.fields[1].fieldId
      state.saveState = 'saved'
      state.savedTimeLabel = '14.20 WIB'
    } else {
      state.fields = createBaselineFields()
      state.selectedFieldId = state.fields[1].fieldId
      state.saveState = 'edited'
    }

    closeAllOverlays()
    let focusSel = isInitialLoad ? null : '#main-heading'
    if (state.showValidationSummary) focusSel = '#error-summary'
    render(focusSel)
  }

  function applyRevisionSimulation(kind, isInitialLoad) {
    clearSaveTimer()
    state.fields = createBaselineFields()
    state.showValidationSummary = false
    state.saveState = 'edited'
    if (kind === 'compatible') {
      const [first] = state.fields.splice(0, 1)
      state.fields.splice(1, 0, first)
      state.fields[1].label = 'Nama acara atau judul poster'
      state.fields[4].presentation.textStyle = 'short_text'
    } else if (kind === 'breaking') {
      state.fields[1].options.splice(0, 1)
      state.fields[2].constraints.maxSelections = 2
      state.fields[2].options[2].linkedAddOnId = '61000000-0000-4000-8000-000000000004'
      state.fields[4].required = true
    }
    state.selectedFieldId = state.fields[0] ? state.fields[0].fieldId : null
    state.desktopTab = 'changes'
    state.mobilePane = 'changes'
    closeAllOverlays()
    render(isInitialLoad ? null : '#tab-changes')
  }

  function claimExclusiveAddOnLink(fieldId, optionId) {
    const targetField = state.fields.find(f => f.fieldId === fieldId)
    const targetOpt = targetField && (targetField.options || []).find(o => o.optionId === optionId)
    if (!targetOpt || !targetOpt.linkedAddOnId) return
    const targetAddOnId = targetOpt.linkedAddOnId
    for (const f of state.fields) {
      if (f.answerType !== 'choice') continue
      for (const o of f.options || []) {
        if (
          o.linkedAddOnId === targetAddOnId &&
          !(f.fieldId === fieldId && o.optionId === optionId)
        ) {
          o.linkedAddOnId = ''
        }
      }
    }
    state.saveState = 'edited'
    render(`#opt-addon-${optionId}`)
    showToast(`Tautan add-on dipindahkan ke opsi "${targetOpt.label}".`)
  }

  function handleOptionCrudClick(target) {
    if (target.dataset.addOption) {
      const field = state.fields.find(f => f.fieldId === target.dataset.addOption)
      if (!field || field.answerType !== 'choice') return true
      state.nextSeq += 1
      const optionId = createPseudoUuid('40000000', state.nextSeq)
      field.options.push({
        description: '',
        label: `Opsi ${field.options.length + 1}`,
        linkedAddOnId: '',
        optionId,
      })
      state.saveState = 'edited'
      render(`#opt-label-${optionId}`)
      announce('Opsi pilihan baru ditambahkan.')
      return true
    }
    if (target.dataset.deleteOption) {
      const field = state.fields.find(f => f.fieldId === target.dataset.deleteOption)
      const optId = target.dataset.optionId
      if (field && field.options && field.options.length > 1) {
        field.options = field.options.filter(o => o.optionId !== optId)
        state.saveState = 'edited'
        render(`[data-add-option="${field.fieldId}"]`)
        announce('Opsi pilihan dihapus.')
      }
      return true
    }
    if (target.dataset.clearLink) {
      const field = state.fields.find(f => f.fieldId === target.dataset.clearLink)
      const opt = field && (field.options || []).find(o => o.optionId === target.dataset.optionId)
      if (opt) {
        opt.linkedAddOnId = ''
        state.saveState = 'edited'
        render(`#opt-addon-${opt.optionId}`)
        showToast(`Tautan add-on pada opsi "${opt.label}" dilepas.`)
      }
      return true
    }
    if (target.dataset.claimLink) {
      claimExclusiveAddOnLink(target.dataset.claimLink, target.dataset.optionId)
      return true
    }
    return false
  }

  function handleOverlayAndShellClick(target) {
    if (target.id === 'toggle-sidebar') {
      state.sidebarExpanded = !state.sidebarExpanded
      render('#toggle-sidebar')
      return true
    }
    if (target.id === 'toggle-core-fields') {
      state.coreFieldsOpen = !state.coreFieldsOpen
      render('#toggle-core-fields')
      return true
    }
    if (target.id === 'open-mobile-drawer') {
      openOverlay(drawerBackdrop, mobileDrawer, target)
      return true
    }
    if (target.id === 'inspector-fab') {
      openOverlay(inspectorBackdrop, inspectorDrawer, target)
      return true
    }
    if (
      target.hasAttribute('data-close-mobile-drawer') ||
      target.hasAttribute('data-close-inspector') ||
      target.id === 'btn-cancel-delete'
    ) {
      closeAllOverlays()
      return true
    }
    if (target.id === 'btn-confirm-delete') {
      confirmDeleteField()
      return true
    }
    if (target.id === 'btn-save-draft') {
      triggerSaveDraft()
      return true
    }
    if (target.dataset.preset) {
      applyPreset(target.dataset.preset)
      return true
    }
    if (target.dataset.simDiff) {
      applyRevisionSimulation(target.dataset.simDiff)
      return true
    }
    if (target.dataset.navStub) {
      closeAllOverlays()
      showToast(
        `Halaman ${target.dataset.navStub} berada di luar cakupan prototipe Request Form ini.`,
      )
      return true
    }
    return false
  }

  function handleTabAndFieldClick(target) {
    if (target.dataset.desktopTab) {
      state.desktopTab = target.dataset.desktopTab
      render(`#tab-${state.desktopTab}`)
      return
    }
    if (target.dataset.mobilePane) {
      state.mobilePane = target.dataset.mobilePane
      render(`#mob-tab-${state.mobilePane}`)
      return
    }
    if (target.id === 'btn-add-field' || target.id === 'btn-add-first-field') {
      addNewField()
      return
    }
    if (target.dataset.jumpField) {
      state.selectedFieldId = target.dataset.jumpField
      state.desktopTab = 'edit'
      state.mobilePane = 'edit'
      render(`#label-${state.selectedFieldId}`)
      return
    }
    if (target.dataset.selectField) {
      state.selectedFieldId = target.dataset.selectField
      if (window.innerWidth <= 1020) {
        state.mobilePane = 'edit'
        render(`#label-${state.selectedFieldId}`)
      } else {
        state.desktopTab = 'edit'
        render(`[data-select-field="${state.selectedFieldId}"]`)
      }
      return
    }
    if (target.dataset.moveUp) {
      moveField(target.dataset.moveUp, -1)
    } else if (target.dataset.moveDown) {
      moveField(target.dataset.moveDown, 1)
    } else if (target.dataset.requestDelete) {
      openDeleteConfirm(target.dataset.requestDelete, target)
    }
  }

  document.addEventListener('click', event => {
    const target = event.target.closest('button')
    if (!target) return
    if (handleOverlayAndShellClick(target)) return
    if (handleOptionCrudClick(target)) return
    handleTabAndFieldClick(target)
  })

  const INPUT_FIELD_UPDATERS = {
    description: (field, val) => {
      field.description = val
    },
    label: (field, val, fid) => {
      field.label = val
      const rowTitle = document.querySelector(`[data-select-field="${fid}"] .field-row-title`)
      if (rowTitle) rowTitle.textContent = val || 'Pertanyaan tanpa judul'
    },
    maxLength: (field, val) => {
      field.constraints.maxLength = val === '' ? '' : Number(val)
    },
    maxSelections: (field, val) => {
      field.constraints.maxSelections = Number(val) || 0
    },
    minLength: (field, val) => {
      field.constraints.minLength = val === '' ? '' : Number(val)
    },
    minSelections: (field, val) => {
      field.constraints.minSelections = Number(val) || 0
    },
    numMax: (field, val) => {
      field.constraints.max = val === '' ? '' : Number(val)
    },
    numMin: (field, val) => {
      field.constraints.min = val === '' ? '' : Number(val)
    },
    placeholder: (field, val) => {
      field.presentation.placeholder = val
    },
    unitLabel: (field, val) => {
      field.presentation.unitLabel = val
    },
  }

  document.addEventListener('input', event => {
    const el = event.target
    if (el.dataset.previewInput) {
      state.previewAnswers[el.dataset.previewInput] = el.value
      return
    }
    if (el.dataset.optionLabel) {
      const field = state.fields.find(f => f.fieldId === el.dataset.optionLabel)
      const opt = field && (field.options || []).find(o => o.optionId === el.dataset.optionId)
      if (opt) {
        opt.label = el.value
        state.saveState = 'edited'
      }
      return
    }
    const updater = INPUT_FIELD_UPDATERS[el.dataset.prop]
    if (!updater || !el.dataset.fieldId) return
    const field = state.fields.find(f => f.fieldId === el.dataset.fieldId)
    if (!field) return
    updater(field, el.value, field.fieldId)
    state.saveState = 'edited'
  })

  function handlePreviewChoiceChange(el) {
    const fid = el.dataset.previewChoice
    const optId = el.dataset.previewOption
    if (el.dataset.selectionMode === 'single') {
      state.previewAnswers[fid] = [optId]
    } else {
      const current = Array.isArray(state.previewAnswers[fid]) ? [...state.previewAnswers[fid]] : []
      if (el.checked && !current.includes(optId)) current.push(optId)
      else if (!el.checked) {
        const pos = current.indexOf(optId)
        if (pos >= 0) current.splice(pos, 1)
      }
      state.previewAnswers[fid] = current
    }
    render(`[data-preview-choice="${fid}"][data-preview-option="${optId}"]`)
  }

  const CHANGE_FIELD_HANDLERS = {
    integerOnly: (field, el, fid) => {
      field.constraints.integerOnly = el.checked
      return `[data-field-id="${fid}"][data-prop="integerOnly"]`
    },
    maxDate: (field, el, fid) => {
      field.constraints.maxDate = el.value
      return `#date-max-${fid}`
    },
    maxFiles: (field, el, fid) => {
      field.constraints.maxFiles = Number(el.value) || 0
      return `#files-max-${fid}`
    },
    maxSizeMb: (field, el, fid) => {
      field.constraints.maxSizeBytes = Math.round((Number(el.value) || 0) * 1000000)
      return `#files-size-${fid}`
    },
    minDate: (field, el, fid) => {
      field.constraints.minDate = el.value
      return `#date-min-${fid}`
    },
    required: (field, el, fid) => {
      field.required = el.checked
      return `[data-field-id="${fid}"][data-prop="required"]`
    },
    textStyle: (field, el, fid) => {
      field.presentation.textStyle = el.value
      return `#text-style-${fid}`
    },
  }

  const RE_RENDER_ON_CHANGE_PROPS = new Set([
    'minLength',
    'maxLength',
    'minSelections',
    'maxSelections',
    'numMin',
    'numMax',
  ])

  function handleFieldControlChange(el, field) {
    const fid = field.fieldId
    if (el.dataset.mime) {
      const m = el.dataset.mime
      const list = field.constraints.allowedContentTypes
      if (el.checked && !list.includes(m)) list.push(m)
      else if (!el.checked) field.constraints.allowedContentTypes = list.filter(item => item !== m)
      state.saveState = 'edited'
      render(`[data-field-id="${fid}"][data-mime="${m}"]`)
      return
    }
    const prop = el.dataset.prop
    const handler = CHANGE_FIELD_HANDLERS[prop]
    if (handler) {
      state.saveState = 'edited'
      render(handler(field, el, fid))
    } else if (RE_RENDER_ON_CHANGE_PROPS.has(prop)) {
      render(`#${el.id}`)
    }
  }

  document.addEventListener('change', event => {
    const el = event.target
    if (el.hasAttribute('data-new-field-type')) {
      state.newFieldType = el.value
      return
    }
    if (el.hasAttribute('data-toggle-intake-closed')) {
      state.intakeOpen = !el.checked
      render('[data-toggle-intake-closed]')
      return
    }
    if (el.hasAttribute('data-preview-standalone-rush')) {
      state.previewStandaloneRush = el.checked
      render('[data-preview-standalone-rush]')
      return
    }
    if (el.dataset.previewChoice) {
      handlePreviewChoiceChange(el)
      return
    }
    if (el.dataset.optionAddon) {
      const field = state.fields.find(f => f.fieldId === el.dataset.optionAddon)
      const opt = field && (field.options || []).find(o => o.optionId === el.dataset.optionId)
      if (opt) {
        opt.linkedAddOnId = el.value
        state.saveState = 'edited'
        render(`#opt-addon-${opt.optionId}`)
      }
      return
    }
    if (!el.dataset.fieldId) return
    const field = state.fields.find(f => f.fieldId === el.dataset.fieldId)
    if (field) handleFieldControlChange(el, field)
  })

  document.addEventListener('keydown', event => {
    if (event.altKey && (event.key === 'p' || event.key === 'P')) {
      event.preventDefault()
      if (inspectorBackdrop.hidden) openOverlay(inspectorBackdrop, inspectorDrawer, inspectorFab)
      else closeAllOverlays()
      return
    }
    if (event.key === 'Escape') {
      closeAllOverlays()
      return
    }
    const tab = event.target.closest('[role="tab"]')
    if (!tab) return
    const tablist = tab.closest('[role="tablist"]')
    if (!tablist) return
    const tabs = Array.from(tablist.querySelectorAll('[role="tab"]'))
    const idx = tabs.indexOf(tab)
    if (idx < 0) return

    let nextIdx = null
    if (event.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length
    else if (event.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length
    else if (event.key === 'Home') nextIdx = 0
    else if (event.key === 'End') nextIdx = tabs.length - 1
    if (nextIdx !== null) {
      event.preventDefault()
      tabs[nextIdx].click()
    }
  })

  for (const backdrop of [drawerBackdrop, inspectorBackdrop, deleteBackdrop]) {
    backdrop.addEventListener('click', event => {
      if (event.target === backdrop) closeAllOverlays()
    })
  }

  let lastViewportBucket = window.innerWidth <= 1020 ? 'narrow' : 'desktop'
  window.addEventListener('resize', () => {
    const bucket = window.innerWidth <= 1020 ? 'narrow' : 'desktop'
    if (bucket !== lastViewportBucket) {
      lastViewportBucket = bucket
      render()
    }
  })

  // Apply URL ?preset= and ?tab= helpers for deterministic Playwright evidence capture
  const initParams = new URLSearchParams(window.location.search)
  const initPreset = initParams.get('preset')
  const initTab = initParams.get('tab')
  const initSimDiff = initParams.get('simDiff')
  if (initPreset) applyPreset(initPreset, true)
  else if (initSimDiff) applyRevisionSimulation(initSimDiff, true)
  else render()

  if (initTab && ['edit', 'preview', 'changes'].includes(initTab)) {
    state.desktopTab = initTab
    state.mobilePane = initTab
    render()
  }
})()
