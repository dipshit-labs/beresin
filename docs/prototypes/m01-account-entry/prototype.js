// Standalone design fixture. All state is in memory and no form calls an API.
const main = document.querySelector('#main')
const nav = document.querySelector('#account-nav')
const scenarioExtra = document.querySelector('#scenario-extra')
const skipLink = document.querySelector('.skip-link')
const service = 'Poster konser dan panggung'
const artwork =
  '<img src="assets/ruang-dengar.webp" alt="Poster Ruang Dengar dengan siluet burung biru, matahari kuning, dan bidang hijau di atas kertas krem" width="1200" height="800" />'
const privateRoute = '#pesanan/poster-ruang-dengar'
const routes = {
  auth: '#masuk',
  brief: '#brief',
  client: '#pesanan',
  google: '#masuk/google',
  methods: '#cara-masuk',
  private: privateRoute,
  recovery: '#pulihkan',
  'recovery-sent': '#pulihkan/cek-email',
  register: '#daftar',
  'reset-password': '#pulihkan/kata-sandi-baru',
  service: '#layanan',
  verify: '#daftar/verifikasi',
  workspace: '#workspace',
}
const money = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 })
const maxFiles = 5
const maxBytes = 10_000_000
const accept = '.png,.jpg,.jpeg,.webp,.pdf'
const validFile = /\.(?:png|jpe?g|webp|pdf)$/i
const usageOptions =
  '<option value="">Pilih penggunaan</option><option value="Cetak">Cetak</option><option value="Digital">Digital</option><option value="Cetak dan digital">Cetak dan digital</option>'

let screen = 'service'
let account = null
let draft
let receipt
let returnTo
let expired
let denyPrivate
let conflictingMethod
let linked
let currentProof
let targetProof
let authEmail
let screenBeforeSignOut

function emptyDraft() {
  return { description: '', files: [], usage: '' }
}

function reset() {
  account = null
  draft = emptyDraft()
  receipt = false
  returnTo = null
  expired = false
  denyPrivate = false
  conflictingMethod = false
  linked = false
  clearProofs()
  authEmail = ''
  screenBeforeSignOut = null
}

function clearProofs() {
  currentProof = false
  targetProof = false
}

function button(label, action, style = 'link-button') {
  return `<button type="button" class="${style}" data-action="${action}">${label}</button>`
}

function link(label, destination, style = 'link-button', current = false) {
  return `<a class="${style} button-link" href="${routes[destination]}"${current ? ' aria-current="page"' : ''}>${label}</a>`
}

function submit(label) {
  return `<button class="btn primary" type="submit">${label}</button>`
}

function heading(title) {
  return `<h1 class="flow-heading" tabindex="-1">${title}</h1>`
}

function notice(title, detail, kind = '') {
  return `<div class="notice ${kind}"><strong>${title}</strong><p>${detail}</p></div>`
}

function field(id, label, type, autocomplete = '', hint = '') {
  return `<div class="field">
    <label for="${id}">${label}</label>
    ${hint ? `<p class="help" id="${id}-help">${hint}</p>` : ''}
    <input id="${id}" name="${id}" type="${type}" ${autocomplete ? `autocomplete="${autocomplete}"` : ''} required aria-describedby="${hint ? `${id}-help ` : ''}${id}-error" />
    <p class="form-error" id="${id}-error"></p>
  </div>`
}

function form(id, body) {
  return `<form id="${id}" class="stack" novalidate>${body}<p class="help" role="status"></p></form>`
}

function panel(title, body) {
  return `<section class="panel stack">${heading(title)}${body}</section>`
}

function single(title, body) {
  return `<div class="flow single">${panel(title, body)}</div>`
}

function steps(current) {
  const labels = ['Isi brief', 'Masuk', 'Kirim brief']
  return `<ol class="stepper" aria-label="Tahap pengiriman brief">${labels
    .map(
      (label, index) =>
        `<li${index === current ? ' aria-current="step"' : ''}><span>${label}</span></li>`,
    )
    .join('')}</ol>`
}

