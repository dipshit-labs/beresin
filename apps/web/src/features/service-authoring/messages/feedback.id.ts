export const serviceFeedbackMessages = {
  serviceFeedback: {
    title: 'Simpan pengaturan layanan',
    actions: {
      retry: 'Coba simpan ulang',
      submit: 'Simpan layanan',
    },
    description:
      'Atur nama paket, slug tautan publik, harga dasar, dan estimasi pengerjaan. Jika penyimpanan gagal atau revisi berubah, isianmu tetap tersimpan di formulir.',
    fields: {
      basePriceHint: 'Masukkan nominal angka bulat lebih besar dari 0.',
      basePriceLabel: 'Harga dasar',
      basePricePlaceholder: '450000',
      currencyHint: 'Mata uang harus sama dengan mata uang ruang kerja aktif.',
      currencyLabel: 'Mata uang ruang kerja',
      nameHint: 'Nama paket yang tampil di katalog publik.',
      nameLabel: 'Nama layanan',
      namePlaceholder: 'Poster Konser A3, 300 DPI',
      slugHint: 'Gunakan huruf kecil, angka, dan tanda hubung saja.',
      slugLabel: 'Slug layanan',
      slugPlaceholder: 'poster-konser-a3',
      turnaroundHint: 'Rentang estimasi pengerjaan 1 sampai 60 hari kerja.',
      turnaroundLabel: 'Estimasi pengerjaan',
      turnaroundSuffix: 'hari kerja',
    },
    problems: {
      currencyMismatchTitle: 'Mata uang tidak cocok',
      networkRecoverableTitle: 'Penyimpanan gagal sementara',
      revisionConflictTitle: 'Revisi layanan sudah berubah',
      slugConflictField: 'Slug ini sudah dipakai layanan lain. Pilih slug yang berbeda.',
      slugConflictTitle: 'Slug layanan sudah dipakai',
      currencyMismatchDetail:
        'Mata uang harga dasar tidak sama dengan mata uang ruang kerja aktif. Samakan mata uang lalu simpan kembali.',
      networkRecoverableDetail:
        'Server Beresin tidak dapat dijangkau saat menyimpan layanan. Semua perubahan yang kamu tulis tetap aman di formulir. Periksa koneksimu lalu tekan Coba simpan ulang.',
      revisionConflictDetail:
        'Layanan ini sudah diperbarui ke revisi lebih baru. Semua perubahanmu tetap aman di formulir dan tidak terhapus. Tinjau kembali isian lalu coba simpan ulang.',
      slugConflictDetail:
        'Slug layanan sudah dipakai paket lain di ruang kerja ini. Ganti slug di kolom yang ditandai lalu simpan ulang.',
    },
    success: {
      title: 'Layanan tersimpan',
      description:
        'Perubahan layanan {serviceName} tersimpan di revisi {revision} dengan harga dasar {formattedPrice}.',
    },
    validation: {
      basePriceInvalid: 'Masukkan angka harga dasar yang valid dan lebih besar dari 0.',
      nameRequired: 'Isi nama layanan minimal 3 karakter.',
      slugInvalid: 'Slug hanya boleh berisi huruf kecil, angka, dan tanda hubung tanpa spasi.',
      slugRequired: 'Isi slug layanan agar tautan publik dapat dibuat.',
      turnaroundInvalid: 'Masukkan estimasi pengerjaan berupa angka bulat 1 sampai 60 hari kerja.',
    },
  },
} as const

export type ServiceFeedbackMessages = typeof serviceFeedbackMessages
