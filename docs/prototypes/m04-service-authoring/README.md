# M04.2: Referensi desain pengaturan harga, ketentuan, dan Add-on layanan

Referensi desain interaktif standalone untuk Issue `#123` (Parent: Module M04 `#74`, integrated acceptance cases 1 sampai 4, Epic `#70`, Owner: Frontend).

Prototipe ini berdiri terpisah dari kode produksi (`apps/web/src/`, `apps/api/`, `apps/agent/`, `contracts/`), berjalan seluruhnya di memori tab browser dengan data fiktif berbasis contoh resmi M04.1 (`contracts/pricing/v2/conformance-cases.json` `serviceRev3` & `roundingServiceRev1`), dan **tidak** mengarang field persistensi baru, kebijakan harga baru, maupun allowlist final dynamic field. Publikasi layanan (`Draft · Belum tayang`), penyusunan Request Form, pengiriman Proposal, dan UI produksi tetap berada di luar cakupan referensi ini.

**Status persetujuan:** Menunggu review dan persetujuan eksplisit `@ashtrath` pada commit SHA eksak di branch `docs/123-design-service-pricing-authoring` (standalone branch, tidak di-merge ke `dev`). Referensi pola bersama dari `#99` (`1dcab2c`, Nav B collapsible sidebar + slim header) dan `#93` (`04da86c`, Opsi A public preview) juga masih berstatus _pending Team Lead approval_ dan belum menjadi implementation reference yang disetujui.

## Cara menjalankan lokal & menggunakan Prototype Inspector

Prototipe ini tidak membutuhkan proses build atau instalasi paket baru.

1. Jalankan server statis lokal pada folder ini:

   ```sh
   corepack pnpm dlx serve docs/prototypes/m04-service-authoring
   ```

   Atau dengan Python:

   ```sh
   python -m http.server 4173 --directory docs/prototypes/m04-service-authoring
   ```

2. Buka alamat lokal di peramban pada lebar desktop (`1280×800`) dan narrow (`390×844` / `320px`):
   - Prototipe utama (Opsi B terpilih): [index.html](index.html) (`http://localhost:3000/`)
   - Arsip perbandingan struktur Tahap 1: [options/index.html](options/index.html) (`http://localhost:3000/options/`)
3. **Permukaan produk bersih secara default:** layar produk bebas strip debug, kode isu/PR, UUID mentah, maupun tombol simulasi. Tambahkan query `?capture=clean` untuk menyembunyikan tombol melayang `Prototipe ▾` saat pengambilan tangkapan layar bukti.
4. Untuk berpindah cepat antar 5 state wajib dan skenario uji, buka **Prototype Inspector Drawer** lewat tombol `Prototipe ▾` di pojok kanan bawah atau pintasan **`Alt+P`** (tutup kembali dengan `Escape`):
   - **5 State Wajib:** `1. Empty`, `2. Edited`, `3. Pending`, `4. Validation failure` (harga dasar `Rp0` + field `{{diskon_otomatis}}` dengan perpindahan fokus ke field invalid pertama), dan `5. Saved`.
   - **Skenario Aturan & Preview:** uji pembulatan half-up per unit (`Rp50.005` + `10% × 2` = `Rp10.002` → `Rp60.007`), simulasi perubahan default workspace (membuktikan override layanan bertahan), preview tanpa pilihan wajib, dan preview dengan jumlah melebihi batas maksimal.

## Keputusan struktur: Opsi A vs Opsi B (`options/`)

Sebelum menyusun prototipe lengkap, dua struktur berbeda diuji terlebih dahulu di [options/index.html](options/index.html) pada desktop `1280×800` dan narrow `390×844`.

