# Playwright E2E Smoke Suite (`apps/web/e2e`)

Suite ini memverifikasi keempat alur kompetisi inti Beresin (Issue `#24`) secara langsung melalui antarmuka browser Chromium nyata terhadap full stack yang sedang berjalan.

> **Tanpa mock API (`page.route()`):** Suite ini sengaja tidak memalsukan respons backend maupun Commission Agent. Semua permintaan HTTP, sesi cookie `HttpOnly`, polling 2 detik, unggahan R2, dan reset demo berjalan terhadap layanan lokal yang nyata.
>
> **Isolasi lingkungan demo:** Jalankan hanya satu eksekusi smoke suite dalam satu waktu terhadap target stack demo yang sama (jangan menjalankan dua `pnpm test:e2e` secara paralel dengan `E2E_RESET_BEFORE_SUITE=true` atau mengubah pengaturan kapasitas secara bersamaan saat Flow 3 berjalan).

## Cakupan 4 Alur Smoke

1. `01-public-brief-magic-link.spec.ts` — Halaman layanan publik (target QR) tanpa login → pengisian & pengiriman hybrid Brief → ekstraksi tautan verifikasi sekali pakai dari **demo email helper banner** → verifikasi portal Komisi privat Klien tanpa `401`/`403`.
2. `02-clear-brief-to-completed.spec.ts` — Brief jelas → live polling 2 detik hingga Draft & log tool-call Commission Agent muncul → edit ringan & **Setujui & kirim Proposal** → Klien menerima Proposal → Proyek muncul di kolom `To Do` → Desainer mengunggah **Penyerahan Akhir (Final Delivery)** → Klien menerima hasil akhir secara eksplisit → Proyek dan Komisi berubah menjadi `Completed`.
3. `03-ambiguous-clarification-capacity-hold.spec.ts` — Brief ambigu dengan tenggat tumpang tindih → putaran **Klarifikasi** Klien (atau **Bypass Clarification** Desainer via `E2E_FORCE_BYPASS_CLARIFICATION=true`) → verifikasi peringatan **Capacity soft-limit** dan checkbox `confirmOverCapacity` sebelum kirim → Klien memilih **Minta perubahan** dengan catatan → verifikasi **Hold dilepas (`Slot dilepas`)** di sisi Desainer.
4. `04-demo-launcher.spec.ts` — Peluncur `/demo` tanpa pendaftaran: **Masuk sebagai Desainer demo** (memverifikasi permintaan kontras di Kotak Masuk, 3 layanan seeded, dan papan 4 kolom Proyek aktif) serta **Coba sebagai Klien** di konteks browser terpisah.

## Prasyarat Full Stack Lokal

Pastikan seluruh layanan berikut aktif sebelum menjalankan `test:e2e`:

- **PostgreSQL** dengan migrasi terbaru (`just stack-up && just db-migrate && just db-seed`)
- **Go API (`apps/api`)** pada `http://127.0.0.1:8080` (atau sesuai `E2E_API_URL`) dengan:
  - `DEMO_VERIFICATION_BY_EMAIL=false` agar demo email helper banner menampilkan `demoVerificationUrl` langsung di DOM
  - `STORAGE_PRIVATE_BUCKET` + kredensial dev bucket Cloudflare R2 dengan kebijakan CORS mengizinkan `GET`, `HEAD`, `PUT`, dan header `Content-Type` dari origin web (`http://localhost:3000` atau `E2E_BASE_URL`) untuk unggahan Final Delivery
- **Commission Agent Worker (`apps/agent`)** aktif dan terhubung ke PostgreSQL & model Claude (`ANTHROPIC_API_KEY`)
- **Mailpit** (`http://127.0.0.1:8025` / SMTP `127.0.0.1:1025`) bila pengiriman email lokal diaktifkan
- **Next.js Web (`apps/web`)** pada `http://localhost:3000` (atau sesuai `E2E_BASE_URL`) dengan `NEXT_PUBLIC_API_MODE=live`

## Variabel Lingkungan

| Variabel                         | Default                                      | Keterangan                                                                                       |
| -------------------------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `E2E_BASE_URL`                   | `http://localhost:3000`                      | Origin aplikasi web Next.js                                                                      |
| `E2E_API_URL`                    | `http://127.0.0.1:8080`                      | Origin Go API untuk health check & reset demo                                                    |
| `E2E_AGENT_TIMEOUT_MS`           | `120000`                                     | Batas waktu (ms) menunggu polling 2 detik Commission Agent selesai                               |
| `E2E_RESET_BEFORE_SUITE`         | `true`                                       | Memanggil `POST /api/v1/demo/reset` di `globalSetup` bila token operator tersedia                |
| `E2E_SKIP_DEMO_RESET`            | `false`                                      | Set `true` untuk melewati reset otomatis (mis. bila database baru saja di-seed)                  |
| `E2E_DEMO_OPERATOR_TOKEN`        | _(opsional, fallback `DEMO_OPERATOR_TOKEN`)_ | Token bearer untuk `POST /api/v1/demo/reset` (jangan pernah di-commit)                           |
| `E2E_FORCE_BYPASS_CLARIFICATION` | `false`                                      | Set `true` pada Flow 3 untuk menguji jalur _Lewati klarifikasi_ Desainer alih-alih balasan Klien |

## Perintah

Instal browser Chromium sekali sebelum eksekusi pertama:

```sh
pnpm --filter web exec playwright install chromium
```

Daftar test tanpa menjalankan browser:

```sh
pnpm test:e2e:list
# atau
pnpm --filter web test:e2e:list
```

Jalankan seluruh smoke suite (1 worker berurutan):

```sh
pnpm test:e2e
```

Jalankan satu journey saja atau dengan mode debug / UI:

```sh
pnpm --filter web exec playwright test e2e/04-demo-launcher.spec.ts
pnpm --filter web exec playwright test --ui
pnpm --filter web exec playwright show-report
```

Reset manual ruang kerja demo (opsional, menerima status `204` atau `202` jika pembersihan storage masih antre):

```sh
curl -i -X POST -H "Authorization: Bearer $DEMO_OPERATOR_TOKEN" http://127.0.0.1:8080/api/v1/demo/reset
```
