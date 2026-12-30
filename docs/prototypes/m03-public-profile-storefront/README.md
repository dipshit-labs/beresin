# M03.2: Referensi desain profil publik, portofolio, dan storefront

Referensi desain interaktif standalone untuk Issue `#155` (Parent: Module M03 `#73`, integrated acceptance cases 1 sampai 3, Epic `#70`, Owner: Frontend `@faridfrs19`).

Prototipe ini berdiri terpisah dari kode produksi aplikasi (`apps/web/src/`, `apps/api/`, `apps/agent/`, `contracts/`, `package.json`), berjalan sepenuhnya di memori tab peramban dengan data fiktif studio kreatif Indonesia (`Studio Nadia`, kreator `Nadia Prasetyo`), dan menjaga batas non-goals ketat tanpa implementasi UI produksi, tanpa kontrak API baru, tanpa marketplace, tanpa redesain Brief, dan tanpa keputusan backend storage.

**Status persetujuan.** Revisi standalone di branch `docs/155-revise-public-profiles-storefront` (diturunkan dari commit sebelumnya `042d699` yang belum disetujui) menunggu review dan persetujuan eksplisit `@ashtrath` pada commit SHA revisi terbaru. Tanpa PR produksi dan tidak di-merge ke `dev`.

## Ringkasan revisi dari `042d699`

1. **Pemisahan `Lokasi` dan `Zona waktu`.** Field gabungan sebelumnya (`Lokasi & zona waktu publik`) dipecah menjadi dua kontrol independen berlabel jelas, yaitu `<input type="text">` **`Lokasi`** (`Bandung`) dan `<select>` aksesibel **`Zona waktu`** (`Tidak ditampilkan`, `WIB (UTC+7)`, `WITA (UTC+8)`, `WIT (UTC+9)`, `SGT (UTC+8, Singapura)`, `JST (UTC+9, Jepang)`, `UTC (UTC+0)`). Keduanya disimpan di properti state terpisah (`location`, `publicTimezone`), tidak pernah di-parse balik dari string tampilan, dan bisa diubah atau dikosongkan secara terpisah.
2. **Tampilan missing-value pada Visitor.**
   - Keduanya diisi tampil sebagai **`Bandung, WIB`** (koma dan spasi, tanpa middle dot).
   - Hanya `Lokasi` tampil sebagai **`Bandung`** (tanpa koma menggantung).
   - Hanya `Zona waktu` tampil sebagai **`Zona waktu: WIB`** (label bermakna, tanpa koma menggantung).
   - Keduanya kosong menyembunyikan baris lokasi dan zona waktu dengan rapi tanpa placeholder kosong.
3. **Pemisahan zona waktu publik dari jadwal Workspace dan batas `#138`.** Zona waktu publik pada profil disimpan terpisah dari zona waktu jadwal kerja Workspace (`workspaceScheduleTimezone` tetap `WIB (UTC+7)`), tidak disimpulkan dari data Account privat, dan seluruh pilihan field profil publik ini bersifat pilihan prototype yang menunggu keputusan field publik di M03.1 (`#138`), bukan kontrak API baru.
4. **Audit sisa Owner Editor untuk fakta gabungan.**
   - `creatorLine` (sebelumnya string gabungan non-editable) dipecah menjadi dua input opsional terpisah, yaitu **`Nama kreator`** (`creatorName`) dan **`Bidang karya`** (`specialty`).
   - Item portofolio mempertahankan 3 input terpisah (`Judul karya`, `Media atau kategori`, `Tahun`) dengan label eksplisit per kolom serta validasi tahun 4 digit.
   - Tautan publik mempertahankan 2 input terpisah (`Label tautan`, `URL tautan`) dengan label eksplisit per baris.
   - Field prosa sejati (`Bio singkat publik` dan `Ringkasan kebijakan publik`) tetap berupa `<textarea>` free-form.
5. **Penghapusan seluruh middle dot dekoratif (`U+00B7`) dan bullet pengganti (`#160`).** Seluruh middle dot, bentuk encoded, dan bullet dekoratif dihapus dari UI authored, `<title>`, contoh data, metadata, SVG contoh karya, arsip `options/`, dan `README.md`, diganti dengan tata letak baris/spacing, label bermakna, atau tanda baca alami. Teks yang diketik pengguna tetap dipertahankan apa adanya, termasuk bila pengguna mengetik tanda middle dot sendiri.
6. **Penyelarasan dengan M02.2 (`#158`) tanpa dependensi kode produksi.** Token warna warm-paper dan forest-pine (`#fcfbf7`, `#123e35`, `#14604b`, `#6f8981` input border, `#8f1f1f` danger text, `#a62323` danger action), marka `beresin-mark.svg`, halo `:focus-visible` (`3px` outline dengan halo putih), error inline via `aria-invalid` dan `aria-describedby` tanpa `role="alert"` berlebih pada field inline, clickable error links di ringkasan validasi, serta `prefers-reduced-motion: reduce`.

