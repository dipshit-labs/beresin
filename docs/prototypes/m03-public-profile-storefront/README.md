# M03.2: Referensi desain Profil Publik, Portofolio, dan Storefront

Referensi desain interaktif standalone untuk Issue `#155` (Parent: Module M03 `#73`, integrated acceptance cases 1 sampai 3, Epic `#70`, Owner: Frontend `@faridfrs19`).

Prototipe ini berdiri terpisah dari kode produksi aplikasi (`apps/web/src/`, `apps/api/`, `apps/agent/`, `contracts/`, `package.json`), berjalan sepenuhnya di memori tab peramban dengan data fiktif studio kreatif Indonesia (`Studio Nadia` / `Nadia Prasetyo`), dan menjaga batas non-goals ketat: **tanpa implementasi UI produksi, tanpa kontrak baru, tanpa marketplace, tanpa redesain Brief, dan tanpa keputusan backend storage**.

**Status persetujuan:** Menunggu review dan persetujuan eksplisit `@ashtrath` pada commit SHA eksak di branch `docs/155-design-public-profiles-storefront` (branch standalone di atas `a532d10`, tanpa PR produksi dan tidak di-merge ke `dev`).

## Pemetaan referensi & konteks lintas-jalur

- **Issue `#155` & Module `#73` (public projection decision):** hanya field publik eksplisit (nama tampil studio, alamat/slug publik, marka studio, bio singkat, lokasi/zona waktu publik, portofolio publik, tautan publik, kebijakan publik, serta katalog layanan aktif dengan harga mulai dan estimasi hari kerja). Data privat Akun (email masuk, nomor HP), file brief/revisi klien, ID Commission, opsi `quote_only`, dan panduan Agent tidak pernah ditarik atau ditampilkan di halaman publik.
- **Koordinasi `#138` (M03.1):** berstatus _in progress_ dan bukan blocker desain. Referensi ini mengikuti arahan koordinasi `#138` untuk me-reuse operasi HTTP v2 `getPublicServiceDetail` (`GET /public/designers/{designerSlug}/services/{serviceSlug}`) dan bentuk `PublicServiceDetail` tanpa menduplikasi proyeksi.
- **Jalur poster aktual `#83`:** mengikuti rute aktual di repo `/designers/{designerSlug}/services/{serviceSlug}` (seperti `/designers/demo-studio/services/ilustrasi-avatar` pada seed demo `#83`). Tautan poster mendarat langsung di halaman **Direct Service** (`Poster Konser A3`), bukan halaman login dan bukan Profil umum.
- **Referensi desain _approved_:**
  - `#93` (`04da86c`): palet _warm green_ (`#fcfbf7`, `#122e27`, `#14604b`), font OFL lokal (`Nunito`, `Figtree`), tata letak Direct Service _artwork-first_ 2-kolom, serta tombol header `Login`.
  - `#99` (`1dcab2c`): shell **Nav B** (slim header `52px` desktop / `56px` mobile 1-baris + collapsible sidebar rail `66px` ↔ `224px`).
  - `#123` (`3956478`): ritme editor 1-kolom terfokus (`max-width: 820px`) + detail layanan publik (`Poster Konser A3`, harga mulai `Rp500.000`, estimasi `5 hari kerja`, add-on publik tanpa `quote_only`, ketentuan efektif tanpa panduan Agent).
- **Catatan library:** prototipe menggunakan HTML/CSS/JS statis mandiri agar tidak menyentuh `package.json`. Pemetaan komponen produksi (`@base-ui/react` Tabs, Switch, Field, AlertDialog, Dialog; `lucide-react`; Tailwind CSS v4) bersifat ilustratif.

## Cara menjalankan lokal & menggunakan Prototype Inspector

Prototipe tidak membutuhkan build atau instalasi paket tambahan.

1. Jalankan server statis lokal:

   ```sh
   corepack pnpm dlx serve docs/prototypes/m03-public-profile-storefront
   ```

   Atau dengan Python:

   ```sh
   python -m http.server 4173 --directory docs/prototypes/m03-public-profile-storefront
   ```

2. Buka alamat lokal pada lebar desktop (`1280×800`) dan mobile/narrow (`390×844` serta `320px`):
   - Prototipe utama (**Owner Opsi B + Visitor Opsi A + Direct Service reuse**): [index.html](index.html) (`http://localhost:3000/`)
   - Arsip perbandingan struktur Tahap 1: [options/index.html](options/index.html) (`http://localhost:3000/options/`)
