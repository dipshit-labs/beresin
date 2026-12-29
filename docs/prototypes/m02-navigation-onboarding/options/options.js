'use strict'

/**
 * Stage 1 Rough Structural Comparison Prototype (Nav A vs Nav B, Setup A vs Setup B). Reuses local
 * OFL fonts & SVGs from ../assets/ without touching the main prototype files.
 */

function initOptionsComparison() {
  const DAYS = [
    { key: 'mon', label: 'Sen' },
    { key: 'tue', label: 'Sel' },
    { key: 'wed', label: 'Rab' },
    { key: 'thu', label: 'Kam' },
    { key: 'fri', label: 'Jum' },
    { key: 'sat', label: 'Sab' },
    { key: 'sun', label: 'Min' },
  ]

  const ICONS = {
    alert: '<circle cx="12" cy="12" r="9" /><path d="M12 8v4" /><path d="M12 16h.01" />',
    chevronDown: '<path d="m6 9 6 6 6-6" />',
    chevronRight: '<path d="m9 18 6-6-6-6" />',
    menu: '<path d="M4 7h16" /><path d="M4 12h16" /><path d="M4 17h16" />',
    sparkles: '<path d="m12 3-1.8 5.2L5 10l5.2 1.8L12 17l1.8-5.2L19 10l-5.2-1.8Z" />',
    briefcase:
      '<rect x="3" y="7" width="18" height="13" rx="2" /><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />',
    fileClock:
      '<path d="M14 2H7a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7Z" /><path d="M14 2v5h5" />',
    inbox:
      '<polyline points="22 12 16 12 14 15 10 15 8 12 2 12" /><path d="M5.4 5.1 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.4-6.9A2 2 0 0 0 16.8 4H7.2a2 2 0 0 0-1.8 1.1Z" />',
    layers:
      '<polygon points="12 2 2 7 12 12 22 7 12 2" /><polyline points="2 12 12 17 22 12" /><polyline points="2 17 12 22 22 17" />',
    panelLeft:
      '<rect x="3" y="3" width="18" height="18" rx="2" /><line x1="9" y1="3" x2="9" y2="21" />',
    question:
      '<circle cx="12" cy="12" r="9" /><path d="M9.6 9.5a2.4 2.4 0 0 1 4.6.8c0 1.6-2.2 2-2.2 3.2" /><path d="M12 16.8h.01" />',
    settings:
      '<circle cx="12" cy="12" r="3" /><path d="M12 2v3" /><path d="M12 19v3" /><path d="M2 12h3" /><path d="M19 12h3" />',
  }

  const INBOX_ITEMS = [
    {
      action: 'Cek brief & bikin draft',
      bucket: 'actionable',
      client: 'Larasati Putri',
      icon: 'alert',
      note: 'Lampiran referensi tidak terbaca otomatis. Brief dan 2 file klien tetap aman tersimpan.',
      status: 'Analisis gagal',
      time: '29 Des, 09:40 WIB',
      title: 'Poster Konser A3 · 300 DPI',
      tone: 'danger',
    },
    {
      action: 'Buka draft',
      bucket: 'actionable',
      client: 'Hendro Kusuma',
      icon: 'sparkles',
      note: 'Draft rekomendasi Rp1.850.000 untuk 2–6 Jan sudah siap kamu cek sebelum kirim Proposal.',
      status: 'Draft siap dicek',
      time: '28 Des, 16:20 WIB',
      title: 'Kemasan Cokelat Artisan · Dieline Cetak',
      tone: 'success',
    },
    {
      action: 'Lihat pertanyaan',
      bucket: 'waiting',
      client: 'Mita Anggraini',
      icon: 'question',
      note: '2 pertanyaan soal ukuran label sudah terkirim 28 Des. Menunggu balasan klien.',
      status: 'Menunggu klarifikasi',
      time: '28 Des, 11:05 WIB',
      title: 'Panduan Warna Label Sabun · PDF',
      tone: 'warning',
    },
    {
      action: 'Pantau Proposal',
      bucket: 'waiting',
      client: 'Bagus Pratama',
      icon: 'fileClock',
      note: 'Proposal v1 (Rp1.400.000) aktif bersama slot 5–9 Jan sampai 30 Des, 15:00 WIB.',
      status: 'Menunggu jawaban Proposal',
      time: '27 Des, 14:15 WIB',
      title: 'Sampul Buku Esai · Cetak Offset',
      tone: 'info',
    },
  ]

  const CLIENT_COMMISSIONS = [
    {
      designer: 'Nala Prameswari · Studio Nala',
      meta: '2 pertanyaan klarifikasi · Diperbarui 29 Des, 10:15 WIB',
      status: 'Menunggu balasanmu',
      title: 'Ilustrasi Chibi 3 Pose · PNG 2048px',
      tone: 'warning',
    },
    {
      designer: 'Tika Suryani · Loka Cetak',
      meta: 'Rp1.250.000 · Berlaku sampai 1 Jan, 14:00 WIB',
      status: 'Proposal aktif',
      title: 'Sampul Zine Musik Indie · PDF cetak',
      tone: 'info',
    },
  ]

  const NAV_ITEMS = [
    { id: 'inbox', badge: 2, icon: 'inbox', label: 'Inbox' },
    { id: 'projects', badge: 0, icon: 'briefcase', label: 'Project' },
    { id: 'services', badge: 0, icon: 'layers', label: 'Layanan' },
    { id: 'settings', badge: 0, icon: 'settings', label: 'Pengaturan' },
  ]

  const IDR = new Intl.NumberFormat('id-ID')
  const params = new URLSearchParams(window.location.search)
  const validViews = new Set(['nav-a', 'nav-b', 'setup-a', 'setup-b'])
  const initialView = validViews.has(params.get('view')) ? params.get('view') : 'nav-a'
  const initialStep = Math.min(5, Math.max(1, Number.parseInt(params.get('step') || '3', 10) || 3))

  const state = {
    addonEnabled: true,
    addonExtraDays: 1,
    addonLabel: 'File sumber siap cetak (.ai / PDF)',
    addonPrice: 150000,
    basePrice: 950000,
    capacityLimit: 2,
    capacityWarningsOn: true,
    context: 'designer',
    endTime: '17:00',
    inboxTab: 'actionable',
    navSection: 'inbox',
    pausedNotice: false,
    serviceTitle: 'Kemasan Keramik Lokal · Dieline Cetak',
    setupBStep: initialStep,
    sidebarCollapsed: params.get('collapsed') === '1',
    startTime: '09:00',
    studioName: 'Studio Raka',
    turnaroundDays: 5,
    view: initialView,
    workingDays: new Set(['mon', 'tue', 'wed', 'thu', 'fri']),
  }

  const root = document.getElementById('option-root')
  const liveStatus = document.getElementById('live-status')
  const toastArea = document.getElementById('toast-area')
  const drawerBackdrop = document.getElementById('drawer-backdrop')
  const mobileDrawer = document.getElementById('mobile-drawer')
  const mobileDrawerBody = document.getElementById('mobile-drawer-body')
  let drawerTrigger = null

  function esc(str) {
    return String(str)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;')
  }

  function rp(amount) {
    return `Rp${IDR.format(Number(amount) || 0)}`
  }

  function svg(name, size = 16) {
    return `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" width="${size}" height="${size}">${ICONS[name] || ''}</svg>`
  }

  function announce(msg) {
    liveStatus.textContent = ''
    window.setTimeout(() => {
      liveStatus.textContent = msg
    }, 30)
  }

  function showToast(msg) {
    toastArea.innerHTML = `<div class="toast-msg">${esc(msg)}</div>`
    announce(msg)
    window.setTimeout(() => {
      toastArea.innerHTML = ''
    }, 3600)
  }

  function formatWorkingDaysSummary() {
    const picked = DAYS.filter(d => state.workingDays.has(d.key)).map(d => d.label)
    if (picked.length === 0) {
      return 'Belum pilih hari kerja'
    }
    const dayStr =
      picked.length === 5 && picked[0] === 'Sen' && picked[4] === 'Jum'
        ? 'Sen–Jum'
        : picked.join(', ')
    return `${dayStr}, ${state.startTime}–${state.endTime} WIB`
  }

  function getThresholdDemoCopy() {
    if (!state.capacityWarningsOn) {
      return {
        text: 'Peringatan dimatikan. Kamu tidak akan melihat pengingat saat slot penuh, dan bisa menyalakannya lagi kapan saja di Pengaturan.',
        tone: 'off',
      }
    }
    const total = 3
    if (total > state.capacityLimit) {
      return {
        text: `Besok ada 2 project dan 1 slot yang sudah dipesan. Totalnya 3, jadi Beresin kasih peringatan. Kamu tetap bisa lanjut.`,
        tone: 'warn',
      }
    }
    return {
      text: `Besok ada 2 project dan 1 slot yang sudah dipesan. Totalnya 3, masih dalam batasmu (${state.capacityLimit}), jadi belum muncul peringatan.`,
      tone: 'calm',
    }
  }

  function renderInboxContent() {
    const actionable = INBOX_ITEMS.filter(i => i.bucket === 'actionable')
    const waiting = INBOX_ITEMS.filter(i => i.bucket === 'waiting')
    const rows =
      state.inboxTab === 'actionable'
        ? actionable
        : state.inboxTab === 'waiting'
          ? waiting
          : INBOX_ITEMS
    const headLabel =
      state.inboxTab === 'actionable'
        ? 'Butuh responmu dulu'
        : state.inboxTab === 'waiting'
          ? 'Menunggu balasan klien · Klarifikasi & Proposal dipisah'
          : 'Semua permintaan aktif'

    return `
      <div class="work-content-inner stack-md">
        <div class="row-between">
          <div class="stack-xs">
            <h1 id="view-heading" tabindex="-1">Inbox</h1>
            <p class="muted text-sm">Cek permintaan yang butuh responmu dulu. Yang menunggu klien dipisah di tab sebelah.</p>
          </div>
          <span class="chip mobile-only">Brief baru: Dijeda</span>
        </div>

        <div>
          <div class="tablist" role="tablist" aria-label="Filter Inbox">
            <button type="button" class="tab-btn" role="tab" aria-selected="${state.inboxTab === 'actionable'}" data-inbox-tab="actionable">
              <span>Perlu Tindakan</span>
              <span class="tab-count">${actionable.length}</span>
            </button>
            <button type="button" class="tab-btn" role="tab" aria-selected="${state.inboxTab === 'waiting'}" data-inbox-tab="waiting">
              <span>Menunggu Klien</span>
              <span class="tab-count">${waiting.length}</span>
            </button>
            <button type="button" class="tab-btn" role="tab" aria-selected="${state.inboxTab === 'all'}" data-inbox-tab="all">
              <span>Semua</span>
              <span class="tab-count">${INBOX_ITEMS.length}</span>
            </button>
          </div>

          <section class="hairline-box" aria-label="Daftar permintaan">
            <div class="hairline-head">
              <span>${headLabel}</span>
              <span class="tabular-nums">${rows.length} permintaan</span>
            </div>
            ${rows
              .map(
                item => `
              <article class="list-row">
                <div class="list-row-main">
                  <div class="list-row-head">
                    <h2 class="list-row-title">${esc(item.title)}</h2>
                    <span class="chip" data-tone="${item.tone}">
                      ${svg(item.icon, 13)}
                      <span>${esc(item.status)}</span>
                    </span>
                  </div>
                  <div class="text-xs muted tabular-nums">${esc(item.client)} · ${esc(item.time)}</div>
                  <p class="text-sm muted">${esc(item.note)}</p>
                </div>
                <button type="button" class="btn ${item.bucket === 'actionable' ? 'btn-primary' : 'btn-outline'} btn-sm" data-demo-action="${esc(item.action)}">
                  <span>${esc(item.action)}</span>
                  ${svg('chevronRight', 14)}
                </button>
              </article>
            `,
              )
              .join('')}
          </section>
        </div>
      </div>
    `
  }

  function renderSecondaryWorkspaceSection() {
    const meta = NAV_ITEMS.find(n => n.id === state.navSection) || NAV_ITEMS[0]
    return `
      <div class="work-content-inner stack-md">
        <div class="stack-xs">
          <h1 id="view-heading" tabindex="-1">${esc(meta.label)}</h1>
          <p class="muted text-sm">Area kerja ${esc(meta.label)} untuk Aksara Rupa. Fokus perbandingan tahap ini ada di struktur navigasi dan Inbox.</p>
        </div>
        <div class="surface-panel stack-sm">
          <p class="text-sm muted">Kembali ke Inbox untuk membandingkan tampilan daftar permintaan pada kedua opsi sidebar.</p>
          <div>
            <button type="button" class="btn btn-primary btn-sm" data-nav-section="inbox">Buka Inbox</button>
          </div>
        </div>
      </div>
    `
  }

  function renderSimpleClientDashboard() {
    return `
      <header class="client-simple-header">
        <div class="client-simple-inner">
          <div class="row-wrap">
            <span class="brand">
              <img src="../assets/beresin-mark.svg" alt="" width="22" height="20" />
              <span>beresin</span>
            </span>
            <span class="muted text-xs">Dashboard Klien</span>
          </div>
          <button type="button" class="btn btn-outline btn-sm" data-switch-role="designer">
            <span class="monogram" aria-hidden="true">AR</span>
            <span>Buka Aksara Rupa</span>
          </button>
        </div>
      </header>
      <main id="main-stage" class="client-content stack-md" tabindex="-1">
        <div class="stack-xs">
          <h1 id="view-heading" tabindex="-1">Dashboard Klien</h1>
          <p class="muted text-sm">Semua komisi milikmu lintas desainer tampil sederhana di sini, tanpa sidebar kompleks.</p>
        </div>
        <section class="hairline-box" aria-label="Komisi milikmu">
          <div class="hairline-head">
            <span>Komisi aktif</span>
            <span class="tabular-nums">${CLIENT_COMMISSIONS.length} aktif</span>
          </div>
          ${CLIENT_COMMISSIONS.map(
            item => `
            <article class="list-row">
              <div class="list-row-main">
                <div class="row-wrap">
                  <h2 class="list-row-title">${esc(item.title)}</h2>
                  <span class="chip" data-tone="${item.tone}">${esc(item.status)}</span>
                </div>
                <div class="text-xs muted">${esc(item.designer)}</div>
                <div class="text-xs muted tabular-nums">${esc(item.meta)}</div>
              </div>
              <button type="button" class="btn btn-outline btn-sm" data-demo-action="Buka tautan privat">
                Buka tautan privat
              </button>
            </article>
          `,
          ).join('')}
        </section>
      </main>
    `
  }

  function renderNavItemsHtml() {
    return NAV_ITEMS.map(
      item => `
      <button
        type="button"
        class="sidebar-item"
        data-nav-section="${item.id}"
        aria-label="${esc(item.label)}"
        title="${esc(item.label)}"
        ${state.navSection === item.id ? 'aria-current="page"' : ''}
      >
        <span class="sidebar-item-left">
          ${svg(item.icon, 17)}
          <span class="sidebar-label">${esc(item.label)}</span>
        </span>
        ${item.badge > 0 ? `<span class="sidebar-badge">${item.badge}</span><span class="rail-dot" aria-hidden="true"></span>` : ''}
      </button>
    `,
    ).join('')
  }

  function renderNavOptionA() {
    if (state.context === 'client') {
      return renderSimpleClientDashboard()
    }
    const contentHtml =
      state.navSection === 'inbox' ? renderInboxContent() : renderSecondaryWorkspaceSection()
    return `
      <div class="shell-mobile-bar">
        <div class="row-wrap">
          <span class="brand">
            <img src="../assets/beresin-mark.svg" alt="" width="22" height="20" />
            <span>beresin</span>
          </span>
          <span class="chip">AR · Aksara Rupa</span>
        </div>
        <button type="button" class="icon-btn" id="open-mobile-drawer" aria-label="Buka menu navigasi">
          ${svg('menu', 18)}
        </button>
      </div>
      <div class="shell-nav-a">
        <aside class="sidebar-persistent" aria-label="Navigasi workspace">
          <div class="stack-md">
            <span class="brand">
              <img src="../assets/beresin-mark.svg" alt="" width="22" height="20" />
              <span>beresin</span>
            </span>
            <button type="button" class="sidebar-switcher" data-switch-role="client" title="Pindah ke Dashboard Klien">
              <span class="row-wrap">
                <span class="monogram" aria-hidden="true">AR</span>
                <span>Aksara Rupa</span>
              </span>
              <span class="text-xs muted">Ke Klien</span>
            </button>
            <nav class="sidebar-nav" aria-label="Menu utama desainer">
              ${renderNavItemsHtml()}
            </nav>
          </div>
          <div class="sidebar-footer">
            <div class="sidebar-status" title="Brief baru dijeda; permintaan lama tetap berjalan">
              <span class="status-dot" aria-hidden="true"></span>
              <span class="sidebar-status-text">Brief baru: Dijeda</span>
            </div>
            <div class="sidebar-account">
              <span class="monogram" data-tone="soft" aria-hidden="true">DW</span>
              <span>Damar Wijaya</span>
            </div>
          </div>
        </aside>
        <main id="main-stage" class="work-content" tabindex="-1">${contentHtml}</main>
      </div>
    `
  }

  function renderNavOptionB() {
    if (state.context === 'client') {
      return renderSimpleClientDashboard()
    }
    const activeLabel = (NAV_ITEMS.find(n => n.id === state.navSection) || NAV_ITEMS[0]).label
    const contentHtml =
      state.navSection === 'inbox' ? renderInboxContent() : renderSecondaryWorkspaceSection()
    return `
      <header class="slim-header">
        <div class="slim-header-left">
          <span class="brand">
            <img src="../assets/beresin-mark.svg" alt="" width="22" height="20" />
            <span>beresin</span>
          </span>
          <button
            type="button"
            class="icon-btn desktop-only"
            id="toggle-sidebar-collapse"
            aria-expanded="${!state.sidebarCollapsed}"
            aria-label="${state.sidebarCollapsed ? 'Buka sidebar' : 'Lipat sidebar'}"
            title="${state.sidebarCollapsed ? 'Buka sidebar' : 'Lipat sidebar'}"
          >
            ${svg('panelLeft', 18)}
          </button>
          <span class="chip mobile-only">AR · Aksara Rupa</span>
          <span class="breadcrumb-text desktop-only">Aksara Rupa / <strong>${esc(activeLabel)}</strong></span>
        </div>
        <div class="slim-header-right">
          <button type="button" class="btn btn-outline btn-sm desktop-only" data-switch-role="client">
            Pindah ke Dashboard Klien
          </button>
          <span class="monogram desktop-only" data-tone="soft" title="Damar Wijaya">DW</span>
          <button type="button" class="icon-btn mobile-only" id="open-mobile-drawer" aria-label="Buka menu navigasi">
            ${svg('menu', 18)}
          </button>
        </div>
      </header>
      <div class="shell-nav-b-body" data-collapsed="${state.sidebarCollapsed}">
        <aside class="sidebar-collapsible" aria-label="Sidebar ruang kerja">
          <nav class="sidebar-nav" aria-label="Menu utama desainer">
            ${renderNavItemsHtml()}
          </nav>
          <div class="sidebar-footer">
            <div class="sidebar-status" title="Brief baru: Dijeda (permintaan lama tetap berjalan)" aria-label="Brief baru: Dijeda">
              <span class="status-dot" aria-hidden="true"></span>
              <span class="sidebar-status-text">Brief baru: Dijeda</span>
            </div>
          </div>
        </aside>
        <main id="main-stage" class="work-content" tabindex="-1">${contentHtml}</main>
      </div>
    `
  }

  function renderDayPickerHtml() {
    return `
      <div class="day-picker" role="group" aria-label="Pilih hari kerja">
        ${DAYS.map(
          d => `
          <button type="button" class="day-pill" data-toggle-day="${d.key}" aria-pressed="${state.workingDays.has(d.key)}">
            ${d.label}
          </button>
        `,
        ).join('')}
      </div>
    `
  }

  function renderCapacityControlBlock(showLabel = true) {
    const demo = getThresholdDemoCopy()
    return `
      <div class="stack-sm">
        <div class="field">
          ${showLabel ? '<span class="field-label">Berapa project yang bisa kamu kerjakan sekaligus?</span>' : ''}
          <div class="row-wrap">
            <div class="stepper-control">
              <button type="button" class="stepper-btn" data-cap-step="-1" aria-label="Kurangi batas project" ${!state.capacityWarningsOn ? 'disabled' : ''}>−</button>
              <span class="stepper-val" id="cap-val-display">${state.capacityWarningsOn ? state.capacityLimit : '—'}</span>
              <button type="button" class="stepper-btn" data-cap-step="1" aria-label="Tambah batas project" ${!state.capacityWarningsOn ? 'disabled' : ''}>+</button>
            </div>
            <span class="text-xs muted">Bawaan: 2 project atau slot</span>
          </div>
        </div>

        <div class="demo-callout" data-tone="${demo.tone}" aria-live="polite">
          <strong>Contoh peringatan:</strong> ${esc(demo.text)}
        </div>

        <div class="switch-row">
          <span class="text-sm" id="cap-switch-label">Kasih peringatan kalau slot penuh</span>
          <button
            type="button"
            role="switch"
            class="switch-btn"
            aria-checked="${state.capacityWarningsOn}"
            aria-labelledby="cap-switch-label"
            data-toggle-cap-warn
          >
            <span class="switch-thumb" aria-hidden="true"></span>
          </button>
        </div>
      </div>
    `
  }

  function renderSetupOptionA() {
    const estimatedTotal = state.basePrice + (state.addonEnabled ? state.addonPrice : 0)
    const estimatedDays = state.turnaroundDays + (state.addonEnabled ? state.addonExtraDays : 0)

    return `
      <main id="main-stage" class="setup-a-wrap stack-md" tabindex="-1">
        <div class="row-between">
          <div class="stack-xs">
            <h1 id="view-heading" tabindex="-1">Siapkan workspace kamu</h1>
            <p class="muted text-sm">Atur jam kerja, batas project, dan draft layanan pertama. Layanan belum tayang sampai kamu publikasikan sendiri.</p>
          </div>
          <button type="button" class="btn btn-outline btn-sm" data-save-pause>Simpan &amp; lanjut nanti</button>
        </div>

        <div class="setup-a-grid">
          <section class="surface-panel stack-md" aria-label="Pengaturan workspace dan layanan pertama">
            <div class="stack-sm">
              <h2>1. Nama studio &amp; hari kerja</h2>
              <div class="field">
                <label class="field-label" for="setup-a-studio">Nama studio atau workspace</label>
                <input id="setup-a-studio" class="input" type="text" value="${esc(state.studioName)}" data-bind="studioName" />
              </div>
              <div class="field">
                <span class="field-label">Hari kerja (WIB)</span>
                ${renderDayPickerHtml()}
              </div>
              <div class="row-wrap">
                <label class="sr-only" for="setup-a-start">Jam mulai</label>
                <input id="setup-a-start" class="time-input" type="time" value="${esc(state.startTime)}" data-bind="startTime" />
                <span class="muted text-xs">sampai</span>
                <label class="sr-only" for="setup-a-end">Jam selesai</label>
                <input id="setup-a-end" class="time-input" type="time" value="${esc(state.endTime)}" data-bind="endTime" />
                <span class="muted text-xs">WIB</span>
              </div>
            </div>

            <hr class="section-sep" />

            <div class="stack-sm">
              <h2>2. Batas beban kerja</h2>
              ${renderCapacityControlBlock(true)}
            </div>

            <hr class="section-sep" />

            <div class="stack-sm">
              <h2>3. Draft layanan pertama</h2>
              <div class="field">
                <label class="field-label" for="setup-a-title">Judul layanan</label>
                <input id="setup-a-title" class="input" type="text" value="${esc(state.serviceTitle)}" data-bind="serviceTitle" />
              </div>
              <div class="field-row-2">
                <div class="field">
                  <label class="field-label" for="setup-a-price">Harga dasar</label>
                  <div class="input-prefix-wrap">
                    <span class="input-prefix">Rp</span>
                    <input id="setup-a-price" class="input tabular-nums" type="number" step="50000" min="10000" value="${state.basePrice}" data-bind-num="basePrice" />
                  </div>
                </div>
                <div class="field">
                  <label class="field-label" for="setup-a-days">Estimasi hari kerja</label>
                  <input id="setup-a-days" class="input tabular-nums" type="number" min="1" max="60" value="${state.turnaroundDays}" data-bind-num="turnaroundDays" />
                </div>
              </div>
              <label class="addon-toggle-row">
                <input type="checkbox" data-toggle-addon ${state.addonEnabled ? 'checked' : ''} />
                <span class="stack-xs">
                  <span class="text-sm"><strong>Add-on opsional buatanmu:</strong> ${esc(state.addonLabel)}</span>
                  <span class="text-xs muted tabular-nums">+${rp(state.addonPrice)} · +${state.addonExtraDays} hari kerja (bisa kamu atur bebas, bukan biaya otomatis)</span>
                </span>
              </label>
            </div>

            <div class="row-between">
              <span class="chip">Publikasi &amp; penerimaan brief: Nonaktif</span>
              <button type="button" class="btn btn-primary" data-finish-setup>Simpan draft layanan</button>
            </div>
          </section>

          <aside class="preview-panel stack-sm" aria-label="Live preview layanan pertama">
            <div class="row-between">
              <span class="text-xs muted">Live preview halaman klien</span>
              <span class="chip">Belum tayang</span>
            </div>
            <img class="preview-img" src="../assets/sample-kemasan-keramik.svg" alt="Pratinjau dieline kemasan keramik" width="640" height="480" />
            <div class="stack-xs">
              <span class="text-xs muted">${esc(state.studioName || 'Studio kamu')}</span>
              <h3 id="preview-title">${esc(state.serviceTitle || 'Judul layanan pertama')}</h3>
            </div>
            <div>
              <div class="kv-row">
                <span class="muted">Harga dasar</span>
                <strong class="tabular-nums" id="preview-base">${rp(state.basePrice)}</strong>
              </div>
              ${
                state.addonEnabled
                  ? `
                <div class="kv-row">
                  <span class="muted">Add-on: ${esc(state.addonLabel)}</span>
                  <strong class="tabular-nums">+${rp(state.addonPrice)}</strong>
                </div>
              `
                  : ''
              }
              <div class="kv-row">
                <span class="muted">Estimasi sementara</span>
                <strong class="tabular-nums" id="preview-total">${rp(estimatedTotal)}</strong>
              </div>
              <div class="kv-row">
                <span class="muted">Estimasi pengerjaan</span>
                <strong class="tabular-nums">${estimatedDays} hari kerja</strong>
              </div>
              <div class="kv-row">
                <span class="muted">Jam kerja</span>
                <strong class="tabular-nums">${esc(formatWorkingDaysSummary())}</strong>
              </div>
            </div>
            <p class="text-xs muted">Estimasi sementara ini bantu klien menakar budget. Quote final tetap kamu kirim lewat Proposal. Penerimaan brief masih nonaktif.</p>
          </aside>
        </div>
      </main>
    `
  }

  function renderSetupBQuestion() {
    if (state.setupBStep === 1) {
      return `
        <div class="stack-md">
          <div class="stack-xs">
            <h1 id="view-heading" tabindex="-1">Apa nama studio atau workspace kamu?</h1>
            <p class="muted text-sm">Nama ini bakal muncul di halaman layanan saat nanti kamu publikasikan.</p>
          </div>
          <div class="field">
            <label class="field-label" for="setup-b-studio">Nama studio</label>
            <input id="setup-b-studio" class="input" type="text" value="${esc(state.studioName)}" data-bind="studioName" />
          </div>
        </div>
      `
    }
    if (state.setupBStep === 2) {
      return `
        <div class="stack-md">
          <div class="stack-xs">
            <h1 id="view-heading" tabindex="-1">Hari dan jam berapa kamu biasa kerja?</h1>
            <p class="muted text-sm">Dipakai buat hitung perkiraan tanggal selesai di Proposal (zona WIB).</p>
          </div>
          ${renderDayPickerHtml()}
          <div class="row-wrap">
            <label class="sr-only" for="setup-b-start">Jam mulai</label>
            <input id="setup-b-start" class="time-input" type="time" value="${esc(state.startTime)}" data-bind="startTime" />
            <span class="muted text-xs">sampai</span>
            <label class="sr-only" for="setup-b-end">Jam selesai</label>
            <input id="setup-b-end" class="time-input" type="time" value="${esc(state.endTime)}" data-bind="endTime" />
            <span class="muted text-xs">WIB</span>
          </div>
        </div>
      `
    }
    if (state.setupBStep === 3) {
      return `
        <div class="stack-md">
          <div class="stack-xs">
            <h1 id="view-heading" tabindex="-1">Berapa project yang bisa kamu kerjakan sekaligus?</h1>
            <p class="muted text-sm">Kamu tetap bebas atur jadwal sendiri. Angka ini hanya menjadi pengingat saat slot sedang padat.</p>
          </div>
          ${renderCapacityControlBlock(false)}
        </div>
      `
    }
    if (state.setupBStep === 4) {
      return `
        <div class="stack-md">
          <div class="stack-xs">
            <h1 id="view-heading" tabindex="-1">Layanan pertama apa yang mau kamu siapkan dulu?</h1>
            <p class="muted text-sm">Cukup isi info dasar dulu. Layanan disimpan sebagai draft dan belum tayang.</p>
          </div>
          <div class="field">
            <label class="field-label" for="setup-b-title">Judul layanan</label>
            <input id="setup-b-title" class="input" type="text" value="${esc(state.serviceTitle)}" data-bind="serviceTitle" />
          </div>
          <div class="field-row-2">
            <div class="field">
              <label class="field-label" for="setup-b-price">Harga dasar</label>
              <div class="input-prefix-wrap">
                <span class="input-prefix">Rp</span>
                <input id="setup-b-price" class="input tabular-nums" type="number" step="50000" min="10000" value="${state.basePrice}" data-bind-num="basePrice" />
              </div>
            </div>
            <div class="field">
              <label class="field-label" for="setup-b-days">Estimasi hari kerja</label>
              <input id="setup-b-days" class="input tabular-nums" type="number" min="1" max="60" value="${state.turnaroundDays}" data-bind-num="turnaroundDays" />
            </div>
          </div>
          <label class="addon-toggle-row">
            <input type="checkbox" data-toggle-addon ${state.addonEnabled ? 'checked' : ''} />
            <span class="text-xs muted">Sertakan contoh add-on opsional buatanmu: ${esc(state.addonLabel)} (+${rp(state.addonPrice)})</span>
          </label>
        </div>
      `
    }
    return `
      <div class="stack-md">
        <div class="stack-xs">
          <h1 id="view-heading" tabindex="-1">Draft workspace kamu siap disimpan</h1>
          <p class="muted text-sm">Publikasi layanan dan penerimaan brief masih nonaktif sampai kamu nyalakan sendiri nanti.</p>
        </div>
        <div>
          <div class="kv-row">
            <span class="muted">Workspace</span>
            <strong>${esc(state.studioName)}</strong>
          </div>
          <div class="kv-row">
            <span class="muted">Jam kerja</span>
            <strong class="tabular-nums">${esc(formatWorkingDaysSummary())}</strong>
          </div>
          <div class="kv-row">
            <span class="muted">Batas project sekaligus</span>
            <strong class="tabular-nums">${state.capacityWarningsOn ? `${state.capacityLimit} project` : 'Peringatan dimatikan'}</strong>
          </div>
          <div class="kv-row">
            <span class="muted">Draft layanan</span>
            <strong>${esc(state.serviceTitle)} (${rp(state.basePrice)})</strong>
          </div>
          <div class="kv-row">
            <span class="muted">Status tayang &amp; brief</span>
            <span class="chip">Belum tayang · Brief nonaktif</span>
          </div>
        </div>
      </div>
    `
  }

  function renderSetupOptionB() {
    const pct = Math.round((state.setupBStep / 5) * 100)
    const pausedCard = state.pausedNotice
      ? `
        <div class="demo-callout" data-tone="calm">
          Progresmu sudah disimpan sampai langkah ${state.setupBStep} dari 5. Kamu bisa tutup halaman ini dan lanjut lagi nanti.
        </div>
      `
      : ''

    return `
      <main id="main-stage" class="setup-b-wrap stack-md" tabindex="-1">
        <div class="row-between">
          <span class="text-xs muted tabular-nums">Pertanyaan ${state.setupBStep} dari 5</span>
          <button type="button" class="btn btn-ghost btn-sm" data-save-pause>Simpan &amp; lanjut nanti</button>
        </div>
        <div class="progress-track" aria-hidden="true">
          <div class="progress-fill" style="width: ${pct}%"></div>
        </div>
        ${pausedCard}
        <section class="surface-panel stack-md">
          ${renderSetupBQuestion()}
          <hr class="section-sep" />
          <div class="row-between">
            <button type="button" class="btn btn-outline" data-setup-b-dir="-1" ${state.setupBStep === 1 ? 'disabled' : ''}>
              Kembali
            </button>
            ${
              state.setupBStep < 5
                ? '<button type="button" class="btn btn-primary" data-setup-b-dir="1">Lanjut</button>'
                : '<button type="button" class="btn btn-primary" data-finish-setup>Simpan draft workspace</button>'
            }
          </div>
        </section>
      </main>
    `
  }

  function renderMobileDrawerBody() {
    mobileDrawerBody.innerHTML = `
      <button type="button" class="sidebar-switcher" data-switch-role="client">
        <span class="row-wrap">
          <span class="monogram" aria-hidden="true">AR</span>
          <span>Aksara Rupa</span>
        </span>
        <span class="text-xs muted">Ke Klien</span>
      </button>
      <nav class="sidebar-nav" aria-label="Menu mobile desainer">
        ${renderNavItemsHtml()}
      </nav>
      <div class="sidebar-footer">
        <span class="chip">Brief baru: Dijeda</span>
        <div class="sidebar-account">
          <span class="monogram" data-tone="soft" aria-hidden="true">DW</span>
          <span>Damar Wijaya</span>
        </div>
      </div>
    `
  }

  function openDrawer(trigger) {
    drawerTrigger = trigger
    renderMobileDrawerBody()
    drawerBackdrop.hidden = false
    mobileDrawer.focus()
  }

  function closeDrawer() {
    if (drawerBackdrop.hidden) {
      return
    }
    drawerBackdrop.hidden = true
    if (drawerTrigger && drawerTrigger.isConnected) {
      drawerTrigger.focus()
    }
    drawerTrigger = null
  }

  function syncCompareButtons() {
    document.querySelectorAll('.compare-btn').forEach(btn => {
      btn.setAttribute('aria-pressed', String(btn.dataset.view === state.view))
    })
  }

  function render() {
    syncCompareButtons()
    const viewMap = {
      'nav-a': renderNavOptionA,
      'nav-b': renderNavOptionB,
      'setup-a': renderSetupOptionA,
      'setup-b': renderSetupOptionB,
    }
    root.innerHTML = (viewMap[state.view] || renderNavOptionA)()
  }

  function handleOptionClick(btn) {
    if (btn.dataset.view) {
      state.view = btn.dataset.view
      state.context = 'designer'
      state.pausedNotice = false
      closeDrawer()
      render()
      return true
    }
    if (btn.id === 'toggle-sidebar-collapse') {
      state.sidebarCollapsed = !state.sidebarCollapsed
      render()
      announce(state.sidebarCollapsed ? 'Sidebar dilipat ke ikon.' : 'Sidebar dibuka penuh.')
      return true
    }
    if (btn.id === 'open-mobile-drawer') {
      openDrawer(btn)
      return true
    }
    if (btn.hasAttribute('data-close-drawer')) {
      closeDrawer()
      return true
    }
    if (btn.dataset.switchRole) {
      state.context = btn.dataset.switchRole
      closeDrawer()
      render()
      announce(
        state.context === 'client'
          ? 'Pindah ke Dashboard Klien.'
          : 'Pindah ke workspace Aksara Rupa.',
      )
      return true
    }
    if (btn.dataset.navSection) {
      state.navSection = btn.dataset.navSection
      closeDrawer()
      render()
      return true
    }
    return false
  }

  function handleInteractionClick(btn) {
    if (btn.dataset.inboxTab) {
      state.inboxTab = btn.dataset.inboxTab
      render()
      return
    }
    if (btn.dataset.toggleDay) {
      const key = btn.dataset.toggleDay
      if (state.workingDays.has(key) && state.workingDays.size > 1) {
        state.workingDays.delete(key)
      } else {
        state.workingDays.add(key)
      }
      render()
      return
    }
    if (btn.dataset.capStep) {
      const delta = Number.parseInt(btn.dataset.capStep, 10)
      state.capacityLimit = Math.min(10, Math.max(1, state.capacityLimit + delta))
      render()
      return
    }
    if (btn.hasAttribute('data-toggle-cap-warn')) {
      state.capacityWarningsOn = !state.capacityWarningsOn
      render()
      return
    }
    if (btn.dataset.setupBDir) {
      const dir = Number.parseInt(btn.dataset.setupBDir, 10)
      state.setupBStep = Math.min(5, Math.max(1, state.setupBStep + dir))
      state.pausedNotice = false
      render()
      return
    }
    if (btn.hasAttribute('data-save-pause')) {
      state.pausedNotice = true
      render()
      showToast('Progres tersimpan. Kamu bisa lanjut lagi nanti.')
      return
    }
    if (btn.hasAttribute('data-finish-setup')) {
      showToast('Draft workspace & layanan tersimpan. Publikasi dan brief tetap nonaktif.')
      return
    }
    if (btn.dataset.demoAction) {
      showToast(`Aksi terpilih: ${btn.dataset.demoAction}`)
    }
  }

  document.addEventListener('click', event => {
    if (event.target === drawerBackdrop) {
      closeDrawer()
      return
    }
    const btn = event.target.closest('button')
    if (!btn) {
      return
    }
    if (!handleOptionClick(btn)) {
      handleInteractionClick(btn)
    }
  })

  function syncSetupAPreview() {
    if (state.view !== 'setup-a') {
      return
    }
    const previewTitle = document.getElementById('preview-title')
    if (previewTitle) {
      previewTitle.textContent = state.serviceTitle || 'Judul layanan pertama'
    }
    const baseEl = document.getElementById('preview-base')
    const totalEl = document.getElementById('preview-total')
    if (baseEl && totalEl) {
      baseEl.textContent = rp(state.basePrice)
      totalEl.textContent = rp(state.basePrice + (state.addonEnabled ? state.addonPrice : 0))
    }
  }

  document.addEventListener('input', event => {
    const target = event.target
    if (target.dataset.bind) {
      state[target.dataset.bind] = target.value
      syncSetupAPreview()
      return
    }
    if (target.dataset.bindNum) {
      const val = Number.parseInt(target.value, 10)
      if (Number.isInteger(val) && val > 0) {
        state[target.dataset.bindNum] = val
        syncSetupAPreview()
      }
    }
  })

  document.addEventListener('change', event => {
    const target = event.target
    if (target.hasAttribute('data-toggle-addon')) {
      state.addonEnabled = target.checked
      render()
      return
    }
    if (target.dataset.bind === 'startTime' || target.dataset.bind === 'endTime') {
      state[target.dataset.bind] = target.value
      render()
    }
  })

  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      closeDrawer()
    }
  })

  render()
}

initOptionsComparison()