function serviceView() {
  const action = account?.owner ? 'Lihat pratinjau brief' : 'Tulis brief'
  return `<p class="service-crumb"><span class="artist">Studio Sela</span> · Desain untuk acara musik</p>
    <section class="service-grid" aria-labelledby="service-title">
      <div class="service-copy">
        <h1 id="service-title" tabindex="-1">${service}</h1>
        <p class="lede">Poster siap cetak dan versi digital buat acara musikmu. Untuk gigs, sesi dengar bareng, atau rilisan perdana.</p>
        <dl class="service-specs">
          <div><dt>Harga mulai</dt><dd>Rp${money.format(450000)}</dd></div>
          <div><dt>Waktu pengerjaan</dt><dd>5 hari kerja</dd></div>
        </dl>
        <div class="actions">${link(action, 'brief', 'btn primary')}</div>
      </div>
      <figure class="service-art">${artwork}<figcaption>Contoh karya Studio Sela · Ruang Dengar</figcaption></figure>
    </section>
    <section class="service-scope" aria-labelledby="scope-title">
      <h2 id="scope-title">Yang kamu dapat</h2>
      <ul><li>Satu poster A3 siap cetak</li><li>Satu versi PNG untuk pengumuman digital</li><li>Dua putaran revisi</li></ul>
    </section>`
}

function contextCard(isAuth) {
  return `<aside class="context-card ${isAuth ? 'auth-context' : ''}" aria-label="Layanan yang kamu pilih">
    ${isAuth ? `<figure class="context-art">${artwork}</figure>` : ''}
    <h2>${service}</h2>
    <p>Studio Sela · 5 hari kerja</p>
    <p>${isAuth ? 'Setelah masuk, kamu bisa lanjut dari jawaban dan lampiran yang masih berlaku.' : 'Isi gambaran acara dulu. Studio Sela akan membaca brief setelah kamu mengirimnya.'}</p>
  </aside>`
}

function briefView() {
  const ready = account?.verified
  const title = ready ? 'Cek dan kirim brief' : 'Tulis brief'
  const body = `<p>Ceritakan acara dan poster yang kamu butuhkan.</p>
    ${form(
      'brief-form',
      `
      <div class="field">
        <label for="description">Ceritakan acaramu</label>
        <p class="help" id="description-help">Sebutkan tema, tanggal acara, dan informasi yang wajib ada di poster.</p>
        <textarea id="description" name="description" aria-describedby="description-help description-error" required></textarea>
        <p id="description-error" class="form-error"></p>
      </div>
      <div class="field">
        <label for="usage">Poster dipakai di mana?</label>
        <select id="usage" name="usage" aria-describedby="usage-error" required>${usageOptions}</select>
        <p id="usage-error" class="form-error"></p>
      </div>
      <div class="stack tight">
        <div class="field">
          <p class="field-title" id="file-label">Tambah lampiran (opsional)</p>
          <p class="help" id="file-help">PNG, JPG, WebP, atau PDF. Maksimal 5 file, masing-masing 10 MB.</p>
          <label class="file-chooser">
            <input id="file" type="file" accept="${accept}" multiple aria-labelledby="file-label file-choice" aria-describedby="file-help file-error" />
            <span class="btn secondary" id="file-choice">Pilih file</span>
          </label>
          <p id="file-error" class="form-error"></p>
        </div>
        <ul class="file-list" id="files" aria-label="Lampiran brief"></ul>
      </div>
      <div class="actions form-actions">
        ${link('Kembali ke layanan', 'service')}
        ${submit(ready ? 'Kirim brief' : 'Lanjut ke pengiriman')}
      </div>`,
    )}`
  return `<div class="flow">${steps(ready ? 2 : 0)}<div class="flow-grid">${panel(title, body)}${contextCard(false)}</div></div>`
}