## Pemetaan referensi dan konteks lintas-jalur

- **Issue `#155` dan Module `#73` (public projection decision).** Hanya field publik eksplisit. Data privat Akun (email masuk, nomor HP), jadwal kerja Workspace privat, file brief/revisi klien, ID Commission, opsi `quote_only`, dan panduan Agent tidak pernah ditarik atau ditampilkan di halaman publik.
- **Koordinasi `#138` (M03.1).** Berstatus _in progress_ dan bukan blocker desain. Referensi ini me-reuse operasi HTTP v2 `getPublicServiceDetail` (`GET /public/designers/{designerSlug}/services/{serviceSlug}`) dan bentuk `PublicServiceDetail` tanpa menduplikasi proyeksi.
- **Jalur poster aktual `#83`.** Mengikuti rute aktual di repo `/designers/{designerSlug}/services/{serviceSlug}`. Tautan poster mendarat langsung di halaman **Direct Service** (`Poster Konser A3`), bukan halaman login dan bukan Profil umum.
- **Referensi desain disetujui.** `#93` (`04da86c`, Direct Service artwork-first 2-kolom dan tombol `Login`), `#99` (`1dcab2c`, shell Nav B slim header dan collapsible rail), `#123` (`3956478`, editor 1-kolom `max-width: 820px` dan detail layanan publik `Poster Konser A3`, `Rp500.000`, `5 hari kerja`).
- **Catatan library.** Prototipe menggunakan HTML/CSS/JS statis mandiri agar tidak menyentuh `package.json`. Pemetaan komponen produksi (`apps/web/src/components/ui` berbasis `@base-ui/react`, `lucide-react`, Tailwind CSS v4) bersifat ilustratif.

## Cara menjalankan lokal dan menggunakan Prototype Inspector

Prototipe tidak membutuhkan build atau instalasi paket tambahan.

1. Jalankan server statis lokal:

   ```sh
   corepack pnpm dlx serve docs/prototypes/m03-public-profile-storefront
   ```

   Atau dengan Python:

   ```sh
   python -m http.server 4173 --directory docs/prototypes/m03-public-profile-storefront
   ```

2. Buka alamat lokal pada lebar `1440px`, `1280px`, `1024px`, `768px`, `390px`, dan `320px`:
   - Prototipe utama (**Owner Opsi B, Visitor Opsi A, dan Direct Service reuse**): [index.html](index.html) (`http://localhost:3000/`)
   - Arsip perbandingan struktur Tahap 1: [options/index.html](options/index.html) (`http://localhost:3000/options/`)
3. **Permukaan produk bersih secara default.** Layar produk bebas tombol simulasi maupun debug chrome. Tambahkan `?capture=clean` di URL untuk menyembunyikan tombol melayang `Prototipe ▾` saat mengambil tangkapan layar (pintasan `Alt+P` tetap aktif).
4. **Prototype Inspector Drawer (`Prototipe ▾` atau `Alt+P`, terlipat default):**
   - Pindah peran dan halaman (`Owner Editor (Opsi B)`, `Visitor Storefront (Opsi A)`, `Direct Service (Poster)`).
   - Uji state lokasi dan zona waktu (`Bandung, WIB`, `Hanya lokasi (Bandung)`, `Hanya zona waktu (WIB)`, `Keduanya kosong`, serta `Zona waktu publik WITA (Workspace tetap WIB)`).
   - Uji 7 state Owner (`Loading`, `Empty portfolio`, `Validation error`, `Pending`, `Save error`, `Saved`, dan `Published`).
   - Uji skenario slug dan tautan poster (rename ke `nadia-karya`, benturan aktif `studio-raka`, benturan slug lama `raka-ilustrasi`, link baru, link lama, dan QR Poster ke Direct Service).
   - Uji 4 status visibilitas, Intake, dan arsip (`Tayang dan buka`, `Unpublished`, `Workspace Intake closed`, `Service Intake closed`, dan `Archived`).

## Alternatif dibandingkan dan alasan pemilihan (`options/`)

Dua pasang struktur dibandingkan terlebih dahulu di [options/index.html](options/index.html).

### Pasangan 1, Owner Profile dan Portfolio Editor

