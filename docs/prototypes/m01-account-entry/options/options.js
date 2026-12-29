'use strict'

/**
 * M01.1 Stage 1 — Rough Structural Options Comparison (Option A vs Option B)
 *
 * - Both options represent the exact same full-page user action (artwork-first public Service ->
 *   brief request)
 * - Strictly follows M04 #74 pricing policy (no automatic commercial surcharge, no hard-coded
 *   Personal/Commercial)
 * - Shows contextual route to/from artist's Services while preserving direct Service links (catalog
 *   stays in M03 #73)
 * - Casual everyday Indonesian copy using familiar terms (brief, draft, workspace, add-on) per PR
 *   #124
 */

const BASE_PRICE = 550_000
const BASE_DAYS = 5

const SLIDES = [
  {
    alt: 'Poster konser akustik Panggung Sela ukuran A3 300 DPI bergaya cetak risograf',
    caption: 'Poster Konser A3 · Kolektif Panggung Sela, Bandung',
    src: '../assets/service-poster-konser.svg',
  },
  {
    alt: 'Detail cetak CMYK 300 DPI dengan panduan bleed 3mm dan palet warna',
    caption: 'Detail pisah warna CMYK · bleed 3mm & swatch cetak',
    src: '../assets/artwork-detail-cmyk.svg',
  },
  {
    alt: 'Contoh karya editorial sampul zine musik indie Pita Suara edisi 4',
    caption: 'Referensi gaya tipografi & warna · Zine Pita Suara',
    src: '../assets/service-zine-musik.svg',
  },
]

// Designer-configured required single-choice group (M04 #74: percentage on Base Price only, rounded half-up per unit)
const FORMAT_CHOICES = [
  {
    id: 'a3',
    bps: 0,
    extraDays: 0,
    label: 'Ukuran A3 (297 × 420 mm)',
    sub: 'Masuk harga dasar · 5 hari kerja',
  },
  {
    id: 'a2',
    bps: 2000, // 20% of Base Price = Rp110.000
    extraDays: 1,
    label: 'Ukuran A2 pameran',
    sub: '+20% dari harga dasar (+Rp110.000) · +1 hari kerja',
  },
]

// Designer-configured optional multi-choice add-ons (M04 #74: fixed unit amounts, quantity bounds, extra days only when enabled)
const OPTIONAL_ADDONS = [
  {
    id: 'cmyk',
    extraDays: 1,
    label: 'File siap cetak CMYK + bleed 3mm',
    maxQty: 1,
    unitPrice: 100_000,
  },
  {
    id: 'story',
    extraDays: 0, // disabled extra turnaround -> 0 days
    label: 'Adaptasi rasio cerita 9:16',
    maxQty: 3,
    unitPrice: 75_000,
  },
]

const ARTIST_SERVICES = [
  {
    id: 'poster-konser-a3',
    basePrice: 550_000,
    current: true,
    days: 5,
    status: 'Buka slot',
    thumb: '../assets/service-poster-konser.svg',
    title: 'Poster Konser A3 · 300 DPI',
  },
  {
    id: 'sampul-zine-indie',
    basePrice: 420_000,
    current: false,
    days: 4,
    status: 'Buka slot',
    thumb: '../assets/service-zine-musik.svg',
    title: 'Sampul Zine Musik Indie · PDF cetak',
  },
  {
    id: 'paket-stiker-12',
    basePrice: 340_000,
    current: false,
    days: 3,
    status: 'Slot penuh sementara',
    thumb: '../assets/artwork-detail-cmyk.svg',
    title: 'Paket Stiker Ekspresi 12 Pose',
  },
]

const rupiahFmt = new Intl.NumberFormat('id-ID')
function formatRp(amount) {
  return `Rp${rupiahFmt.format(amount)}`
}

