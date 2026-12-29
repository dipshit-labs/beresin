# M05.3: Referensi desain penyusunan Brief klien, pemulihan lampiran, dan konfirmasi perubahan layanan

Referensi desain interaktif standalone untuk [Issue #143](https://github.com/dipshit-labs/beresin/issues/143) (Parent: [M05 #76](https://github.com/dipshit-labs/beresin/issues/76), Epic `#70`, M05 cases 1–4, Owner: Frontend `@faridfrs19`).

Prototipe ini berdiri terpisah dari kode produksi (`apps/web/src/`, `apps/api/`, `apps/agent/`, `contracts/`), berjalan seluruhnya di memori tab browser dengan data fiktif berbasis kontrak resmi `#127` (`contracts/request-form/v2/`), `contracts/pricing/v2/`, dan `contracts/http/v2/`. Referensi ini **tidak** merancang ulang layar masuk akun (`#93`), **tidak** membangun editor Request Form Desainer (`M05.4`), dan **tidak** mengubah kontrak API atau kode produksi.

**Status review Team Lead:** Menunggu review dan persetujuan eksplisit `@ashtrath` pada commit SHA eksak di branch `docs/143-design-client-brief-recovery` (berbasis `origin/dev` `58e8bdb45a60d229b1b6f63d3290dde7224d6bb8`, tanpa PR dan tanpa merge ke `dev`).

---

## Cara menjalankan lokal & memakai Prototype Inspector

Prototipe tidak memerlukan build maupun instalasi paket tambahan.

1. Jalankan server statis lokal pada folder ini:

   ```sh
   corepack pnpm dlx serve docs/prototypes/m05-brief-recovery
   ```

   Atau dengan Python:

   ```sh
   python -m http.server 4173 --directory docs/prototypes/m05-brief-recovery
   ```

2. Buka alamat lokal di browser pada desktop (`1280×800`), narrow (`390×844`), dan uji reflow (`1440px`, `1024px`, `768px`, `320px`):
   - **Prototipe utama (Opsi A terpilih):** [index.html](index.html) (`http://localhost:3000/`)
   - **Arsip perbandingan alternatif Tahap 1:** [options/index.html](options/index.html) (`http://localhost:3000/options/`)
3. **Permukaan produk bersih secara default:** layar produk bebas strip debug, kode status mentah, maupun token sensitif. Tambahkan `?capture=clean` di URL untuk menyembunyikan tombol melayang `Prototipe ▾` saat mengambil tangkapan layar (pintasan keyboard `Alt+P` tetap aktif).
4. **Prototype Inspector Drawer (`Prototipe ▾` atau `Alt+P`, tutup dengan `Escape`):**
   - Menyediakan **11 preset skenario** (`compose`, `empty`, `pending`, `file_limits_error`, `owner_preview`, `auth_handoff`, `expired_claim`, `service_changed`, `intake_closed`, `lost_response`, `receipt`) yang juga dapat dibuka langsung lewat `?preset=<id>`.
   - Menyediakan **8 pemicu simulasi edge-case** berlabel jelas: tolak file ke-6, tolak tipe `.svg`, tolak ukuran > 10 MB, metadata file tidak cocok, penolakan pemilik layanan mengirim ke workspace sendiri (`403`), konflik isi brief pada kunci pengiriman yang sama (`409`), percobaan retry lintas akun, serta layanan tutup setelah pengiriman tercatat.

---

## Perbandingan alternatif & alasan pemilihan (Opsi A vs Opsi B)

Sebelum membangun seluruh state penuh, dua struktur berbeda dibandingkan pada aksi inti yang sama di [options/index.html](options/index.html) (desktop `1280×800`, narrow `390×844`, dan `320px`).

| Kriteria                                             | **Opsi A (Dipilih)** — Editorial 2 Kolom + Ringkasan Sticky & Pemulihan Inline                                                                                                 | Opsi B — Guided 4-Step Stepper (Detail → Pilihan → Lampiran → Tinjau)                                                                        |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| **Kepadatan desktop (`1280×800`)**                   | Kolom form mengalir rapi di kiri dan ringkasan estimasi sementara + status lampiran sticky di kanan (`360px`); klien melihat seluruh konteks brief dan dampak biaya bersamaan. | Fokus 1 kolom (`760px`) sangat tenang, tetapi perlu berpindah 4 langkah untuk melihat gambaran utuh brief dan rincian biaya.                 |
| **Kenyamanan narrow (`390×844`)**                    | Form 1 kolom lugas dengan sticky bottom bar (`Rp775.000 · 7 hari kerja · 4/5 file`) + tombol lompat `Ringkasan & kirim` tanpa menumpuk kartu.                                  | Tiap langkah lebih pendek untuk digulir, dengan strip langkah horizontal 1 baris (scroll fade di sisi kanan).                                |
| **Kejelasan linked Add-on & estimasi sementara**     | Perubahan pada pilihan _Lisensi penggunaan_ atau _File sumber siap edit_ langsung memperbarui baris `Dari form · 1×` di panel samping tanpa pindah layar.                      | Bar ringkas tampil di atas tiap langkah, namun rincian baris penuh baru tampak di Langkah 4 _Tinjau_.                                        |
| **Pemulihan file selektif & diff perubahan layanan** | Banner pemulihan muncul langsung di atas form disertai tombol `Unggah ulang` selektif dan lompat langsung ke file/pertanyaan terdampak dalam 1 halaman.                        | Pemulihan terpusat di Langkah 4 _Tinjau_, tetapi perbaikan pertanyaan baru memaksa pengguna melompat ke Langkah 1 lalu kembali ke Langkah 4. |
| **Alasan keputusan**                                 | **Dipilih** karena umpan balik harga real-time untuk _linked Add-on_ dan pemulihan inline tanpa bolak-balik langkah paling sesuai dengan alur inti M05 cases 1–4.              | Diarsipkan lengkap di [options/](options/) sebagai referensi perbandingan struktur.                                                          |

### Arsip preview perbandingan (`options/preview/`)

- Opsi A desktop (normal): [option-a-desktop.png](options/preview/option-a-desktop.png)
- Opsi A desktop (pemulihan 1 klaim kedaluwarsa): [option-a-recovery-desktop.png](options/preview/option-a-recovery-desktop.png)
- Opsi A narrow (`390×844`): [option-a-narrow.png](options/preview/option-a-narrow.png)
- Opsi B desktop (Langkah 1): [option-b-desktop.png](options/preview/option-b-desktop.png)
- Opsi B desktop (Langkah 4 Tinjau, layanan berubah): [option-b-review-desktop.png](options/preview/option-b-review-desktop.png)
- Opsi B narrow (`390×844`): [option-b-narrow.png](options/preview/option-b-narrow.png)

---

## Pemetaan kontrak, referensi visual, & komponen UI

### Kontrak & referensi yang diselaraskan

- **Request Form v2 (`#127`, `contracts/request-form/v2/`):**
  - Menampilkan seluruh **6 varian field konfigurabel** (`short_text`, `long_text`, `single choice`, `multiple choice`, `number` dengan `integerOnly`, `date` dengan rentang `minDate`–`maxDate`, dan `files` kontekstual) dengan identitas stabil per field/opsi, sementara field inti (`description`, `preferredDeadline`, `budget`) tetap di luar daftar pertanyaan konfigurabel.
  - Memisahkan **lampiran kontekstual** (terikat field file tertentu) dan **lampiran umum** (tidak otomatis mengisi field file kontekstual) dengan kuota gabungan **maksimal 5 file**, tipe `PNG`, `JPG`, `WebP`, `PDF`, dan batas **10 MB (`10.000.000 byte`) per file**.
  - Membedakan **upload selesai pasca tautan unggah awal lewat** (tetap valid dan siap dikirim selama batas simpan privat 30 menit masih aktif) dari **klaim 30 menit kedaluwarsa** (`422`, hanya file terdampak yang perlu diunggah ulang secara selektif).
- **Pricing v2 (`contracts/pricing/v2/`):**
  - Perhitungan integer presisi (`half_up_per_unit` atas `Base Price` saja, tanpa compounding, `feeAdjustsDates: false`).
  - Pilihan form yang terhubung ke Add-on diturunkan tepat sekali (`Dari form · 1×`) dan tidak dapat dipilih ulang sebagai Add-on mandiri. Opsi privat `quote_only` tidak pernah tampil di sisi klien.
  - Catatan contoh lisensi: opsi _Lisensi penggunaan_ (`Pemakaian pribadi` / `Pemakaian komersial`) pada prototipe ini adalah contoh **opsi yang dikonfigurasi Desainer** mengikuti `contracts/request-form/v2/conformance-cases.json`, bukan biaya komersial otomatis bawaan Beresin.
- **HTTP v2 & Auth Return (`contracts/http/v2/`, `#93` `04da86c`, `#123` `3956478`):**
  - Menyelaraskan palet _warm green_ (`#fcfbf7`, `#ffffff`, `#122e27`, `#14604b`), font lokal OFL `Nunito` + `Figtree`, `tabular-nums`, radius dewasa `8–12px`, hairline `1px` maks. 1 level kontainer, dan header mobile 1 baris `56px`.
  - Memakai ulang alur akun _approved_ `#93` lewat layar referensi terpadu (login, verifikasi email 24 jam, sesi kedaluwarsa) tanpa mendesain ulang form autentikasi; kembali ke brief yang sama selalu mempertahankan jawaban kompatibel + file privat valid dan **tidak pernah mengirim otomatis**.
  - Menampilkan **pratinjau pemilik layanan** non-submit (`403` jika dipaksa kirim ke workspace sendiri), **perubahan layanan** (`409`) dengan diff material + nilai dipertahankan vs dilepas + konfirmasi eksplisit untuk pengiriman kunci baru, **Intake tutup** (`409`) yang mempertahankan draft dan memblokir rekonfirmasi, pembedaan **penolakan (`4xx`)** vs **respons hilang** (kirim ulang isi dan kunci sama oleh akun sama vs konflik payload/akun berbeda), serta **1 receipt privat stabil** (`/commissions/{id}`) tanpa janji harga final, janji tanggal selesai, status worker, atau Run ID.
- **Pemetaan library UI (ilustratif, bukan wajib):**
  - Kontrol form, radio/checkbox, tab jalur autentikasi (`ArrowLeft`/`ArrowRight`/`Home`/`End`), drawer Inspector (`Escape` + restore focus), dan toast (`role="status"` / `role="alert"`) dipetakan secara ilustratif ke primitif headless `@base-ui/react` (`Field`, `RadioGroup`, `Checkbox`, `Tabs`, `Dialog`, `Toast`) dengan validasi skema dan manajemen state formulir pada implementasi produksi nantinya.

---

## Ringkasan penyempurnaan copy & visual (`#124`)

| Area                                     | Sebelum (Tahap 1 awal)                                                                                    | Sesudah (Tahap 2 final)                                                                        | Alasan                                                                  |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Separator meta di header/subjudul narrow | `Layanan oleh Nadia Pratama ·` membungkus dengan titik menggantung di akhir baris                         | Garis tipis vertikal di desktop dan susunan baris bersih tanpa titik di narrow                 | Mencegah _dangling middle dot_ pada lebar `390px` dan `320px`.          |
| Baris harga _linked Add-on_              | `Lisensi pemakaian komersial (20% harga dasar) (dari form · 1×)`                                          | Label utama `Lisensi pemakaian komersial` + sub-baris `20% harga dasar · Dari form · 1×`       | Menghapus dua tanda kurung berdampingan agar mudah dipindai.            |
| Input perkiraan anggaran                 | `750000` (tanpa pemisah ribuan)                                                                           | `750.000` (`tabular-nums`, format ribuan otomatis)                                             | Seragam dengan format Rupiah `Rp775.000`.                               |
| Istilah autentikasi                      | Campur antara `Masuk` dan `Login` (`Masuk saat kirim`, `diminta masuk`)                                   | Seragam `Login` (`Login`, `Login dulu untuk kirim brief.`)                                     | Selaras dengan patokan istilah `#93` dan `#124`.                        |
| Subjudul pertanyaan layanan              | `"Pilihan berlabel 'Ditagih sekali' otomatis terhubung ke rincian estimasi sementara tanpa biaya ganda."` | `"Pilihan bertanda sudah langsung masuk estimasi sementara."`                                  | Lebih ringkas, kasual, dan langsung ke manfaat bagi klien.              |
| Konteks opsi lisensi                     | `"Memilih lisensi langsung menyesuaikan rincian biaya..."`                                                | `"Opsi lisensi ini diatur oleh Nadia untuk layanan ini, bukan biaya otomatis bawaan Beresin."` | Memperjelas bahwa lisensi adalah konfigurasi Desainer (`#74` / `#127`). |
| Kontainer diff & receipt                 | Border bertumpuk di dalam banner diff & kartu receipt                                                     | Kotak isi tanpa border sekunder (maks. 1 level kontainer)                                      | Menjaga disiplin permukaan tenang dan keterbacaan di layar sempit.      |

---

## Perilaku simulasi & bagian yang belum diverifikasi (_Unverified States_)

### Simulasi (berjalan di memori tab, tanpa backend langsung)

- Semua unggahan file, batas ukuran/MIME, penolakan file ke-6, pemulihan 1 klaim kedaluwarsa, status upload selesai pasca tautan unggah awal habis, perubahan revisi layanan (`Rev 2` → `Rev 3`), penutupan Intake, respons jaringan hilang, pengiriman kunci sama/baru, serta transisi balik dari alur akun `#93` adalah **simulasi client-side** dengan data fiktif.
- Tidak ada token rahasia, kredensial klaim asli, atau tautan unggah bertanda tangan yang pernah dibuat atau disimpan di DOM, URL, maupun aset statis.

### Belum diverifikasi di referensi desain ini (_Unverified_)

- Integrasi runtime nyata Go API (`POST /public/.../brief-uploads`, `POST /public/.../briefs`, `POST /public/.../estimate`), transaksi PostgreSQL atomik, penyimpanan Cloudflare R2 aktual (CORS browser PUT + pemeriksaan MIME/byte objek riil), serta antrean Analysis Run M06.
- Konkurensi _race condition_ nyata untuk pengiriman ganda serentak dengan kunci yang sama dan verifikasi lintas sesi/akun di database.
- Uji pembaca layar (_screen reader_ NVDA/VoiceOver manual) dan uji zoom browser 200% manual di perangkat fisik.

---

## Hasil verifikasi browser & kebersihan

Seluruh pengujian dijalankan pada **Playwright Chromium** terhadap server lokal statis (termasuk mode `?capture=clean`):

| Pemeriksaan                                                                                                                                                                                 | Hasil                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Total asersi Playwright (`index.html` + arsip `options/`)                                                                                                                                   | **132 / 132 lulus** (`0` console error, `0` page error, `0` failed request, `0` broken image) |
| Muat font lokal OFL (`Nunito`, `Figtree`)                                                                                                                                                   | Lulus                                                                                         |
| Desktop (`1280×800`) & Narrow (`390×844`) — 14 tangkapan layar bukti bersih                                                                                                                 | Lulus (`0px` horizontal overflow, header mobile `56px` 1 baris tanpa elipsis)                 |
| Reflow matrix (`1440px`, `1024px`, `768px`, `320px`) pada skenario normal, perubahan layanan, dan receipt                                                                                   | Lulus (`0px` horizontal overflow di semua lebar)                                              |
| Motion matrix (`prefers-reduced-motion: no-preference` & `reduce`)                                                                                                                          | Lulus (animasi spinner & transisi berhenti pada `reduce`)                                     |
| Keyboard & focus recovery (`Alt+P`, `Escape` restore focus, `ArrowRight` pada tab auth `#93`, fokus otomatis ke `#error-summary` saat validasi gagal)                                       | Lulus                                                                                         |
| Pemindaian keamanan & privasi (nol token klaim, nol query tanda tangan, nol URL unggah privat, nol `quote_only`, nol path lokal absolut, nol `\uFFFD`)                                      | Lulus (`0` temuan)                                                                            |
| `oxfmt --check docs/prototypes/m05-brief-recovery` & `CI=true oxlint --deny-warnings docs/prototypes/m05-brief-recovery/prototype.js docs/prototypes/m05-brief-recovery/options/options.js` | Lulus (`0` warning, `0` error)                                                                |

---

## Bukti visual (`evidence/`, mode `?capture=clean`)

### Desktop (`1280×800`)

- Komposisi brief normal (6 varian field `#127`, linked & standalone Add-on 1×, 4/5 file): [desktop-brief-compose.png](evidence/desktop-brief-compose.png)
- State `empty` (draft baru belum diisi): [desktop-state-empty.png](evidence/desktop-state-empty.png)
- State `pending` (file sedang diunggah & brief sedang dikirim): [desktop-state-pending.png](evidence/desktop-state-pending.png)
- Pratinjau pemilik layanan (non-submitting preview): [desktop-owner-preview.png](evidence/desktop-owner-preview.png)
- Kembali dari login + 1 dari 2 klaim kedaluwarsa vs upload selesai valid pasca tautan unggah awal lewat: [desktop-auth-return-expired-claim.png](evidence/desktop-auth-return-expired-claim.png)
- State `error` validasi field & batas file (kuota 5 file / tipe / 10 MB + focus recovery): [desktop-file-limits-error.png](evidence/desktop-file-limits-error.png)
- Layanan berubah (diff harga & field, dipertahankan vs dilepas, konfirmasi ulang eksplisit): [desktop-service-changed.png](evidence/desktop-service-changed.png)
- Intake ditutup (draft tetap aman, kirim & rekonfirmasi diblokir): [desktop-intake-closed.png](evidence/desktop-intake-closed.png)
- Respons terputus (membedakan penolakan vs kirim ulang isi & kunci sama): [desktop-lost-response-retry.png](evidence/desktop-lost-response-retry.png)
- Receipt privat stabil (1 permintaan tercatat, tanpa janji harga/tanggal atau status worker): [desktop-receipt.png](evidence/desktop-receipt.png)

### Narrow (`390×844`) & Reflow (`320px`)

- Komposisi brief mobile (`390×844`): [mobile-brief-compose.png](evidence/mobile-brief-compose.png)
- Kembali dari login + 1 klaim kedaluwarsa mobile (`390×844`): [mobile-auth-return-expired-claim.png](evidence/mobile-auth-return-expired-claim.png)
- Layanan berubah mobile (`390×844`): [mobile-service-changed.png](evidence/mobile-service-changed.png)
- Receipt privat stabil mobile (`390×844`): [mobile-receipt.png](evidence/mobile-receipt.png)
- Reflow `320px` (0 horizontal overflow): [reflow-320-brief.png](evidence/reflow-320-brief.png)