function previewView() {
  return single(
    'Pratinjau brief',
    `
    ${notice('Ini layananmu', 'Klien menjawab pertanyaan di bawah sebelum mengirim brief.')}
    <h2>${service}</h2>
    <dl class="context-facts">
      <div><dt>Pertanyaan wajib</dt><dd>Ceritakan acaramu</dd><dd>Poster dipakai di mana?</dd></div>
      <div><dt>Lampiran opsional</dt><dd>Hingga 5 file</dd></div>
    </dl>
    <div class="actions">${link('Kembali ke layanan', 'service', 'btn primary')}</div>`,
  )
}

function authPanel(title, body) {
  if (returnTo !== 'brief') return single(title, body)
  return `<div class="flow"><div class="flow-grid auth">
    ${panel(title, `${steps(1)}${body}`)}${contextCard(true)}
  </div></div>`
}

function backFromAuth() {
  if (returnTo === 'brief') return link('Kembali ke brief', 'brief')
  return link('Kembali ke layanan', 'service')
}

function authView() {
  const title = expired ? 'Sesi kamu habis' : 'Masuk ke Beresin'
  const intro = expired
    ? 'Masuk lagi untuk melanjutkan brief. Jawabanmu masih tersimpan.'
    : 'Pilih Google atau gunakan email dan kata sandi untuk masuk.'
  return authPanel(
    title,
    `
    <p>${intro}</p>
    ${button('Lanjutkan dengan Google', 'google', 'btn outline provider-button')}
    <p class="sheet-divider">atau masuk dengan email</p>
    ${form(
      'sign-in',
      `
      ${field('email', 'Alamat email', 'email', 'email')}
      ${field('password', 'Kata sandi', 'password', 'current-password')}
      ${submit('Masuk')}
    `,
    )}
    <div class="actions">${link('Lupa kata sandi?', 'recovery')}${link('Buat akun dengan email', 'register')}</div>
    <div class="auth-return">${backFromAuth()}</div>`,
  )
}

function googleView() {
  return authPanel(
    'Lanjutkan dengan Google',
    `
    <p>Prototipe ini memakai Akun Google fiktif.</p>
    <div class="actions">${button('Gunakan Akun Google contoh', 'confirm-google', 'btn primary')}${link('Kembali ke pilihan masuk', 'auth')}</div>
    ${backFromAuth()}`,
  )
}

function registerView() {
  return authPanel(
    'Buat akun dengan email',
    `
    ${form(
      'register',
      `
      ${field('email', 'Alamat email', 'email', 'email')}
      ${field('password', 'Kata sandi', 'password', 'new-password', 'Gunakan setidaknya 8 karakter untuk mencoba prototipe.')}
      ${submit('Buat akun')}
    `,
    )}
    <div class="actions">${link('Kembali ke pilihan masuk', 'auth')}${backFromAuth()}</div>`,
  )
}

function verificationView() {
  return authPanel(
    'Cek email untuk verifikasi',
    `
    <p>Kami mengirim email verifikasi ke <strong id="address"></strong>. Verifikasi alamat emailmu untuk mengirim brief.</p>
    ${form('resend', `<div class="actions">${submit('Kirim ulang email verifikasi')}${backFromAuth()}</div>`)}
  `,
  )
}

function recoveryView() {
  return authPanel(
    'Pulihkan kata sandi',
    `
    <p>Masukkan alamat email yang kamu pakai untuk masuk.</p>
    ${form('recovery', `${field('email', 'Alamat email', 'email', 'email')}${submit('Kirim email pemulihan')}`)}
    <div class="actions">${link('Kembali ke pilihan masuk', 'auth')}${backFromAuth()}</div>`,
  )
}

function recoverySentView() {
  return authPanel(
    'Cek email untuk pemulihan',
    `
    <p>Kalau alamat itu terdaftar, kami akan mengirim email untuk mengatur ulang kata sandi.</p>
    <div class="actions">${link('Kembali ke pilihan masuk', 'auth')}${backFromAuth()}</div>`,
  )
}