| Kriteria                                     | Opsi A — Side-by-Side Split Editor + Live Preview                                                                                                          | **Opsi B — Focused Single-Column Sectioned Editor + Dedicated Preview Mode (Dipilih)**                                                                                                                                                                            |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Kepadatan desktop (`1280×800`)               | Editor (`~650px`) dan live preview (`~550px`) berbagi layar di kanan rail `66px`; cepat memantau perubahan, namun sempit saat mengedit konfigurasi detail. | Editor satu kolom terpusat (`max-width: 820px`) lega untuk kontrol 3-kolom per add-on, ditambah **bar ringkas preview cepat** (`Preview cepat: Rp600.000 · 9 hari kerja · Item privat disembunyikan`) agar feedback tetap instan tanpa menyempitkan kolom editor. |
| Akurasi Preview Klien                        | Preview samping diringkas jadi 1 kolom vertikal sehingga tidak persis mencerminkan halaman publik 2-kolom Opsi A (`#93`).                                  | Tab `Lihat preview klien` menampilkan tata letak penuh 2-kolom Opsi A (`#93`) secara 1:1 di atas kanvas hangat `#fcfbf7`.                                                                                                                                         |
| Kenyamanan narrow (`390×844`)                | Memerlukan segmented switcher `Editor \| Preview klien` di bawah header `56px`.                                                                            | Alur baca satu kolom dengan header singkat `Atur layanan` dan bar pil lompat seksi 1 baris (`overflow-x: auto`) agar form langsung tampak di atas lipatan.                                                                                                        |
| Skalabilitas grup/add-on & Lexical rich-text | Toolbar Lexical mudah terbungkus 2 baris dan dua scroll independen terasa sesak saat add-on mencapai 8–12 item.                                            | Ruang horizontal lega untuk menulis ketentuan multi-paragraf, menyisipkan nilai dinamis, dan mengelola banyak grup/opsi.                                                                                                                                          |
| Pemisahan Klien vs Quote-only vs Agent       | Terverifikasi langsung secara spasial di panel kanan, namun panel kiri jadi padat.                                                                         | Seksi privat `Item khusus Quote & panduan privat Agent` dipisahkan dengan batas visual tegas (latar `#f3f5f2`, border kiri `3px`, ikon mata tercoret, dan label `Privat · Tidak tampil ke klien`), serta absen 100% di tab preview klien.                         |

Tangkapan layar arsip perbandingan (`options/preview/`):

- Opsi A: [option-a-desktop.png](options/preview/option-a-desktop.png), [option-a-narrow.png](options/preview/option-a-narrow.png), [option-a-narrow-preview.png](options/preview/option-a-narrow-preview.png)
- Opsi B: [option-b-desktop.png](options/preview/option-b-desktop.png), [option-b-desktop-preview.png](options/preview/option-b-desktop-preview.png), [option-b-narrow.png](options/preview/option-b-narrow.png)

## Revisi copy in-context (`#124`)

Seluruh copy pada permukaan ter-render ditinjau dengan `better-writing` dan panduan suara di `DESIGN.md` agar kasual, langsung pada dampak kerja, dan bebas meta-copy yang mengulang fungsi tombol.

| Lokasi                     | Before (Tahap 1 awal)                                                                                             | After (Tahap 2)                                                                                                       | Alasan perubahan                                                                                                           |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Subjudul Harga dasar       | `Menjadi dasar hitung untuk semua pilihan persen di bawah tanpa bunga majemuk.`                                   | `Menjadi dasar hitung semua pilihan persen di bawah, tidak ditumpuk.`                                                 | Menghindari istilah finansial kaku (`bunga majemuk`) dengan kata sehari-hari yang langsung dipahami desainer.              |
| Petunjuk Harga dasar       | `Persen add-on dihitung dari harga dasar saja, dibulatkan ke atas per unit saat tepat setengah.`                  | `Persen add-on dihitung dari harga dasar saja (tidak ditumpuk). Pembulatan setengah ke atas per unit.`                | Memecah menjadi dua kalimat ringkas yang tetap akurat terhadap aturan M04.1 (`half_up_per_unit`, `base_price_only`).       |
| Subjudul Grup pilihan      | `Biaya saja tidak pernah mempercepat tanggal.`                                                                    | `Menambah biaya tidak mempercepat jadwal selesai.`                                                                    | Bahasa aktif berbasis dampak kerja sesuai aturan `feeAdjustsDates: false`.                                                 |
| Bar mode editor & preview  | `Fokus satu kolom saat mengedit, atau buka preview penuh sesuai halaman klien.`                                   | _(Dihapus; diganti bar ringkas `Preview cepat: Rp600.000 · 9 hari kerja · Item privat disembunyikan` di mode editor)_ | Menghilangkan meta-copy yang hanya mengulang fungsi tab.                                                                   |
| Banner mode preview        | `Mode preview klien. Memperlihatkan halaman publik layanan sebelum tayang.` + tombol duplikat `Kembali ke editor` | `Mode preview klien · Layanan belum tayang. Menampilkan halaman publik layanan sesuai pengaturan saat ini.`           | Menghapus tombol navigasi ganda karena tab utama `Editor layanan \| Lihat preview klien` sudah selalu tersedia di atasnya. |
| Header mobile (`<= 640px`) | `Poster Konser A3 · 300 D...` (terpotong elipsis)                                                                 | `Atur layanan` (judul penuh tetap tampil di `<h1>`)                                                                   | Mencegah judul terpotong di baris header `56px` pada layar sempit.                                                         |
| Format input nominal       | `500000`, `75000`, `125000`                                                                                       | `500.000`, `75.000`, `125.000` (`tabular-nums`)                                                                       | Konsisten dengan tampilan `Rp500.000` di preview klien.                                                                    |