function escapeHtml(val) {
  return String(val ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

// Compute percentage against Base Price only (integer basis points, exact half up per unit)
function computeBpsAmount(basePrice, bps) {
  if (!bps) return 0
  return Math.floor((basePrice * bps + 5000) / 10_000)
}

function getInitialOption() {
  const params = new URLSearchParams(window.location.search)
  return params.get('option') === 'b' ? 'b' : 'a'
}

const state = {
  addOnQty: { cmyk: 0, story: 0 },
  formatChoice: 'a3',
  loginRequiredNotice: false,
  option: getInitialOption(), // 'a' | 'b'
  route: 'detail', // 'detail' | 'services'
  slideIndex: 0,
  attachments: [
    { id: 'f1', name: 'moodboard-panggung.pdf', size: '2,4 MB', status: 'valid' },
    { id: 'f2', name: 'sketsa-panggung.png', size: '1,8 MB', status: 'expired' },
  ],
  draftDescription:
    'Poster konser akustik ukuran A3 300 DPI untuk acara Kolektif Panggung Sela di Bandung. Warna hangat dengan daftar empat penampil.',
}

function computeEstimate() {
  const formatObj = FORMAT_CHOICES.find(c => c.id === state.formatChoice) || FORMAT_CHOICES[0]
  const formatFee = computeBpsAmount(BASE_PRICE, formatObj.bps)
  let addOnFee = 0
  let extraDays = formatObj.extraDays

  for (const item of OPTIONAL_ADDONS) {
    const qty = state.addOnQty[item.id] || 0
    if (qty > 0) {
      addOnFee += item.unitPrice * qty
      extraDays += item.extraDays * qty
    }
  }

  return {
    days: BASE_DAYS + extraDays,
    total: BASE_PRICE + formatFee + addOnFee,
  }
}

function announce(msg) {
  const el = document.getElementById('live-status')
  if (!el) return
  el.textContent = ''
  window.setTimeout(() => {
    el.textContent = msg
  }, 20)
}

function renderHeader() {
  const header = document.getElementById('site-header')
  const routeControl =
    state.route === 'detail'
      ? '<button type="button" class="route-btn" data-route="services"><span class="route-label-full">← Semua service Nadia Pratama</span><span class="route-label-short">← Semua service</span></button>'
      : '<button type="button" class="route-btn" data-route="detail"><span class="route-label-full">← Kembali ke Poster Konser A3</span><span class="route-label-short">← Kembali ke service</span></button>'

  header.innerHTML = `
    <div class="topbar-inner">
      <div class="topbar-left">
        <a href="#detail" class="brand-link" data-route="detail" aria-label="Beresin">
          <img src="../assets/beresin-mark.svg" alt="" width="24" height="22" />
          <span>beresin</span>
        </a>
        <span class="topbar-sep" aria-hidden="true"></span>
        ${routeControl}
      </div>
      <button type="button" class="btn btn-outline btn-sm" id="header-login-btn">Login</button>
    </div>`
}

function renderChoicesBlock() {
  const formatRows = FORMAT_CHOICES.map(
    choice => `
      <div class="choice-row">
        <label>
          <input type="radio" name="formatChoice" value="${choice.id}" ${state.formatChoice === choice.id ? 'checked' : ''} />
          <span>
            <span class="choice-title">${escapeHtml(choice.label)}</span>
            <span class="choice-sub">${escapeHtml(choice.sub)}</span>
          </span>
        </label>
      </div>`,
  ).join('')

  const addOnRows = OPTIONAL_ADDONS.map(item => {
    const qty = state.addOnQty[item.id] || 0
    const daysText = item.extraDays > 0 ? ` · +${item.extraDays} hari kerja` : ''
    const qtyControl =
      item.maxQty > 1 && qty > 0
        ? `
          <div class="qty-stepper" aria-label="Jumlah ${escapeHtml(item.label)}">
            <button type="button" class="qty-btn" data-qty-dec="${item.id}" aria-label="Kurangi jumlah">−</button>
            <span class="qty-val tabular-nums">${qty}</span>
            <button type="button" class="qty-btn" data-qty-inc="${item.id}" ${qty >= item.maxQty ? 'disabled' : ''} aria-label="Tambah jumlah">+</button>
          </div>`
        : ''

    return `
      <div class="choice-row">
        <label>
          <input type="checkbox" data-addon-toggle="${item.id}" ${qty > 0 ? 'checked' : ''} />
          <span>
            <span class="choice-title">${escapeHtml(item.label)}</span>
            <span class="choice-sub tabular-nums">+${formatRp(item.unitPrice)}${item.maxQty > 1 ? ` / versi (maks. ${item.maxQty})` : ''}${daysText}</span>
          </span>
        </label>
        ${qtyControl}
      </div>`
  }).join('')

  return `
    <fieldset class="choice-group">
      <legend class="choice-legend">Ukuran &amp; format cetak (wajib pilih 1)</legend>
      <div class="choice-list">${formatRows}</div>
    </fieldset>
    <fieldset class="choice-group">
      <legend class="choice-legend">Add-on opsional</legend>
      <div class="choice-list">${addOnRows}</div>
    </fieldset>`
}

function renderTermsStrip() {
  return `
    <section class="terms-strip" aria-label="Ketentuan service">
      <div>
        <h2>Revisi</h2>
        <p class="text-sm muted">Termasuk 2 kali revisi minor setelah sketsa awal disetujui.</p>
      </div>
      <div>
        <h2>File &amp; hak pakai</h2>
        <p class="text-sm muted">Detail hak pakai dan kebutuhan khusus dibahas saat Nadia kirim Quote final.</p>
      </div>
      <div>
        <h2>Bukan booking langsung</h2>
        <p class="text-sm muted">Kirim brief belum mengunci jadwal. Proyek jalan setelah kamu setujui Proposal Nadia.</p>
      </div>
    </section>`
}

function renderBriefComposer(estimate) {
  const rows = state.attachments
    .map(file => {
      const expired = file.status === 'expired'
      return `
        <li class="attachment-row" data-status="${file.status}">
          <div>
            <strong class="text-sm">${escapeHtml(file.name)}</strong>
            <div class="text-xs muted">${escapeHtml(file.size)} · ${expired ? '<span class="chip chip-danger">Kedaluwarsa</span>' : '<span class="chip chip-open">Siap</span>'}</div>
          </div>
          ${expired ? `<button type="button" class="btn btn-outline btn-sm" data-reupload="${file.id}">Unggah ulang</button>` : ''}
        </li>`
    })
    .join('')

  const authNotice = state.loginRequiredNotice
    ? `
      <div class="inline-banner" role="status">
        <span><strong>Login dulu untuk kirim brief.</strong> Draft jawaban dan file valid tetap tersimpan, tidak dikirim otomatis setelah login.</span>
        <button type="button" class="btn btn-outline btn-sm" id="dismiss-auth-notice">Tutup</button>
      </div>`
    : ''

  return `
    <section id="brief-composer" class="brief-section stack-sm" aria-labelledby="brief-heading">
      <div>
        <h2 id="brief-heading" style="font-size: 1.35rem;">Tulis brief</h2>
        <p class="text-sm muted">Isi draft dulu tanpa login. Login dulu untuk kirim brief.</p>
      </div>

      ${authNotice}

      <form id="rough-brief-form" class="brief-panel" novalidate>
        <div class="field">
          <label class="field-label" for="draft-desc">Ceritakan kebutuhan karyamu</label>
          <textarea id="draft-desc" class="textarea">${escapeHtml(state.draftDescription)}</textarea>
        </div>

        <div class="field">
          <span class="field-label">Lampiran referensi</span>
          <ul class="attachment-list">${rows}</ul>
        </div>

        <div class="byline-row" style="padding-top: 8px; border-top: 1px solid var(--border-hairline);">
          <div class="stack-xs">
            <span class="text-sm tabular-nums">Estimasi sementara <strong>${formatRp(estimate.total)}</strong> · ${estimate.days} hari kerja</span>
            <span class="text-xs muted">Estimasi sementara, bukan Quote final. Brief baru terkirim setelah kamu klik kirim.</span>
          </div>
          <button type="submit" class="btn btn-primary btn-lg brief-submit-btn" id="submit-brief-btn">Kirim brief</button>
        </div>
      </form>
    </section>`
}

function renderOptionA() {
  const estimate = computeEstimate()
  const slide = SLIDES[state.slideIndex]
  const thumbs = SLIDES.map(
    (s, idx) => `
      <button type="button" class="thumb-btn" data-slide="${idx}" aria-current="${String(idx === state.slideIndex)}" aria-label="Lihat karya ${idx + 1}: ${escapeHtml(s.caption)}">
        <img src="${s.src}" alt="" width="640" height="480" />
      </button>`,
  ).join('')

  return `
    <div class="wrap-wide stack-lg">
      <div class="opt-a-top">
        <section aria-label="Galeri karya service">
          <div class="carousel-stage">
            <img src="${slide.src}" alt="${escapeHtml(slide.alt)}" width="640" height="480" />
          </div>
          <div class="carousel-controls">
            <span class="carousel-caption">${escapeHtml(slide.caption)}</span>
            <div class="carousel-nav-btns">
              <span class="text-xs muted tabular-nums">${state.slideIndex + 1} / ${SLIDES.length}</span>
              <button type="button" class="icon-btn" id="carousel-prev" aria-label="Karya sebelumnya">←</button>
              <button type="button" class="icon-btn" id="carousel-next" aria-label="Karya berikutnya">→</button>
            </div>
          </div>
          <div class="carousel-thumbs" role="group" aria-label="Pilih frame karya">
            ${thumbs}
          </div>
        </section>

        <aside class="opt-a-panel" aria-labelledby="view-heading">
          <div class="byline-row">
            <span class="artist-chip">
              <span class="artist-avatar" aria-hidden="true">NP</span>
              <span><strong>Nadia Pratama</strong> · Studio Garis Teduh</span>
            </span>
            <span class="chip chip-open"><span class="status-dot" aria-hidden="true"></span>Buka slot</span>
          </div>

          <div class="stack-xs">
            <h1 id="view-heading" tabindex="-1" style="font-size: 1.75rem; line-height: 1.12;">Poster Konser A3 · 300 DPI</h1>
            <p class="text-sm muted">Poster konser, gigs, atau acara komunitas siap cetak A3 dengan tipografi judul kustom.</p>
          </div>

          <div class="price-block">
            <div class="text-xs muted">Estimasi sementara</div>
            <div class="price-figure tabular-nums" id="live-estimate-total">${formatRp(estimate.total)}</div>
            <div class="text-xs muted tabular-nums">Estimasi ${estimate.days} hari kerja · bukan Quote final</div>
          </div>

          ${renderChoicesBlock()}

          <div class="stack-xs">
            <a href="#brief-composer" class="btn btn-primary btn-lg btn-block" id="jump-brief-cta">Tulis brief</a>
            <p class="estimate-note" style="text-align: center;">Login dulu untuk kirim brief.</p>
          </div>
        </aside>
      </div>

      ${renderTermsStrip()}
      ${renderBriefComposer(estimate)}
    </div>`
}

function renderOptionB() {
  const estimate = computeEstimate()
  const [hero, detail1, detail2] = SLIDES

  return `
    <div class="wrap-editorial stack-lg">
      <section class="stack-md" aria-labelledby="view-heading">
        <div class="byline-row">
          <span class="artist-chip">
            <span class="artist-avatar" aria-hidden="true">NP</span>
            <span><strong>Nadia Pratama</strong> · Studio Garis Teduh</span>
          </span>
          <span class="chip chip-open"><span class="status-dot" aria-hidden="true"></span>Buka slot</span>
        </div>

        <div class="stack-xs">
          <h1 id="view-heading" tabindex="-1" style="font-size: clamp(2rem, 3.6vw, 2.7rem); line-height: 1.08;">Poster Konser A3 · 300 DPI</h1>
          <p class="muted" style="max-width: 58ch;">Ilustrasi poster konser, pertunjukan musik, atau acara komunitas siap cetak ukuran A3 dengan tipografi judul kustom.</p>
        </div>

        <figure style="margin: 0;" class="stack-xs">
          <div class="opt-b-hero-art">
            <img src="${hero.src}" alt="${escapeHtml(hero.alt)}" width="640" height="480" />
          </div>
          <figcaption class="text-xs muted">${escapeHtml(hero.caption)}</figcaption>
        </figure>

        <div class="opt-b-subgallery">
          <figure>
            <img src="${detail1.src}" alt="${escapeHtml(detail1.alt)}" width="640" height="480" />
            <figcaption class="text-xs muted">${escapeHtml(detail1.caption)}</figcaption>
          </figure>
          <figure>
            <img src="${detail2.src}" alt="${escapeHtml(detail2.alt)}" width="640" height="480" />
            <figcaption class="text-xs muted">${escapeHtml(detail2.caption)}</figcaption>
          </figure>
        </div>
      </section>

      <section class="opt-b-details-grid" aria-label="Detail service dan estimasi pilihan">
        <div class="stack-md">
          <div class="stack-xs">
            <h2 style="font-size: 1.25rem;">Yang kamu dapat &amp; ketentuan</h2>
            <p class="text-sm muted">File akhir PDF cetak dan PNG 300 DPI. Termasuk 2 kali revisi minor setelah sketsa awal disetujui.</p>
          </div>
          <div class="stack-sm" style="padding-top: 12px; border-top: 1px solid var(--border-hairline);">
            <div>
              <strong class="text-sm">Hak pakai &amp; Quote final</strong>
              <p class="text-sm muted">Estimasi ini hanya hitungan awal dari pilihanmu. Harga, jadwal, dan hak pakai final ada di Proposal dari Nadia.</p>
            </div>
            <div>
              <strong class="text-sm">Bukan booking langsung</strong>
              <p class="text-sm muted">Mengirim brief tidak langsung mengunci slot jadwal sebelum kamu menyetujui Proposal.</p>
            </div>
          </div>
        </div>

        <div class="opt-a-panel">
          <div>
            <div class="text-xs muted">Estimasi sementara (bukan Quote final)</div>
            <div class="price-figure tabular-nums" id="live-estimate-total">${formatRp(estimate.total)}</div>
            <div class="text-xs muted tabular-nums">Estimasi pengerjaan ${estimate.days} hari kerja</div>
          </div>
          ${renderChoicesBlock()}
          <a href="#brief-composer" class="btn btn-primary btn-block">Lanjut tulis brief ↓</a>
        </div>
      </section>

      ${renderBriefComposer(estimate)}
    </div>`
}

function renderArtistServicesList() {
  const rows = ARTIST_SERVICES.map(
    svc => `
      <div class="service-item-row">
        <div class="service-item-left">
          <img class="service-item-thumb" src="${svc.thumb}" alt="" width="72" height="54" />
          <div class="stack-xs" style="gap: 2px;">
            <strong class="text-sm">${escapeHtml(svc.title)}</strong>
            <span class="text-xs muted tabular-nums">Mulai ${formatRp(svc.basePrice)} · ${svc.days} hari kerja</span>
          </div>
        </div>
        <div class="service-item-right">
          <span class="chip ${svc.status === 'Buka slot' ? 'chip-open' : 'chip-neutral'}">${escapeHtml(svc.status)}</span>
          ${
            svc.current
              ? '<button type="button" class="btn btn-primary btn-sm" data-route="detail">Buka detail</button>'
              : '<span class="text-xs muted">Contoh daftar (katalog penuh di M03)</span>'
          }
        </div>
      </div>`,
  ).join('')

  return `
    <div class="wrap-editorial stack-md">
      <div class="stack-xs">
        <span class="artist-chip">
          <span class="artist-avatar" aria-hidden="true">NP</span>
          <span>Studio Garis Teduh</span>
        </span>
        <h1 id="view-heading" tabindex="-1" style="font-size: 1.85rem;">Services Nadia Pratama</h1>
        <p class="text-sm muted">Rute kontekstual ringan untuk melihat daftar service milik Nadia. Link langsung ke detail service tetap bisa dibuka tanpa lewat halaman ini.</p>
      </div>
      <section class="services-list" aria-label="Daftar service Nadia Pratama">${rows}</section>
    </div>`
}

function render() {
  document
    .getElementById('switch-opt-a')
    ?.setAttribute('aria-pressed', String(state.option === 'a'))
  document
    .getElementById('switch-opt-b')
    ?.setAttribute('aria-pressed', String(state.option === 'b'))
  renderHeader()
  const main = document.getElementById('main-content')
  if (!main) return

  if (state.route === 'services') {
    main.innerHTML = renderArtistServicesList()
    document.title = 'Services Nadia Pratama | Beresin'
  } else {
    main.innerHTML = state.option === 'a' ? renderOptionA() : renderOptionB()
    document.title = `Poster Konser A3 (${state.option === 'a' ? 'Opsi A' : 'Opsi B'}) | Beresin`
  }
}

function updateSlide(delta) {
  state.slideIndex = (state.slideIndex + delta + SLIDES.length) % SLIDES.length
  render()
  announce(`Menampilkan karya ${state.slideIndex + 1} dari ${SLIDES.length}.`)
}

function handleQtyAndAttachmentClick(btn) {
  if (btn.hasAttribute('data-qty-inc')) {
    const id = btn.getAttribute('data-qty-inc')
    const spec = OPTIONAL_ADDONS.find(a => a.id === id)
    if (spec && (state.addOnQty[id] || 0) < spec.maxQty) {
      state.addOnQty[id] = (state.addOnQty[id] || 0) + 1
      render()
    }
    return true
  }
  if (btn.hasAttribute('data-qty-dec')) {
    const id = btn.getAttribute('data-qty-dec')
    state.addOnQty[id] = Math.max(0, (state.addOnQty[id] || 0) - 1)
    render()
    return true
  }
  if (btn.hasAttribute('data-reupload')) {
    const id = btn.getAttribute('data-reupload')
    const file = state.attachments.find(a => a.id === id)
    if (file) {
      file.status = 'valid'
      render()
      announce(`Lampiran ${file.name} berhasil diunggah ulang.`)
    }
    return true
  }
  return false
}

document.addEventListener('click', event => {
  const btn = event.target.closest('button, a')
  if (!btn || handleQtyAndAttachmentClick(btn)) return

  if (btn.hasAttribute('data-option')) {
    state.option = btn.getAttribute('data-option')
    state.route = 'detail'
    state.loginRequiredNotice = false
    render()
    return
  }
  if (btn.hasAttribute('data-route')) {
    event.preventDefault()
    state.route = btn.getAttribute('data-route')
    render()
    document.getElementById('view-heading')?.focus()
    window.scrollTo({ behavior: 'auto', top: 0 })
    return
  }
  if (btn.id === 'carousel-prev') {
    updateSlide(-1)
    return
  }
  if (btn.id === 'carousel-next') {
    updateSlide(1)
    return
  }
  if (btn.hasAttribute('data-slide')) {
    state.slideIndex = Number(btn.getAttribute('data-slide'))
    render()
    return
  }
  if (btn.id === 'header-login-btn') {
    state.loginRequiredNotice = true
    state.route = 'detail'
    render()
    document.getElementById('brief-composer')?.scrollIntoView({ behavior: 'smooth' })
    return
  }
  if (btn.id === 'dismiss-auth-notice') {
    state.loginRequiredNotice = false
    render()
  }
})

document.addEventListener('change', event => {
  const el = event.target
  if (el.name === 'formatChoice') {
    state.formatChoice = el.value
    render()
    return
  }
  if (el.hasAttribute('data-addon-toggle')) {
    const id = el.getAttribute('data-addon-toggle')
    state.addOnQty[id] = el.checked ? 1 : 0
    render()
  }
})

document.addEventListener('submit', event => {
  if (event.target.id !== 'rough-brief-form') return
  event.preventDefault()
  const desc = document.getElementById('draft-desc')
  if (desc) state.draftDescription = desc.value
  state.loginRequiredNotice = true
  render()
  announce('Login dulu untuk kirim brief. Draft jawaban dan file valid tetap tersimpan.')
})

document.addEventListener('keydown', event => {
  if (state.option !== 'a' || state.route !== 'detail') return
  if (event.target.closest('input, textarea')) return
  if (event.key === 'ArrowRight') updateSlide(1)
  else if (event.key === 'ArrowLeft') updateSlide(-1)
})

render()