function resetPasswordView() {
  return authPanel(
    'Atur kata sandi baru',
    `
    ${form(
      'reset-password',
      `
      ${field('password', 'Kata sandi baru', 'password', 'new-password', 'Gunakan setidaknya 8 karakter untuk mencoba prototipe.')}
      ${submit('Simpan kata sandi')}
    `,
    )}
    ${backFromAuth()}`,
  )
}

function dashboardView() {
  const workspace = screen === 'workspace'
  const workspaceTitle = `Workspace ${account.workspace}`
  const title = workspace ? workspaceTitle : 'Pesanan saya'
  const content = workspace
    ? '<h2>Brief masuk</h2><p>Belum ada brief baru.</p>'
    : receipt
      ? `<h2>Brief terkirim</h2><p><a href="${privateRoute}">${service}</a></p>`
      : `<h2>Belum ada pesanan</h2><p>Cari layanan untuk mulai menulis brief.</p>${link('Lihat layanan', 'service', 'btn primary')}`
  const contextSwitch = account?.workspace
    ? `
    <nav class="workspace-nav" aria-label="Ruang kerja">
      ${link('Pesanan saya', 'client', 'btn', !workspace)}
      ${link(workspaceTitle, 'workspace', 'btn', workspace)}
    </nav>`
    : ''
  return `<div class="flow ${workspace || account?.workspace ? 'workspace-shell' : 'single'}">${contextSwitch}
    ${panel(title, content)}
  </div>`
}

function methodsView() {
  const target = account.method === 'password' ? 'Google' : 'email dan kata sandi'
  return single(
    'Cara masuk',
    `
    <p>Kelola cara masuk ke akun ini.</p>
    <dl class="context-facts">
      <div><dt>Google</dt><dd>${linked || account.method === 'google' ? 'Terhubung' : 'Belum terhubung'}</dd></div>
      <div><dt>Email dan kata sandi</dt><dd>${linked || account.method === 'password' ? 'Terhubung' : 'Belum terhubung'}</dd></div>
    </dl>
    <div class="actions">${linked ? '' : button(`Tautkan ${target}`, 'link', 'btn primary')}${link('Kembali ke pesanan saya', 'client')}</div>`,
  )
}

function linkView() {
  const fromPassword = account.method === 'password'
  const title = fromPassword ? 'Tautkan Google' : 'Tautkan email dan kata sandi'
  const cancel = link('Batalkan penautan', 'methods')
  const confirmed = fromPassword
    ? 'Kata sandi akun ini terkonfirmasi.'
    : 'Akun Google terkonfirmasi.'
  if (!currentProof) {
    return single(
      title,
      `
      ${
        fromPassword
          ? form(
              'prove-current',
              `<p>Konfirmasi kata sandi akun ini sebelum melanjutkan ke Google.</p>
          ${field('password', 'Kata sandi akun ini', 'password', 'current-password')}${submit('Konfirmasi kata sandi')}`,
            )
          : `<p>Konfirmasi Akun Google yang kamu pakai untuk masuk.</p>
          <div class="actions">${button('Konfirmasi Akun Google saat ini', 'prove-current-google', 'btn primary')}</div>`
      }
      ${cancel}`,
    )
  }
  if (screen === 'link-email-pending') {
    return single(
      title,
      `
      <p>Cek email untuk verifikasi alamat yang akan kamu tautkan ke akun ini.</p>
      ${cancel}`,
    )
  }
  if (!targetProof) {
    return single(
      title,
      `
      <p>${confirmed}</p>
      ${
        fromPassword
          ? `<p>Konfirmasi Akun Google yang ingin kamu tautkan.</p>
          <div class="actions">${button('Konfirmasi dengan Google', 'prove-target', 'btn primary')}</div>`
          : form(
              'prove-target-email',
              `${field('email', 'Alamat email yang akan ditautkan', 'email', 'email')}
          ${field('password', 'Kata sandi baru', 'password', 'new-password', 'Gunakan setidaknya 8 karakter untuk mencoba prototipe.')}
          ${submit('Kirim email verifikasi')}`,
            )
      }
      ${cancel}`,
    )
  }
  return single(
    title,
    `
    <ol class="proof-list"><li>${confirmed}</li><li>${fromPassword ? 'Akun Google terkonfirmasi.' : 'Alamat email terverifikasi dan kata sandi sudah disiapkan.'}</li></ol>
    <p>Setelah ditautkan, kedua cara masuk membuka akun Beresin yang sama.</p>
    <div class="actions">${button('Tautkan ke akun ini', 'confirm-link', 'btn primary')}${cancel}</div>`,
  )
}