## Batas perilaku: Decided vs Illustrative vs Simulated & Open Decisions

### Decided behavior (mengikuti `#74`, `#122`, dan `#123`)

- **Aritmetika deterministik M04.1:** nominal integer dalam mata uang workspace (IDR), persentase dalam integer basis points terhadap **Base Price saja** (`base_price_only`), pembulatan **half-up per unit** (`floor((base * bps + 5000) / 10000)`), tanpa compounding, order-invariant, dan pengecekan batas aman `9007199254740991`.
- **Kuantitas & tambahan Working Days:** kuantitas minimal `1` sampai `maxQuantity`; saat toggle tambahan hari kerja nonaktif, input hari kerja **dihilangkan dari DOM** dan menambah `0` hari kerja; biaya tidak pernah mengurangi hari kerja (`feeAdjustsDates: false`).
- **Batas privasi publik vs internal:** item `quote_only` dan `agentGuidance` tidak pernah muncul di halaman preview publik klien; saran biaya berbasis teks ketentuan tidak otomatis masuk total tanpa konfirmasi eksplisit desainer.
- **Intended Use vs Usage Rights:** rencana pemakaian klien terpisah dari hak pakai yang ditawarkan desainer, tanpa biaya personal, komersial, atau rush otomatis/hard-coded.
- **Workspace default vs Service override & isolasi revisi:** aturan yang di-override khusus layanan tetap bertahan saat default workspace berubah; perubahan layanan hanya berlaku untuk brief baru dan tidak mengubah dasar Commission atau Proposal yang sudah dikirim.

### Illustrative values (bukan kontrak final)

- Contoh karya dan profil fiktif: `Poster Konser A3 · 300 DPI` oleh `Nadia Prasetyo · Studio Nadia` dengan paket cetak dan add-on dari angka `serviceRev3` (`Rp500.000`, `5 hari kerja`) dan `roundingServiceRev1` (`Rp50.005`).
- Contoh token dinamis rich-text: `{{harga_dasar}}`, `{{estimasi_hari_kerja}}`, dan contoh penolakan `{{diskon_otomatis}}`.

### Simulated behavior (in-memory di browser)

- Simpan draft (`pending` selama `550ms` → `saved` dengan stempel waktu lokal WIB), undo penghapusan opsi/grup, perubahan default workspace di Inspector Drawer, dan perhitungan estimasi sementara di client-side (pada produksi, Go menjadi satu-satunya otoritas kalkulasi dan validasi).

### Open decisions (memerlukan keputusan Team Lead sebelum implementasi terkait)

1. **Allowlist final dynamic fields untuk Lexical rich-text terms** beserta spesifikasi schema penyimpanan konten rich-text.
2. **Kontrak API authoring & persistence Service/Service Policy** (HTTP v2 saat ini mengatur standalone Brief selections, public estimate, dan authorized Quote — bukan authoring endpoints).
3. **Persetujuan final pola bersama lintas modul:** Nav B collapsible sidebar + slim header (`#99` `1dcab2c`) dan pola halaman publik Opsi A (`#93` `04da86c`).

## Navigasi keyboard, focus after errors, narrow layout, & pemetaan `@base-ui/react`

