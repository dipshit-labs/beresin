export const commonMessages = {
  common: {
    actions: {
      dismiss: 'Tutup pesan',
      reset: 'Atur ulang',
      retry: 'Coba lagi',
      signInAgain: 'Masuk kembali',
    },
    feedback: {
      networkTitle: 'Koneksi ke server terganggu',
      rateLimitedTitle: 'Batas percobaan tercapai',
      sessionExpiredTitle: 'Sesi akun berakhir',
      unexpectedTitle: 'Permintaan belum berhasil',
      validationDetail: 'Periksa kembali kolom yang ditandai sebelum mengirim ulang.',
      validationTitle: 'Periksa kembali isianmu',
      networkDetail:
        'Server Beresin tidak dapat dijangkau saat ini. Isian yang sudah kamu tulis tetap aman di layar. Periksa koneksimu lalu coba lagi.',
      rateLimitedDetail:
        'Kamu terlalu sering mencoba dalam waktu singkat. Tunggu sebentar lalu coba lagi.',
      rateLimitedWithWait:
        'Kamu terlalu sering mencoba dalam waktu singkat. Tunggu {seconds} detik sebelum mencoba lagi.',
      sessionExpiredDetail:
        'Sesi akunmu sudah berakhir. Data sesi sebelumnya sudah dibersihkan dari perangkat ini. Masuk kembali untuk melanjutkan.',
      unexpectedDetail:
        'Permintaan belum dapat diproses saat ini. Isianmu tetap tersimpan di layar. Coba lagi beberapa saat lagi.',
    },
  },
} as const

export type CommonMessages = typeof commonMessages
