export const requestFormBuilderMessages = {
  requestFormBuilder: {
    actions: {
      addField: 'Tambah pertanyaan',
      addOption: 'Tambah pilihan',
      cancelDelete: 'Batal',
      confirmDelete: 'Hapus pertanyaan',
      deleteField: 'Hapus pertanyaan',
      deleteOption: 'Hapus pilihan',
      moveDown: 'Turunkan urutan',
      moveOptionDown: 'Turunkan pilihan',
      moveOptionUp: 'Naikkan pilihan',
      moveUp: 'Naikkan urutan',
      openChanges: 'Cek perubahan revisi',
      openInspector: 'Atur pertanyaan',
      relinkHere: 'Pindahkan tautan ke pilihan ini',
      removeLink: 'Lepas tautan',
      resetPreview: 'Atur ulang simulasi form',
      undoDelete: 'Urungkan',
    },
    budget: {
      heading: 'Kuota gabungan 5 file per brief',
      excessRequired:
        'Terlalu banyak pertanyaan upload wajib ({requiredCount}/5). Maksimal 5 pertanyaan upload wajib agar klien masih dapat memenuhi kuota gabungan 5 file per brief.',
      generalRemaining:
        'Sisa slot lampiran umum jika semua pertanyaan file diisi penuh: {remaining} dari 5.',
      overSlotWarning:
        'Total batas maksimal pertanyaan file ({configuredSlots} file) melebihi kuota gabungan 5 file per brief. Konfigurasi ini tetap bisa disimpan jika pertanyaan upload wajib maksimal 5, namun klien tetap dibatasi maksimal 5 file total saat mengirim brief.',
      summary:
        '{fieldCount} pertanyaan file ({requiredCount} wajib), total slot terpasang {configuredSlots} file.',
    },
    changes: {
      breakingHeading: 'Perubahan berdampak pada draf brief berjalan ({count})',
      compatibleHeading: 'Perubahan kompatibel ({count})',
      empty: 'Belum ada perubahan pada form brief dibandingkan revisi tersimpan saat ini.',
      heading: 'Cek dampak perubahan revisi',
      newServiceNote:
        'Layanan belum pernah disimpan ke server. Semua pertanyaan akan menjadi revisi 1 saat pertama kali disimpan.',
      subtitle:
        'Bandingkan draf form saat ini dengan revisi {revision} yang aktif. Identitas stabil (fieldId dan optionId) dipertahankan saat urutan atau label diubah.',
    },
    coreFields: {
      heading: 'Field inti brief (otomatis di luar builder)',
      toggleHide: 'Sembunyikan daftar field inti',
      toggleShow: 'Lihat 5 field inti brief',
      subtitle:
        '5 field sistem berikut selalu disediakan Beresin pada setiap brief dan tidak perlu dibuat ulang di builder.',
    },
    empty: {
      title: 'Belum ada pertanyaan tambahan',
      description:
        'Form brief tanpa pertanyaan tambahan tetap valid. Klien tetap mengisi 5 field inti brief. Tambahkan pertanyaan jika kamu butuh detail khusus sebelum menyusun Quote.',
    },
    fieldTypes: {
      date: 'Tanggal',
      files: 'Upload file',
      long_text: 'Teks panjang',
      multiple_choice: 'Pilihan ganda',
      number: 'Angka',
      short_text: 'Teks singkat',
      single_choice: 'Pilihan tunggal',
    },
    inspector: {
      addonLinkLabel: 'Tautkan ke add-on publik (opsional)',
      addonLinkNone: 'Tidak ditautkan ke add-on',
      allowedTypesLabel: 'Format file diizinkan',
      constraintsHeading: 'Batasan isian',
      descriptionLabel: 'Keterangan bantuan (opsional)',
      helpTextLabel: 'Teks petunjuk singkat (opsional)',
      integerOnlyLabel: 'Hanya terima bilangan bulat',
      labelInput: 'Label pertanyaan',
      maxDateLabel: 'Tanggal paling akhir (opsional)',
      maxFilesLabel: 'Maksimal jumlah file (1 sampai 5)',
      maxLengthLabel: 'Panjang maksimal karakter (opsional)',
      maxSelectionsLabel: 'Maksimal pilihan (opsional)',
      maxSizeLabel: 'Ukuran maksimal per file (byte, maks. 10.000.000)',
      maxValueLabel: 'Nilai maksimal (opsional)',
      minDateLabel: 'Tanggal paling awal (opsional)',
      minLengthLabel: 'Panjang minimal karakter (opsional)',
      minSelectionsLabel: 'Minimal pilihan (opsional)',
      minValueLabel: 'Nilai minimal (opsional)',
      optionDescriptionLabel: 'Keterangan pilihan (opsional)',
      optionLabel: 'Label pilihan',
      optionsHeading: 'Daftar pilihan',
      placeholderLabel: 'Contoh isian / placeholder (opsional)',
      requiredLabel: 'Wajib diisi klien sebelum mengirim brief',
      selectionModeLabel: 'Mode pilihan',
      textStyleLabel: 'Tampilan kolom teks',
      unitLabel: 'Satuan angka (opsional)',
      addonLinkConflict:
        'Add-on ini juga terhubung ke pilihan lain. Lepas tautan lama atau pindahkan tautan ke pilihan ini.',
      addonLinkHint:
        'Hanya add-on publik (bisa dipilih klien) yang dapat ditautkan. Harga dan tambahan hari kerja diambil langsung dari pengaturan add-on tanpa disalin ke form.',
      addonLinkStale:
        'Tautan add-on ini sudah tidak tersedia atau berstatus khusus Quote. Lepas tautan atau pilih add-on publik lain.',
      noSelection:
        'Pilih salah satu pertanyaan di daftar sebelah kiri untuk mulai mengatur detailnya.',
    },
    preview: {
      coreSectionTitle: 'Informasi inti brief (otomatis dari sistem)',
      customSectionTitle: 'Pertanyaan tambahan desainer',
      estimateHeading: 'Ringkasan estimasi sementara',
      fileBudgetLabel: 'Simulasi kuota upload gabungan: {used} dari 5 file terpakai',
      fileLimitReached: 'Kuota gabungan 5 file per brief sudah penuh.',
      intakeClosed: 'Penerimaan brief ditutup',
      intakeOpen: 'Penerimaan brief terbuka',
      linkedBadge: 'Terhubung ke add-on publik (1x)',
      noMutationNote: 'Tombol kirim brief dan reservasi file dinonaktifkan pada mode pratinjau.',
      standaloneAddOnsTitle: 'Add-on tambahan (di luar pilihan form)',
      banner:
        'Mode pratinjau klien untuk form brief. Simulasi ini hanya berjalan lokal: tidak memesan upload file, tidak mengirim brief, tidak memicu analisis, dan tidak memublikasikan layanan.',
      customSectionEmpty:
        'Layanan ini tidak memiliki pertanyaan tambahan. Klien hanya mengisi informasi inti brief di atas.',
      estimateNote:
        'Estimasi sementara, bukan quote final atau komitmen tanggal. Pilihan yang terhubung ke add-on publik dihitung tepat satu kali.',
    },
    undo: {
      deletedField: 'Pertanyaan "{label}" dihapus dari draf.',
    },
  },
} as const

export type RequestFormBuilderMessages = typeof requestFormBuilderMessages
