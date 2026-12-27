# Masuk dan kembali ke brief

Referensi desain [Task #93](https://github.com/dipshit-labs/beresin/issues/93) untuk [M01 Account and Access](https://github.com/dipshit-labs/beresin/issues/71). Prototipe berjalan terpisah di folder ini. Skenario memakai akun, pesanan, verifikasi, dan lampiran fiktif. Isian dan akun contoh disimpan di memori tab. Memuat ulang halaman atau memilih skenario baru mengatur ulang data simulasi.

## Buka prototipe

Jalankan dari root repositori setelah memasang dependensi dengan `pnpm install --frozen-lockfile`.

```sh
pnpm --filter @dipshit-labs/account-entry-prototype dev
```

Buka alamat lokal yang dicetak Vite. Gunakan **Skenario prototipe** di bagian bawah untuk menyiapkan keadaan contoh. Aksi simulasi membuka email tersedia di area yang sama ketika alur menunggu verifikasi atau pemulihan.

## Referensi visual

| Tampilan           | Viewport desktop 1440 × 960                                  | Viewport mobile 390 × 844                                   |
| ------------------ | ------------------------------------------------------------ | ----------------------------------------------------------- |
| Layanan publik     | [Layanan](evidence/desktop-layanan.png)                      | [Layanan](evidence/mobile-layanan.png)                      |
| Masuk dari draf    | [Masuk](evidence/desktop-masuk.png)                          | [Masuk](evidence/mobile-masuk.png)                          |
| Draf setelah masuk | [Cek dan kirim brief](evidence/desktop-kembali-ke-brief.png) | [Cek dan kirim brief](evidence/mobile-kembali-ke-brief.png) |

Referensi landing Beresin yang dikirim saat review memasok [mark kucing](assets/beresin-mark.svg), warna, proporsi pill, dan sudut panel. Nunito dan Figtree dimuat lokal dengan [lisensi OFL](assets/). Layanan publik memakai poster dengan bidang persik dan mentega. Form serta tampilan kerja memakai permukaan putih dan mist. Sisi gelap pada langkah masuk mempertahankan konteks layanan. Token dan gaya kontrol ada di [styles.css](styles.css). Tombol navigasi, pembuka skenario, dan dialog konfirmasi memakai Base UI di [chrome.jsx](chrome.jsx). Form draf memakai input, pilihan, dan pemilih file native.

## Skenario penerimaan

Ulangi urutan ini pada desktop dan ponsel.

| Kriteria                              | Langkah dan hasil yang diperiksa                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Masuk, daftar, pulih, dan sesi habis  | Buka **Tulis brief**, isi jawaban, lalu pilih **Lanjut ke pengiriman**. Masuk lewat Google atau email dan kata sandi. Untuk pendaftaran email, coba **Kirim ulang email verifikasi** lalu **Simulasikan verifikasi email**. Jalankan juga **Lupa kata sandi?** dan skenario **Sesi habis saat mengisi**. Tombol **Masuk** di header mempertahankan tujuan kembali. Browser Back saat menunggu verifikasi tetap meminta verifikasi. Setelah masuk, lanjutkan brief yang tertunda atau buka **Pesanan saya**.                                                                 |
| Draf, lampiran, dan pratinjau pemilik | Isi dua jawaban dan pilih file fiktif. Setelah masuk, cocokkan jawaban dan nama file lalu tekan **Kirim brief**. Untuk skenario **Lampiran kedaluwarsa**, pengiriman tertahan dan hanya baris yang kedaluwarsa menawarkan penggantian. **Pemilik layanan** membuka daftar pertanyaan melalui **Lihat pratinjau brief**.                                                                                                                                                                                                                                                     |
| Konteks, penautan, dan URL privat     | Masuk dari header untuk membuka **Pesanan saya** sebagai Client tanpa Workspace. **Akun dengan Workspace** bisa pindah konteks dari navigasi **Ruang kerja**. Di **Cara masuk**, konfirmasi metode saat ini dan metode tujuan sebelum aksi **Tautkan ke akun ini** muncul. Coba kedua arah, keluar, lalu masuk dengan metode yang baru ditautkan. Akun dan pesanannya tetap sama dalam tab. Ulangi lewat skenario **Gagal menautkan metode**. **Buka tautan privat** menampilkan pesan umum. Ulangi sesudah keluar, dari akun lain, dan dengan parameter kembali eksternal. |
| Keyboard, validasi, dan status        | Gunakan Tab, Shift+Tab, Enter, dan Escape. **Lewati ke isi** memindahkan fokus ke konten. **Kembali ke brief** menampilkan draf dengan fokus pada judul. Pengiriman yang belum valid menandai kolom dan memfokuskan yang pertama perlu diperbaiki. Dialog keluar memfokuskan **Tetap masuk** dan mengembalikan fokus ke **Keluar** saat dibatalkan.                                                                                                                                                                                                                         |

## Keputusan desain

- Validasi muncul di dekat input setelah aksi lanjut atau kirim. Simulasi menerima maksimal lima file PNG, JPG, WebP, atau PDF, masing-masing 1 sampai 10.000.000 byte. Pada contoh dengan klaim kedaluwarsa, aksi unggah ulang muncul pada baris yang terdampak. Jumlah dan batas ukuran mengacu pada [kontrak HTTP v2](../../../contracts/http/v2/openapi.yaml).
- Selama simulasi berjalan, tombol kirim tetap dapat difokuskan. Status diumumkan di dekat aksi dan pengiriman ganda diblokir. Pendaftaran email menampilkan langkah verifikasi. Draf bisa diedit selama menunggu.
- Pemulihan memakai respons umum untuk semua alamat. Setelah kata sandi diperbarui dalam simulasi, prototipe kembali ke form masuk dan mempertahankan tujuan kembali. Perilaku sesi setelah pemulihan diajukan untuk keputusan Team Lead bersama kontrak identitas yang masih terbuka di [Module #71](https://github.com/dipshit-labs/beresin/issues/71).
- Penautan meminta bukti terpisah untuk kedua metode dan konfirmasi akhir. Konflik meminta bukti baru dengan pesan umum. Konsumsi bukti, rotasi sesi, klaim file, dan otorisasi tetap diverifikasi oleh backend saat integrasi. Lihat [contoh HTTP v2](../../../contracts/http/v2/examples.json).

## Review dan verifikasi lokal

Review [PR #98](https://github.com/dipshit-labs/beresin/pull/98) meminta revisi desain berdasarkan referensi landing dan penggunaan Base UI. Revisi ini disiapkan di atas `43da446c3829da1d9f06f6f5998981cfb50459b0` dengan titik awal diff `8c84af28ec39b1c8c4d7e8829e9bfed9ffc5a5d1`. Keputusan Team Lead atas revisi ini masih menunggu review.

| Pemeriksaan lokal                                              | Hasil                                                                                                                                                           |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `node /private/tmp/beresin-93-revision/verify.cjs`             | Exit `0`. Playwright menjalankan skenario pada Chrome 159 di 1440 × 960 dan 390 × 844. Reflow lulus di 1440, 1024, 768, dan 320 px pada kedua preferensi gerak. |
| `node /private/tmp/beresin-93-revision/pending-account.cjs`    | Exit `0`. Browser Back mempertahankan verifikasi tertunda dan draf sampai email terverifikasi.                                                                  |
| axe-core 4.10.3 melalui `verify.cjs`                           | Tidak ada pelanggaran Level A/AA otomatis pada layanan, masuk, draf, dialog keluar, verifikasi, Workspace, dan penolakan akses privat pada kedua viewport.      |
| `pnpm --filter @dipshit-labs/account-entry-prototype build`    | Exit `0`.                                                                                                                                                       |
| `pnpm --filter web test`                                       | Exit `0`, 160 tes lulus.                                                                                                                                        |
| `pnpm lint`, `pnpm --filter web typecheck`, `git diff --check` | Exit `0`.                                                                                                                                                       |

Verifikasi terintegrasi Web, Go, PostgreSQL, Google, penyimpanan, dan pengiriman email diperlukan untuk penerimaan Module #71. Pembaca layar manual dan zoom browser 200% belum diuji.