function linkErrorView() {
  return single(
    'Google belum tertaut',
    `
    ${notice('Penautan gagal', 'Coba verifikasi kedua cara masuk lagi, atau kembali ke Cara masuk.', 'error')}
    <div class="actions">${button('Ulangi penautan', 'link', 'btn primary')}${link('Kembali ke cara masuk', 'methods')}</div>`,
  )
}

function privateView() {
  if (account && receipt && !denyPrivate) {
    return single(
      'Detail pesanan',
      `<h2>${service}</h2><p>Studio Sela sudah menerima brief kamu.</p>${link('Kembali ke pesanan saya', 'client')}`,
    )
  }
  return single(
    'Pesanan tidak tersedia',
    `
    <p>Halaman ini nggak bisa dibuka dari sesi ini. Cek daftar pesananmu atau tanyakan ke pengirim tautan.</p>
    ${account ? link('Ke pesanan saya', 'client', 'btn primary') : button('Masuk', 'auth-private', 'btn primary')}
    ${link('Kembali ke layanan', 'service')}`,
  )
}

function receiptView() {
  return single(
    'Brief sudah diterima',
    `
    <p>Studio Sela akan membaca brief kamu. Pesanan baru mulai setelah kamu menyetujui penawaran.</p>
    <div class="actions"><a class="btn primary button-link" href="${privateRoute}">Buka detail pesanan</a>${link('Ke pesanan saya', 'client')}</div>`,
  )
}

function signOutView() {
  return single(
    'Keluar dan hapus draf?',
    `
    <p>Kalau kamu keluar sekarang, jawaban dan lampiran pada draf ini akan dihapus.</p>
    <div class="actions">${button('Tetap masuk', 'cancel-sign-out', 'btn primary')}${button('Keluar dan hapus draf', 'confirm-sign-out', 'link-button danger-action')}</div>`,
  )
}

const views = {
  auth: authView,
  brief: briefView,
  client: dashboardView,
  google: googleView,
  link: linkView,
  'link-email-pending': linkView,
  'link-error': linkErrorView,
  methods: methodsView,
  preview: previewView,
  private: privateView,
  receipt: receiptView,
  recovery: recoveryView,
  'recovery-sent': recoverySentView,
  register: registerView,
  'reset-password': resetPasswordView,
  service: serviceView,
  'sign-out': signOutView,
  verify: verificationView,
  workspace: dashboardView,
}

function restoreInputs() {
  if (screen === 'brief') {
    document.querySelector('#description').value = draft.description
    document.querySelector('#usage').value = draft.usage
    renderFiles()
  }
  if (screen === 'verify') document.querySelector('#address').textContent = authEmail
  if (['auth', 'register', 'recovery'].includes(screen))
    document.querySelector('#email').value = authEmail
}

const simulationActions = {
  'link-email-pending': button('Simulasikan verifikasi email penautan', 'prove-target'),
  'recovery-sent': button('Simulasikan buka email pemulihan', 'open-recovery'),
  verify: button('Simulasikan verifikasi email', 'verify-email'),
}

