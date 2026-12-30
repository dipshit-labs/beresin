import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'

import { ToastProvider } from '@/components/ui'

import { DesignSystemShowcase } from './design-system-showcase'

function renderShowcase() {
  return render(
    <ToastProvider>
      <DesignSystemShowcase />
    </ToastProvider>,
  )
}

describe('DesignSystemShowcase shared form validation', () => {
  it('rejects malformed email addresses and non-finite prices, syncs currency prefix/error, and clears success state on edit', async () => {
    const user = userEvent.setup()
    renderShowcase()

    const emailInput = screen.getByLabelText(/Email akun/i)
    const priceInput = screen.getByLabelText(/Harga dasar/i)
    const currencySelect = screen.getByRole('combobox', { name: 'Mata uang' })
    const submitButton = screen.getByRole('button', { name: 'Periksa validasi formulir' })

    // 1. Rejects malformed email containing '@'
    await user.type(emailInput, '@')
    await user.click(submitButton)
    expect(emailInput).toHaveFocus()
    expect(emailInput).toHaveAttribute('aria-invalid', 'true')
    expect(screen.queryByText('Formulir tervalidasi')).not.toBeInTheDocument()

    await user.clear(emailInput)
    await user.type(emailInput, 'name@@studio.id')
    await user.click(submitButton)
    expect(emailInput).toHaveFocus()
    expect(emailInput).toHaveAttribute('aria-invalid', 'true')

    // Valid email passes email check
    await user.clear(emailInput)
    await user.type(emailInput, 'nala@studio.id')

    // 2. Rejects non-finite prices ('Infinity' and '1e309')
    await user.clear(priceInput)
    await user.type(priceInput, 'Infinity')
    await user.click(submitButton)
    expect(priceInput).toHaveFocus()
    expect(priceInput).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByText('Masukkan harga dasar lebih besar dari Rp0.')).toBeInTheDocument()

    await user.clear(priceInput)
    await user.type(priceInput, '1e309')
    await user.click(submitButton)
    expect(priceInput).toHaveFocus()
    expect(priceInput).toHaveAttribute('aria-invalid', 'true')

    // 3. Switching currency to USD updates both prefix and zero-price error text
    await user.click(currencySelect)
    await user.click(await screen.findByRole('option', { name: 'USD (Dolar AS)' }))
    expect(screen.getByText('$')).toBeInTheDocument()

    await user.clear(priceInput)
    await user.type(priceInput, '0')
    await user.click(submitButton)
    expect(priceInput).toHaveFocus()
    expect(screen.getByText('Masukkan harga dasar lebih besar dari $0.')).toBeInTheDocument()

    // 4. Valid submission announces success, then editing a field clears success alert and status text
    await user.clear(priceInput)
    await user.type(priceInput, '150')
    await user.click(submitButton)
    expect(screen.getByText('Formulir tervalidasi')).toBeInTheDocument()
    const statusRegion = screen
      .getAllByRole('status')
      .find(node => node.textContent?.includes('Formulir tervalidasi'))
    expect(statusRegion).toBeDefined()

    await user.clear(emailInput)
    expect(screen.queryByText('Formulir tervalidasi')).not.toBeInTheDocument()
    expect(statusRegion).toHaveTextContent('')
  })
})
