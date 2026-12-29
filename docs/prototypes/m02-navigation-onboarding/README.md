# M02.1: Referensi desain Dashboard Klien, Inbox Desainer, dan penyiapan Workspace yang dapat dilanjutkan

Referensi desain interaktif untuk [Issue #99](https://github.com/dipshit-labs/beresin/issues/99) (Parent: [M02 #72](https://github.com/dipshit-labs/beresin/issues/72), integrated acceptance 1 sampai 3, Epic #70, Owner: Frontend).

Prototipe ini berdiri terpisah dari kode produksi aplikasi (`apps/web/src/`, `apps/api/`, `apps/agent/`, `contracts/`), memakai data fiktif di memori tab, tidak mengarang field persistensi baru di luar kontrak repo (`contracts/http/v1/schemas/catalog.yaml`, `commissions.yaml`, dan `contracts/http/v2/openapi.yaml`), mematuhi batasan harga M04 (#74 / #123 — `add-on` disusun sendiri oleh Desainer tanpa biaya komersial otomatis), serta menjaga publikasi layanan dan penerimaan brief (`Intake`) tetap nonaktif.

## Cara membuka dan menggunakan Prototype Inspector

Prototipe tidak memerlukan build maupun instalasi paket tambahan.

1. Jalankan server statis lokal pada folder ini:

   ```sh
   corepack pnpm dlx serve docs/prototypes/m02-navigation-onboarding
   ```

   Atau dengan Python:

   ```sh
   python -m http.server 4173 --directory docs/prototypes/m02-navigation-onboarding
   ```

2. Buka alamat lokal di peramban pada lebar desktop (`1280×800`) dan narrow/mobile (`390×844` serta `320px`).
   - Halaman utama prototipe: `http://localhost:3000/`
   - Arsip perbandingan 2 opsi kasar struktur: `http://localhost:3000/options/` ([options/index.html](options/index.html))
3. **Permukaan produk bersih secara default:** seluruh layar bebas toolbar debug, kode rute mentah, kode isu/PR, UUID mentah, maupun kotak simulasi. Mode query `?capture=clean` menyembunyikan tombol melayang `Prototipe ▾` khusus saat pengambilan bukti screenshot otomatis tanpa menghilangkan kontrol tersebut di penggunaan normal.
4. Untuk melompat antar skenario **A1–C9**, buka **Prototype Inspector Drawer** lewat tombol kecil `Prototipe ▾` di pojok kanan bawah atau tekan **`Alt+P`** (tutup kembali dengan `Escape`).
   - Tersedia 18 preset skenario untuk menguji Dashboard Klien kosong dan terisi lintas 2 Desainer, context switching tanpa login ulang, penolakan tautan privat milik akun lain, Inbox Desainer default `Perlu Tindakan` (sidebar expanded & collapsed `64px` icon-rail), tab `Menunggu Klien` (Klarifikasi vs Proposal), keempat tujuan kontekstual, alur penyiapan Workspace 5 pertanyaan (jam kerja WIB, batas project sekaligus default `2` / `3` / peringatan dimatikan, interupsi `Simpan & lanjut nanti` lalu lanjut ke draft layanan pertama + _compact live preview_), layanan pertama `Siap dipublikasikan · Belum tayang` dengan Publikasi dan Intake `Nonaktif`, serta pembanding halaman publik vs ruang kerja harian.

## Keputusan struktur: Perbandingan opsi kasar (`options/`)

Menindaklanjuti review `@ashtrath` pada revisi `be5b4d5`, dua pasang opsi struktural yang berbeda dibandingkan terlebih dahulu di [options/index.html](options/index.html) sebelum diterapkan ke seluruh layar utama.

### Navigasi: Nav Opsi A vs Nav Opsi B (Dipilih: **Nav Opsi B**)

| Kriteria                      | Nav Opsi A — Persistent Sidebar                                                                                                                       | **Nav Opsi B — Collapsible Sidebar + Slim Header (Dipilih)**                                                                                                                                         |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Struktur desktop (`1280×800`) | Sidebar kiri tetap `236px` berisi brand, switcher workspace, menu (`Inbox`, `Project`, `Layanan`, `Pengaturan`), dan status brief; tanpa topbar atas. | Slim header `52px` (brand `beresin`, tombol lipat sidebar di kanan logo, breadcrumb ruang aktif, switcher workspace, dan akun) + sidebar kiri `232px` yang dapat dilipat menjadi _icon-rail_ `64px`. |
| Ruang baca tabel/detail lebar | Lebar konten selalu terpotong `236px`.                                                                                                                | Bisa diperluas seketika saat membaca detail brief, draft Proposal, atau layar sempit `1024px`.                                                                                                       |
| Kesederhanaan Dashboard Klien | Tetap sederhana tanpa sidebar.                                                                                                                        | Tetap sederhana tanpa sidebar (`56px` slim header + switcher workspace bila akun punya workspace).                                                                                                   |
| Adaptasi narrow (`390×844`)   | Header 1 baris `56px` + drawer navigasi.                                                                                                              | Header 1 baris `56px` + drawer navigasi dengan target sentuh `>= 44px`.                                                                                                                              |
| Bukti opsi kasar              | [Nav A Desktop](options/preview/nav-a-desktop.png) · [Nav A Narrow](options/preview/nav-a-narrow.png)                                                 | [Nav B Desktop](options/preview/nav-b-desktop.png) · [Nav B Collapsed](options/preview/nav-b-desktop-collapsed.png) · [Nav B Narrow](options/preview/nav-b-narrow.png)                               |

**Alasan pemilihan:** **Nav Opsi B** memberi struktur navigasi Desainer yang tegas di kiri tanpa terasa sempit pada layar `1024px–1280px` karena sidebar dapat dilipat menjadi _icon-rail_ `64px` dengan indikator titik kompak pada `Inbox` dan status footer, sekaligus menjaga `Dashboard Klien` tetap ringan tanpa navigasi sidebar yang tidak dibutuhkan klien.

### Onboarding (`/workspace/setup`): Setup Opsi A vs Setup Opsi B (Dipilih: **Setup Opsi B + Compact Preview**)

| Kriteria                     | Setup Opsi A — Interactive Split Flow                                                                         | **Setup Opsi B — One-Question-at-a-Time + Compact Preview (Dipilih)**                                                                                                                                                                                             |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ritme kognitif               | Semua kontrol (hari/jam kerja, kapasitas + demo, draft layanan pertama) tampil bersamaan dalam 2 kolom.       | Satu pertanyaan fokus per layar (`5` langkah ringan dengan progress bar tipis): 1. Nama studio → 2. Hari & jam kerja WIB → 3. Batas project sekaligus + contoh peringatan dinamis → 4. Draft layanan pertama + _compact live preview_ → 5. Ringkasan siap simpan. |
| Kejelasan untuk pemula       | Cepat untuk power user, tetapi terasa padat di ponsel (`390×844`).                                            | Jauh lebih tenang di desktop maupun ponsel, dan tetap memperlihatkan _live preview_ halaman klien khusus di langkah Layanan Pertama dan ringkasan akhir.                                                                                                          |
| Save & resume + Intake `off` | Mendukung simpan & lanjut; Publikasi & Intake `off`.                                                          | Mendukung `Simpan & lanjut nanti` di setiap langkah, kembali ke langkah terakhir dengan data utuh, dan Publikasi & Intake tetap `off`.                                                                                                                            |
| Bukti opsi kasar             | [Setup A Desktop](options/preview/setup-a-desktop.png) · [Setup A Narrow](options/preview/setup-a-narrow.png) | [Setup B Desktop](options/preview/setup-b-desktop.png) · [Setup B Narrow](options/preview/setup-b-narrow.png)                                                                                                                                                     |

**Alasan pemilihan:** **Setup Opsi B** memangkas kepadatan form pada layar kecil dan mencegah pengguna baru kewalahan, sambil mempertahankan manfaat visual terbaik dari Opsi A berupa _compact live preview_ (membedakan **Estimasi sementara** dari **Quote final** sesuai M04 `#74`) tepat saat menyusun draft layanan pertama.

## Audit in-context copy (Before `be5b4d5` → After revisi ini)

Seluruh copy antarmuka ditinjau langsung pada layar ter-render (desktop dan narrow, termasuk status kosong, error, konfirmasi, dan onboarding) mengikuti pembaruan PR `#124` dengan nada Bahasa Indonesia kasual yang seragam dan istilah akrab (`brief`, `draft`, `workspace`, `add-on`, `project`):

| Area layar                      | Before (`be5b4d5`)                                                | After (revisi ini)                                                                                                                       | Alasan perubahan                                                                                            |
| ------------------------------- | ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Judul langkah kapasitas         | `Batas Kapasitas Lunak`                                           | `Berapa project yang bisa kamu kerjakan sekaligus?`                                                                                      | Mengganti terjemahan literal spesifikasi menjadi pertanyaan manusia yang langsung dipahami.                 |
| Penjelasan kapasitas bawaan `2` | `Nilai bawaan 2 pekerjaan/slot aktif secara bersamaan...`         | `Besok ada 2 project dan 1 slot yang sudah dipesan. Totalnya 3, jadi Beresin kasih peringatan. Kamu tetap bisa lanjut.`                  | Contoh konkret yang menunjukkan dampak batas `2` dan sifat peringatan lunak tanpa memblokir.                |
| Banner resume setup             | `Melanjutkan tanpa duplikasi (terjamin oleh database)`            | `Melanjutkan progres tersimpan (3 dari 5 langkah) — Pengaturan dari langkah sebelumnya tetap utuh.`                                      | Menghapus jaminan internal database yang tidak perlu diceritakan ke pengguna akhir.                         |
| Status peringatan dimatikan     | `Peringatan kapasitas nonaktif...`                                | `Status: Peringatan dimatikan. Kamu tidak akan melihat pengingat saat slot penuh, dan bisa menyalakannya lagi kapan saja di Pengaturan.` | Menghindari pengulangan label dan menjelaskan konsekuensi dengan tenang.                                    |
| Deskripsi analisis gagal        | `Lampiran referensi nggak kebaca otomatis...` / pesan teknis kaku | `Lampiran referensi tidak terbaca otomatis. Brief dan 2 file klien tetap aman tersimpan.`                                                | Merapikan slang agar satu nada dengan keseluruhan antarmuka dan langsung menenangkan bahwa file klien aman. |
| Nama & format file kemasan      | `Dieline AI` / duplikasi antar studio                             | `Kemasan Cokelat Artisan · Dieline Cetak` (`Aksara Rupa`) & `Kemasan Keramik Lokal · Dieline Cetak` (`Studio Raka`), format `.ai / PDF`  | Menghindari ambiguitas `AI` (Artificial Intelligence) dan mencegah nama layanan kembar antar studio.        |
| Harga & add-on layanan          | Asumsi `Hak guna komersial (+Rp250.000)`                          | `Add-on opsional buatanmu: File sumber siap cetak (.ai / PDF) (+Rp150.000)` + catatan `Estimasi sementara` vs `Quote final`              | Mematuhi M04 `#74` / `#123`: tidak ada biaya komersial otomatis; Desainer menyusun `add-on` sendiri.        |
| Ringkasan layanan & status      | `Publikasi dibuka pada tahap berikutnya`                          | `Draft layanan untuk Studio Raka. Layanan belum tayang dan belum menerima brief sampai kamu publikasikan sendiri.`                       | Menghilangkan nada roadmap pengembangan sambil tetap jujur bahwa publikasi dan intake nonaktif.             |
| Navigasi & label aksi           | `Susun draf manual`, `Proyek`, `Ruang Kerja`                      | `Cek brief & bikin draft`, `Project`, `Workspace`, `Simpan & lanjut nanti`                                                               | Memakai kosakata kasual yang akrab bagi kreator Indonesia.                                                  |

## Referensi visual (Desktop & Mobile/Narrow)

Seluruh 14 tangkapan layar diambil bersih tanpa tombol melayang (`?capture=clean`) dengan Prototype Inspector Drawer terlipat (_collapsed_), memuat font lokal berlisensi OFL (`Nunito` dan `Figtree` di [assets/](assets/)), serta spesimen cetak editorial ([sample-poster-a3-cetak.svg](assets/sample-poster-a3-cetak.svg), [sample-poster-cerita.svg](assets/sample-poster-cerita.svg), [sample-kemasan-keramik.svg](assets/sample-kemasan-keramik.svg)).

| Layar utama                                                                 | Desktop (`1280×800`)                                                              | Mobile / Narrow (`390×844`)                                                 |
| --------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Inbox Desainer default `Perlu Tindakan` (Nav B expanded `232px`)            | [Desktop Inbox Perlu Tindakan](evidence/desktop-inbox-perlu-tindakan.png)         | [Mobile Inbox Perlu Tindakan](evidence/mobile-inbox-perlu-tindakan.png)     |
| Inbox Desainer dengan sidebar dilipat (Nav B icon-rail `64px`)              | [Desktop Inbox Sidebar Collapsed](evidence/desktop-inbox-sidebar-collapsed.png)   | Drawer mobile 1 baris `56px` terverifikasi                                  |
| Inbox Desainer `Menunggu Klien` (Klarifikasi vs Proposal terpisah)          | [Desktop Inbox Menunggu Klien](evidence/desktop-inbox-menunggu-klien.png)         | [Mobile Inbox Menunggu Klien](evidence/mobile-inbox-menunggu-klien.png)     |
| Dashboard Klien terisi lintas 2 Desainer (navigasi sederhana tanpa sidebar) | [Desktop Dashboard Klien terisi](evidence/desktop-dashboard-klien-terisi.png)     | [Mobile Dashboard Klien terisi](evidence/mobile-dashboard-klien-terisi.png) |
| Dashboard Klien kosong (opt-in workspace tanpa paksaan)                     | [Desktop Dashboard Klien kosong](evidence/desktop-dashboard-klien-kosong.png)     | Reflow & header 1 baris terverifikasi (`390px` & `320px`)                   |
| Setup Langkah 3: Batas project sekaligus (bawaan `2` + contoh peringatan)   | [Desktop Setup Batas Kapasitas](evidence/desktop-setup-kapasitas.png)             | Reflow & kontrol sentuh `>= 44px` terverifikasi (`390px` & `320px`)         |
| Setup Langkah 3: Peringatan slot penuh dimatikan (`OFF`)                    | [Desktop Setup Kapasitas Nonaktif](evidence/desktop-setup-kapasitas-nonaktif.png) | Reflow & switch aksesibel terverifikasi (`390px` & `320px`)                 |
| Setup dilanjutkan: Langkah 4 Layanan pertama + _compact live preview_       | [Desktop Setup Lanjut Layanan (full)](evidence/desktop-setup-lanjut-layanan.png)  | [Mobile Setup Lanjut Layanan](evidence/mobile-setup-lanjut-layanan.png)     |
| Halaman Layanan pasca setup (`Siap dipublikasikan · Intake Nonaktif`)       | [Desktop Layanan Siap Publikasi](evidence/desktop-layanan-siap-publikasi.png)     | Reflow & header 1 baris terverifikasi (`390px` & `320px`)                   |
| Pembanding halaman layanan publik hangat (`#fcfbf7`) vs kerja harian        | [Desktop Pratinjau Halaman Publik](evidence/desktop-pratinjau-publik.png)         | Reflow & 1 baris topbar terverifikasi (`390px` & `320px`)                   |

## Koordinasi pola bersama & arah visual

Pola visual bersama diselaraskan secara _read-only_ dengan revisi terbaru M01.1 (`#93`, branch `docs/93-design-account-brief-return` @ `04da86c`), referensi _warm green_ di `../beresin-design`, dan [DESIGN.md](../../../DESIGN.md):

- **Disiplin warna 90 / 8 / 2:** 90% netral hangat dan ink gelap (`#122e27`, `#425c54`), 8% aksen tunggal _pine green_ (`#14604b`) hanya untuk 1 CTA primer per layar dan penanda aktif, serta 2% semantik terukur kontras WCAG AA (`>= 6:1`) untuk membedakan status nyata: `Analisis gagal` (merah tenang), `Draft siap dicek` (hijau pine lembut), `Menunggu klarifikasi` (amber), `Menunggu jawaban Proposal` (biru slate), dan status nonaktif (`Belum tayang` / `Intake: Nonaktif`, netral).
- **Pembedaan presentasi publik vs kerja harian:** halaman publik memakai kanvas hangat `#fcfbf7`, topbar editorial `64px`, galeri karya `4:3`, dan rail harga sticky `#ffffff`; ruang kerja harian memakai kanvas netral `#f7f8f6`, slim header `52px` + sidebar collapsible `232px`/`64px` untuk Desainer (`56px` tanpa sidebar untuk Klien), daftar baris hairline `1px` (maksimal 1 level kontainer), radius dewasa (`8px–12px`), dan chip kapsul super hemat.
- **Tipografi & ikon:** `Figtree` sebagai tulang punggung UI, `Nunito` hemat untuk wordmark dan judul utama, `tabular-nums` (non-wrapping) pada seluruh angka rupiah, jam kerja, batas project, dan tanggal, serta ikon stroke monokrom seragam (`stroke-width="1.5"`).

## Keputusan navigasi, adaptasi mobile, keyboard, dan pemetaan `@base-ui/react`

- **Isolasi konteks:** saat berada di konteks Klien (`/dashboard`, `/commissions/...`), antarmuka tetap sederhana tanpa sidebar Desainer dan hanya menampilkan Komisi milik Akun tersebut lintas Desainer. Saat berpindah ke konteks Desainer lewat switcher di header (tanpa login ulang), sidebar collapsible Nav B aktif (`Inbox`, `Project`, `Layanan`, `Pengaturan`) dengan tombol lipat di kanan logo `beresin`, nama akun hanya di kanan atas (tidak berulang di footer sidebar), dan indikator status kompak di footer (`Brief baru: Dijeda` untuk studio dengan permintaan berjalan, `Intake: Nonaktif` untuk workspace baru).
- **Adaptasi mobile (`390×844` dan `320px`):** header dijaga tepat **1 baris (`56px`)** berisi mark + wordmark (`beresin`), konteks ringkas (`AR · Aksara Rupa` atau switcher `Dashboard Klien`), dan 1 tombol menu (`44×44px`) yang membuka drawer navigasi kontekstual. Di `Inbox`, ketiga tab filter (`Perlu Tindakan`, `Menunggu Klien`, `Semua`) muat penuh dalam 1 baris, badge status konsisten berada pada 1 baris khusus di bawah judul kartu, pemilih hari kerja (`Sen–Min`) tersusun dalam grid seimbang `4+3` tanpa tombol `Min` jatuh sendirian, `padding-bottom` `<main>` lega agar tidak tertutup `Prototipe ▾`, target sentuh minimal `44px`, dan input berukuran `16px` (`1rem`) untuk mencegah zoom otomatis iOS.
- **Fokus & keyboard:** skip-link `Lewati ke konten utama` menjadi target `Tab` pertama. Perpindahan rute memperbarui `document.title` dan memindahkan fokus programatik ke `#view-heading` (`tabindex="-1"`) tanpa memunculkan garis fokus pada klik mouse (`h1[tabindex="-1"]:focus:not(:focus-visible)`).

| Elemen prototipe                                                | Pemetaan 1:1 `@base-ui/react`            | Perilaku keyboard & aksesibilitas                                                                                                                        |
| --------------------------------------------------------------- | ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tombol lipat sidebar desktop (`232px` ↔ `64px`)                 | Tombol native + `@base-ui/react/tooltip` | `aria-expanded`, `aria-label` dinamis (`Lipat sidebar` / `Buka sidebar`), `title` / tooltip pada icon-rail.                                              |
| Switcher konteks di header (`Dashboard Klien` ↔ Studio)         | `@base-ui/react/menu` (`Menu`)           | `aria-haspopup="menu"`, `aria-expanded`, `role="menuitemradio"`, `aria-checked`, navigasi `ArrowDown`/`ArrowUp`/`Home`/`End`, `Escape` kembalikan fokus. |
| Filter Inbox (`Perlu Tindakan`, `Menunggu Klien`, `Semua`)      | `@base-ui/react/tabs` (`Tabs`)           | `role="tablist"`, `role="tab"`, `aria-selected`, roving `tabindex`, navigasi `ArrowLeft`/`ArrowRight`/`Home`/`End`.                                      |
| Drawer navigasi seluler & Prototype Inspector Drawer            | `@base-ui/react/dialog` (`Dialog`)       | Menandai latar belakang `inert`, memerangkap `Tab`/`Shift+Tab`, menutup dengan `Escape` atau backdrop, mengembalikan fokus ke tombol pemicu.             |
| Konfirmasi **Lewati klarifikasi & bikin draft**                 | `@base-ui/react/alert-dialog`            | Memfokuskan tombol aman **Tetap tunggu klien** saat dibuka; `Escape` membatalkan dan mengembalikan fokus ke pemicu.                                      |
| Sakelar **Kasih peringatan kalau slot penuh**                   | `@base-ui/react/switch` (`Switch`)       | `role="switch"`, `aria-checked`, label positif untuk kondisi aktif, mengumumkan perubahan status lewat region `role="status"`.                           |
| Form Identitas, Jam Kerja, Kapasitas, dan Draft Layanan Pertama | `@base-ui/react/field` (`Field`)         | Validasi saat submit (tombol submit tidak diblokir buta), `aria-invalid="true"`, `aria-describedby` ke pesan galat, fokus ke field gagal pertama.        |
| Notifikasi status & konfirmasi                                  | `@base-ui/react/toast` + `role="status"` | Region live kosong terpasang sejak muat awal; toast non-galat dibatasi 1 aktif agar tidak menumpuk menutupi tombol aksi.                                 |

## State dan pengecekan yang masih disimulasikan

Sesuai ruang lingkup Design Task, hal berikut masih disimulasikan di memori peramban dan wajib diverifikasi pada implementasi produksi (Go + PostgreSQL + Next.js):

1. **Persistensi & idempotensi penyiapan Workspace:** pemulihan progres pasca sign-out/reload nyata dan jaminan database (_unique constraint_) agar kembali ke `/workspace/setup` tidak pernah membuat duplikat Workspace, jadwal Working Hours, atau Layanan pertama.
2. **Otorisasi sisi server untuk tautan privat Komisi:** penolakan akses (`403`/`404` tanpa kebocoran metadata) ketika Akun lain membuka URL privat `/commissions/{id}` yang disalin, serta pemisahan penuh query Dashboard Klien dan Inbox Desainer di Go.
3. **Sesi lintas konteks:** pembacaan sesi Akun tunggal (`GET /api/v2/session`) tanpa login kedua saat berpindah antara Dashboard Klien dan Workspace Desainer.
4. **Status nyata analisis agen & antrean ulang:** pemicuan manual `Coba ulang analisis`, pembaruan polling 2 detik pada status `Queued`/`Running`/`WaitingClarification`/`Completed`/`Failed`, dan penandaan bypass klarifikasi di transaksi PostgreSQL.
5. **Publikasi layanan & kontrol Intake:** sakelar publikasi layanan dan penerimaan brief secara sengaja dibiarkan nonaktif (`off`) di prototipe ini karena merupakan cakupan M03 (#73) dan M04 (#74).
6. **Pengujian aksesibilitas manual penuh:** pembacaan screen reader nyata (NVDA/VoiceOver) dan pengujian zoom browser 200%.

## Hasil verifikasi lokal

| Pemeriksaan                                                                                                                                                                                                                    | Hasil                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------- |
| Muat font lokal OFL (`Nunito`, `Figtree`), 0 console/page error, 0 aset rusak                                                                                                                                                  | Lulus                      |
| Alur interaktif desktop `1280×800` (Nav B expanded `232px` & collapsed `66px`, simple Client Dashboard tanpa sidebar, A1–A3, B4–B5, C7–C9, Setup B 5 langkah + compact live preview, kapasitas `2`/`3`/nonaktif, Intake `off`) | Lulus                      |
| Kebersihan UI produk (0 copy debug, 0 frasa lama terlarang, 0 kode isu/PR, 0 UUID mentah, 0 outline stray pada `<h1>`, Inspector terlipat default)                                                                             | Lulus                      |
| Narrow `390×844` topbar 1 baris (`56px` + `1px` border), seluruh 3 tab Inbox muat, badge status konsisten di bawah judul, day picker seimbang `4+3`, target sentuh `>= 44px`, 0 overflow                                       | Lulus                      |
| Reflow multi-lebar + `prefers-reduced-motion: reduce` pada `1440px`, `1024px`, `768px`, `320px` (8 preset/lebar)                                                                                                               | Lulus                      |
| Verifikasi arsip perbandingan `options/` (`1280×800` & `390×844`, 9 PNG di `options/preview/`, 0 error, 0 overflow)                                                                                                            | Lulus                      |
| Navigasi keyboard & fokus (`Tab` ke skip-link, `ArrowRight` di Tabs, `Escape` + focus restore di Menu, Drawer & AlertDialog, `Alt+P` Inspector)                                                                                | Lulus                      |
| `corepack pnpm exec oxfmt --check docs/prototypes/m02-navigation-onboarding`                                                                                                                                                   | Lulus (exit 0)             |
| `CI=true corepack pnpm exec oxlint --deny-warnings docs/prototypes/m02-navigation-onboarding/prototype.js docs/prototypes/m02-navigation-onboarding/options/options.js`                                                        | Lulus (0 warning, 0 error) |

## Status review Team Lead

- **Status saat ini:** _Pending `@ashtrath` approval on exact SHA_ pada branch terpisah `docs/99-design-dashboard-inbox-setup` (berbasis `origin/dev` `c66ba541f8519a3ed589e241eea9fca440e5c1c3`, tanpa PR dan tidak di-merge ke `dev`).
- **Catatan koordinasi:** pola desain bersama dan nada copy diselaraskan dengan branch `docs/93-design-account-brief-return` (`04da86c`) serta aturan PR `#124` dan harga M04 `#74` / `#123`.
