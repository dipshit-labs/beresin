# M02.1: Referensi desain Dashboard Klien, Inbox Desainer, dan penyiapan Ruang Kerja yang dapat dilanjutkan

Referensi desain interaktif untuk [Issue #99](https://github.com/dipshit-labs/beresin/issues/99) (Parent: [M02 #72](https://github.com/dipshit-labs/beresin/issues/72), integrated acceptance 1 sampai 3, Epic #70, Owner: Frontend).

Prototipe ini berdiri terpisah dari kode produksi aplikasi (`apps/web/src/`, `apps/api/`, `apps/agent/`, `contracts/`), memakai data fiktif di memori tab, tidak mengarang field persistensi baru di luar kontrak repo (`contracts/http/v1/schemas/catalog.yaml`, `commissions.yaml`, dan `contracts/http/v2/openapi.yaml`), serta menjaga publikasi layanan dan penerimaan Brief (Intake) tetap nonaktif.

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

2. Buka alamat lokal di peramban pada lebar desktop (`1280×800`) dan mobile (`390×844` serta `320px`).
3. **Permukaan produk bersih secara default:** seluruh layar bebas toolbar debug, kode rute mentah, kode isu/PR, UUID mentah, maupun kotak simulasi.
4. Untuk melompat antar skenario **A1–C9**, buka **Prototype Inspector Drawer** lewat tombol kecil `Prototipe ▾` di pojok kanan bawah atau tekan **`Alt+P`** (tutup kembali dengan `Escape`).
   - Tersedia 16 preset skenario untuk menguji Dashboard Klien kosong dan terisi lintas 2 Desainer, context switching tanpa login ulang, penolakan tautan privat milik akun lain, Inbox Desainer default `"Perlu Tindakan"`, tab `"Menunggu Klien"` (Klarifikasi vs Proposal), keempat tujuan kontekstual, alur penyiapan Ruang Kerja dari awal hingga terinterupsi dan dilanjutkan tanpa duplikasi, perubahan batas kapasitas (`2`, `3`, atau peringatan nonaktif), layanan pertama `Siap dipublikasikan · Belum tayang` dengan Publikasi dan Intake `Nonaktif`, serta pembanding presentasi publik vs ruang kerja harian.

## Referensi visual (Desktop & Mobile/Narrow)

Seluruh tangkapan layar diambil bersih tanpa tombol melayang (`?capture=clean`) dengan Prototype Inspector Drawer terlipat (_collapsed_), memuat font lokal berlisensi OFL (`Nunito` dan `Figtree` di [assets/](assets/)), serta spesimen cetak editorial ([sample-poster-a3-cetak.svg](assets/sample-poster-a3-cetak.svg), [sample-poster-cerita.svg](assets/sample-poster-cerita.svg), [sample-kemasan-keramik.svg](assets/sample-kemasan-keramik.svg)).

| Layar utama                                                             | Desktop (`1280×800`)                                                              | Mobile / Narrow (`390×844`)                                                 |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Inbox Desainer default `"Perlu Tindakan"` (Analisis gagal & saran draf) | [Desktop Inbox Perlu Tindakan](evidence/desktop-inbox-perlu-tindakan.png)         | [Mobile Inbox Perlu Tindakan](evidence/mobile-inbox-perlu-tindakan.png)     |
| Inbox Desainer `"Menunggu Klien"` (Klarifikasi vs Proposal terpisah)    | [Desktop Inbox Menunggu Klien](evidence/desktop-inbox-menunggu-klien.png)         | [Mobile Inbox Menunggu Klien](evidence/mobile-inbox-menunggu-klien.png)     |
| Dashboard Klien terisi lintas 2 Desainer + tautan privat                | [Desktop Dashboard Klien terisi](evidence/desktop-dashboard-klien-terisi.png)     | [Mobile Dashboard Klien terisi](evidence/mobile-dashboard-klien-terisi.png) |
| Dashboard Klien kosong (tanpa paksaan buat Workspace)                   | [Desktop Dashboard Klien kosong](evidence/desktop-dashboard-klien-kosong.png)     | Reflow & header 1 baris terverifikasi (`390px` & `320px`)                   |
| Penyiapan Ruang Kerja: Langkah 2 Batas Kapasitas (bawaan `2` aktif)     | [Desktop Setup Batas Kapasitas](evidence/desktop-setup-kapasitas.png)             | Reflow & kontrol sentuh `>= 44px` terverifikasi (`390px` & `320px`)         |
| Penyiapan Ruang Kerja: Langkah 2 Peringatan Kapasitas Nonaktif (`OFF`)  | [Desktop Setup Kapasitas Nonaktif](evidence/desktop-setup-kapasitas-nonaktif.png) | Reflow & switch aksesibel terverifikasi (`390px` & `320px`)                 |
| Penyiapan Ruang Kerja dilanjutkan tanpa duplikasi: Langkah 3 Layanan    | [Desktop Setup Lanjut Layanan (full)](evidence/desktop-setup-lanjut-layanan.png)  | [Mobile Setup Lanjut Layanan](evidence/mobile-setup-lanjut-layanan.png)     |
| Halaman Layanan pasca setup (`Siap dipublikasikan · Intake Nonaktif`)   | [Desktop Layanan Siap Publikasi](evidence/desktop-layanan-siap-publikasi.png)     | Reflow & header 1 baris terverifikasi (`390px` & `320px`)                   |
| Pembanding halaman layanan publik hangat (`#fcfbf7`) vs kerja harian    | [Desktop Pratinjau Halaman Publik](evidence/desktop-pratinjau-publik.png)         | Reflow & 1 baris topbar terverifikasi (`390px` & `320px`)                   |

## Koordinasi pola bersama & arah visual

Pola visual bersama pada prototipe ini diselaraskan secara _read-only_ dengan referensi M01.1 pada branch `docs/93-design-account-brief-return` (`fb8800e`, PR #119 ditutup mengikuti alur review berbasis branch) serta token dasar _warm green_ dari `../beresin-design` dan [DESIGN.md](../../../DESIGN.md):

- **Disiplin warna 90 / 8 / 2:** 90% netral hangat dan ink gelap (`#122e27`, `#425c54`), 8% aksen tunggal _pine green_ (`#14604b`) hanya untuk 1 CTA primer per layar dan penanda aktif, serta 2% semantik terukur kontras WCAG AA (`>= 6:1`) untuk membedakan status nyata: `Analisis gagal` (merah tenang), `Draf siap ditinjau` (hijau pine lembut), `Menunggu klarifikasi` (amber), `Menunggu keputusan Proposal` (biru slate), dan status nonaktif (`Belum tayang` / `Intake: Nonaktif`, netral).
- **Pembedaan presentasi publik vs kerja harian:** halaman publik memakai kanvas hangat `#fcfbf7`, topbar editorial `64px`, galeri karya `4:3`, dan rail harga sticky `#ffffff`; ruang kerja harian memakai kanvas netral `#f7f8f6`, topbar datar `56px`, daftar baris hairline `1px` (maksimal 1 level kontainer), radius dewasa (`8px–12px`), dan chip kapsul super hemat.
- **Tipografi & ikon:** `Figtree` sebagai tulang punggung UI, `Nunito` hemat untuk wordmark dan judul utama, `tabular-nums` pada seluruh angka rupiah, jam kerja, batas kapasitas, dan tanggal, serta ikon stroke monokrom seragam (`stroke-width="1.5"`).

## Keputusan navigasi, adaptasi mobile, keyboard, dan pemetaan `@base-ui/react`

- **Isolasi konteks:** saat berada di konteks Klien (`/dashboard`, `/commissions/...`), topbar hanya menampilkan navigasi Klien (`Komisi saya`) dan daftar Komisi milik Akun tersebut lintas Desainer. Saat berpindah ke konteks Desainer lewat context switcher di topbar (tanpa masuk ulang), navigasi berubah ke `Inbox`, `Proyek`, `Layanan`, dan `Pengaturan`, tanpa mencampurkan Komisi milik Klien maupun data akun lain.
- **Adaptasi mobile (`390×844` dan `320px`):** topbar dijaga tepat **1 baris (`56px`)** berisi mark + wordmark (`beresin`), pemilih konteks ringkas yang terpotong rapi dengan `ellipsis`, dan 1 tombol `Menu` (`44×44px`) yang membuka laci navigasi kontekstual. Di `Inbox Desainer`, ketiga tab filter (`Perlu Tindakan`, `Menunggu Klien`, `Semua`) muat penuh dalam satu baris pada lebar `390px` tanpa terpotong, dan seluruh tombol aksi serta kontrol form memiliki tinggi target sentuh minimal `44px` serta ukuran huruf input `16px` (`1rem`) di mobile untuk mencegah zoom otomatis iOS.
- **Fokus & keyboard:** skip-link `Lewati ke konten utama` menjadi target `Tab` pertama. Perpindahan rute memperbarui `document.title` dan memindahkan fokus programatik ke `#view-heading` (`tabindex="-1"`) tanpa memunculkan garis fokus pada klik mouse (`h1[tabindex="-1"]:focus:not(:focus-visible)`).

| Elemen prototipe                                           | Pemetaan 1:1 `@base-ui/react`            | Perilaku keyboard & aksesibilitas                                                                                                                        |
| ---------------------------------------------------------- | ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Switcher konteks di topbar (`Dashboard Klien` ↔ Studio)    | `@base-ui/react/menu` (`Menu`)           | `aria-haspopup="menu"`, `aria-expanded`, `role="menuitemradio"`, `aria-checked`, navigasi `ArrowDown`/`ArrowUp`/`Home`/`End`, `Escape` kembalikan fokus. |
| Filter Inbox (`Perlu Tindakan`, `Menunggu Klien`, `Semua`) | `@base-ui/react/tabs` (`Tabs`)           | `role="tablist"`, `role="tab"`, `aria-selected`, roving `tabindex`, navigasi `ArrowLeft`/`ArrowRight`/`Home`/`End`.                                      |
| Menu navigasi seluler & Prototype Inspector Drawer         | `@base-ui/react/dialog` (`Dialog`)       | Menandai latar belakang `inert`, memerangkap `Tab`/`Shift+Tab`, menutup dengan `Escape` atau backdrop, mengembalikan fokus ke tombol pemicu.             |
| Konfirmasi **Lewati klarifikasi & susun draf**             | `@base-ui/react/alert-dialog`            | Memfokuskan tombol aman **Tetap tunggu klien** saat dibuka; `Escape` membatalkan dan mengembalikan fokus ke pemicu.                                      |
| Sakelar **Aktifkan peringatan kapasitas**                  | `@base-ui/react/switch` (`Switch`)       | `role="switch"`, `aria-checked`, label positif untuk kondisi aktif, mengumumkan perubahan status lewat region `role="status"`.                           |
| Form Jam Kerja, Batas Kapasitas, dan Draf Layanan Pertama  | `@base-ui/react/field` (`Field`)         | Validasi saat submit (tombol submit tidak diblokir buta), `aria-invalid="true"`, `aria-describedby` ke pesan galat, fokus ke field gagal pertama.        |
| Notifikasi status & konfirmasi                             | `@base-ui/react/toast` + `role="status"` | Region live kosong terpasang sejak muat awal; toast non-galat dibatasi 1 aktif agar tidak menumpuk menutupi tombol aksi.                                 |

## State dan pengecekan yang masih disimulasikan

Sesuai ruang lingkup Design Task, hal berikut masih disimulasikan di memori peramban dan wajib diverifikasi pada implementasi produksi (Go + PostgreSQL + Next.js):

1. **Persistensi & idempotensi penyiapan Workspace:** pemulihan progres pasca sign-out/reload nyata dan jaminan database (unique constraint) agar kembali ke `/workspace/setup` tidak pernah membuat duplikat Workspace, jadwal Working Hours, atau Layanan pertama.
2. **Otorisasi sisi server untuk tautan privat Komisi:** penolakan akses (`403`/`404` tanpa kebocoran metadata) ketika Akun lain membuka URL privat `/commissions/{id}` yang disalin, serta pemisahan penuh query Dashboard Klien dan Inbox Desainer di Go.
3. **Sesi lintas konteks:** pembacaan sesi Akun tunggal (`GET /api/v2/session`) tanpa login kedua saat berpindah antara Dashboard Klien dan Ruang Kerja Desainer.
4. **Status nyata analisis agen & antrean ulang:** pemicuan manual `Coba ulang analisis`, pembaruan polling 2 detik pada status `Queued`/`Running`/`WaitingClarification`/`Completed`/`Failed`, dan penandaan bypass klarifikasi di transaksi PostgreSQL.
5. **Publikasi layanan & kontrol Intake:** sakelar publikasi layanan dan penerimaan Brief secara sengaja dibiarkan nonaktif (`off`) di prototipe ini karena merupakan cakupan M03 (#73) dan M04 (#74).
6. **Pengujian aksesibilitas manual penuh:** pembacaan screen reader nyata (NVDA/VoiceOver) dan pengujian zoom browser 200%.

## Hasil verifikasi lokal

| Pemeriksaan                                                                                                                                     | Hasil                      |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| Muat font lokal OFL (`Nunito`, `Figtree`), 0 console/page error, 0 aset rusak                                                                   | Lulus                      |
| Alur interaktif desktop `1280×800` (A1–A3, B4–B5, C7–C9, setup terinterupsi & lanjut tanpa duplikasi, kapasitas `2`/`3`/nonaktif, Intake `off`) | Lulus                      |
| Kebersihan UI produk (0 copy debug, 0 kode isu/PR, 0 UUID mentah, 0 outline stray pada `<h1>`, Inspector terlipat default)                      | Lulus                      |
| Mobile `390×844` topbar 1 baris (`56px` + `1px` border), seluruh 3 tab Inbox muat tanpa terpotong, target sentuh `>= 44px`, 0 overflow          | Lulus                      |
| Reflow multi-lebar + `prefers-reduced-motion: reduce` pada `1440px`, `1024px`, `768px`, `320px` (5 preset/lebar)                                | Lulus                      |
| Navigasi keyboard & fokus (`Tab` ke skip-link, `ArrowRight` di Tabs, `Escape` + focus restore di Menu & AlertDialog, `Alt+P` Inspector)         | Lulus                      |
| `corepack pnpm exec oxfmt --check docs/prototypes/m02-navigation-onboarding`                                                                    | Lulus (exit 0)             |
| `CI=true corepack pnpm exec oxlint --deny-warnings docs/prototypes/m02-navigation-onboarding/prototype.js`                                      | Lulus (0 warning, 0 error) |

## Status review Team Lead

- **Status saat ini:** _Pending `@ashtrath` review_ pada branch terpisah `docs/99-design-dashboard-inbox-setup` (berbasis `origin/dev` `c66ba541f8519a3ed589e241eea9fca440e5c1c3`, tanpa PR dan tidak di-merge ke `dev`).
- **Catatan koordinasi:** pola desain bersama diselaraskan dengan branch `docs/93-design-account-brief-return` (`fb8800e`; PR #119 ditutup mengikuti alur review berbasis branch).
