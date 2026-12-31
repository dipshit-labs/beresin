export const accountFeedbackMessages = {
  accountFeedback: {
    title: 'Masuk dan pemulihan akun',
    actions: {
      clearSession: 'Keluar dari sesi ini',
      retry: 'Coba kirim ulang',
      submit: 'Lanjutkan',
    },
    description:
      'Gunakan email akunmu untuk melanjutkan pekerjaan. Jika terjadi gangguan sementara, catatan yang sudah kamu tulis tetap tersimpan di formulir.',
    fields: {
      emailHint: 'Gunakan alamat email aktif untuk menerima tautan verifikasi.',
      emailLabel: 'Email akun',
      emailPlaceholder: 'nala@studio-visual.id',
      noteHint: 'Catatanmu tetap utuh jika permintaan gagal sementara.',
      noteLabel: 'Catatan draf brief yang sedang dikerjakan',
      notePlaceholder: 'Poster Konser A3, 300 DPI, untuk cetak dan unggahan media sosial.',
    },
    problems: {
      invalidCredentialsTitle: 'Email atau kata sandi salah',
      networkRecoverableTitle: 'Gagal mengirim ke server',
      registrationDisabledTitle: 'Pendaftaran publik belum dibuka',
      sessionExpiredTitle: 'Sesi akun berakhir',
      invalidCredentialsDetail:
        'Email atau kata sandi tidak cocok. Periksa kembali lalu coba masuk lagi.',
      networkRecoverableDetail:
        'Server Beresin sedang tidak dapat dijangkau. Email dan catatan yang kamu ketik tetap utuh di formulir. Periksa koneksimu lalu tekan Coba kirim ulang.',
      registrationDisabledDetail:
        'Pendaftaran akun baru dengan kata sandi belum dibuka untuk publik saat ini. Masuk dengan akun yang sudah terdaftar atau atur ulang kata sandi lewat email.',
      sessionExpiredDetail:
        'Sesi akunmu sudah berakhir. Data sesi sebelumnya sudah dibersihkan dari perangkat ini, dan isian formulirmu tetap aman sampai kamu masuk kembali.',
    },
    sessionSummary: {
      active: 'Sesi aktif untuk akun {accountId}. Status email akunmu {status}.',
      anonymous: 'Belum ada sesi akun aktif di perangkat ini.',
      cacheCleared: 'Data sesi sebelumnya sudah dibersihkan dari perangkat ini.',
      unverified: 'belum terverifikasi',
      verified: 'sudah terverifikasi',
    },
    success: {
      description: 'Kamu masuk ke akun {accountId} dan akan diarahkan ke {returnPath}.',
      title: 'Sesi akun aktif',
    },
    validation: {
      emailInvalid: 'Masukkan alamat email yang valid, misalnya nama@studio.id.',
      emailRequired: 'Isi alamat email akun sebelum melanjutkan.',
      noteRequired: 'Isi catatan singkat sebelum mengirim formulir.',
    },
  },
} as const

export type AccountFeedbackMessages = typeof accountFeedbackMessages