function render(destination, focus = true) {
  screen = destination === 'brief' && account?.owner ? 'preview' : destination
  nav.innerHTML = account
    ? `${link('Pesanan saya', 'client', 'btn secondary')}${account.verified ? link('Cara masuk', 'methods') : ''}${button('Keluar', 'sign-out')}`
    : button('Masuk', 'sign-in', 'btn outline')
  main.innerHTML = views[screen]()
  const title = main.querySelector('h1')
  document.title = `${title.textContent} | Beresin`
  scenarioExtra.innerHTML = simulationActions[screen] ?? ''
  if (scenarioExtra.firstElementChild) scenarioExtra.closest('details').open = true
  restoreInputs()
  if (focus) {
    title.focus({ preventScroll: true })
    window.scrollTo(0, 0)
  }
}

function setFragment(fragment) {
  if (fragment !== location.hash)
    history.pushState(null, '', location.pathname + location.search + fragment)
}

function go(destination) {
  setFragment(routes[destination] ?? (location.hash === privateRoute ? '' : location.hash))
  render(destination)
}

function routeFromHash(focus = true) {
  const match = Object.keys(routes).find(destination => routes[destination] === location.hash)
  const destination = match ?? 'service'
  if (destination === 'service') returnTo = null
  if (destination === 'workspace' && !account?.workspace) {
    render(account ? 'client' : 'auth', focus)
    return
  }
  if (destination === 'methods') clearProofs()
  if (destination === 'verify' && (!account || account.verified)) {
    render(account ? 'client' : 'auth', focus)
    return
  }
  if ((destination === 'client' || destination === 'methods') && !account?.verified) {
    render(account ? 'verify' : 'auth', focus)
    return
  }
  render(destination, focus)
}

function startAuth(destination) {
  returnTo = destination
  go(account && !account.verified ? 'verify' : 'auth')
}

function finishAuth() {
  expired = false
  const destination = returnTo
  returnTo = null
  if (destination === 'brief') go('brief')
  else if (destination === 'private' && receipt && !denyPrivate) go('private')
  else go('client')
}

function renderFiles() {
  const list = document.querySelector('#files')
  list.replaceChildren()
  draft.files.forEach((file, index) => {
    const row = document.createElement('li')
    row.classList.toggle('expiring', file.expired)
    const id = `replace-${index}`
    row.innerHTML = `<strong></strong><p class="file-meta">${file.expired ? 'Kedaluwarsa. Unggah ulang file ini untuk lanjut.' : 'Siap dikirim bersama brief.'}</p>
      ${
        file.expired
          ? `<div class="field">
        <label class="file-chooser">
          <input id="${id}" data-file-index="${index}" type="file" accept="${accept}" aria-describedby="${id}-error" />
          <span class="btn secondary">Unggah ulang lampiran</span>
        </label>
        <p class="form-error" id="${id}-error"></p>
      </div>`
          : ''
      }
      <div class="actions">${button('Hapus', 'remove-file', 'link-button danger-action')}</div>`
    row.querySelector('strong').textContent = file.name
    const chooser = row.querySelector('input')
    if (chooser) chooser.setAttribute('aria-label', `Unggah ulang lampiran ${file.name}`)
    const remove = row.querySelector('button')
    remove.dataset.index = index
    remove.setAttribute('aria-label', `Hapus ${file.name}`)
    list.append(row)
  })
}

function fileError(files, slot) {
  if (slot !== null && files.length !== 1) return 'Pilih satu file pengganti.'
  if (files.some(file => !validFile.test(file.name))) return 'Pilih file PNG, JPG, WebP, atau PDF.'
  if (files.some(file => file.size === 0 || file.size > maxBytes)) {
    return 'Pilih file berukuran antara 1 byte dan 10 MB.'
  }
  if (slot === null && draft.files.length + files.length > maxFiles) {
    return 'Maksimal 5 lampiran. Hapus file sebelum menambahkan yang baru.'
  }
  return ''
}