| Pola interaksi                                              | Pemetaan `@base-ui/react` / editor                                           | Perilaku keyboard, focus, & narrow layout                                                                                                                                                                                                                                                                                                         |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Skip link & landmark utama                                  | Native `<a href="#main-stage">` + `<main tabindex="-1">`                     | Fokus pertama saat `Tab`, langsung melewati header dan sidebar.                                                                                                                                                                                                                                                                                   |
| Tab `Editor layanan` / `Lihat preview klien`                | `@base-ui/react/tabs` (`Tabs`)                                               | `role="tablist"`, `role="tab"`, `aria-selected`, perpindahan `ArrowLeft`/`ArrowRight`.                                                                                                                                                                                                                                                            |
| Pemilih tipe harga & mode pilih grup                        | `@base-ui/react/select` (`Select`)                                           | Dapat dioperasikan keyboard penuh; ukuran teks `16px` pada `<= 768px` untuk mencegah zoom otomatis iOS.                                                                                                                                                                                                                                           |
| Toggle `Tambah estimasi hari kerja` & `Wajib dipilih klien` | `@base-ui/react/switch` (`Switch`)                                           | Label menggambarkan kondisi aktif (`ON state`); saat off, input jumlah hari kerja dihapus dari DOM agar tab order bersih.                                                                                                                                                                                                                         |
| Pilihan publik klien di Preview                             | `@base-ui/react/radio-group` & `@base-ui/react/checkbox`                     | Dibungkus `<fieldset>`/`<legend>`, tombol stepper kuantitas berlabel `aria-label` spesifik per opsi.                                                                                                                                                                                                                                              |
| Dialog hapus grup                                           | `@base-ui/react/alert-dialog` (`AlertDialog`)                                | `role="alertdialog"`, fokus awal pada tombol non-destruktif `Batal`, `Escape` menutup dan mengembalikan fokus ke pemicu.                                                                                                                                                                                                                          |
| Drawer menu mobile & Prototype Inspector                    | `@base-ui/react/dialog` (`Dialog`)                                           | `role="dialog" aria-modal="true"`, `Alt+P` buka/tutup Inspector, `Escape` atau klik latar mengembalikan fokus ke pemicu.                                                                                                                                                                                                                          |
| Notifikasi status, error, & Undo                            | `@base-ui/react/toast` + `role="status"` / `role="alert"`                    | Region live kosong terpasang sejak awal; toast error dan toast dengan tombol `Urungkan` tetap bertahan sampai ditutup.                                                                                                                                                                                                                            |
| Rich-text ketentuan layanan                                 | Arah `Lexical` (`RichTextPlugin` + custom dynamic token node)                | Toolbar format dasar + tombol sisip nilai dinamis; field tidak didukung menampilkan inline alert (`role="alert"`) dengan tombol 1-klik `Hapus field ini` atau `Ganti ke estimasi hari`.                                                                                                                                                           |
| **Focus after validation errors**                           | Form submit validation (tombol `Simpan draft` tidak di-disable saat invalid) | Saat gagal validasi, daftar error (`role="alert"`) muncul dengan tombol lompat ke setiap field bermasalah, setiap field gagal ditandai `aria-invalid="true"` + `aria-describedby`, dan **fokus otomatis dipindahkan ke field invalid pertama** (mis. `#field-base-price`). `h1[tabindex="-1"]:focus:not(:focus-visible)` meniadakan outline klik. |
| **Narrow layout (`390×844` & `320px`)**                     | Header 1 baris `56px` + bar seksi 1 baris                                    | Header menampilkan `Atur layanan` tanpa elipsis; 4 pil seksi berubah menjadi bar horizontal `overflow-x: auto`; grid 2–3 kolom meluruh ke 1 kolom dengan `0px` horizontal overflow.                                                                                                                                                               |

## Bukti visual & hasil verifikasi

Seluruh bukti diambil pada mode bersih (`?capture=clean`) setelah verifikasi otomatis Playwright Chromium (`0` console error, `0` page error, `0` broken asset, `0` horizontal overflow pada `1440px`, `1280px`, `1024px`, `768px`, `390px`, dan `320px`, termasuk `prefers-reduced-motion: reduce`), serta lulus `oxfmt --check` dan `CI=true oxlint --deny-warnings`.

### Desktop (`1280×800`)

- Editor utama & quick-estimate bar: [desktop-editor-overview.png](evidence/desktop-editor-overview.png)
- Grup wajib, add-on fixed/persen, batas kuantitas, & Working Days off/on: [desktop-editor-addons.png](evidence/desktop-editor-addons.png)
- Ketentuan Lexical, Workspace override, Quote-only, & panduan privat Agent: [desktop-editor-terms-quote-agent.png](evidence/desktop-editor-terms-quote-agent.png)
- State `empty`: [desktop-state-empty.png](evidence/desktop-state-empty.png)
- State `pending`: [desktop-state-pending.png](evidence/desktop-state-pending.png)
- State `validation failure` (multi-error + `{{diskon_otomatis}}` + fokus field invalid): [desktop-state-validation-error.png](evidence/desktop-state-validation-error.png)
- State `saved`: [desktop-state-saved.png](evidence/desktop-state-saved.png)
- Dedicated Preview Klien (1:1 Opsi A, 0 kebocoran item privat): [desktop-preview-client.png](evidence/desktop-preview-client.png)

### Narrow (`390×844`)

- Editor mobile (`56px` header `Atur layanan` + pil seksi 1 baris): [mobile-editor.png](evidence/mobile-editor.png)
- Pengaturan add-on mobile: [mobile-editor-addons.png](evidence/mobile-editor-addons.png)
- Preview Klien mobile: [mobile-preview-client.png](evidence/mobile-preview-client.png)
- Validation error mobile: [mobile-validation-error.png](evidence/mobile-validation-error.png)
