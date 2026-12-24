import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import {
  createHttpApiTransport,
  createMockApiTransport,
  MOCK_DESIGNER_EMAIL,
  MOCK_DESIGNER_PASSWORD,
  MOCK_RATE_LIMIT_EMAIL,
} from '@/lib/api'

import { DesignerLoginRouteClient, DesignerLoginView } from './designer-login-view'
import { resolveSafeNextPath } from './login-helpers'

const mockRouter = { replace: vi.fn() }
const mockSearchParams = new URLSearchParams()

vi.mock('next/navigation', () => ({
  useRouter: () => mockRouter,
  useSearchParams: () => mockSearchParams,
}))

describe('DesignerLoginView', () => {
  it('starts a Designer demo session from the launcher URL without password sign-in', async () => {
    const user = userEvent.setup()
    const response = new Response(null, { status: 204 })
    const fetchMock = vi.fn().mockResolvedValue(response)
    const api = createHttpApiTransport({ fetchImpl: fetchMock })
    const onAuthenticated = vi.fn()

    mockSearchParams.set('demo', '1')
    const route = render(<DesignerLoginRouteClient />)
    expect(screen.getByRole('button', { name: 'Masuk sebagai Desainer demo' })).toBeEnabled()
    route.unmount()
    mockSearchParams.delete('demo')

    render(
      <DesignerLoginView demoMode api={api} mockMode={false} onAuthenticated={onAuthenticated} />,
    )
    await user.click(screen.getByRole('button', { name: 'Masuk sebagai Desainer demo' }))

    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      '/api/v1/demo/designer-session',
      expect.objectContaining({
        body: undefined,
        credentials: 'include',
        method: 'POST',
      }),
    )
    expect(onAuthenticated).toHaveBeenCalledOnce()
  })

  it('validates empty fields on submit without disabling submit button', async () => {
    const user = userEvent.setup()
    const api = createMockApiTransport()

    render(<DesignerLoginView api={api} checkExistingSession={false} mockMode={false} />)

    const submitButton = screen.getByRole('button', { name: 'Masuk ke ruang kerja' })
    expect(submitButton).toBeEnabled()

    await user.click(submitButton)
    expect(screen.getByText('Masukkan alamat email akun desainer Anda.')).toBeInTheDocument()
    expect(screen.getByText('Masukkan kata sandi akun desainer Anda.')).toBeInTheDocument()
  })

  it('shows identical generic Indonesian 401 message for unknown email and wrong password', async () => {
    const user = userEvent.setup()
    const api = createMockApiTransport()

    render(<DesignerLoginView api={api} checkExistingSession={false} mockMode={false} />)

    const emailInput = screen.getByLabelText(/^Email/i)
    const passwordInput = screen.getByLabelText(/^Kata sandi/i)
    const submitButton = screen.getByRole('button', { name: 'Masuk ke ruang kerja' })

    await user.type(emailInput, 'asing@studio.id')
    await user.type(passwordInput, 'sandi-salah')
    await user.click(submitButton)

    const unknownEmailAlert = await screen.findByRole('alert')
    const unknownMessage = unknownEmailAlert.textContent

    await user.clear(emailInput)
    await user.type(emailInput, MOCK_DESIGNER_EMAIL)
    await user.click(submitButton)

    const wrongPasswordAlert = await screen.findByRole('alert')
    expect(wrongPasswordAlert.textContent).toBe(unknownMessage)
    expect(unknownMessage).toContain('Email atau kata sandi tidak cocok')
  })

  it('shows 429 rate-limit message and authenticates valid credentials into /workspace/services', async () => {
    const user = userEvent.setup()
    const api = createMockApiTransport()
    const onAuthenticated = vi.fn()

    render(
      <DesignerLoginView
        mockMode
        api={api}
        checkExistingSession={false}
        nextPath="/workspace/settings"
        onAuthenticated={onAuthenticated}
      />,
    )

    const emailInput = screen.getByLabelText(/^Email/i)
    const passwordInput = screen.getByLabelText(/^Kata sandi/i)
    const submitButton = screen.getByRole('button', { name: 'Masuk ke ruang kerja' })

    await user.type(emailInput, MOCK_RATE_LIMIT_EMAIL)
    await user.type(passwordInput, 'apapun')
    await user.click(submitButton)

    expect(await screen.findByText(/30 detik/i)).toBeInTheDocument()

    await user.clear(emailInput)
    await user.clear(passwordInput)
    await user.type(emailInput, MOCK_DESIGNER_EMAIL)
    await user.type(passwordInput, MOCK_DESIGNER_PASSWORD)
    await user.click(submitButton)

    expect(onAuthenticated).toHaveBeenCalledWith('/workspace/settings')
  })

  it('guards nextPath against open redirects and dot-segment traversal', () => {
    expect(resolveSafeNextPath('/workspace')).toBe('/workspace')
    expect(resolveSafeNextPath('/workspace/settings')).toBe('/workspace/settings')
    expect(resolveSafeNextPath('/workspace/../login')).toBe('/workspace/services')
    expect(resolveSafeNextPath('/workspace/./settings')).toBe('/workspace/services')
    expect(resolveSafeNextPath('/workspace-other')).toBe('/workspace/services')
    expect(resolveSafeNextPath('https://evil.example')).toBe('/workspace/services')
    expect(resolveSafeNextPath('//evil.example/workspace')).toBe('/workspace/services')
    expect(resolveSafeNextPath('/login')).toBe('/workspace/services')
  })

  it('suppresses redirect if login view unmounts before sign-in finishes', async () => {
    const user = userEvent.setup()
    const baseApi = createMockApiTransport()
    let resolveSignIn: (() => void) | undefined
    const pendingSignIn = vi.fn(
      () =>
        new Promise<Awaited<ReturnType<typeof baseApi.signInDesigner>>>(resolve => {
          resolveSignIn = () =>
            resolve({
              designerId: '10000000-0000-4000-8000-000000000000',
              email: MOCK_DESIGNER_EMAIL,
              workspaceId: '10000000-0000-4000-8000-000000000001',
            })
        }),
    )
    const onAuthenticated = vi.fn()
    const wrappedApi = { ...baseApi, signInDesigner: pendingSignIn }

    const { unmount } = render(
      <DesignerLoginView
        api={wrappedApi}
        checkExistingSession={false}
        mockMode={false}
        onAuthenticated={onAuthenticated}
      />,
    )

    await user.type(screen.getByLabelText(/^Email/i), MOCK_DESIGNER_EMAIL)
    await user.type(screen.getByLabelText(/^Kata sandi/i), MOCK_DESIGNER_PASSWORD)
    await user.click(screen.getByRole('button', { name: 'Masuk ke ruang kerja' }))

    unmount()
    resolveSignIn?.()
    await Promise.resolve()

    expect(onAuthenticated).not.toHaveBeenCalled()
  })
})