| Kriteria                                  | Owner Opsi A (Split Preview)                                                                                                    | **Owner Opsi B (1 Kolom Terfokus dan Tab Preview, Dipilih)**                                                                                        |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Kepadatan desktop (`1280×800`)            | Kolom editor dan preview 1-kolom berbagi ruang di kanan rail `66px`, terasa padat saat mengelola input terpisah dan portofolio. | Satu kolom lega (`max-width: 820px`) dengan 4 tab ringkas (`Profil`, `Portofolio`, `Katalog`, `Preview`) dan strip ringkasan alamat/status di atas. |
| Akurasi Preview Publik                    | Preview samping memadatkan katalog 3-kolom menjadi 1-kolom.                                                                     | Tab `Preview` menampilkan tampilan storefront pengunjung penuh 1:1 di atas kanvas `#fcfbf7`.                                                        |
| Kenyamanan mobile (`390×844` dan `320px`) | Segmented `Editor` / `Preview` masih menumpuk semua bagian editor dalam satu guliran panjang.                                   | Alur per-tab pendek; keempat tab (`Profil`, `Portofolio`, `Katalog`, `Preview`) muat utuh 1 baris pada `390px` maupun `320px`.                      |
| Konsistensi `#123`                        | Berbeda dari ritme editor `#123`.                                                                                               | Selaras penuh dengan ritme 1-kolom dan dedicated preview pada `#123`.                                                                               |

### Pasangan 2, Anonymous Visitor Storefront

| Kriteria                                  | **Visitor Opsi A (Tab Editorial, Dipilih)**                                                                                                    | Visitor Opsi B (Gulir Vertikal)                                                           |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Kepadatan di atas lipatan (`1280×800`)    | Katalog 3 layanan, harga mulai (`Mulai Rp500.000`), estimasi hari kerja (`5 hari kerja`), dan status Intake langsung terlihat di atas lipatan. | Galeri portofolio mendorong daftar layanan dan harga mulai ke bawah lipatan.              |
| Pemisahan portofolio dan katalog          | Pemisahan bersih antara layanan (`Layanan`), galeri karya (`Portofolio`), dan kebijakan publik (`Tentang dan kebijakan`).                      | Kedua bagian menumpuk vertikal sehingga cepat memanjang saat karya dan layanan bertambah. |
| Kenyamanan narrow (`390×844` dan `320px`) | Seluruh 3 tab muat 1 baris utuh tanpa terpotong; calon klien langsung melihat layanan dan harga mulai.                                         | Gulir vertikal jauh lebih panjang sebelum mencapai katalog layanan.                       |

Arsip tangkapan layar Tahap 1 (`options/preview/`):

- Owner A: [owner-a-desktop.png](options/preview/owner-a-desktop.png), [owner-a-narrow.png](options/preview/owner-a-narrow.png)
- Owner B: [owner-b-desktop.png](options/preview/owner-b-desktop.png), [owner-b-narrow.png](options/preview/owner-b-narrow.png)
- Visitor A: [visitor-a-desktop.png](options/preview/visitor-a-desktop.png), [visitor-a-narrow.png](options/preview/visitor-a-narrow.png)
- Visitor B: [visitor-b-desktop.png](options/preview/visitor-b-desktop.png), [visitor-b-narrow.png](options/preview/visitor-b-narrow.png)
- Direct Service dan Intake compare: [poster-direct-service-preview.png](options/preview/poster-direct-service-preview.png), [intake-states-compare.png](options/preview/intake-states-compare.png)

## Perilaku yang disimulasikan dan keterbatasan

### Disimulasikan (in-memory)

1. **Persistensi dan 7 state Owner.** Seluruh perubahan profil, lokasi/zona waktu, portofolio, tautan publik, dan status berjalan di memori tab browser.
2. **Riwayat slug, benturan, dan redirect tautan poster `#83`.** Benturan slug aktif (`studio-raka`), benturan slug lama (`raka-ilustrasi`), serta resolusi link lama disimulasikan di memori tanpa router HTTP/database Go.
3. **Visibilitas, Intake, dan Arsip.** Pemisahan publikasi, Workspace Intake, Service Intake, dan Arsip disimulasikan di memori.

### Keterbatasan (wajib diverifikasi pada implementasi produksi)

- Keputusan final daftar field profil publik pada kontrak M03.1 (`#138`).
- Validasi server-side dan _unique constraint_ PostgreSQL untuk riwayat alias slug, resolusi kanonik di Go dan Next.js, serta pengujian batas HTTP agar field privat (`workspaceId`, `quote_only`, `agentGuidance`, email Akun, jadwal Workspace privat, file privat) tidak terkirim pada respons JSON nyata.
- Unggah berkas gambar portofolio nyata ke Cloudflare R2 (`staging/` ke `public/`) dan pengecekan ulang status Intake saat pengiriman Brief (`M05`).

## Ringkasan verifikasi browser dan bukti tangkapan layar (`evidence/`)

Diperiksa menggunakan Playwright Chromium lokal dengan `?capture=clean`:

- **Kesehatan runtime.** `0` console error, `0` page error, `0` failed request, `0` broken image; font lokal OFL `Nunito` dan `Figtree` terverifikasi `loaded`.
- **Audit separator dekoratif.** `0` kemunculan `U+00B7`, encoded middle dot, atau bullet dekoratif pada UI authored, `<title>`, contoh data, SVG, arsip `options/`, dan `README.md`; input pengguna yang memuat middle dot tetap tersimpan dan dirender apa adanya.
- **Reflow matrix (`1440px`, `1024px`, `768px`, `320px`).** `0px` horizontal overflow pada Owner, Visitor, dan Direct Service; header mobile 1-baris tepat `56px` (desktop `52px`).
- **Motion matrix.** Diuji pada `prefers-reduced-motion: no-preference` dan `prefers-reduced-motion: reduce`.
- **Keyboard dan focus recovery.** `Tab` traversal, operasi keyboard pada `<select>` **`Zona waktu`** (`ArrowDown`), `Alt+P` dan `Escape` pada Inspector, `ArrowLeft` dan `ArrowRight` pada tablist, focus recovery ke field invalid pertama pada validation error, clickable error links pada ringkasan error, serta fokus tombol aman `Batal` dan pemulihan fokus saat `Escape` pada dialog konfirmasi.
- **Skenario dipertahankan.** Privacy (`0` kebocoran data Account privat, jadwal Workspace, layanan arsip, atau ID internal di DOM visitor), public-link (rename, benturan aktif/lama, link lama/baru, QR poster `#83`), Intake (Workspace closed dan Service closed), serta archive (hapus dari katalog aktif, blokir brief baru di tautan langsung, pulihkan di sisi owner).

### Daftar bukti tangkapan layar (`evidence/`)

- Owner Editor dan 7 states:
  - [desktop-owner-profile.png](evidence/desktop-owner-profile.png), [mobile-owner-profile.png](evidence/mobile-owner-profile.png), [owner-keyboard-focus-timezone.png](evidence/owner-keyboard-focus-timezone.png)
  - [desktop-owner-portfolio.png](evidence/desktop-owner-portfolio.png), [desktop-owner-empty-portfolio.png](evidence/desktop-owner-empty-portfolio.png)
  - [desktop-owner-loading.png](evidence/desktop-owner-loading.png), [desktop-owner-validation.png](evidence/desktop-owner-validation.png), [desktop-owner-pending.png](evidence/desktop-owner-pending.png), [desktop-owner-error.png](evidence/desktop-owner-error.png), [desktop-owner-saved.png](evidence/desktop-owner-saved.png)
  - [desktop-owner-catalog-archived.png](evidence/desktop-owner-catalog-archived.png)
- Visitor Storefront, missing-value states, dan 4 status visibilitas/Intake/Arsip:
  - [desktop-visitor-services.png](evidence/desktop-visitor-services.png), [mobile-visitor-services.png](evidence/mobile-visitor-services.png)
  - [visitor-missing-timezone.png](evidence/visitor-missing-timezone.png), [visitor-missing-location.png](evidence/visitor-missing-location.png), [visitor-missing-both.png](evidence/visitor-missing-both.png), [visitor-user-input-preserved.png](evidence/visitor-user-input-preserved.png)
  - [desktop-visitor-portfolio.png](evidence/desktop-visitor-portfolio.png), [desktop-visitor-about-policies.png](evidence/desktop-visitor-about-policies.png)
  - [desktop-visitor-unpublished.png](evidence/desktop-visitor-unpublished.png), [desktop-visitor-workspace-closed.png](evidence/desktop-visitor-workspace-closed.png), [desktop-visitor-service-closed.png](evidence/desktop-visitor-service-closed.png), [desktop-visitor-service-archived.png](evidence/desktop-visitor-service-archived.png)
- Direct Service (reuse `#93` dan `#123`, tautan poster `#83`):
  - [desktop-direct-service-poster.png](evidence/desktop-direct-service-poster.png), [mobile-direct-service-poster.png](evidence/mobile-direct-service-poster.png)
- Reflow `1440`, `1024`, `768`, dan `320 px`:
  - [reflow-1440-owner.png](evidence/reflow-1440-owner.png), [reflow-1440-visitor.png](evidence/reflow-1440-visitor.png)
  - [reflow-1024-owner.png](evidence/reflow-1024-owner.png), [reflow-1024-visitor.png](evidence/reflow-1024-visitor.png)
  - [reflow-768-owner.png](evidence/reflow-768-owner.png), [reflow-768-visitor.png](evidence/reflow-768-visitor.png)
  - [reflow-320-owner.png](evidence/reflow-320-owner.png), [reflow-320-visitor.png](evidence/reflow-320-visitor.png)
- Motion (`prefers-reduced-motion: no-preference` dan `reduce`):
  - [motion-no-preference-loading.png](evidence/motion-no-preference-loading.png), [motion-reduce-loading.png](evidence/motion-reduce-loading.png)