function fileInputChanged(input) {
  const files = Array.from(input.files)
  if (!files.length) return
  const slot = input.id === 'file' ? null : Number(input.dataset.fileIndex)
  const error = fileError(files, slot)
  input.value = ''
  if (error) {
    setFieldError(input, error)
    input.focus()
    return
  }
  setFieldError(input, '')
  const added = files.map(file => ({ name: file.name, expired: false }))
  if (slot === null) draft.files.push(...added)
  else draft.files.splice(slot, 1, ...added)
  renderFiles()
  if (slot !== null)
    document.querySelector(`[data-action="remove-file"][data-index="${slot}"]`).focus()
  document.querySelector('#brief-form [role="status"]').textContent =
    slot === null ? 'Lampiran ditambahkan.' : 'Lampiran yang kedaluwarsa sudah diganti.'
}

function setFieldError(input, message) {
  if (message) input.setAttribute('aria-invalid', 'true')
  else input.removeAttribute('aria-invalid')
  document.getElementById(`${input.id}-error`).textContent = message
}

function validate(formElement) {
  const fields = Array.from(formElement.querySelectorAll('[required]'))
  let firstInvalid
  for (const fieldElement of fields) {
    let error = ''
    if (fieldElement.id === 'email' && !fieldElement.validity.valid)
      error = 'Masukkan alamat email yang valid.'
    else if (fieldElement.autocomplete === 'new-password' && fieldElement.value.length < 8)
      error = 'Gunakan setidaknya 8 karakter.'
    else if (!fieldElement.value.trim()) {
      error = {
        description: 'Ceritakan acaramu sebelum lanjut.',
        password: 'Masukkan kata sandi.',
        usage: 'Pilih tempat poster akan dipakai.',
      }[fieldElement.id]
    }
    setFieldError(fieldElement, error)
    if (error) firstInvalid ??= fieldElement
  }
  firstInvalid?.focus()
  return !firstInvalid
}

function simulatePending(formElement, label, done) {
  const submitButton = formElement.querySelector('[type="submit"]')
  submitButton.setAttribute('aria-disabled', 'true')
  submitButton.setAttribute('aria-busy', 'true')
  formElement.querySelector('[role="status"]').textContent = label
  window.setTimeout(() => {
    submitButton.removeAttribute('aria-busy')
    submitButton.removeAttribute('aria-disabled')
    if (formElement.isConnected) done()
  }, 350)
}

function signedIn(verified, method = 'password') {
  account = { method, verified }
  if (verified) finishAuth()
  else go('verify')
}

document.addEventListener('submit', event => {
  const formElement = event.target
  event.preventDefault()
  if (formElement.querySelector('[type="submit"][aria-disabled="true"]') || !validate(formElement))
    return
  const email = formElement.elements.namedItem('email')
  if (email) authEmail = email.value
  switch (formElement.id) {
    case 'brief-form': {
      if (!account?.verified) {
        startAuth('brief')
        break
      }
      const invalid = draft.files.findIndex(file => file.expired)
      if (invalid >= 0) {
        document.querySelector(`#replace-${invalid}`).focus()
        formElement.querySelector('[role="status"]').textContent =
          'Unggah ulang lampiran yang kedaluwarsa.'
        break
      }
      simulatePending(formElement, 'Mengirim brief…', () => {
        receipt = true
        draft = emptyDraft()
        go('receipt')
      })
      break
    }
    case 'sign-in':
      simulatePending(formElement, 'Sedang masuk…', () => signedIn(true))
      break
    case 'register':
      simulatePending(formElement, 'Membuat akun…', () => signedIn(false))
      break
    case 'resend':
      simulatePending(formElement, 'Mengirim email verifikasi…', () => {
        formElement.querySelector('[role="status"]').textContent =
          'Email verifikasi sudah dikirim ulang.'
      })
      break
    case 'recovery':
      simulatePending(formElement, 'Memproses permintaan…', () => go('recovery-sent'))
      break
    case 'reset-password':
      simulatePending(formElement, 'Menyimpan kata sandi…', () => signedIn(true))
      break
    case 'prove-current':
      simulatePending(formElement, 'Mengonfirmasi kata sandi…', () => {
        currentProof = true
        go('link')
      })
      break
    case 'prove-target-email':
      simulatePending(formElement, 'Mengirim email verifikasi…', () => go('link-email-pending'))
      break
  }
})

