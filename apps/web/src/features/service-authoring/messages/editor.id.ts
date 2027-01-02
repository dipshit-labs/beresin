export const serviceEditorMessages = {
  serviceEditor: {
    actions: {
      closeArchive: 'Tutup arsip',
      closeComparison: 'Tutup pembanding',
      closeNotification: 'Tutup pemberitahuan sinkronisasi ruang kerja',
      collapseSidebar: 'Lipat sidebar layanan',
      compareKeepDraft: 'Muat pembanding terbaru dan pertahankan draf kamu',
      createNew: 'Buat layanan baru',
      expandSidebar: 'Perluas sidebar layanan',
      fillStarter: 'Isi contoh paket poster konser',
      openMobileMenu: 'Buka menu layanan ruang kerja',
      openPreview: 'Lihat pratinjau klien',
      replaceWithLatest: 'Ganti editor dengan revisi terbaru',
      retryLoad: 'Coba muat ulang',
      retrySave: 'Coba simpan lagi',
      returnToEditor: 'Kembali ke Editor layanan',
      returnToFormBuilder: 'Kembali ke Builder form',
      saveChanges: 'Simpan perubahan',
      saveMobile: 'Simpan',
      saveNew: 'Simpan layanan',
      saving: 'Menyimpan...',
      startBlank: 'Mulai isi dari awal',
      viewPreviousRevision: 'Lihat revisi {revision}',
    },
    archive: {
      basePriceLabel: 'Harga dasar',
      includedRevisionsLabel: 'Revisi termasuk',
      title: 'Arsip revisi {revision} (tidak berubah)',
      turnaroundLabel: 'Estimasi awal',
      turnaroundValue: '{days} hari kerja',
    },
    banners: {
      archivedMessage: 'Layanan yang sudah diarsipkan tidak dapat diubah lagi.',
      archivedTitle: 'Layanan sudah diarsipkan',
      savedFallback: 'Perubahan berlaku untuk brief baru.',
      savedNoOpTitle: 'Tidak ada perubahan baru',
      savedPrefix: 'Tersimpan',
      savedWithTime: 'Tersimpan ({time})',
      sessionExpiredTitle: 'Sesi perlu diperbarui',
      validationPreviewHeading: 'Ada {count} bagian yang perlu diperbaiki sebelum menyimpan.',
      pendingMessage:
        'Menyimpan perubahan ke server. Kontrol dikunci sementara agar revisi tetap konsisten.',
      savedActiveRevision:
        'Revisi aktif sekarang {revision}. Komisi sebelumnya tetap menyimpan revisi lamanya.',
      sessionExpiredMessage:
        'Sesi akunmu sudah berakhir. Semua perubahan di editor tetap aman sampai kamu masuk kembali.',
      validationHeading:
        'Perbaiki {count} bagian berikut sebelum menyimpan. Semua perubahanmu tetap aman di editor.',
      validationPreviewMessage:
        'Buka tab Editor layanan untuk melihat rincian validasi dan memperbaiki isian tanpa meninggalkan draf.',
    },
    comparison: {
      addOnGroupsLabel: 'Grup pilihan',
      agentGuidanceEmpty: 'Kosong',
      agentGuidanceLabel: 'Panduan privat layanan',
      basePriceLabel: 'Harga dasar',
      collidingRequiredTitle: 'Konfirmasi bidang yang bentrok terlebih dahulu',
      comparisonReadyInEditor: 'Pembanding revisi server terbaru tersedia di tab Editor layanan.',
      includedRevisionsLabel: 'Revisi termasuk',
      keepDraftChoice: 'Pertahankan draf saya untuk bidang bentrok',
      latestNameLabel: 'Nama terbaru',
      requestFormFieldsLabel: 'Pertanyaan form brief',
      slugLabel: 'Slug',
      summaryLabel: 'Ringkasan',
      title: 'Pembanding terbaru dari server (Revisi {revision})',
      turnaroundLabel: 'Estimasi awal',
      turnaroundValue: '{days} hari kerja',
      usageRightsLabel: 'Hak pakai',
      useServerChoice: 'Pakai versi server untuk bidang bentrok',
      adoptedNote:
        'Perubahan server pada bidang lain sudah diselaraskan otomatis ke formulir agar tidak tertimpa saat menyimpan ulang.',
      collidingHeading:
        'Bidang berikut berubah di kedua sisi. Pilih cara penyelesaian sebelum menyimpan ulang:',
      collidingRequiredError:
        'Pilih apakah ingin memakai versi server atau mempertahankan drafmu pada bidang yang bentrok sebelum menyimpan ulang.',
      draftSafeNote:
        'Draf kamu tetap dipertahankan di editor. Tekan Simpan perubahan lagi untuk menyimpan perubahanmu di atas revisi {revision}.',
    },
    emptyGuide: {
      step1: 'Tentukan harga dasar dan estimasi pengerjaan awal dalam hari kerja.',
      step2: 'Susun grup pilihan wajib dan add-on opsional untuk klien.',
      title: 'Siapkan satu layanan baru',
      step3:
        'Atur hak pakai, pewarisan aturan ruang kerja, dan ketentuan dengan 5 field dinamis resmi.',
    },
    estimateBar: {
      ariaLabel: 'Ringkasan estimasi sementara',
      incomplete: 'Estimasi sementara menunggu harga dasar dan opsi wajib dilengkapi.',
      label: 'Estimasi sementara',
      nonBindingNote: 'Bukan quote final. Item privat disembunyikan.',
      workingDays: '{days} hari kerja',
    },
    header: {
      breadcrumbNewDraft: 'Draf layanan baru',
      breadcrumbRoot: 'Layanan',
      newDraftHeading: 'Atur draf layanan baru',
      skipToMain: 'Lewati ke konten utama',
      subtitle:
        'Kelola harga dasar, add-on, aturan pewarisan, dan tinjau tampilan publik klien secara terpisah.',
    },
    loading: {
      message: 'Memuat konfigurasi layanan dan aturan bawaan ruang kerja...',
    },
    modes: {
      ariaLabel: 'Bagian pengaturan layanan',
      form: 'Form brief',
      service: 'Harga dan aturan',
    },
    sidebar: {
      currencyLabel: 'Mata uang ruang kerja {currency}',
      emptyList: 'Belum ada layanan tersimpan.',
      mobileTitle: 'Layanan ruang kerja',
      navLabel: 'Daftar layanan ruang kerja',
      workspaceFallback: 'Ruang kerja desainer',
    },
    status: {
      archived: 'Diarsipkan',
      conflict: 'Konflik revisi',
      draft: 'Draf',
      edited: 'Belum disimpan',
      empty: 'Draf kosong',
      error: 'Perlu diperbaiki',
      pending: 'Menyimpan...',
      revision: 'Revisi {revision}',
      saved: 'Tersimpan',
      savedWithRevision: 'Tersimpan, revisi {revision}',
    },
    tabs: {
      ariaLabel: 'Mode tampilan layanan',
      editor: 'Editor layanan',
      formBuilder: 'Builder form',
      preview: 'Pratinjau klien',
    },
    workspaceSync: {
      updated: 'Aturan bawaan ruang kerja diperbarui ke revisi {revision}.',
      updatedWithInheriting:
        'Aturan bawaan ruang kerja diperbarui ke revisi {revision}. Aturan yang mewarisi bawaan ikut diperbarui, sementara override layanan tetap bertahan.',
    },
  },
} as const

export type ServiceEditorMessages = typeof serviceEditorMessages