3. **Permukaan produk bersih secara default:** seluruh layar produk bebas tombol simulasi, kode isu, UUID mentah, maupun banner debug. Tambahkan `?capture=clean` di URL untuk menyembunyikan tombol melayang `Prototipe ▾` saat mengambil tangkapan layar (pintasan `Alt+P` tetap aktif).
4. **Prototype Inspector Drawer (`Prototipe ▾` / `Alt+P`, terlipat default):**
   - Pindah peran/halaman: `Owner Editor (Opsi B)`, `Visitor Storefront (Opsi A)`, `Direct Service (Poster)`.
   - Uji **7 state Owner wajib:** `1. Loading`, `2. Empty portfolio`, `3. Validation error` (multi-error + benturan slug lama + focus recovery), `4. Pending`, `5. Save error` (dengan tombol `Coba lagi` tanpa menghapus suntingan), `6. Saved`, dan `7. Published`.
   - Uji **skenario slug & tautan poster:** rename ke `nadia-karya`, benturan slug aktif (`studio-raka`), benturan slug lama studio lain (`raka-ilustrasi`), reset `studio-nadia`, serta uji buka link baru, link lama, dan QR Poster langsung ke Direct Service.
   - Uji **4 status visibilitas, Intake, & Arsip:** `Tayang & Buka`, `Unpublished`, `Workspace Intake closed`, `Service Intake closed`, dan `Archived` pada sisi Owner maupun Visitor.

## Alternatif dibandingkan & alasan pemilihan (`options/`)

Dua pasang struktur kasar dibandingkan terlebih dahulu di [options/index.html](options/index.html) pada desktop `1280×800` dan narrow `390×844`.

### Pasangan 1 — Owner Profile & Portfolio Editor

| Kriteria                                | Owner Opsi A — Split Editor + Live Preview                                                                                    | **Owner Opsi B — 1 Kolom Terfokus + Tab Preview (Dipilih)**                                                                                         |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Kepadatan desktop (`1280×800`)          | Kolom editor dan preview 1-kolom berbagi ruang di kanan rail `66px`; terasa padat saat mengelola portofolio & daftar layanan. | Satu kolom lega (`max-width: 820px`) dengan 4 tab ringkas (`Profil`, `Portofolio`, `Katalog`, `Preview`) dan strip ringkasan alamat/status di atas. |
| Akurasi Preview Publik                  | Preview samping memadatkan katalog 3-kolom menjadi 1-kolom.                                                                   | Tab `Preview` menampilkan tampilan storefront pengunjung penuh 1:1 di atas kanvas `#fcfbf7`.                                                        |
| Kenyamanan mobile (`390×844` & `320px`) | Segmented `Editor \| Preview` masih menumpuk semua bagian editor dalam satu guliran panjang.                                  | Alur per-tab pendek; keempat tab (`Profil`, `Portofolio`, `Katalog`, `Preview`) muat utuh 1 baris pada `390px` maupun `320px`.                      |
| Konsistensi `#123`                      | Berbeda dari ritme editor `#123`.                                                                                             | Selaras penuh dengan ritme 1-kolom + dedicated preview yang disetujui pada `#123`.                                                                  |

### Pasangan 2 — Anonymous Visitor Storefront

| Kriteria                                | **Visitor Opsi A — Tab Editorial `Layanan \| Portofolio \| Tentang & Kebijakan` (Dipilih)**                                                    | Visitor Opsi B — Gulir Vertikal (`Hero → Portofolio → Layanan → Kebijakan`)               |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Kepadatan di atas lipatan (`1280×800`)  | Katalog 3 layanan, harga mulai (`Mulai Rp500.000`), estimasi hari kerja (`5 hari kerja`), dan status Intake langsung terlihat di atas lipatan. | Galeri portofolio mendorong daftar layanan & harga mulai ke bawah lipatan.                |
| Pemisahan portofolio vs katalog         | Pemisahan bersih antara layanan yang bisa dipesan (`Layanan`), galeri karya (`Portofolio`), dan kebijakan publik (`Tentang & Kebijakan`).      | Kedua bagian menumpuk vertikal sehingga cepat memanjang saat karya dan layanan bertambah. |
| Kenyamanan narrow (`390×844` & `320px`) | Seluruh 3 tab muat 1 baris utuh tanpa terpotong; calon klien langsung melihat layanan dan harga mulai tanpa melewati galeri panjang.           | Gulir vertikal jauh lebih panjang sebelum mencapai katalog layanan.                       |

**Arsip tangkapan layar Tahap 1 (`options/preview/`):**

