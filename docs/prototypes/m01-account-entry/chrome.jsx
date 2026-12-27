/* oxlint-disable tailwindcss/no-unknown-classes -- The standalone prototype uses styles.css for its component classes. */
import { AlertDialog } from '@base-ui/react/alert-dialog'
import { Button } from '@base-ui/react/button'
import { Collapsible } from '@base-ui/react/collapsible'
import { useRef } from 'react'

const scenarios = [
  ['guest', 'Mulai dari layanan'],
  ['expired', 'Sesi habis saat mengisi'],
  ['attachment', 'Lampiran kedaluwarsa'],
  ['owner', 'Pemilik layanan'],
  ['designer', 'Akun dengan Workspace'],
  ['denied', 'Buka tautan privat'],
  ['link-conflict', 'Gagal menautkan metode'],
]

const inboxActions = {
  'link-email-pending': ['prove-target', 'Simulasikan verifikasi email penautan'],
  'recovery-sent': ['open-recovery', 'Simulasikan buka email pemulihan'],
  verify: ['verify-email', 'Simulasikan verifikasi email'],
}

function SignOut({ onSignOut }) {
  const cancel = useRef(null)

  return (
    <AlertDialog.Root>
      <AlertDialog.Trigger className="link-button">Keluar</AlertDialog.Trigger>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className="dialog-backdrop" />
        <AlertDialog.Popup className="dialog-panel stack" initialFocus={cancel}>
          <AlertDialog.Title>Keluar dan hapus draf?</AlertDialog.Title>
          <AlertDialog.Description>
            Kalau kamu keluar sekarang, jawaban dan lampiran pada draf ini akan dihapus.
          </AlertDialog.Description>
          <div className="actions">
            <AlertDialog.Close ref={cancel} className="btn primary">
              Tetap masuk
            </AlertDialog.Close>
            <Button className="link-button danger-action" onClick={onSignOut}>
              Keluar dan hapus draf
            </Button>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  )
}

export function AccountNav({ account, clientUrl, methodsUrl, hasDraft, onSignOut, onSignIn }) {
  if (!account) {
    return (
      <Button className="btn outline" onClick={onSignIn}>
        Masuk
      </Button>
    )
  }

  return (
    <>
      <a className="btn secondary" href={clientUrl}>
        Pesanan saya
      </a>
      {account.verified && (
        <a className="link-button" href={methodsUrl}>
          Cara masuk
        </a>
      )}
      {hasDraft ? (
        <SignOut onSignOut={onSignOut} />
      ) : (
        <Button className="link-button" onClick={onSignOut}>
          Keluar
        </Button>
      )}
    </>
  )
}

export function PrototypeControls({ screen, onScenario, onAction }) {
  const inboxAction = inboxActions[screen]
  return (
    <div className="frame footer-row">
      <Collapsible.Root>
        <Collapsible.Trigger className="link-button disclosure-trigger">
          Skenario prototipe <span aria-hidden="true" />
        </Collapsible.Trigger>
        <Collapsible.Panel className="scenario-panel">
          <p>
            Gunakan data fiktif. Memilih skenario atau memuat ulang halaman akan menghapus isian.
          </p>
          <div className="scenario-actions">
            {scenarios.map(([id, label]) => (
              <Button key={id} className="btn secondary" onClick={() => onScenario(id)}>
                {label}
              </Button>
            ))}
          </div>
        </Collapsible.Panel>
      </Collapsible.Root>
      {inboxAction && (
        <Button className="btn secondary" onClick={() => onAction(inboxAction[0])}>
          {inboxAction[1]}
        </Button>
      )}
    </div>
  )
}
