# M05.4: Referensi desain Request Form Builder dan Preview klien

Referensi desain interaktif standalone untuk [Issue #144](https://github.com/dipshit-labs/beresin/issues/144) (Parent: [M05 #76](https://github.com/dipshit-labs/beresin/issues/76), [Epic #70](https://github.com/dipshit-labs/beresin/issues/70), M05 integrated acceptance cases 1 dan 3, Owner: `@faridfrs19`).

Prototipe ini berdiri terpisah dari kode produksi (`apps/web/src/`, `apps/api/`, `apps/agent/`, `contracts/`), berjalan seluruhnya di memori tab browser dengan data fiktif berbasis kontrak resmi `contracts/request-form/v2/`, `contracts/pricing/v2/`, dan `contracts/http/v2/`, serta **tidak** menduplikasi editor harga/Add-on layanan (`#123`), alur kirim/auth/receipt klien (`#143`), conditional fields M19, maupun mengasumsikan API persistensi yang belum disetujui.

**Status review Team Lead:** _Pending `@ashtrath` approval on exact SHA_ di branch standalone `docs/144-design-request-form-builder` (tanpa PR dan tanpa merge ke `dev`).

## Cara menjalankan lokal & memakai Prototype Inspector

Prototipe memakai HTML/CSS/JS statis mandiri dengan aset font OFL lokal (`Figtree`, `Nunito`) tanpa build maupun perubahan `package.json`.

1. Jalankan server statis lokal pada folder ini:

   ```sh
   corepack pnpm dlx serve docs/prototypes/m05-request-form-builder
   ```

2. Buka di browser pada lebar desktop (`1280×800`) dan narrow (`390×844` serta `320px`):
   - Prototipe utama (Opsi A terpilih + collapsible field inti & tab `Cek perubahan`): [index.html](index.html) (`http://localhost:3000/`)
   - Arsip perbandingan struktur Tahap 1 (Opsi A vs Opsi B): [options/index.html](options/index.html) (`http://localhost:3000/options/`)
3. **Permukaan produk bersih secara default:** layar utama bebas toolbar debug, meta copy, dan UUID mentah. Tambahkan query `?capture=clean` untuk menyembunyikan tombol melayang `Prototipe ▾` saat mengambil tangkapan layar bukti.
4. Untuk berpindah antar preset skenario, buka **Prototype Inspector Drawer** lewat tombol `Prototipe ▾` di pojok kanan bawah atau pintasan **`Alt+P`** (tutup dengan `Escape` dan fokus kembali ke pemicu):
   - `1. Form kosong (empty)` — `fields: []` valid, 5 field inti brief tetap otomatis di luar builder & tampil di `Preview klien`.
   - `2. Default · 7 tipe field (edited)` — 7 konfigurasi field (`short_text`, `long_text`, `single_choice`, `multiple_choice`, `number`, `date`, `files`) + kuota gabungan 5 file (`2/5`).
   - `3. Konflik & Add-on tak tersedia` — tautan duplikat (`Lepas di opsi ini` / `Pindahkan ke opsi ini`) dan opsi Add-on tak tersedia (`Cetak laminasi doff` → `Lepas tautan`).
   - `4. Validasi invalid & kuota >5 file` — rentang teks/angka/tanggal terbalik, kardinalitas pilihan ganda invalid, MIME kosong, ukuran >10 MB, dan total upload `6/5` file.
   - `5. Simpan tertunda (save pending)` — kontrol dinonaktifkan sementara + status `Menyimpan...` ramah `prefers-reduced-motion`.
   - `6. Error recovery + fokus otomatis` — ringkasan multi-error dengan pemindahan fokus otomatis ke `#error-summary` dan tombol `Perbaiki` 1-klik ke field bermasalah.
   - `7. Tersimpan lokal (saved)` — state tersimpan di memori tab (`14.20 WIB`), bukan API persistensi final.
   - Simulasi perubahan revisi (`kompatibel`, `berdampak`, dan `reset ke Revisi 2`) serta inspeksi kontrak (`schemaVersion: 2`, `serviceId`, `fieldId` terpilih).

## Perbandingan alternatif & alasan pemilihan (`options/`)

Dua struktur kasar dibandingkan pada aksi Designer yang sama di [options/index.html](options/index.html) sebelum membangun prototipe penuh:

| Kriteria                              | **Opsi A · Master-Detail Split (Dipilih)**                                                                          | Opsi B · 1 Kolom Accordion + Mode Preview                                              |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Reorder & pemindaian urutan panjang   | Daftar urutan tetap terlihat utuh di kiri saat menekan `↑`/`↓` sehingga posisi keseluruhan mudah dipantau.          | Saat satu pertanyaan pilihan panjang terbuka, item di bawahnya terdorong keluar layar. |
| Cek sinkronisasi ke `Preview klien`   | Daftar urutan kiri dan tab `Preview klien` kanan berdampingan; perubahan urutan langsung tampak seketika.           | Perlu berpindah tab penuh antara `Susun form` dan `Preview klien`.                     |
| Ruang edit 7 tipe field & opsi Add-on | Panel kanan `~57%` fokus satu pertanyaan tanpa distraksi baris lain.                                                | Kolom tunggal `820px` paling lebar, meneruskan ritme editor layanan `#123`.            |
| Batas field inti & cek perubahan      | Dipadukan dari Opsi B: strip _collapsible_ `5 field inti otomatis · Di luar form` + tab kanan ke-3 `Cek perubahan`. | Punya tab `Cek perubahan` terpisah sejak awal.                                         |
| Adaptasi narrow (`390×844` & `320px`) | 1 baris tab ringkas `Daftar \| Atur \| Preview \| Revisi` + tombol aksi `44×44px` dengan 0 overflow.                | Aliran 1 kolom alami dengan strip 3 tab atas.                                          |

**Keputusan:** Memilih **Opsi A (Master-Detail Split)** karena tugas utama Request Form Builder adalah menyusun urutan, membandingkan sinkronisasi ke `Preview klien`, dan memeriksa konflik tautan lintas pertanyaan secara cepat, sambil mengadopsi strip _collapsible_ field inti dan tab **`Cek perubahan`** dari Opsi B.

- Preview perbandingan Tahap 1:
  - Opsi A: [option-a-desktop.png](options/preview/option-a-desktop.png), [option-a-desktop-preview.png](options/preview/option-a-desktop-preview.png), [option-a-narrow.png](options/preview/option-a-narrow.png)
  - Opsi B: [option-b-desktop.png](options/preview/option-b-desktop.png), [option-b-desktop-preview.png](options/preview/option-b-desktop-preview.png), [option-b-narrow.png](options/preview/option-b-narrow.png)

## Ringkasan perubahan copy (`#124`)

| Konteks                | Sebelum (Tahap 1 awal)                                                                                                             | Sesudah (Tahap 2 final)                                                                                                                                               |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Subjudul halaman       | `Opsi A (Split): susun urutan di kiri, atur detail atau cek preview klien di kanan.`                                               | `Susun pertanyaan brief khusus untuk layanan ini.`                                                                                                                    |
| Banner Preview klien   | `Mode Preview klien (tampilan desainer) · Simulasi baca urutan dan tautan add-on tanpa login, upload asli, atau pengiriman brief.` | `Preview tampilan klien · Tidak mengirim brief dan item privat disembunyikan.`                                                                                        |
| Subjudul inspector     | `Urutan dan pengaturan langsung tersinkron ke Preview klien.`                                                                      | Dihapus karena mengulang fungsi tab.                                                                                                                                  |
| Batas field inti Brief | Kotak kartu dengan 5 chip pil membungkus di bawah daftar.                                                                          | 1 baris _collapsible_ tenang `5 field inti otomatis · Di luar form` tertutup default, dibuka sebagai daftar teks ringkas.                                             |
| Catatan tautan Add-on  | `Harga dikelola di pengaturan layanan`                                                                                             | `Tautan merujuk identitas add-on publik yang kamu atur di Layanan tanpa menyalin harga ke form. 2 item privat khusus quote dan panduan agent disembunyikan otomatis.` |

## Pemetaan kontrak & referensi _approved_

- **Kontrak v2:**
  - `contracts/request-form/v2/schemas/request-form.schema.json`: `schemaVersion: 2`, `fieldId`/`optionId` stabil, `fields: []` valid, 6 varian (`text` short/long, `choice` single/multiple, `number`, `date`, `files`), larangan field inti di `fields`, dan larangan salin harga/turnaround.
  - `contracts/request-form/v2/schemas/revision-compatibility.schema.json`: pembedaan perubahan kompatibel (urut ulang, relabel, tukar `short_text` ↔ `long_text`, tambah field opsional) vs berdampak (hapus field/opsi, ubah tipe/`selectionMode`, perketat batas/kardinalitas/upload, tambah/naikkan wajib, ubah `linkedAddOnId`) + aturan konfirmasi ulang tidak bisa memintas Intake tertutup (`409 intake_closed`).
  - `contracts/pricing/v2/README.md` & `contracts/http/v2/openapi.yaml`: `linkedAddOnId` merujuk Add-on publik `client_selectable` by identity, dihitung `1×` (`linked_choice`), penolakan duplikat (`422 duplicate_linked_addon_selection`), eksklusi total `quote_only` dan `agentGuidance`, serta shared 5-file limit (`PNG/JPEG/WebP/PDF`, maks `10.000.000` byte per file).
- **Referensi _approved_ yang digunakan ulang:**
  - `#99` (`1dcab2c`): shell **Nav B** collapsible sidebar (`66px` icon-rail default) + slim header (`52px` desktop / `56px` mobile) + mobile drawer.
  - `#123` (`3956478`): pemisahan batas tegas agar `#144` tidak menduplikasi editor harga/Add-on layanan.
  - `#93` (`04da86c`): palet _warm green_ 90/8/2, font lokal `Figtree` & `Nunito`, dan kanvas `#fcfbf7` untuk preview klien.
- **Mapping komponen produksi (bersifat ilustratif, bukan wajib):**
  - Tab panel kanan & mobile → `@base-ui/react/tabs` (`role="tablist"`, roving `tabindex`, `ArrowLeft`/`ArrowRight`/`Home`/`End`).
  - Dialog konfirmasi hapus & drawer → `@base-ui/react/dialog` (`aria-modal="true"`, `Escape` + return focus).
  - Toast undo & live status → `@base-ui/react/toast` + polite `role="status"` terpasang sejak awal.

## Perilaku simulasi & hal yang belum diverifikasi

- **Simulasi lokal (in-memory):** seluruh CRUD pertanyaan, tautan Add-on, perhitungan estimasi sementara di `Preview klien`, simulasi `save pending`, `error recovery`, `saved` (`14.20 WIB`), dan toggle `Intake ditutup` berjalan di memori tab browser tanpa endpoint persistensi, tanpa upload objek R2, dan tanpa pembuatan `BriefSubmission`.
- **Belum diverifikasi (cakupan implementasi produksi berikutnya):** persistensi backend Go & PostgreSQL, validasi server M05.2, pengujian pembaca layar manual (NVDA/VoiceOver), dan uji zoom browser 200% manual di perangkat nyata.

## Hasil verifikasi browser & kebersihan kode

Seluruh pemeriksaan dilakukan pada Chromium headless melalui Playwright, `oxfmt`, dan `oxlint`:

- **Desktop (`1280×800`) & Narrow (`390×844`):** lulus (`0` console error, `0` page error, `0` failed request, `0` broken asset, font lokal `Nunito` & `Figtree` termuat, `0` horizontal overflow, header mobile 1 baris `56px`, `0` kebocoran `quote_only`/`agentGuidance`, `0` UUID mentah di layar utama).
- **Reflow matrix (`1440px`, `1024px`, `768px`, `320px`):** `0` horizontal overflow dan semua tab/kontrol tetap terbaca utuh.
- **Motion matrix (`no-preference` & `prefers-reduced-motion: reduce`):** seluruh transisi/animasi turun ke `0s` saat `reduce` aktif tanpa menghilangkan indikator status.
- **Keyboard & focus recovery:** `Alt+P` buka/tutup Inspector, `Escape` tutup dialog/drawer + return focus, `ArrowRight`/`ArrowLeft`/`Home` navigasi tablist, reorder `↑`/`↓` mempertahankan fokus & langsung mengubah urutan di `Preview klien`, dialog konfirmasi hapus + `Urungkan` mengembalikan item, dan gagal simpan otomatis memindahkan fokus ke `#error-summary` dengan lompat 1-klik `Perbaiki` ke input invalid pertama.
- **Kebersihan kode:** `oxfmt --check` exit `0`, `CI=true oxlint --deny-warnings` exit `0` (`0` warning, `0` error pada 363 rule), `0` path lokal absolut, `0` `\uFFFD`.

## Bukti tangkapan layar (`evidence/`, mode `?capture=clean`)

### Desktop (`1280×800`)

- Empty form + 5 field inti di luar builder: [desktop-builder-empty.png](evidence/desktop-builder-empty.png)
- Daftar terurut + inspector `Atur pertanyaan`: [desktop-builder-default.png](evidence/desktop-builder-default.png)
- `Preview klien` (urutan tersinkron + `1×` linked Add-on + tanpa item privat): [desktop-builder-preview.png](evidence/desktop-builder-preview.png)
- Konfigurasi upload kontekstual & kuota gabungan 5 file: [desktop-field-types-upload-budget.png](evidence/desktop-field-types-upload-budget.png)
- Tautan Add-on duplikat & opsi tidak tersedia + aksi pemulihan: [desktop-addon-conflict-unavailable.png](evidence/desktop-addon-conflict-unavailable.png)
- Perbandingan dampak perubahan revisi (`Cek perubahan`): [desktop-revision-changes.png](evidence/desktop-revision-changes.png)
- State `save pending`: [desktop-state-pending.png](evidence/desktop-state-pending.png)
- State `error recovery` (multi-error + kuota `6/5` + fokus otomatis): [desktop-state-error-recovery.png](evidence/desktop-state-error-recovery.png)
- State `saved` lokal: [desktop-state-saved.png](evidence/desktop-state-saved.png)

### Narrow (`390×844`) & Reflow (`320px`)

- Builder mobile (`56px` header + 4 tab 1 baris + tombol aksi `44×44px`): [mobile-builder-default.png](evidence/mobile-builder-default.png)
- `Preview klien` mobile: [mobile-builder-preview.png](evidence/mobile-builder-preview.png)
- `Cek perubahan` revisi mobile: [mobile-revision-changes.png](evidence/mobile-revision-changes.png)
- State `error recovery` mobile: [mobile-state-error-recovery.png](evidence/mobile-state-error-recovery.png)
- Reflow sempit `320px`: [reflow-320-builder.png](evidence/reflow-320-builder.png)
