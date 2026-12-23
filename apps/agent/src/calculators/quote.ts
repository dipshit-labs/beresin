import type { FeeRule, Quote, QuotedAddOn, UsageRightsKind } from '../contracts/messages.ts'

import { compareLocalDates } from './working-hours.ts'

export interface CatalogAddOn {
  id: string
  label: string
  price: number
}

export interface CalculateQuoteInput {
  currency: string
  basePrice: number
  availableAddOns: CatalogAddOn[]
  selectedAddOnIds: string[]
  commercialUsageFee: FeeRule
  rushFee: FeeRule | null
  usageRights: UsageRightsKind
  preferredDeadline?: string
  projectedDeliveryDate: string
}

export class InvalidQuoteInputError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'InvalidQuoteInputError'
  }
}

const BASIS_POINTS_DENOMINATOR = 10_000n
const HALF_ROUND_OFFSET = 5_000n

function assertNonNegativeSafeInteger(label: string, value: number): bigint {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new InvalidQuoteInputError(`${label} must be a non-negative safe integer, got ${value}`)
  }
  return BigInt(value)
}

function toSafeInteger(label: string, value: bigint): number {
  if (value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new InvalidQuoteInputError(`${label} exceeds safe integer range`)
  }
  return Number(value)
}

/**
 * Computes a catalog Fee using exact BigInt arithmetic. Percentage fees multiply only basePrice by
 * basisPoints / 10,000 and round exact halves up.
 */
function calculateFeeAmount(basePrice: bigint, fee: FeeRule, label: string): bigint {
  if (fee.type === 'fixed') {
    return assertNonNegativeSafeInteger(label, fee.amount)
  }
  const basisPoints = assertNonNegativeSafeInteger(`${label}.basisPoints`, fee.basisPoints)
  return (basePrice * basisPoints + HALF_ROUND_OFFSET) / BASIS_POINTS_DENOMINATOR
}

function selectAddOns(
  availableAddOns: CatalogAddOn[],
  selectedAddOnIds: string[],
): { addOns: QuotedAddOn[]; total: bigint } {
  const catalogById = new Map<string, CatalogAddOn>()
  for (const addOn of availableAddOns) {
    assertNonNegativeSafeInteger(`addOn.${addOn.id}.price`, addOn.price)
    catalogById.set(addOn.id, addOn)
  }

  const selectedSet = new Set<string>()
  for (const id of selectedAddOnIds) {
    if (!catalogById.has(id)) {
      throw new InvalidQuoteInputError(`Unknown Add-on ID for this Service: ${id}`)
    }
    selectedSet.add(id)
  }

  const addOns: QuotedAddOn[] = []
  let total = 0n
  for (const addOn of availableAddOns) {
    if (!selectedSet.has(addOn.id)) continue
    addOns.push({
      id: addOn.id,
      amount: addOn.price,
      label: addOn.label,
    })
    total += BigInt(addOn.price)
  }
  return { addOns, total }
}

/**
 * Deterministically computes a quote strictly from structured Service pricing. Accepts no free-text
 * Service Policy prose so charges can never be inferred from text.
 */
export function calculateQuote(input: CalculateQuoteInput): Quote {
  const baseBig = assertNonNegativeSafeInteger('basePrice', input.basePrice)
  const { addOns, total: addOnsTotal } = selectAddOns(input.availableAddOns, input.selectedAddOnIds)

  let usageRightsBig: bigint | null
  if (input.usageRights === 'Personal') {
    usageRightsBig = 0n
  } else if (input.usageRights === 'Commercial') {
    usageRightsBig = calculateFeeAmount(baseBig, input.commercialUsageFee, 'commercialUsageFee')
  } else {
    usageRightsBig = null
  }

  const isRush =
    input.preferredDeadline !== undefined &&
    compareLocalDates(input.preferredDeadline, input.projectedDeliveryDate) < 0
  const rushFeeBig =
    isRush && input.rushFee !== null ? calculateFeeAmount(baseBig, input.rushFee, 'rushFee') : 0n

  const totalBig =
    usageRightsBig === null ? null : baseBig + addOnsTotal + usageRightsBig + rushFeeBig

  return {
    addOns,
    baseAmount: input.basePrice,
    currency: input.currency,
    rushFeeAmount: toSafeInteger('rushFeeAmount', rushFeeBig),
    totalAmount: totalBig === null ? null : toSafeInteger('totalAmount', totalBig),
    usageRightsAmount:
      usageRightsBig === null ? null : toSafeInteger('usageRightsAmount', usageRightsBig),
  }
}
