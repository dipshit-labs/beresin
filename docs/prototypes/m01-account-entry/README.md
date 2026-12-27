# Referensi desain M01.1

[Task #93](https://github.com/dipshit-labs/beresin/issues/93) · [Module #71](https://github.com/dipshit-labs/beresin/issues/71) · [Prototipe](index.html)

Buka `docs/prototypes/m01-account-entry/index.html` di browser. Prototipe berjalan dari berkas lokal dengan contoh fiktif. File picker menyimpan metadata lampiran di memori. Memuat ulang halaman atau memilih skenario baru mereset draf dan akun contoh.

## Referensi visual

| Tahap                        | Mobile · 390 px                              | Desktop · 1440 px                             |
| ---------------------------- | -------------------------------------------- | --------------------------------------------- |
| Layanan publik               | [Layanan](evidence/mobile-layanan.png)       | [Layanan](evidence/desktop-layanan.png)       |
| Masuk sebelum mengirim brief | [Masuk](evidence/mobile-masuk.png)           | [Masuk](evidence/desktop-masuk.png)           |
| Kembali ke draf yang sama    | [Draf](evidence/mobile-kembali-ke-brief.png) | [Draf](evidence/desktop-kembali-ke-brief.png) |

Layanan publik memakai poster sebagai fokus visual. Formulir akun dan brief memakai permukaan terang, pengelompokan yang konsisten, serta ringkasan layanan sebagai pengingat konteks. Untuk akun dengan Workspace, navigasi kerja menampilkan **Pesanan saya** dan **Workspace Studio Pita Selatan** dalam akun yang sama. Studio Sela adalah pemilik layanan poster.

## Kriteria dan cara mengecek

| Kriteria #93                                 | Langkah dan hasil yang diharapkan                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Masuk, pemulihan, verifikasi, dan sesi habis | Tulis brief dan pilih **Lanjut ke pengiriman**. Coba kedua pilihan masuk, **Buat akun dengan email**, dan **Lupa kata sandi?**. Buka aksi simulasi email di **Skenario prototipe** untuk menyelesaikan verifikasi atau pemulihan. Pilih **Sesi habis saat mengisi** untuk melihat instruksi masuk ulang. **Kembali ke brief** membuka draf dari setiap tahap. [Referensi masuk desktop](evidence/desktop-masuk.png)                                                        |
| Draf, lampiran, dan pratinjau pemilik        | Isi kedua jawaban dan pilih file fiktif. Masuk lalu cek jawaban dan nama file yang sama sebelum menekan **Kirim brief**. Ulangi dengan **Lampiran kedaluwarsa**. Hanya file yang kedaluwarsa punya aksi unggah ulang dan menerima fokus saat pengiriman ditahan. Pilih **Pemilik layanan** lalu **Lihat pratinjau brief** untuk melihat pertanyaan tanpa tombol kirim. [Referensi draf mobile](evidence/mobile-kembali-ke-brief.png)                                       |
| Konteks akun, penautan, dan URL privat       | Masuk dari header untuk membuka **Pesanan saya** tanpa Workspace. Pilih **Akun dengan Workspace**, lalu pindah konteks lewat navigasi. Di **Cara masuk**, coba kedua urutan penautan dengan memulai dari metode masuk yang berbeda. Konfirmasi metode saat ini, konfirmasi metode tujuan, lalu tautkan secara eksplisit. **Gagal menautkan metode** meminta bukti baru. **Buka tautan privat** menunjukkan penolakan tanpa judul atau data pesanan. [Skenario](index.html) |
| Keyboard, status, dan persetujuan            | Ulangi alur utama pada lebar 390 dan 1440 px. Gunakan Tab, Shift+Tab, Enter, tautan **Lewati ke isi**, dan **Kembali ke brief**. Fokus berpindah ke judul halaman setelah navigasi dan ke kolom pertama yang perlu diperbaiki setelah validasi. Persetujuan Team Lead tercatat di bagian berikut. [Referensi masuk mobile](evidence/mobile-masuk.png)                                                                                                                      |

## Keputusan untuk implementasi

- **Validasi.** Tampilkan pesan di dekat kontrol setelah upaya lanjut atau kirim. Nama dan ukuran lampiran dicek dalam prototipe. Batas simulasi mengikuti kontrak, yaitu maksimal lima file dengan ukuran 1–10.000.000 byte per file. Backend tetap memverifikasi tipe dan claim. Contoh menetapkan satu file kedaluwarsa agar aksi penggantian dapat diperiksa tanpa menunggu timer.
- **Pending.** Tampilkan status dekat aksi yang sedang diproses. Tombol tetap dapat difokuskan dan pengiriman ulang ditahan selama simulasi berlangsung. Pendaftaran email membawa pengguna ke **Cek email untuk verifikasi**. Pengguna dapat kembali mengedit draf sebelum verifikasi.
- **Pemulihan.** Respons permintaan pemulihan memakai pesan generik. Setelah langkah pemulihan simulasi selesai, prototipe membuka sesi akun contoh yang sudah terverifikasi sebelumnya. Keputusan untuk sesi setelah pemulihan perlu dicatat oleh Team Lead bersama kontrak autentikasi yang belum ditetapkan di Module #71.
- **Kembali dan keluar.** Masuk membuka draf yang tertunda atau **Pesanan saya**. Destinasi dari luar prototipe diabaikan. Jika draf masih berisi, **Keluar** meminta konfirmasi penghapusan. Keluar menghapus tampilan privat dari sesi contoh.
- **Penautan.** Tampilkan bukti metode saat ini dan bukti metode tujuan sebagai dua langkah. Konfirmasi akhir tersedia setelah keduanya selesai. Jika gagal, mulai dari bukti baru dengan pesan yang sama untuk akun lain. Kontrak menetapkan rotasi sesi dan penolakan pemakaian ulang di backend.

## Status review

**Team Lead — menunggu review.** GitHub belum memuat keputusan di Task #93 maupun Module #71 pada saat persiapan referensi. Persetujuan ini diperlukan sebelum implementasi UI utama. Penerimaan Module #71 memerlukan bukti terintegrasi di `dev` dari Web, Go, dan PostgreSQL.

Kontrak acuan memakai [OpenAPI v2](https://github.com/dipshit-labs/beresin/blob/4a95f9ce2a6315f071a1523fba4089f9ea9f182c/contracts/http/v2/openapi.yaml) dan [contoh HTTP](https://github.com/dipshit-labs/beresin/blob/4a95f9ce2a6315f071a1523fba4089f9ea9f182c/contracts/http/v2/examples.json). Isi keduanya cocok dengan blob lokal pada revisi awal Task `9ec6d4e31b3eff4b7ad171ff0df3baeef2c1ecb5`.

## Verifikasi lokal

Uji Playwright menjalankan langkah di tabel pada Chrome headless di 1440 × 960 dan 390 × 844. Pemeriksaan reflow pada 1440, 1024, 768, dan 320 px mencakup kedua preferensi gerak, font lokal, dan pemuatan aset. Nama kontrol dan urutan fokus diperiksa di browser. Pembaca layar manual, zoom browser 200%, dan integrasi autentikasi sungguhan belum diuji. Font Figtree dan Nunito menyertakan lisensi OFL di [folder aset](assets/).

| Pemeriksaan                                                                                                               | Hasil                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Playwright, Chrome 159 headless                                                                                           | Exit `0`. Alur pada kedua viewport lulus, termasuk Browser Back dari pemulihan, pembatalan penghapusan draf, dan penolakan tautan privat. |
| `pnpm --filter web test`                                                                                                  | Exit `0`, 160 tes lulus.                                                                                                                  |
| `pnpm lint`, `pnpm --filter web typecheck`                                                                                | Exit `0`.                                                                                                                                 |
| `node --check docs/prototypes/m01-account-entry/prototype.js`, `pnpm exec oxfmt --check` pada empat berkas teks prototipe | Exit `0`.                                                                                                                                 |