- Owner A: [owner-a-desktop.png](options/preview/owner-a-desktop.png), [owner-a-narrow.png](options/preview/owner-a-narrow.png)
- Owner B: [owner-b-desktop.png](options/preview/owner-b-desktop.png), [owner-b-narrow.png](options/preview/owner-b-narrow.png)
- Visitor A: [visitor-a-desktop.png](options/preview/visitor-a-desktop.png), [visitor-a-narrow.png](options/preview/visitor-a-narrow.png)
- Visitor B: [visitor-b-desktop.png](options/preview/visitor-b-desktop.png), [visitor-b-narrow.png](options/preview/visitor-b-narrow.png)
- Direct Service & Intake compare: [poster-direct-service-preview.png](options/preview/poster-direct-service-preview.png), [intake-states-compare.png](options/preview/intake-states-compare.png)

## Ringkasan tinjauan copy antarmuka (before → after, `#124`)

| Area                         | Before (Tahap 1 `options/`)                                                                                           | After (Tahap 2 `index.html` / `prototype.js`)                                                                                                                             | Alasan                                                                                   |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Tab Owner mobile             | `Profil & Alamat \| Portofolio \| Katalog & Status \| Preview Publik`                                                 | `Profil \| Portofolio \| Katalog \| Preview`                                                                                                                              | Muat utuh 1 baris pada `390px` & `320px` tanpa potongan `Preview F`.                     |
| Subjudul editor              | `Susun profil, karya pilihan, dan status penerimaan brief per bagian, lalu cek hasil penuhnya di tab Preview Publik.` | Dihapus (judul langsung `Profil & portofolio publik`)                                                                                                                     | Menghindari copy meta yang hanya mengulang nama tab.                                     |
| Tombol header pengunjung     | `Masuk`                                                                                                               | `Login`                                                                                                                                                                   | Seragam dengan kosakata `#93` / `#143`.                                                  |
| Catatan batas privasi        | `...tidak pernah tampil di halaman publik.`                                                                           | `...tidak ditampilkan di halaman publik.`                                                                                                                                 | Lebih tenang, lugas, dan literal.                                                        |
| Label internal di UI visitor | `Contoh karya publik tanpa perlu masuk akun` / `Halaman layanan langsung · Dapat dibuka tanpa login`                  | Dihapus dari permukaan pengunjung; dipindahkan ke catatan simulasi Inspector                                                                                              | Menjaga halaman pengunjung bersih dari catatan spesifikasi internal.                     |
| Banner tautan poster `#83`   | 1 baris gabungan narasi panjang                                                                                       | `Link aktif:` dan `Link lama (tetap ke halaman ini):`                                                                                                                     | Memperjelas pemetaan tautan aktif vs riwayat slug yang tetap mengarah ke Direct Service. |
| Status kartu layanan aktif   | Badge hijau penuh `Menerima brief` diulang di setiap kartu + duplikat di header form Owner                            | Tanda tenang `• Buka` di kartu aktif; badge warna tegas hanya untuk status pengecualian (`Brief layanan ditutup`, `Studio tutup sementara`, `Diarsipkan`, `Belum tayang`) | Mengurangi _badge noise_ sehingga status tutup/arsip langsung menonjol.                  |
| Harga `Poster Konser A3`     | `Rp450.000`                                                                                                           | `Rp500.000` (`5 hari kerja`)                                                                                                                                              | Selaras dengan contoh `#123` / `contracts/pricing/v2`.                                   |

## Perilaku yang disimulasikan & keterbatasan

### Disimulasikan (in-memory)

1. **Persistensi & 7 state Owner (`loading`, `empty portfolio`, `validation`, `pending`, `error`, `save`, `published`):** seluruh perubahan nama studio, bio, kebijakan, tautan publik, CRUD portofolio, dan status tersimpan di memori tab browser dan kembali ke nilai awal saat reload (kecuali parameter query).
2. **Riwayat slug, benturan, & redirect tautan poster `#83`:** benturan slug aktif (`studio-raka`, `karya-bima`, `ruang-sinta`), benturan slug lama studio lain (`raka-ilustrasi`, `bima-art`, `sinta-visual`), serta pengalihan link lama (`/designers/nadia-ilustrasi` dan `/designers/nadia-ilustrasi/services/poster-konser`) disimulasikan di memori tanpa router HTTP/database Go.
3. **Visibilitas, Intake, & Arsip:** pemisahan publikasi, Workspace Intake, Service Intake, dan Arsip (beserta catatan bahwa riwayat komisi privat tetap aman) disimulasikan di memori.

### Keterbatasan / belum diverifikasi di sini (wajib pada implementasi produksi)

