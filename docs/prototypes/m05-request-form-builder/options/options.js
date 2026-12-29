;(function initRequestFormBuilderOptions() {
  'use strict'

  const idrFormatter = new Intl.NumberFormat('id-ID')
  const MAX_TOTAL_BRIEF_FILES = 5
  const MAX_FILE_SIZE_BYTES = 10000000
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
    { name: 'Ringkasan kebutuhan', hint: 'Deskripsi singkat proyek dari klien' },
    { name: 'Target tanggal selesai', hint: 'Tanggal harapan selesai (opsional)' },
    { name: 'Perkiraan anggaran', hint: 'Angka IDR dari klien (opsional)' },
    { name: 'Lampiran umum', hint: 'Berbagi kuota gabungan 5 file per brief' },
    { name: 'Identitas akun & revisi layanan', hint: 'Diisi otomatis dari akun klien & sistem' },
  ]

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
        description: 'Pilih cakupan pemakaian agar selaras dengan add-on layanan.',
        fieldId: '30000000-0000-4000-8000-000000000003',
        label: 'Lisensi pemakaian',
        presentation: { helpText: 'Terhubung langsung ke grup Lisensi pemakaian.' },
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
          {
            description: 'Contoh opsi yang tautan add-on lamanya sudah tidak tersedia.',
            label: 'Cetak laminasi doff',
            linkedAddOnId: '61000000-0000-4000-8000-000000000099',
            optionId: '40000000-0000-4000-8000-000000000014',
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

  function cloneFields(fields) {
    return JSON.parse(JSON.stringify(fields))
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
    const hex = String(seq).padStart(12, '0')
    return `${prefix}-0000-4000-8000-${hex}`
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

  function createInitialState() {
    const params = new URLSearchParams(window.location.search)
    const optionParam = params.get('option')
    const tabParam = params.get('tab')

    if (params.get('capture') === 'clean') {
      document.body.classList.add('capture-clean')
    }

    const baselineFields = createBaselineFields()
    const fields = cloneFields(baselineFields)

    return {
      activeOption: optionParam === 'b' ? 'b' : 'a',
      baselineFields,
      coreFieldsOpen: false,
      expandedFieldId: fields[1].fieldId,
      fields,
      newFieldType: 'short_text',
      nextSeq: 20,
      optionADesktopTab: tabParam === 'preview' ? 'preview' : 'edit',
      optionAMobilePane: tabParam === 'preview' ? 'preview' : tabParam === 'edit' ? 'edit' : 'list',
      optionBTab: tabParam === 'preview' ? 'preview' : tabParam === 'changes' ? 'changes' : 'build',
      previewStandaloneRush: false,
      saveStatus: 'draft',
      selectedFieldId: fields[1].fieldId,
      sidebarExpanded: false,
      previewAnswers: {
        '30000000-0000-4000-8000-000000000001': 'Poster Konser Akustik Sore',
        '30000000-0000-4000-8000-000000000002': 'Nuansa hangat dengan ilustrasi gitar akustik.',
        '30000000-0000-4000-8000-000000000003': ['40000000-0000-4000-8000-000000000002'],
        '30000000-0000-4000-8000-000000000005': '2',
        '30000000-0000-4000-8000-000000000006': '2027-02-14',
        '30000000-0000-4000-8000-000000000004': [
          '40000000-0000-4000-8000-000000000011',
          '40000000-0000-4000-8000-000000000013',
        ],
      },
    }
  }

  const state = createInitialState()
  const appRoot = document.getElementById('app-root')
  const liveStatus = document.getElementById('live-status')
  const toastRegion = document.getElementById('toast-region')
  const drawerBackdrop = document.getElementById('drawer-backdrop')
  const mobileDrawer = document.getElementById('mobile-drawer')
  const mobileDrawerBody = document.getElementById('mobile-drawer-body')
  const switchBtnA = document.getElementById('switch-option-a')
  const switchBtnB = document.getElementById('switch-option-b')

  let lastDrawerTrigger = null

  function announce(message) {
    liveStatus.textContent = ''
    window.requestAnimationFrame(() => {
      liveStatus.textContent = message
    })
  }

  function showToast(message) {
    toastRegion.innerHTML = ''
    const el = document.createElement('div')
    el.className = 'toast'
    el.innerHTML = `<span>${escapeHtml(message)}</span><button type="button" class="toast-close" aria-label="Tutup notifikasi">Tutup</button>`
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

  function validateChoiceField(field, errors) {
    const opts = field.options || []
    if (opts.length < 1) {
      errors.options = 'Tambahkan minimal 1 opsi pilihan.'
    }
    if (field.selectionMode !== 'multiple' || !field.constraints) return
    const min = Number(field.constraints.minSelections || 0)
    const max = Number(field.constraints.maxSelections || 0)
    if (max > 0 && min > max) {
      errors.range = 'Minimal pilihan tidak boleh melebihi maksimal pilihan.'
    } else if (max > opts.length) {
      errors.range = `Maksimal pilihan (${max}) melebihi jumlah opsi yang tersedia (${opts.length}).`
    }
  }

  function validateFilesField(field, errors) {
    const c = field.constraints || {}
    if (!Array.isArray(c.allowedContentTypes) || c.allowedContentTypes.length === 0) {
      errors.mimes = 'Pilih minimal 1 jenis file (PNG, JPG, WebP, atau PDF).'
    }
    const maxF = Number(c.maxFiles || 0)
    if (maxF < 1 || maxF > 5) {
      errors.range = 'Jumlah file per pertanyaan harus antara 1 sampai 5.'
    }
  }

  function validateRangeByType(field, errors) {
    const c = field.constraints || {}
    if (field.answerType === 'text') {
      const min = Number(c.minLength || 0)
      const max = Number(c.maxLength || 0)
      if (min > 0 && max > 0 && min > max) {
        errors.range = 'Batas minimal karakter tidak boleh melebihi batas maksimal.'
      }
    } else if (field.answerType === 'number') {
      if (c.min !== '' && c.max !== '' && Number(c.min) > Number(c.max)) {
        errors.range = 'Angka minimal tidak boleh lebih besar dari angka maksimal.'
      }
    } else if (field.answerType === 'date' && c.minDate && c.maxDate && c.minDate > c.maxDate) {
      errors.range = 'Tanggal mulai tidak boleh setelah tanggal akhir.'
    }
  }

  function validateField(field) {
    const errors = {}
    if (!String(field.label || '').trim()) {
      errors.label = 'Tulis judul pertanyaan terlebih dulu.'
    }
    if (field.answerType === 'choice') {
      validateChoiceField(field, errors)
    } else if (field.answerType === 'files') {
      validateFilesField(field, errors)
    } else {
      validateRangeByType(field, errors)
    }
    return errors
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
          `Tautan add-on opsi "${nextOpt.label}" berubah. Klien perlu konfirmasi ulang estimasi.`,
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
      breaking.push(`Batas panjang teks pada "${curr.label}" diperketat.`)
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
        `Label atau catatan "${curr.label}" diperbarui. Nilai jawaban draft tetap dipertahankan.`,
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
          `Pertanyaan wajib baru "${curr.label}" ditambahkan. Klien harus mengisi sebelum kirim ulang.`,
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

  function renderHeaderHtml() {
    const saveBadge =
      state.saveStatus === 'saved'
        ? '<span class="status-pill is-success header-status-desktop">Draft tersimpan · Rev 2</span>'
        : '<span class="status-pill header-status-desktop">Draft lokal · Rev 2</span>'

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
            <img class="brand-mark" src="../assets/beresin-mark.svg" alt="" width="26" height="26" />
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
        <div class="header-right">
          ${saveBadge}
          <button type="button" class="btn btn-primary btn-sm" id="btn-save-draft">
            Simpan draft
          </button>
        </div>
      </header>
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
      ? `Alokasi upload form ${budget.contextualTotal}/5 file melebihi batas gabungan 5 file per brief.`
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

  function renderLockedCoreFieldsHtml() {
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
            <p class="form-help">Selalu tampil untuk klien dan dikelola sistem, jadi tidak perlu dibuat ulang di daftar pertanyaan.</p>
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

  function renderRevisionSummaryHtml(compact) {
    const diff = computeRevisionDiff()
    const hasLiveChanges = diff.compatible.length > 0 || diff.breaking.length > 0

    const compatibleItems =
      diff.compatible.length > 0
        ? diff.compatible.map(msg => `<li>${escapeHtml(msg)}</li>`).join('')
        : `
          <li><strong>Urut ulang pertanyaan</strong>: jawaban draft klien tetap aman lewat identitas field.</li>
          <li><strong>Ubah label atau deskripsi</strong>: nilai jawaban klien tetap dipertahankan.</li>
          <li><strong>Tukar teks singkat dan panjang</strong>: tetap kompatibel selama masuk batas karakter.</li>
        `

    const breakingItems =
      diff.breaking.length > 0
        ? diff.breaking.map(msg => `<li>${escapeHtml(msg)}</li>`).join('')
        : `
          <li><strong>Hapus opsi atau pertanyaan</strong>: jawaban lama klien dilepas dan perlu konfirmasi ulang.</li>
          <li><strong>Perketat batas</strong>: karakter, pilihan, rentang, atau batas file yang lebih ketat menggugurkan jawaban lama.</li>
          <li><strong>Ubah tautan add-on</strong>: klien diminta konfirmasi ulang dengan key pengiriman baru.</li>
        `

    let statusBadge = '<span class="status-pill">Contoh perbandingan Rev 2</span>'
    if (hasLiveChanges) {
      statusBadge =
        diff.breaking.length > 0
          ? `<span class="status-pill is-warning tabular">${diff.breaking.length} berdampak · ${diff.compatible.length} kompatibel</span>`
          : `<span class="status-pill is-success tabular">${diff.compatible.length} perubahan kompatibel</span>`
    }

    return `
      <section class="revision-card" aria-label="Perbandingan dampak perubahan revisi">
        <div class="revision-head">
          <div>
            <h2 class="revision-title">Dampak perubahan revisi pada draft klien</h2>
            <p class="form-help">
              ${
                hasLiveChanges
                  ? 'Perbandingan langsung terhadap Revisi 2 yang sedang tayang.'
                  : 'Ubah urutan, label, batas, atau opsi untuk melihat klasifikasi langsung di sini.'
              }
            </p>
          </div>
          ${statusBadge}
        </div>
        <div class="${compact ? 'preview-fields-stack' : 'revision-columns'}">
          <div class="revision-group is-compatible">
            <h3 class="revision-group-title">Kompatibel (jawaban draft bertahan)</h3>
            <ul class="revision-list">${compatibleItems}</ul>
          </div>
          <div class="revision-group is-breaking">
            <h3 class="revision-group-title">Berdampak (butuh konfirmasi ulang klien)</h3>
            <ul class="revision-list">${breakingItems}</ul>
          </div>
        </div>
      </section>
    `
  }

  function renderAddFieldBarHtml() {
    return `
      <div class="add-field-bar">
        <label class="sr-only" for="new-field-type">Pilih tipe pertanyaan baru</label>
        <select id="new-field-type" class="add-field-select" data-new-field-type>
          ${FIELD_TYPES.map(
            ft =>
              `<option value="${ft.key}"${state.newFieldType === ft.key ? ' selected' : ''}>${escapeHtml(ft.label)}</option>`,
          ).join('')}
        </select>
        <button type="button" class="btn btn-soft" id="btn-add-field">
          ${iconSvg('plus', 15)}
          <span>Tambah pertanyaan</span>
        </button>
      </div>
    `
  }

  function renderTextConfigHtml(field, fid, errors) {
    const style = field.presentation.textStyle
    return `
      <div class="form-grid">
        <div class="form-group">
          <label class="form-label" for="text-style-${fid}">Gaya input teks</label>
          <select id="text-style-${fid}" class="select" data-field-id="${fid}" data-prop="textStyle">
            <option value="short_text"${style === 'short_text' ? ' selected' : ''}>Teks singkat (1 baris)</option>
            <option value="long_text"${style === 'long_text' ? ' selected' : ''}>Teks panjang (multi-baris)</option>
          </select>
        </div>
        <div class="form-group">
          <label class="form-label" for="placeholder-${fid}">Contoh isian (placeholder)</label>
          <input
            id="placeholder-${fid}"
            type="text"
            class="input"
            value="${escapeHtml(field.presentation.placeholder || '')}"
            data-field-id="${fid}"
            data-prop="placeholder"
          />
        </div>
      </div>
      <div class="form-grid">
        <div class="form-group">
          <label class="form-label" for="min-len-${fid}">Minimal karakter</label>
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
          />
        </div>
        <div class="form-group">
          <label class="form-label" for="max-len-${fid}">Maksimal karakter</label>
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
          />
        </div>
      </div>
      ${errors.range ? `<p class="inline-error" role="alert">${escapeHtml(errors.range)}</p>` : ''}
    `
  }

  function renderOptionLinkNoticeHtml(fid, opt, isUnavailable, isDuplicate, linkedAddOn) {
    if (isUnavailable) {
      return `
        <div class="alert-banner is-warning">
          <span>Add-on yang ditautkan sudah tidak tersedia di revisi layanan ini. Lepas atau pilih add-on publik lain.</span>
          <button type="button" class="btn btn-sm" data-clear-link="${fid}" data-option-id="${escapeHtml(opt.optionId)}">
            Lepas tautan
          </button>
        </div>
      `
    }
    if (isDuplicate && linkedAddOn) {
      return `
        <div class="alert-banner is-danger" role="alert">
          <span>Tautan duplikat: "${escapeHtml(linkedAddOn.label)}" dipakai oleh lebih dari satu opsi. Satu add-on hanya boleh ditautkan ke satu opsi agar tidak terhitung ganda.</span>
          <button type="button" class="btn btn-sm" data-clear-link="${fid}" data-option-id="${escapeHtml(opt.optionId)}">
            Lepas di opsi ini
          </button>
        </div>
      `
    }
    if (linkedAddOn) {
      return `
        <div class="addon-ref-meta">
          <span class="status-pill is-accent">${iconSvg('link', 12)} Terhubung ke add-on layanan</span>
          <span class="tabular">${escapeHtml(linkedAddOn.priceSummary)} · Harga dikelola di pengaturan layanan</span>
        </div>
      `
    }
    return ''
  }

  function renderChoiceOptionRowHtml(field, fid, opt, optIdx, linksAnalysis) {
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
        const suffix = usedElsewhere ? ' (sudah ditautkan di opsi lain)' : ''
        return `<option value="${addOn.addOnId}"${opt.linkedAddOnId === addOn.addOnId ? ' selected' : ''}>${escapeHtml(addOn.label)} · ${escapeHtml(addOn.groupLabel)}${suffix}</option>`
      })
      .join('')

    const unavailableOptionTag = isUnavailable
      ? `<option value="${escapeHtml(opt.linkedAddOnId)}" selected>Paket laminasi doff (tidak tersedia di layanan)</option>`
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
            data-option-label="${fid}"
            data-option-id="${escapeHtml(opt.optionId)}"
          />
          <button
            type="button"
            class="icon-btn sm bordered danger-subtle"
            data-delete-option="${fid}"
            data-option-id="${escapeHtml(opt.optionId)}"
            aria-label="Hapus opsi ${escapeHtml(opt.label || String(optIdx + 1))}"
            ${field.options.length <= 1 ? 'disabled' : ''}
          >
            ${iconSvg('trash', 15)}
          </button>
        </div>
        <div class="addon-link-row">
          <label class="form-label" for="opt-addon-${escapeHtml(opt.optionId)}">Tautkan ke add-on publik layanan (opsional)</label>
          <div class="addon-link-controls">
            <select
              id="opt-addon-${escapeHtml(opt.optionId)}"
              class="select"
              aria-invalid="${isDuplicate || isUnavailable ? 'true' : 'false'}"
              data-option-addon="${fid}"
              data-option-id="${escapeHtml(opt.optionId)}"
            >
              <option value="">Tanpa tautan add-on</option>
              ${unavailableOptionTag}
              ${selectOptions}
            </select>
          </div>
          ${renderOptionLinkNoticeHtml(fid, opt, isUnavailable, isDuplicate, linkedAddOn)}
        </div>
      </div>
    `
  }

  function renderChoiceConfigHtml(field, fid, errors, linksAnalysis) {
    const optionsHtml = (field.options || [])
      .map((opt, idx) => renderChoiceOptionRowHtml(field, fid, opt, idx, linksAnalysis))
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
                value="${field.constraints && field.constraints.minSelections ? field.constraints.minSelections : 1}"
                aria-invalid="${errors.range ? 'true' : 'false'}"
                data-field-id="${fid}"
                data-prop="minSelections"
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
                value="${field.constraints && field.constraints.maxSelections ? field.constraints.maxSelections : field.options.length}"
                aria-invalid="${errors.range ? 'true' : 'false'}"
                data-field-id="${fid}"
                data-prop="maxSelections"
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
          <button type="button" class="btn btn-sm" data-add-option="${fid}">
            ${iconSvg('plus', 14)}
            <span>Tambah opsi</span>
          </button>
        </div>
        ${optionsHtml}
        <div class="alert-banner is-info">
          <span>
            Tautan memakai identitas add-on layanan tanpa menyalin harga ke form. ${SERVICE_INFO.excludedPrivateCount} item privat khusus quote dan panduan agent disembunyikan otomatis.
          </span>
        </div>
      </div>
    `
  }

  function renderNumberConfigHtml(field, fid, errors) {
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
          />
          <span>Hanya terima bilangan bulat (tanpa desimal)</span>
        </label>
      </div>
    `
  }

  function renderDateConfigHtml(field, fid, errors) {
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
          />
        </div>
      </div>
      ${errors.range ? `<p class="inline-error" role="alert">${escapeHtml(errors.range)}</p>` : ''}
    `
  }

  function renderFilesConfigHtml(field, fid, errors) {
    const maxMb = Math.round((field.constraints.maxSizeBytes || MAX_FILE_SIZE_BYTES) / 1000000)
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
          />
        </div>
        <div class="form-group">
          <label class="form-label" for="files-size-${fid}">Batas ukuran per file (MB, maks 10 MB)</label>
          <input
            id="files-size-${fid}"
            type="number"
            min="1"
            max="10"
            class="input tabular"
            value="${maxMb}"
            data-field-id="${fid}"
            data-prop="maxSizeMb"
          />
        </div>
      </div>
      ${errors.range ? `<p class="inline-error" role="alert">${escapeHtml(errors.range)}</p>` : ''}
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
                />
                <span>${mime.label}</span>
              </label>
            `
          }).join('')}
        </div>
        ${errors.mimes ? `<p class="inline-error" role="alert">${escapeHtml(errors.mimes)}</p>` : ''}
      </div>
    `
  }

  function renderFieldEditorHtml(field, linksAnalysis, showHead = true) {
    if (!field) {
      return `
        <div class="empty-box">
          <h2 class="editor-section-title">Belum ada pertanyaan dipilih</h2>
          <p class="form-help">Pilih salah satu pertanyaan di daftar kiri atau tambahkan pertanyaan baru.</p>
        </div>
      `
    }

    const fieldIndex = state.fields.findIndex(f => f.fieldId === field.fieldId)
    const errors = validateField(field)
    const fid = escapeHtml(field.fieldId)

    let typeSpecificHtml = ''
    if (field.answerType === 'text') typeSpecificHtml = renderTextConfigHtml(field, fid, errors)
    else if (field.answerType === 'choice')
      typeSpecificHtml = renderChoiceConfigHtml(field, fid, errors, linksAnalysis)
    else if (field.answerType === 'number')
      typeSpecificHtml = renderNumberConfigHtml(field, fid, errors)
    else if (field.answerType === 'date')
      typeSpecificHtml = renderDateConfigHtml(field, fid, errors)
    else if (field.answerType === 'files')
      typeSpecificHtml = renderFilesConfigHtml(field, fid, errors)

    const headHtml = showHead
      ? `
      <div class="editor-section-head">
        <div>
          <h2 class="editor-section-title">Pertanyaan ${String(fieldIndex + 1).padStart(2, '0')} · ${escapeHtml(getFieldTypeLabel(field))}</h2>
        </div>
        <span class="status-pill">${field.required ? 'Wajib diisi' : 'Opsional'}</span>
      </div>
    `
      : ''

    return `
      ${headHtml}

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
        >${escapeHtml(field.description || '')}</textarea>
      </div>

      <div class="toggle-row">
        <label class="toggle-label">
          <input
            type="checkbox"
            ${field.required ? 'checked' : ''}
            data-field-id="${fid}"
            data-prop="required"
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
    const maxMb = Math.round((field.constraints.maxSizeBytes || MAX_FILE_SIZE_BYTES) / 1000000)
    return `
      <div class="preview-upload-box">
        <div class="locked-title-group">
          ${iconSvg('upload', 15)}
          <strong>Area upload referensi (simulasi preview)</strong>
        </div>
        <span class="tabular">Maksimal ${field.constraints.maxFiles} file · ${escapeHtml(mimes || 'Belum dipilih')} · Maks ${maxMb} MB per file.</span>
        <span>Contoh file klien: moodboard-konser.pdf, referensi-tipografi.png</span>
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
            <h3 class="editor-section-title">Belum ada pertanyaan tambahan</h3>
            <p class="form-help">Klien hanya akan melihat field inti brief saat form ini kosong.</p>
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
            ? '<span class="status-pill is-accent">Dihitung 1x via pilihan form</span>'
            : '<span class="status-pill">Tambahan opsional</span>'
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
        <span>Preview tampilan klien · Tidak mengirim brief dan item privat disembunyikan.</span>
      </div>

      <article class="preview-card" aria-label="Pratinjau formulir klien">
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

        <div>
          <p class="preview-section-label">Bagian 1 · Field inti brief (otomatis)</p>
        </div>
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
            <span class="preview-core-hint tabular">Tersedia ${budget.generalRemaining} slot tersisa dari batas gabungan 5 file per brief.</span>
          </div>
        </div>

        <div>
          <p class="preview-section-label">Bagian 2 · Pertanyaan khusus layanan (${state.fields.length})</p>
        </div>
        <div class="preview-fields-stack">
          ${fieldsHtml}
        </div>
      </article>

      <section class="preview-estimate-box" aria-label="Ringkasan estimasi sementara dan tautan add-on">
        <div class="revision-head">
          <h3 class="revision-title">Estimasi sementara (bukan quote final)</h3>
          <span class="status-pill is-success">Add-on terkait dihitung 1x</span>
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
          Pilihan form yang terhubung ke add-on otomatis muncul sekali di sini dan tidak bisa dipilih ganda di daftar add-on mandiri. Item privat khusus quote dan panduan agent tidak pernah tampil ke klien.
        </p>
      </section>
    `
  }

  function renderFieldMetaTagsHtml(field, linksAnalysis) {
    const linkedCount = (field.options || []).filter(o => Boolean(o.linkedAddOnId)).length
    const hasIssue = (field.options || []).some(
      o =>
        linksAnalysis.unavailableRefs.has(`${field.fieldId}:${o.optionId}`) ||
        linksAnalysis.duplicateOptionKeys.has(`${field.fieldId}:${o.optionId}`),
    )
    return `
      <span class="field-row-tags">
        <span class="status-pill">${escapeHtml(getFieldTypeLabel(field))}</span>
        ${field.required ? '<span class="status-pill is-accent">Wajib</span>' : ''}
        ${linkedCount > 0 ? `<span class="status-pill is-success tabular">${linkedCount} add-on</span>` : ''}
        ${hasIssue ? '<span class="status-pill is-warning">Cek tautan</span>' : ''}
      </span>
    `
  }

  function renderRowActionsHtml(field, idx) {
    const fid = escapeHtml(field.fieldId)
    return `
      <div class="field-row-actions">
        <button
          type="button"
          class="icon-btn sm bordered"
          data-move-up="${fid}"
          aria-label="Naikkan posisi ${escapeHtml(field.label)}"
          ${idx === 0 ? 'disabled' : ''}
        >
          ${iconSvg('arrowUp', 15)}
        </button>
        <button
          type="button"
          class="icon-btn sm bordered"
          data-move-down="${fid}"
          aria-label="Turunkan posisi ${escapeHtml(field.label)}"
          ${idx === state.fields.length - 1 ? 'disabled' : ''}
        >
          ${iconSvg('arrowDown', 15)}
        </button>
        <button
          type="button"
          class="icon-btn sm bordered danger-subtle"
          data-delete-field="${fid}"
          aria-label="Hapus pertanyaan ${escapeHtml(field.label)}"
        >
          ${iconSvg('trash', 15)}
        </button>
      </div>
    `
  }

  function renderOptionAListHtml(selectedField, linksAnalysis) {
    if (state.fields.length === 0) {
      return `
        <div class="empty-box">
          <h2 class="editor-section-title">Form belum punya pertanyaan tambahan</h2>
          <p class="form-help">Tambahkan pertanyaan pertamamu di atas. Field inti brief tetap aktif otomatis.</p>
        </div>
      `
    }
    return `
      <div class="field-list" role="list" aria-label="Daftar urutan pertanyaan Request Form">
        ${state.fields
          .map((field, idx) => {
            const isSelected = Boolean(selectedField && selectedField.fieldId === field.fieldId)
            const fid = escapeHtml(field.fieldId)
            return `
              <div class="field-row${isSelected ? ' is-selected' : ''}" role="listitem">
                <button
                  type="button"
                  class="field-row-select"
                  data-select-field="${fid}"
                  aria-current="${isSelected ? 'true' : 'false'}"
                >
                  <span class="field-order-num tabular">${String(idx + 1).padStart(2, '0')}</span>
                  <span class="field-row-meta">
                    <span class="field-row-title">${escapeHtml(field.label || 'Pertanyaan tanpa judul')}</span>
                    ${renderFieldMetaTagsHtml(field, linksAnalysis)}
                  </span>
                </button>
                ${renderRowActionsHtml(field, idx)}
              </div>
            `
          })
          .join('')}
      </div>
    `
  }

  function renderOptionAMobileBarHtml(activeMobilePane) {
    const tabs = [
      { id: 'list', count: state.fields.length, label: 'Daftar' },
      { id: 'edit', count: null, label: 'Atur' },
      { id: 'preview', count: null, label: 'Preview' },
    ]
    return `
      <div class="mode-bar mode-bar-option-a-mobile">
        <div class="tab-strip" role="tablist" aria-label="Tampilan mobile Opsi A">
          ${tabs
            .map(
              t => `
            <button
              type="button"
              class="tab-btn"
              role="tab"
              id="mob-a-tab-${t.id}"
              aria-selected="${activeMobilePane === t.id ? 'true' : 'false'}"
              tabindex="${activeMobilePane === t.id ? '0' : '-1'}"
              data-option-a-mobile="${t.id}"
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

  function renderOptionAHtml(linksAnalysis) {
    const selectedField =
      state.fields.find(f => f.fieldId === state.selectedFieldId) || state.fields[0] || null
    if (selectedField && state.selectedFieldId !== selectedField.fieldId) {
      state.selectedFieldId = selectedField.fieldId
    }

    const activeDesktopTab = state.optionADesktopTab
    const activeMobilePane = state.optionAMobilePane
    const showingPreview =
      (window.innerWidth <= 1020 && activeMobilePane === 'preview') ||
      (window.innerWidth > 1020 && activeDesktopTab === 'preview')

    return `
      ${renderOptionAMobileBarHtml(activeMobilePane)}

      <div class="split-grid" data-mobile-pane="${activeMobilePane}">
        <section class="split-list-pane" aria-label="Daftar pertanyaan Request Form">
          <div class="page-title-block">
            <h1 id="main-heading" class="page-title" tabindex="-1">Request Form · ${escapeHtml(SERVICE_INFO.title)}</h1>
            <p class="page-subtitle">Atur pertanyaan brief khusus untuk layanan ini.</p>
          </div>
          ${renderLockedCoreFieldsHtml()}
          ${renderBudgetStripHtml()}
          ${renderAddFieldBarHtml()}
          ${renderOptionAListHtml(selectedField, linksAnalysis)}
          ${renderRevisionSummaryHtml(true)}
        </section>

        <section
          class="split-detail-pane${showingPreview ? ' is-preview-bg' : ''}"
          aria-label="Panel pengaturan pertanyaan dan preview klien"
        >
          <div class="detail-tabs-header">
            <div class="tab-strip" role="tablist" aria-label="Panel kanan Opsi A">
              <button
                type="button"
                class="tab-btn"
                role="tab"
                id="a-tab-edit"
                aria-selected="${activeDesktopTab === 'edit' ? 'true' : 'false'}"
                tabindex="${activeDesktopTab === 'edit' ? '0' : '-1'}"
                data-option-a-tab="edit"
              >
                Atur pertanyaan
              </button>
              <button
                type="button"
                class="tab-btn"
                role="tab"
                id="a-tab-preview"
                aria-selected="${activeDesktopTab === 'preview' ? 'true' : 'false'}"
                tabindex="${activeDesktopTab === 'preview' ? '0' : '-1'}"
                data-option-a-tab="preview"
              >
                ${iconSvg('eye', 15)}
                <span>Preview klien</span>
              </button>
            </div>
            <span class="form-help tabular">${state.fields.length} pertanyaan aktif</span>
          </div>
          <div class="detail-body">
            ${showingPreview ? renderClientPreviewHtml() : renderFieldEditorHtml(selectedField, linksAnalysis)}
          </div>
        </section>
      </div>
    `
  }

  function renderOptionBAccordionHtml(linksAnalysis) {
    if (state.fields.length === 0) {
      return `
        <div class="empty-box">
          <h2 class="editor-section-title">Form belum punya pertanyaan tambahan</h2>
          <p class="form-help">Tambahkan pertanyaan pertamamu di atas. Field inti brief tetap tampil otomatis.</p>
        </div>
      `
    }
    return `
      <div class="accordion-list" role="list" aria-label="Daftar pertanyaan Request Form">
        ${state.fields
          .map((field, idx) => {
            const isOpen = state.expandedFieldId === field.fieldId
            const fid = escapeHtml(field.fieldId)
            return `
              <article class="accordion-item${isOpen ? ' is-open' : ''}" role="listitem">
                <div class="accordion-header">
                  <button
                    type="button"
                    class="accordion-trigger"
                    data-toggle-accordion="${fid}"
                    aria-expanded="${isOpen ? 'true' : 'false'}"
                    aria-controls="acc-panel-${fid}"
                  >
                    <span class="field-order-num tabular">${String(idx + 1).padStart(2, '0')}</span>
                    <span class="field-row-meta">
                      <span class="field-row-title">${escapeHtml(field.label || 'Pertanyaan tanpa judul')}</span>
                      ${renderFieldMetaTagsHtml(field, linksAnalysis)}
                    </span>
                    <span class="accordion-chevron">${iconSvg('chevronDown', 16)}</span>
                  </button>
                  ${renderRowActionsHtml(field, idx)}
                </div>
                ${
                  isOpen
                    ? `<div id="acc-panel-${fid}" class="accordion-body">${renderFieldEditorHtml(field, linksAnalysis, false)}</div>`
                    : ''
                }
              </article>
            `
          })
          .join('')}
      </div>
    `
  }

  function renderOptionBHtml(linksAnalysis) {
    const tab = state.optionBTab
    const diff = computeRevisionDiff()
    const totalDiff = diff.compatible.length + diff.breaking.length

    let bodyHtml = ''
    if (tab === 'build') {
      bodyHtml = `
        <div class="focused-wrap">
          <div class="page-title-block">
            <h1 id="main-heading" class="page-title" tabindex="-1">Request Form · ${escapeHtml(SERVICE_INFO.title)}</h1>
            <p class="page-subtitle">Atur pertanyaan brief khusus untuk layanan ini.</p>
          </div>
          ${renderLockedCoreFieldsHtml()}
          ${renderBudgetStripHtml()}
          ${renderAddFieldBarHtml()}
          ${renderOptionBAccordionHtml(linksAnalysis)}
        </div>
      `
    } else if (tab === 'preview') {
      bodyHtml = `
        <div class="dedicated-preview-shell">
          <div class="dedicated-preview-inner">
            <div class="page-title-block">
              <h1 id="main-heading" class="page-title" tabindex="-1">Preview klien · ${escapeHtml(SERVICE_INFO.title)}</h1>
            </div>
            ${renderClientPreviewHtml()}
          </div>
        </div>
      `
    } else {
      bodyHtml = `
        <div class="focused-wrap">
          <div class="page-title-block">
            <h1 id="main-heading" class="page-title" tabindex="-1">Cek perubahan revisi · ${escapeHtml(SERVICE_INFO.title)}</h1>
            <p class="page-subtitle">Pastikan dampak perubahan terhadap jawaban draft klien sebelum menyimpan revisi baru.</p>
          </div>
          ${renderRevisionSummaryHtml(false)}
        </div>
      `
    }

    return `
      <div class="mode-bar">
        <div class="tab-strip" role="tablist" aria-label="Mode utama Request Form Builder">
          <button
            type="button"
            class="tab-btn"
            role="tab"
            id="b-tab-build"
            aria-selected="${tab === 'build' ? 'true' : 'false'}"
            tabindex="${tab === 'build' ? '0' : '-1'}"
            data-option-b-tab="build"
          >
            Susun form <span class="tab-count tabular">${state.fields.length}</span>
          </button>
          <button
            type="button"
            class="tab-btn"
            role="tab"
            id="b-tab-preview"
            aria-selected="${tab === 'preview' ? 'true' : 'false'}"
            tabindex="${tab === 'preview' ? '0' : '-1'}"
            data-option-b-tab="preview"
          >
            Preview klien
          </button>
          <button
            type="button"
            class="tab-btn"
            role="tab"
            id="b-tab-changes"
            aria-selected="${tab === 'changes' ? 'true' : 'false'}"
            tabindex="${tab === 'changes' ? '0' : '-1'}"
            data-option-b-tab="changes"
          >
            Cek perubahan${totalDiff > 0 ? ` <span class="tab-count tabular">${totalDiff}</span>` : ''}
          </button>
        </div>
        <span class="form-help header-status-desktop tabular">${state.fields.length} pertanyaan · Revisi 2</span>
      </div>
      ${bodyHtml}
    `
  }

  function render(focusSelector) {
    switchBtnA.setAttribute('aria-pressed', state.activeOption === 'a' ? 'true' : 'false')
    switchBtnB.setAttribute('aria-pressed', state.activeOption === 'b' ? 'true' : 'false')

    const linksAnalysis = analyzeAddOnLinks()
    const mainContentHtml =
      state.activeOption === 'a'
        ? renderOptionAHtml(linksAnalysis)
        : renderOptionBHtml(linksAnalysis)

    appRoot.innerHTML = `
      ${renderHeaderHtml()}
      <div class="work-layout">
        <aside class="work-sidebar${state.sidebarExpanded ? ' is-expanded' : ''}" aria-label="Navigasi workspace">
          ${renderNavItemsHtml()}
        </aside>
        <main id="main-stage" class="work-main">
          ${mainContentHtml}
        </main>
      </div>
    `

    mobileDrawerBody.innerHTML = renderNavItemsHtml()

    if (focusSelector) {
      const target = document.querySelector(focusSelector)
      if (target) target.focus()
    }
  }

  function openMobileDrawer(triggerEl) {
    lastDrawerTrigger = triggerEl
    drawerBackdrop.hidden = false
    if (triggerEl) triggerEl.setAttribute('aria-expanded', 'true')
    mobileDrawer.focus()
  }

  function closeMobileDrawer() {
    if (drawerBackdrop.hidden) return
    drawerBackdrop.hidden = true
    const openBtn = document.getElementById('open-mobile-drawer')
    if (openBtn) openBtn.setAttribute('aria-expanded', 'false')
    if (lastDrawerTrigger && document.contains(lastDrawerTrigger)) {
      lastDrawerTrigger.focus()
    } else if (openBtn) {
      openBtn.focus()
    }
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
    state.expandedFieldId = fieldId
    state.saveStatus = 'draft'
    if (state.activeOption === 'a') {
      state.optionADesktopTab = 'edit'
      state.optionAMobilePane = 'edit'
    }
    render(`#label-${fieldId}`)
    announce(`Pertanyaan ${newField.label} ditambahkan di posisi ${state.fields.length}.`)
  }

  function moveField(fieldId, delta) {
    const idx = state.fields.findIndex(f => f.fieldId === fieldId)
    const targetIdx = idx + delta
    if (idx < 0 || targetIdx < 0 || targetIdx >= state.fields.length) return
    const [moved] = state.fields.splice(idx, 1)
    state.fields.splice(targetIdx, 0, moved)
    state.saveStatus = 'draft'
    const btnAttr = delta < 0 ? 'data-move-up' : 'data-move-down'
    const fallbackAttr = delta < 0 ? 'data-move-down' : 'data-move-up'
    const canKeepSame =
      (delta < 0 && targetIdx > 0) || (delta > 0 && targetIdx < state.fields.length - 1)
    render(`[${canKeepSame ? btnAttr : fallbackAttr}="${fieldId}"]`)
    announce(`${moved.label} dipindahkan ke urutan ${targetIdx + 1}.`)
  }

  function deleteField(fieldId) {
    const idx = state.fields.findIndex(f => f.fieldId === fieldId)
    if (idx < 0) return
    const [removed] = state.fields.splice(idx, 1)
    state.saveStatus = 'draft'
    const nextField = state.fields[idx] || state.fields[idx - 1] || null
    if (state.selectedFieldId === fieldId) {
      state.selectedFieldId = nextField ? nextField.fieldId : null
    }
    if (state.expandedFieldId === fieldId) {
      state.expandedFieldId = nextField ? nextField.fieldId : null
    }
    let focusSel = '#btn-add-field'
    if (nextField) {
      focusSel =
        state.activeOption === 'a'
          ? `[data-select-field="${nextField.fieldId}"]`
          : `[data-toggle-accordion="${nextField.fieldId}"]`
    }
    render(focusSel)
    showToast(`Pertanyaan "${removed.label}" dihapus dari draft.`)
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
      state.saveStatus = 'draft'
      render(`#opt-label-${optionId}`)
      announce('Opsi pilihan baru ditambahkan.')
      return true
    }
    if (target.dataset.deleteOption) {
      const field = state.fields.find(f => f.fieldId === target.dataset.deleteOption)
      const optId = target.dataset.optionId
      if (field && field.options && field.options.length > 1) {
        field.options = field.options.filter(o => o.optionId !== optId)
        state.saveStatus = 'draft'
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
        state.saveStatus = 'draft'
        render(`#opt-addon-${opt.optionId}`)
        showToast(`Tautan add-on pada opsi "${opt.label}" dilepas.`)
      }
      return true
    }
    return false
  }

  function handleShellAndTabClick(target) {
    if (target.dataset.option === 'a' || target.dataset.option === 'b') {
      state.activeOption = target.dataset.option
      render('#main-heading')
      announce(
        state.activeOption === 'a'
          ? 'Menampilkan Opsi A: Split daftar dan panel kanan.'
          : 'Menampilkan Opsi B: Satu kolom accordion dan mode preview.',
      )
      return true
    }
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
      openMobileDrawer(target)
      return true
    }
    if (target.hasAttribute('data-close-drawer')) {
      closeMobileDrawer()
      return true
    }
    if (target.id === 'btn-save-draft') {
      state.saveStatus = 'saved'
      render('#btn-save-draft')
      showToast('Draft Request Form disimpan sementara di memori prototipe.')
      return true
    }
    if (target.dataset.navStub) {
      closeMobileDrawer()
      showToast(
        `Halaman ${target.dataset.navStub} berada di luar cakupan prototipe Request Form ini.`,
      )
      return true
    }
    if (target.dataset.optionATab) {
      state.optionADesktopTab = target.dataset.optionATab
      render(`#a-tab-${state.optionADesktopTab}`)
      return true
    }
    if (target.dataset.optionAMobile) {
      state.optionAMobilePane = target.dataset.optionAMobile
      render(`#mob-a-tab-${state.optionAMobilePane}`)
      return true
    }
    if (target.dataset.optionBTab) {
      state.optionBTab = target.dataset.optionBTab
      render(`#b-tab-${state.optionBTab}`)
      return true
    }
    return false
  }

  function handleFieldActionClick(target) {
    if (target.id === 'btn-add-field') {
      addNewField()
      return
    }
    if (target.dataset.selectField) {
      state.selectedFieldId = target.dataset.selectField
      if (window.innerWidth <= 1020) {
        state.optionAMobilePane = 'edit'
        render(`#label-${state.selectedFieldId}`)
      } else {
        state.optionADesktopTab = 'edit'
        render(`[data-select-field="${state.selectedFieldId}"]`)
      }
      return
    }
    if (target.dataset.toggleAccordion) {
      const fid = target.dataset.toggleAccordion
      state.expandedFieldId = state.expandedFieldId === fid ? null : fid
      state.selectedFieldId = fid
      render(`[data-toggle-accordion="${fid}"]`)
      return
    }
    if (target.dataset.moveUp) {
      moveField(target.dataset.moveUp, -1)
    } else if (target.dataset.moveDown) {
      moveField(target.dataset.moveDown, 1)
    } else if (target.dataset.deleteField) {
      deleteField(target.dataset.deleteField)
    }
  }

  document.addEventListener('click', event => {
    const target = event.target.closest('button')
    if (!target) return
    if (handleShellAndTabClick(target)) return
    if (handleOptionCrudClick(target)) return
    handleFieldActionClick(target)
  })

  const INPUT_FIELD_UPDATERS = {
    description: (field, val) => {
      field.description = val
    },
    label: (field, val, fid) => {
      field.label = val
      const rowBtn = document.querySelector(
        `[data-select-field="${fid}"] .field-row-title, [data-toggle-accordion="${fid}"] .field-row-title`,
      )
      if (rowBtn) rowBtn.textContent = val || 'Pertanyaan tanpa judul'
    },
    maxLength: (field, val) => {
      field.constraints.maxLength = Number(val) || 0
    },
    maxSelections: (field, val) => {
      field.constraints.maxSelections = Number(val) || 0
    },
    minLength: (field, val) => {
      field.constraints.minLength = Number(val) || 0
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
        state.saveStatus = 'draft'
      }
      return
    }
    const updater = INPUT_FIELD_UPDATERS[el.dataset.prop]
    if (!updater || !el.dataset.fieldId) return
    const field = state.fields.find(f => f.fieldId === el.dataset.fieldId)
    if (!field) return
    updater(field, el.value, field.fieldId)
    state.saveStatus = 'draft'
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
      field.constraints.maxFiles = Number(el.value) || 1
      return `#files-max-${fid}`
    },
    maxSizeMb: (field, el, fid) => {
      field.constraints.maxSizeBytes = Math.max(1, Math.min(10, Number(el.value) || 1)) * 1000000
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
      state.saveStatus = 'draft'
      render(`[data-field-id="${fid}"][data-mime="${m}"]`)
      return
    }
    const prop = el.dataset.prop
    const handler = CHANGE_FIELD_HANDLERS[prop]
    if (handler) {
      state.saveStatus = 'draft'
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
        state.saveStatus = 'draft'
        render(`#opt-addon-${opt.optionId}`)
      }
      return
    }
    if (!el.dataset.fieldId) return
    const field = state.fields.find(f => f.fieldId === el.dataset.fieldId)
    if (field) handleFieldControlChange(el, field)
  })

  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !drawerBackdrop.hidden) {
      closeMobileDrawer()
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

  drawerBackdrop.addEventListener('click', event => {
    if (event.target === drawerBackdrop) closeMobileDrawer()
  })

  let lastViewportBucket = window.innerWidth <= 1020 ? 'narrow' : 'desktop'
  window.addEventListener('resize', () => {
    const bucket = window.innerWidth <= 1020 ? 'narrow' : 'desktop'
    if (bucket !== lastViewportBucket) {
      lastViewportBucket = bucket
      render()
    }
  })

  render()
})()
