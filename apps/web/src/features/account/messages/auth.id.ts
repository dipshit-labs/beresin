export const accountAuthMessages = {
  accountAuth: {
    dashboard: {
      heading: 'Dashboard klien',
      routeLabel: 'Dashboard klien',
      subtitle: 'Pantau brief, Proposal, dan proyekmu di satu tempat.',
      accountStatus: {
        clientOnlyNote: 'Akun klien siap dipakai lintas desainer tanpa perlu membuat Workspace.',
        heading: 'Status akun',
        unverifiedBadge: 'Belum terverifikasi',
        verifiedBadge: 'Email terverifikasi',
        workspaceNote:
          'Akun ini juga memiliki Workspace desainer. Kamu bisa berpindah kapan saja tanpa masuk ulang.',
      },
      actions: {
        backHome: 'Kembali ke beranda',
        openWorkspace: 'Workspace',
        retry: 'Coba lagi',
        signInAgain: 'Masuk ulang',
        signOut: 'Keluar',
        verifyEmail: 'Verifikasi email',
      },
      commissions: {
        activeCount: '{count} aktif',
        emptyTitle: 'Belum ada komisi',
        heading: 'Komisi milikmu',
        emptyDescription:
          'Brief yang kamu kirim secara langsung akan tampil di sini bersama status Proposalnya. Masuk saja tidak pernah mengirim brief secara otomatis.',
      },
      error: {
        heading: 'Dashboard klien belum dapat dimuat',
      },
      expired: {
        badge: 'Sesi habis',
        heading: 'Sesi akunmu sudah habis',
        liveMessage: 'Sesi akunmu sudah habis. Masuk ulang untuk melanjutkan.',
        routeLabel: 'Sesi habis',
        description:
          'Masuk ulang untuk membuka Dashboard klien. Draf brief dan file valid di browser ini tetap tersimpan.',
      },
      fallbackNotice:
        'Tujuan halaman sebelumnya tidak bisa dibuka dengan akun ini, jadi kamu diarahkan ke Dashboard klien.',
      loading: {
        badge: 'Memeriksa sesi',
        description: 'Memastikan sesi akunmu masih aktif di server.',
        heading: 'Memuat Dashboard klien...',
      },
      signOutDialog: {
        cancel: 'Tetap masuk',
        confirm: 'Keluar',
        details: 'Draf brief yang belum dikirim di tab ini tetap tersimpan sampai tab ditutup.',
        liveEnded: 'Kamu sudah keluar dari akun ini.',
        liveEnding: 'Mengakhiri sesi akun...',
        title: 'Keluar dari akun ini?',
        description:
          'Sesi di browser ini akan dicabut di server. Kamu perlu masuk ulang untuk membuka halaman privat.',
      },
      unverifiedBanner: {
        title: 'Verifikasi email belum selesai',
        description:
          'Email akun ini belum terverifikasi. Selesaikan verifikasi email agar status akunmu lengkap dan pemulihan kata sandi berjalan lancar.',
      },
    },
    entry: {
      backToBrief: 'Kembali ke brief',
      backToHome: 'Kembali ke beranda',
      headingLogin: 'Masuk ke Beresin',
      headingRegister: 'Daftar akun Beresin',
      routeLabel: 'Masuk akun',
      subtitleLogin: 'Masuk dengan email dan kata sandi untuk memantau brief dan proyekmu.',
      subtitleRegister: 'Pendaftaran akun baru dengan kata sandi saat ini masih terbatas.',
      briefStrip: {
        filesReady: '{count} file siap',
        title: 'Kembali ke draf brief setelah masuk',
        description:
          'Draf brief tetap tersimpan di browser ini. Brief baru terkirim setelah kamu klik Kirim brief.',
      },
      gatedRegistration: {
        badge: 'Pendaftaran belum dibuka',
        draftNote: 'Draf brief yang belum dikirim di browser ini tetap tersimpan.',
        lead: 'Pendaftaran akun baru dengan kata sandi belum dibuka untuk publik.',
        resetAction: 'Atur ulang kata sandi',
        switchToLogin: 'Buka tab Masuk',
        secondary:
          'Saat ini hanya akun yang sudah terdaftar yang bisa masuk. Jika kamu sudah punya akun, gunakan tab Masuk atau atur ulang kata sandi lewat emailmu.',
      },
      invalidReturnNotice:
        'Tujuan halaman sebelumnya tidak valid atau berada di luar Beresin. Setelah masuk, kamu akan diarahkan ke Dashboard klien.',
      loginForm: {
        emailLabel: 'Email',
        emailPlaceholder: 'nala@studio-visual.id',
        forgotPassword: 'Lupa kata sandi?',
        liveChecking: 'Memeriksa akunmu...',
        liveSuccess: 'Berhasil masuk. Mengarahkan ke halaman tujuan.',
        passwordLabel: 'Kata sandi',
        submit: 'Masuk',
        submitting: 'Memeriksa akun...',
        togglePasswordVisibility: 'Tampilkan kata sandi',
      },
      reasons: {
        signedOut: 'Kamu sudah keluar dari sesi akun ini.',
        verified: 'Emailmu sudah terverifikasi. Masuk dengan kata sandi untuk melanjutkan.',
        passwordReset:
          'Kata sandi sudah diperbarui dan semua sesi lama dicabut. Masuk ulang dengan kata sandi barumu.',
        sessionExpired:
          'Sesi akunmu sudah habis. Masuk ulang untuk melanjutkan. Draf brief tetap aman.',
        unverified:
          'Email akunmu belum terverifikasi. Selesaikan verifikasi email dari kotak masukmu.',
      },
      tabs: {
        ariaLabel: 'Pilih masuk atau daftar',
        login: 'Masuk',
        register: 'Daftar',
      },
      validation: {
        emailInvalid: 'Format email belum valid. Contoh: nala@studio-visual.id.',
        emailRequired: 'Masukkan alamat email akunmu.',
        passwordMax: 'Kata sandi maksimal 128 karakter.',
        passwordRequired: 'Masukkan kata sandimu.',
      },
    },
    passwordReset: {
      backToLogin: 'Kembali ke masuk',
      backToLoginPage: 'Kembali ke halaman masuk',
      routeLabel: 'Atur ulang kata sandi',
      confirmForm: {
        confirmPasswordLabel: 'Ulangi kata sandi baru',
        heading: 'Buat kata sandi baru',
        liveDone: 'Kata sandi diperbarui. Semua sesi aktif sudah dicabut.',
        liveSaving: 'Menyimpan kata sandi baru dan mencabut sesi aktif...',
        newPasswordHint: 'Minimal 12 karakter, maksimal 128 karakter, bukan spasi saja.',
        newPasswordLabel: 'Kata sandi baru',
        requestNewLink: 'Minta tautan reset baru',
        submit: 'Simpan kata sandi baru',
        submitting: 'Menyimpan kata sandi...',
        togglePasswordVisibility: 'Tampilkan kata sandi baru',
        description:
          'Menyimpan kata sandi baru akan mencabut semua sesi aktif di semua perangkat. Kamu perlu masuk ulang ke akun asal setelahnya.',
      },
      done: {
        badge: 'Kata sandi diperbarui',
        heading: 'Semua sesi aktif sudah dicabut',
        signInAction: 'Masuk ulang dengan kata sandi baru',
        description:
          'Tautan reset tidak membuatmu otomatis masuk. Masuk ulang ke akun asal dengan kata sandi barumu. Draf brief dan lampiran valid tetap aman.',
        fallbackNotice:
          'Tujuan sebelumnya tidak tersedia, jadi lanjutan diarahkan ke Dashboard klien.',
      },
      requestForm: {
        emailLabel: 'Email',
        emailPlaceholder: 'nala@studio-visual.id',
        heading: 'Atur ulang kata sandi',
        liveSending: 'Mengirim permintaan atur ulang kata sandi...',
        liveSent: 'Permintaan atur ulang kata sandi diterima. Periksa kotak masukmu.',
        submit: 'Kirim tautan reset',
        submitting: 'Mengirim permintaan...',
        description:
          'Masukkan email akunmu untuk menerima tautan reset sekali pakai yang berlaku 30 menit.',
      },
      sent: {
        badge: 'Permintaan diterima',
        heading: 'Cek kotak masukmu',
        note: 'Tautan reset tidak membuatmu otomatis masuk dan akan mencabut semua sesi aktif setelah kata sandi diganti. Draf briefmu tetap aman.',
        description:
          'Jika <strong>{email}</strong> terdaftar dengan kata sandi di Beresin, tautan reset 30 menit sudah kami kirim.',
      },
      tokenError: {
        badge: 'Reset gagal',
        queryRejectedTitle: 'Tautan reset tidak valid',
        requestNewLink: 'Minta tautan reset baru',
        missingMessage:
          'Tautan atur ulang kata sandi tidak ditemukan atau sudah dipakai. Minta tautan baru.',
        queryRejectedMessage:
          'Tautan atur ulang kata sandi ini tidak valid. Buka tautan lengkap langsung dari email atau minta tautan baru.',
      },
      validation: {
        confirmMismatch: 'Konfirmasi kata sandi belum sama.',
        confirmRequired: 'Ulangi kata sandi barumu.',
        emailInvalid: 'Format email belum valid. Contoh: nala@studio-visual.id.',
        emailRequired: 'Masukkan alamat email akunmu.',
      },
    },
    shell: {
      brandAriaLabel: 'Beranda Beresin',
      skipToMain: 'Lewati ke konten utama',
    },
    verification: {
      backToBrief: 'Kembali edit draf brief',
      backToDashboard: 'Kembali ke Dashboard klien',
      routeLabel: 'Verifikasi email',
      alreadyVerified: {
        badge: 'Email terverifikasi',
        description: 'Kamu tidak perlu mengirim ulang tautan verifikasi lagi.',
        heading: 'Email akunmu sudah terverifikasi',
      },
      confirmed: {
        badge: 'Email terverifikasi',
        continueBrief: 'Kembali ke brief',
        continueDashboard: 'Buka Dashboard klien',
        continueDefault: 'Lanjutkan',
        descriptionActiveDefault: 'Emailmu sudah terverifikasi. Kamu bisa melanjutkan di Beresin.',
        heading: 'Verifikasi selesai',
        liveActive: 'Emailmu sudah terverifikasi.',
        liveInactive: 'Emailmu sudah terverifikasi. Masuk dulu untuk melanjutkan.',
        signInAction: 'Masuk ke akun',
        descriptionActiveBrief:
          'Emailmu sudah terverifikasi. Lanjut ke briefmu. Brief baru terkirim setelah kamu klik Kirim brief.',
        descriptionInactive:
          'Emailmu sudah terverifikasi. Tautan verifikasi 24 jam tidak membuatmu otomatis masuk, jadi masuk dulu untuk melanjutkan.',
        fallbackNotice:
          'Tujuan sebelumnya tidak tersedia, jadi lanjutan diarahkan ke Dashboard klien.',
      },
      confirmError: {
        backToDraft: 'Kembali ke draf brief',
        badge: 'Verifikasi gagal',
        draftNote: 'Draf brief dan lampiran valid di browser ini tidak berubah.',
        queryRejectedTitle: 'Tautan verifikasi tidak valid',
        signInToResend: 'Masuk untuk kirim ulang verifikasi',
        queryRejectedMessage:
          'Tautan verifikasi ini tidak valid. Buka tautan lengkap langsung dari email verifikasi terbarumu.',
      },
      loading: {
        badge: 'Memeriksa verifikasi',
        confirmingHeading: 'Memverifikasi tautan emailmu...',
        description: 'Tunggu sebentar. Proses ini tidak membuatmu otomatis masuk.',
        statusHeading: 'Memeriksa status verifikasi...',
      },
      sessionError: {
        heading: 'Tidak dapat memuat status verifikasi',
        reloadAction: 'Muat ulang halaman',
      },
      sessionRequired: {
        badge: 'Sesi diperlukan',
        heading: 'Masuk dulu untuk mengirim ulang verifikasi',
        signInAction: 'Masuk ke akun',
        description:
          'Pengiriman ulang tautan verifikasi membutuhkan sesi akun yang aktif. Draf brief di browser ini tetap tersimpan.',
      },
      unverified: {
        badge: 'Menunggu verifikasi',
        cooldownAction: 'Kirim ulang dalam {seconds} dtk',
        heading: 'Cek email untuk verifikasi akun',
        liveResending: 'Mengirim ulang tautan verifikasi...',
        note: 'Membuka tautan verifikasi tidak membuatmu otomatis masuk di browser lain. Draf brief dan lampiran valid tetap tersimpan.',
        resendAction: 'Kirim ulang tautan verifikasi',
        resendingAction: 'Mengirim ulang...',
        resendSuccess: 'Tautan verifikasi baru sudah dikirim ke emailmu. Tautan berlaku 24 jam.',
        switchAccountAction: 'Ganti akun atau masuk ulang',
        description:
          'Buka tautan verifikasi sekali pakai dari kotak masukmu (berlaku 24 jam) untuk menyelesaikan verifikasi email akunmu.',
      },
    },
  },
} as const

export type AccountAuthMessages = typeof accountAuthMessages