- Validasi server-side dan _unique constraint_ PostgreSQL untuk riwayat alias slug, HTTP `301`/`308` atau resolusi kanonik di Go + Next.js, serta verifikasi batas HTTP bahwa field privat (`workspaceId`, `quote_only`, `agentGuidance`, email Akun, file privat) tidak terkirim dalam respons JSON nyata.
- Unggah berkas gambar portofolio nyata ke Cloudflare R2 (`staging/` → `public/`) dan pembersihan objek lama saat item dihapus.
- Re-check status Intake sisi server saat pengiriman Brief (`M05`) ketika halaman sudah dibuka sebelum Designer menutup Intake.

## Ringkasan verifikasi browser & bukti tangkapan layar (`evidence/`)

Diperiksa menggunakan Playwright Chromium lokal dengan `?capture=clean`:

- **Kesehatan runtime:** `0` console error, `0` page error, `0` failed request, `0` broken image, font lokal `Nunito` dan `Figtree` terverifikasi `loaded`.
- **Lipatan desktop (`1280×800`) & tipografi:** harga mulai (`Mulai Rp500.000`, batas bawah `628px < 800px`) dan estimasi hari kerja terlihat langsung di atas lipatan; label `+Rp120.000 · +1 hari` pada Direct Service tetap 1 baris (`getClientRects().length === 1`).
- **Reflow matrix (`1440px`, `1024px`, `768px`, `320px`):** `0px` horizontal overflow pada Owner, Visitor, dan Direct Service di keempat lebar; header mobile 1-baris tepat `56px` (desktop `52px`); tab Owner dan Visitor muat 1 baris utuh di `390px` maupun `320px`.
- **Motion matrix:** diuji pada `prefers-reduced-motion: no-preference` (`skeleton-block` animasi `shimmer`) dan `prefers-reduced-motion: reduce` (`animationName: none`, transisi & skala tekan dinonaktifkan).
- **Keyboard & focus recovery:** `Alt+P` membuka Inspector dan `Escape` mengembalikan fokus ke tombol pemicu; `ArrowLeft`/`ArrowRight` pada tablist mengaktifkan tab sambil memindahkan fokus; error validasi memindahkan fokus otomatis ke field invalid pertama; dialog konfirmasi (arsip/hapus/tutup semua brief) memfokuskan tombol aman `Batal` dan `Escape` memulihkan fokus.
- **Scan privasi & kebersihan:** `0` email/nomor HP, `0` UUID, `0` `quote_only`, `0` `agentGuidance`, `0` jargon database, `0` path lokal absolut, `0` `\uFFFD`, `oxfmt --check` exit `0`, `CI=true oxlint --deny-warnings` exit `0` (`0` warnings, `0` errors).

### Daftar bukti tangkapan layar (`evidence/`)

- **Owner Editor & 7 states:**
  - [desktop-owner-profile.png](evidence/desktop-owner-profile.png) · [mobile-owner-profile.png](evidence/mobile-owner-profile.png)
  - [desktop-owner-portfolio.png](evidence/desktop-owner-portfolio.png) · [desktop-owner-empty-portfolio.png](evidence/desktop-owner-empty-portfolio.png)
  - [desktop-owner-loading.png](evidence/desktop-owner-loading.png) · [desktop-owner-validation.png](evidence/desktop-owner-validation.png) · [desktop-owner-pending.png](evidence/desktop-owner-pending.png) · [desktop-owner-error.png](evidence/desktop-owner-error.png) · [desktop-owner-saved.png](evidence/desktop-owner-saved.png)
  - [desktop-owner-catalog-archived.png](evidence/desktop-owner-catalog-archived.png)
- **Visitor Storefront (Opsi A) & 4 status visibilitas/Intake/Arsip:**
  - [desktop-visitor-services.png](evidence/desktop-visitor-services.png) · [mobile-visitor-services.png](evidence/mobile-visitor-services.png)
  - [desktop-visitor-portfolio.png](evidence/desktop-visitor-portfolio.png) · [desktop-visitor-about-policies.png](evidence/desktop-visitor-about-policies.png)
  - [desktop-visitor-unpublished.png](evidence/desktop-visitor-unpublished.png) · [desktop-visitor-workspace-closed.png](evidence/desktop-visitor-workspace-closed.png) · [desktop-visitor-service-closed.png](evidence/desktop-visitor-service-closed.png) · [desktop-visitor-service-archived.png](evidence/desktop-visitor-service-archived.png)
- **Direct Service (Reuse `#93`/`#123`, tautan poster `#83`):**
  - [desktop-direct-service-poster.png](evidence/desktop-direct-service-poster.png) · [mobile-direct-service-poster.png](evidence/mobile-direct-service-poster.png)
- **Reflow `320px`:**
  - [reflow-320-visitor.png](evidence/reflow-320-visitor.png) · [reflow-320-owner.png](evidence/reflow-320-owner.png)
