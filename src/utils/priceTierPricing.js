/**
 * Price Tiers / Sales Channels pricing engine.
 *
 * Business rules:
 * - Outlet (activeTier = null) is the master price and supports promo_price.
 * - Non-Outlet tiers ignore promo_price.
 * - Non-Outlet resolution order:
 *   1. Explicit entry in product.tierPrices / product.tier_prices (server-computed or manual override).
 *   2. Offline client fallback via calculateMarkupPrice(basePrice, tier).
 * - Variant price_adjustment is always added on top of the resolved product price.
 */

export function normalizeTierPrices(rawTierPrices) {
  if (!Array.isArray(rawTierPrices)) return []

  const normalized = []
  const seen = new Set()

  for (const entry of rawTierPrices) {
    if (!entry || typeof entry !== 'object') continue
    const rawTierId = entry.priceTierSyncId ?? entry.price_tier_sync_id
    if (!rawTierId || typeof rawTierId !== 'string') continue
    const tierSyncId = rawTierId.trim().toLowerCase()
    if (!tierSyncId || seen.has(tierSyncId)) continue

    const rawPrice = entry.price
    if (rawPrice === null || rawPrice === undefined || rawPrice === '') continue
    const numericPrice = Number(rawPrice)
    if (!Number.isFinite(numericPrice) || numericPrice < 0) continue

    seen.add(tierSyncId)
    const isOverride = Boolean(entry.isOverride ?? entry.is_override)
    const roundedPrice = Math.max(0, Math.round(numericPrice))

    normalized.push({
      priceTierSyncId: tierSyncId,
      price_tier_sync_id: tierSyncId,
      price: roundedPrice,
      isOverride,
      is_override: isOverride,
    })
  }

  return normalized
}

export function calculateMarkupPrice(basePrice, tier) {
  const base = Number(basePrice)
  const safeBase = Number.isFinite(base) ? base : 0

  if (!tier || typeof tier !== 'object') {
    return Math.max(0, Math.round(safeBase))
  }

  const markupType = String(tier.markupType ?? tier.markup_type ?? 'none').toLowerCase()
  const rawMarkupValue = Number(tier.markupValue ?? tier.markup_value ?? 0)
  const markupValue = Number.isFinite(rawMarkupValue) ? rawMarkupValue : 0
  const rawRoundingUnit = Number(tier.roundingUnit ?? tier.rounding_unit ?? 0)
  const roundingUnit = Number.isFinite(rawRoundingUnit) && rawRoundingUnit > 0 ? rawRoundingUnit : 0

  let result = safeBase
  if (markupType === 'percent') {
    result = Math.round(safeBase * (1 + markupValue / 100))
  } else if (markupType === 'fixed') {
    result = Math.round(safeBase + markupValue)
  } else {
    result = Math.round(safeBase)
  }

  if (roundingUnit > 0) {
    result = Math.round(result / roundingUnit) * roundingUnit
  }

  return Math.max(0, Math.round(result))
}

export function resolveProductPrice(product, activeTier = null) {
  const rawRegular = Number(product?.basePrice ?? product?.price ?? product?.unitPrice)
  const regularPrice = Number.isFinite(rawRegular) ? Math.max(0, rawRegular) : 0

  if (!activeTier) {
    const rawPromo = product?.promoPrice ?? product?.promo_price
    const promoVal = rawPromo !== null && rawPromo !== undefined && rawPromo !== '' ? Number(rawPromo) : Number.NaN
    const isPromoApplied = Number.isFinite(promoVal) && promoVal > 0 && promoVal < regularPrice

    return {
      effectivePrice: isPromoApplied ? promoVal : regularPrice,
      regularPrice,
      promoPrice: isPromoApplied ? promoVal : null,
      isPromoApplied,
      isTierPrice: false,
      isOverride: false,
    }
  }

  const tierSyncId = String(
    activeTier.syncId ?? activeTier.sync_id ?? activeTier.id ?? '',
  )
    .trim()
    .toLowerCase()

  const tierPrices = Array.isArray(product?.tierPrices)
    ? product.tierPrices
    : Array.isArray(product?.tier_prices)
      ? product.tier_prices
      : []

  if (tierSyncId && tierPrices.length > 0) {
    const matched = tierPrices.find((entry) => {
      const id = String(entry?.priceTierSyncId ?? entry?.price_tier_sync_id ?? '')
        .trim()
        .toLowerCase()
      return id === tierSyncId
    })

    if (matched && matched.price !== null && matched.price !== undefined && Number.isFinite(Number(matched.price))) {
      return {
        effectivePrice: Math.max(0, Math.round(Number(matched.price))),
        regularPrice,
        promoPrice: null,
        isPromoApplied: false,
        isTierPrice: true,
        isOverride: Boolean(matched.isOverride ?? matched.is_override),
      }
    }
  }

  return {
    effectivePrice: calculateMarkupPrice(regularPrice, activeTier),
    regularPrice,
    promoPrice: null,
    isPromoApplied: false,
    isTierPrice: true,
    isOverride: false,
  }
}