main.addEventListener('input', event => {
  const input = event.target
  if (input.id === 'description' || input.id === 'usage') draft[input.id] = input.value
  if (input.type !== 'file' && input.hasAttribute('aria-invalid')) setFieldError(input, '')
})

main.addEventListener('change', event => {
  if (event.target.type === 'file') fileInputChanged(event.target)
})

function sampleDraft(withExpiredFile) {
  return {
    usage: 'Cetak dan digital',
    description:
      'Gig Ruang Dengar, 18 Juli di Panggung Selatan. Cantumkan jadwal tiga band dan QR tiket.',
    files: [
      { name: 'moodboard-ruang-dengar.pdf', expired: false },
      { name: 'susunan-acara.pdf', expired: withExpiredFile },
    ],
  }
}

function scenario(name) {
  reset()
  switch (name) {
    case 'expired':
      expired = true
      draft = sampleDraft(false)
      startAuth('brief')
      break
    case 'attachment':
      draft = sampleDraft(true)
      go('brief')
      break
    case 'owner':
      account = { method: 'password', owner: true, verified: true, workspace: 'Studio Sela' }
      go('service')
      break
    case 'designer':
      account = { method: 'password', verified: true, workspace: 'Studio Pita Selatan' }
      receipt = true
      go('client')
      break
    case 'denied':
      account = { method: 'password', verified: true }
      denyPrivate = true
      if (location.hash === privateRoute) render('private')
      else location.hash = privateRoute
      break
    case 'link-conflict':
      account = { method: 'password', verified: true }
      conflictingMethod = true
      go('methods')
      break
    default:
      go('service')
  }
}

function signOut() {
  reset()
  go('service')
}

const actions = {
  'confirm-sign-out': signOut,
  'auth-private': () => startAuth('private'),
  'cancel-sign-out': () => go(screenBeforeSignOut),
  'confirm-google': () => signedIn(true, 'google'),
  'confirm-link': () => {
    if (!currentProof || !targetProof) return
    clearProofs()
    if (conflictingMethod) go('link-error')
    else {
      linked = true
      go('methods')
    }
  },
  google: () => go('google'),
  link: () => {
    clearProofs()
    go('link')
  },
  'open-recovery': () => go('reset-password'),
  'prove-current-google': () => {
    currentProof = true
    go('link')
  },
  'prove-target': () => {
    targetProof = true
    go('link')
  },
  'remove-file': trigger => {
    const index = Number(trigger.dataset.index)
    draft.files.splice(index, 1)
    renderFiles()
    const next =
      document.querySelector(`[data-action="remove-file"][data-index="${index}"]`) ??
      document.querySelector('#file')
    next.focus()
    document.querySelector('#brief-form [role="status"]').textContent = 'Lampiran dihapus.'
  },
  'sign-in': () => startAuth(screen === 'brief' ? 'brief' : null),
  'sign-out': () => {
    if (!(draft.description || draft.usage || draft.files.length)) {
      signOut()
      return
    }
    if (screen !== 'sign-out') {
      screenBeforeSignOut = screen
      go('sign-out')
    }
  },
  'verify-email': () => {
    account.verified = true
    finishAuth()
  },
}

document.addEventListener('click', event => {
  const fragment = event.target.closest('a[href]')?.getAttribute('href')
  if (
    Object.values(routes).includes(fragment) &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  ) {
    event.preventDefault()
    setFragment(fragment)
    routeFromHash()
    return
  }
  const trigger = event.target.closest('button[data-action], button[data-scenario]')
  if (!trigger) return
  if (trigger.dataset.scenario) scenario(trigger.dataset.scenario)
  else actions[trigger.dataset.action](trigger)
})

skipLink.addEventListener('click', event => {
  event.preventDefault()
  main.focus()
})

window.addEventListener('hashchange', () => routeFromHash())
reset()
routeFromHash(false)
