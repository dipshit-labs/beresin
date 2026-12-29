# M01.1: Referensi desain masuk Akun dan kembali ke Brief

Referensi desain interaktif untuk [Issue #93](https://github.com/dipshit-labs/beresin/issues/93) (Parent: [M01 #71](https://github.com/dipshit-labs/beresin/issues/71), Epic #70, Owner: Frontend).

Prototipe ini berdiri terpisah dari kode produksi aplikasi (`apps/web/src/`, `apps/api/`, `apps/agent/`, `contracts/`), memakai data fiktif di memori tab, dan selaras penuh dengan kontrak HTTP v2 hasil [PR #104](https://github.com/dipshit-labs/beresin/pull/104) (`f73447b9750cf9059012c6b8bbae7e5ce096e3ea`).

## Cara membuka dan menggunakan Prototype Inspector

Prototipe tidak memerlukan build maupun instalasi paket tambahan.

1. Jalankan server statis lokal pada folder ini:

   ```sh
   npx serve docs/prototypes/m01-account-entry
   ```

   Atau dengan Python:

   ```sh
   python -m http.server 4173 --directory docs/prototypes/m01-account-entry
   ```

2. Buka alamat lokal di peramban pada lebar desktop (`1280×800`) dan mobile (`390×844` serta `320px`).
3. **Permukaan produk bersih secara default:** seluruh layar bebas toolbar debug, kode status mentah, UUID, maupun kotak simulasi.
4. Untuk melompat antar skenario **A1–C9** atau memicu simulasi email & error kontrak PR #104, buka **Prototype Inspector Drawer** lewat tombol kecil `Prototipe ▾` di pojok kanan bawah atau tekan **`Alt+P`** (tutup kembali dengan `Escape`).
   - Di dalam drawer tersedia status rute/sesi/`SafeReturnPath` aktif, 13 preset skenario (A1–C9), serta pemicu simulasi: verifikasi email 24 jam (`sessionActive: true`, `sessionActive: false` non-login, `422 verification_token_expired`), reset kata sandi 30 menit (valid & `422 password_reset_token_expired`), `409 account_link_required`, masuk Google Desainer Nadia, tambah/kedaluwarsakan 1 lampiran Brief, `409 method_link_conflict`, `403 invalid_link_proof`, dan sesi habis `401` di `/account/security` (fallback `/dashboard`).

## Referensi visual (Desktop & Mobile/Narrow)

Seluruh tangkapan layar diambil dengan Prototype Inspector Drawer terlipat (_collapsed_), memuat font lokal berlisensi OFL (`Nunito` dan `Figtree` di [assets/](assets/)), serta karya editorial bergaya cetak risograf/Swiss ([service-poster-konser.svg](assets/service-poster-konser.svg), [service-zine-musik.svg](assets/service-zine-musik.svg)).

| Layar utama                                         | Desktop (`1280×800`)                                                      | Mobile / Narrow (`390×844`)                                             |
| --------------------------------------------------- | ------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Layanan publik (`Poster Konser A3 · 300 DPI`)       | [Desktop layanan publik](evidence/desktop-layanan-publik.png)             | [Mobile layanan publik](evidence/mobile-layanan-publik.png)             |
| Masuk / Daftar Akun (konteks Brief terpadu)         | [Desktop masuk Akun](evidence/desktop-masuk-akun.png)                     | [Mobile masuk Akun](evidence/mobile-masuk-akun.png)                     |
| Kembali ke Brief (1 lampiran valid + 1 kedaluwarsa) | [Desktop kembali ke Brief](evidence/desktop-kembali-ke-brief.png)         | [Mobile kembali ke Brief](evidence/mobile-kembali-ke-brief.png)         |
| Ruang Kerja Desainer & switcher konteks             | [Desktop ruang kerja Desainer](evidence/desktop-ruang-kerja-desainer.png) | [Mobile ruang kerja Desainer](evidence/mobile-ruang-kerja-desainer.png) |
| Dashboard Klien tanpa Workspace                     | [Desktop dashboard Klien](evidence/desktop-dashboard-klien.png)           | Reflow & header 1 baris terverifikasi (`390px` & `320px`)               |
| Keamanan & Penautan Akun (bukti 2 metode)           | [Desktop penautan Akun](evidence/desktop-penautan-akun.png)               | Reflow & header 1 baris terverifikasi (`390px` & `320px`)               |

## Arah visual & disiplin desain

Referensi ini mewarisi identitas _warm green_ dari `../beresin-design` dan [DESIGN.md](../../../DESIGN.md) dengan disiplin 90/8/2, maksimal 1 level kontainer (daftar ber-hairline `1px`, bukan kartu bersarang), dan radius dewasa (`8px–10px` untuk tombol/input, `12px–14px` untuk panel, `9999px` hanya untuk chip status super kompak):

- **Presentasi publik (Layanan Publik & Brief):** topbar datar editorial `64px` di atas kanvas hangat `#fcfbf7`, konten mengalir terbuka di kolom kiri (`minmax(0, 1.45fr) 360px`), galeri karya cetak rasio `4:3`, ketentuan 3 kolom ber-hairline atas `1px`, dan 1 rail harga sticky `#ffffff` di kanan. Form Brief memakai grid 2 kolom (form utama + rail estimasi sticky `288px`) dengan prefix `Rp` dan daftar lampiran hairline.
- **Ruang Akun & kerja harian:** topbar aplikasi datar `56px` berlatar `#ffffff` di atas kanvas netral `#f7f8f6`, layout masuk/verifikasi/pemulihan terpusat (`440px`), daftar Komisi dan Inbox ber-hairline `1px` tanpa UUID mentah, serta halaman Keamanan (`720px`) dengan stepper vertikal 3 tahap ber-hairline.
- **Header mobile 1 baris:** pada `<= 768px`, header selalu terjaga 1 baris (`56px`) dengan tombol menu seluler yang membuka dialog navigasi aksesibel.

## Pemetaan 1:1 Acceptance Criteria & spesifikasi kontrak PR #104 (`f73447b`)

| Kode   | Kriteria & spesifikasi kontrak                                                                                 | Implementasi & catatan teknis                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------ | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A1** | Layanan publik & komposisi Brief tanpa login; interupsi tenang saat kirim                                      | Pengunjung mengisi Brief dan lampiran tanpa login. Klik **Kirim brief** memvalidasi formulir lalu membuka dialog interupsi yang menjaga jawaban dan lampiran valid tetap tersimpan sementara.                                                                                                                                                                                                                                                                                               |
| **A2** | Entry Google & Email/Kata sandi tanpa role picker, magic-link, atau auto-Workspace                             | Layar `/masuk` terpusat (`440px`) dengan tab **Masuk**/**Daftar**, Google OAuth, Email + Kata sandi (Argon2id, minimal 12 karakter saat daftar), tautan **Kembali ke Brief**, dan simulasi `409 account_link_required` melalui Inspector Drawer.                                                                                                                                                                                                                                            |
| **A3** | Verifikasi 24 jam non-login, reset 30 menit non-login + cabut semua sesi, sesi kedaluwarsa, & `SafeReturnPath` | Verifikasi 24 jam (`POST /auth/email-verification/confirm`) memakai cooldown kirim ulang 60 dtk dan tidak mengirim `Set-Cookie` (`sessionActive: true` vs `false`). Reset 30 menit (`POST /auth/password-reset/confirm`) mencabut seluruh sesi aktif (`sessionsRevoked: true`, `signInRequired: true`) dan mewajibkan masuk ulang ke Akun sama. `SafeReturnPath` menolak URL eksternal, Komisi tak berwenang, `/account/security`, dan `/workspace/setup`, lalu jatuh aman ke `/dashboard`. |
| **B4** | Kembali ke Brief sama; jawaban & file valid utuh; unggah ulang parsial; wajib kirim eksplisit                  | Kembali dari autentikasi menampilkan banner singkat, menjaga `moodboard-panggung.pdf` siap, dan hanya menampilkan tombol **Unggah ulang** pada `sketsa-panggung.png` yang klaim 30 menitnya kedaluwarsa (`422 attachment_claim_expired`). Tidak ada auto-submit.                                                                                                                                                                                                                            |
| **B5** | Pemilik layanan melihat mode pratinjau non-submitting                                                          | Masuk sebagai Nadia Pratama (`ws-garis-teduh`) menampilkan pratinjau pemilik layanan (`403 self_commission_not_allowed`), menonaktifkan pengiriman, dan mengarahkan ke pengelolaan Workspace atau pratinjau formulir baca saja.                                                                                                                                                                                                                                                             |
| **C6** | Klien tanpa Workspace di `/dashboard`                                                                          | Raka Mahendra (`workspaceId: null`) melihat daftar Komisi ber-hairline lintas Desainer tanpa pembuatan Workspace otomatis dan tanpa menampilkan UUID mentah.                                                                                                                                                                                                                                                                                                                                |
| **C7** | Desainer berpindah konteks tanpa login ulang                                                                   | Nadia Pratama berpindah antara **Studio Garis Teduh** (`/workspace`) dan **Dashboard Klien** (`/dashboard`) melalui satu dropdown switcher di topbar tanpa sesi kedua.                                                                                                                                                                                                                                                                                                                      |
| **C8** | Bukti kedua metode sebelum Account Linking                                                                     | Halaman `/account/security` menjalankan intent 5 menit (`POST /session/link-method/intents`) dan meminta Bukti 1 (metode saat ini) + Bukti 2 (metode tujuan; Google diverifikasi lewat subject ID `sub`, bukan kesamaan email) untuk arah `Email/Sandi → Google` maupun `Google → Email/Sandi` sebelum tombol **Kunci penautan** aktif. Konflik `409 method_link_conflict` dan `403 invalid_link_proof` diuji via Inspector Drawer.                                                         |
| **C9** | URL privat tidak dapat diakses tanpa bocoran data Akun lain                                                    | Membuka `/commissions/9f8e7d6c-5b4a-4321-8765-abcdef123456` menampilkan penolakan umum (`404 not_found`) tanpa membocorkan nama, judul, email, nominal, atau keberadaan ID, dengan aksi kembali aman ke `/dashboard` (dan `/workspace` bila Desainer).                                                                                                                                                                                                                                      |

## Perilaku keyboard, focus, ARIA, & pemetaan `@base-ui/react`

| Pola interaksi di prototipe                           | Pemetaan implementasi `@base-ui/react`                    | Perilaku keyboard & focus                                                                                                                                                                                                                       |
| ----------------------------------------------------- | --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tautan **Lewati ke konten utama**                     | Native `<a href="#main-content">`                         | Elemen fokus pertama saat menekan `Tab`; memindahkan fokus langsung ke `<main tabindex="-1">`.                                                                                                                                                  |
| Perpindahan antar layar                               | Next.js App Router + target `<h1>`                        | Memperbarui `document.title` dan memindahkan fokus programatik ke `#view-heading` (`tabindex="-1"`). `h1[tabindex="-1"]:focus:not(:focus-visible)` meniadakan outline agar tidak muncul kotak putus-putus saat klik mouse atau tangkapan layar. |
| Dialog interupsi, Menu seluler, & Prototype Inspector | `@base-ui/react/dialog` (`Dialog`)                        | Menandai latar belakang `inert`, memerangkap `Tab`/`Shift+Tab`, menutup dengan `Escape` atau backdrop, dan mengembalikan fokus ke pemicu (`Alt+P` untuk Inspector).                                                                             |
| Dialog konfirmasi **Keluar dari Akun**                | `@base-ui/react/alert-dialog` (`ConfirmDialog`)           | Memfokuskan tombol non-destruktif **Tetap masuk** saat terbuka; `Escape` membatalkan dan mengembalikan fokus ke pemicu.                                                                                                                         |
| Tab **Masuk** / **Daftar**                            | `@base-ui/react/tabs` (`Tabs`)                            | `role="tablist"`, `role="tab"`, `aria-selected`, roving `tabindex`, dan navigasi `ArrowLeft`/`ArrowRight`/`Home`/`End`.                                                                                                                         |
| Switcher konteks Desainer di topbar                   | `@base-ui/react/menu` (`Menu`)                            | `aria-haspopup="menu"`, `aria-expanded`, `role="menuitemradio"` + `aria-checked`, mendukung `ArrowDown`/`ArrowUp`/`Home`/`End`/`Escape`.                                                                                                        |
| Pilihan rencana penggunaan & Add-on                   | `@base-ui/react/select` & `@base-ui/react/checkbox`       | Label eksplisit `<label for>`, `16px` pada mobile agar bebas zoom iOS, dan target sentuh penuh tanpa zona mati.                                                                                                                                 |
| Notifikasi status & error                             | `@base-ui/react/toast` + `role="status"` / `role="alert"` | Region live kosong terpasang sejak muat awal; toast error tetap tampil sampai ditutup manual.                                                                                                                                                   |

## Hasil verifikasi lokal

| Pemeriksaan                                                                                                                         | Hasil                                                         |
| ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Muat font lokal (`Nunito`, `Figtree`), nol console/page error, nol aset rusak                                                       | Lulus                                                         |
| Alur penuh desktop `1280×800` (A1–A3, B4–B5, C6–C9) + Inspector `Alt+P`                                                             | Lulus                                                         |
| Kebersihan UI produk (0 copy meta/PR #104/SafeReturnPath/Argon2id/UUID, 0 outline `<h1>`)                                           | Lulus                                                         |
| Mobile `390×844` header 1 baris (`<= 56px`), nol tumpang tindih kontrol, nol horizontal overflow                                    | Lulus                                                         |
| Reflow multi-lebar + `prefers-reduced-motion: reduce` pada `1440px`, `1024px`, `768px`, `320px` (10 skenario/lebar)                 | Lulus                                                         |
| `oxfmt --check docs/prototypes/m01-account-entry` & `CI=true oxlint --deny-warnings docs/prototypes/m01-account-entry/prototype.js` | Lulus (0 warning, 0 error)                                    |
| Integrasi runtime Go, PostgreSQL, Google OAuth asli, email provider, pembaca layar manual, dan zoom browser 200%                    | Belum diverifikasi (lingkup Task implementasi M01 berikutnya) |

## Status review Team Lead

- **Status saat ini:** Menunggu persetujuan Team Lead (`@ashtrath`) pada revisi eksak ini (_Pending `@ashtrath` approval on this exact revision_, branch `docs/93-design-account-brief-return` berbasis `origin/dev` `c66ba541f8519a3ed589e241eea9fca440e5c1c3`).
- **Ringkasan perubahan revisi ini:** Menghapus seluruh toolbar rute, kotak simulasi, dan istilah teknis dari UI produk ke 1 Prototype Inspector Drawer terlipat (`Prototipe ▾` / `Alt+P`), menghilangkan kartu bersarang dan tombol serba kapsul, memperbaiki bug outline `<h1>` dan header mobile 2 baris, serta memutakhirkan karya galeri layanan ke gaya cetak Swiss/risograf.
