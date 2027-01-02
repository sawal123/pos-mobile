import { apiRequest } from '@/services/cloud/apiClient'
import { getToken } from '@/services/cloud/tokenRepository'
import { normalizePriceTier } from '@/stores/priceTierStore'

async function resolveBearerToken(explicitToken) {
  if (explicitToken) return explicitToken
  try {
    return await getToken()
  } catch {
    return null
  }
}

function normalizeError(error, fallbackMessage) {
  if (!error) return { code: 'UNKNOWN_ERROR', status: 0, message: fallbackMessage }
  if (error.status === 403) {
    return {
      code: error.code || 'FORBIDDEN',
      status: 403,
      message: error.message || 'Hanya Pemilik (Owner) yang dapat mengelola tingkatan harga.',
    }
  }
  if (error.status === 0 || error.code === 'NETWORK_ERROR') {
    return {
      code: 'NETWORK_ERROR',
      status: 0,
      message: 'Tidak dapat terhubung ke server. Periksa koneksi internet Anda.',
    }
  }
  return {
    code: error.code || `HTTP_${error.status ?? 0}`,
    status: error.status ?? 0,
    message: error.message || fallbackMessage,
  }
}

/**
 * GET /api/mobile/businesses/{businessId}/price-tiers
 */
export async function fetchPriceTiers({ businessId, token = null, request = apiRequest } = {}) {
  const authToken = await resolveBearerToken(token)
  if (!authToken || !businessId) {
    return {
      ok: false,
      tiers: [],
      presets: [],
      error: { code: 'MISSING_CONTEXT', status: 0, message: 'Sesi Cloud atau bisnis aktif tidak ditemukan.' },
    }
  }

  const res = await request(`/api/mobile/businesses/${encodeURIComponent(businessId)}/price-tiers`, {
    method: 'GET',
    token: authToken,
  })

  if (!res?.ok) {
    return {
      ok: false,
      tiers: [],
      presets: [],
      error: normalizeError(res?.error, 'Gagal memuat tingkatan harga.'),
    }
  }

  const rawList = Array.isArray(res.data?.data) ? res.data.data : Array.isArray(res.data) ? res.data : []
  const tiers = rawList.map(normalizePriceTier).filter(Boolean)
  const presets = Array.isArray(res.data?.presets) ? res.data.presets : []

  return { ok: true, tiers, presets, error: null }
}

/**
 * POST /api/mobile/businesses/{businessId}/price-tiers
 */
export async function createPriceTier({
  businessId,
  payload,
  token = null,
  request = apiRequest,
} = {}) {
  const authToken = await resolveBearerToken(token)
  if (!authToken || !businessId) {
    return {
      ok: false,
      tier: null,
      error: { code: 'MISSING_CONTEXT', status: 0, message: 'Sesi Cloud tidak ditemukan.' },
    }
  }

  const res = await request(`/api/mobile/businesses/${encodeURIComponent(businessId)}/price-tiers`, {
    method: 'POST',
    token: authToken,
    body: {
      name: String(payload.name ?? '').trim(),
      code: payload.code ? String(payload.code).trim() : null,
      markup_type: payload.markupType ?? payload.markup_type ?? 'none',
      markup_value: Number(payload.markupValue ?? payload.markup_value ?? 0),
      rounding_unit: Number(payload.roundingUnit ?? payload.rounding_unit ?? 0),
      sort_order: Number(payload.sortOrder ?? payload.sort_order ?? 0),
      is_active: payload.isActive !== undefined ? Boolean(payload.isActive) : true,
    },
  })

  if (!res?.ok) {
    return { ok: false, tier: null, error: normalizeError(res?.error, 'Gagal menambah tingkatan harga.') }
  }

  const rawTier = res.data?.data && typeof res.data.data === 'object' ? res.data.data : res.data
  return { ok: true, tier: normalizePriceTier(rawTier), error: null }
}

/**
 * PATCH /api/mobile/businesses/{businessId}/price-tiers/{priceTierId}
 */
export async function updatePriceTier({
  businessId,
  priceTierId,
  payload,
  token = null,
  request = apiRequest,
} = {}) {
  const authToken = await resolveBearerToken(token)
  if (!authToken || !businessId || !priceTierId) {
    return {
      ok: false,
      tier: null,
      error: { code: 'MISSING_CONTEXT', status: 0, message: 'Data tingkatan harga tidak lengkap.' },
    }
  }

  const res = await request(
    `/api/mobile/businesses/${encodeURIComponent(businessId)}/price-tiers/${encodeURIComponent(priceTierId)}`,
    {
      method: 'PATCH',
      token: authToken,
      body: {
        name: String(payload.name ?? '').trim(),
        code: payload.code ? String(payload.code).trim() : null,
        markup_type: payload.markupType ?? payload.markup_type ?? 'none',
        markup_value: Number(payload.markupValue ?? payload.markup_value ?? 0),
        rounding_unit: Number(payload.roundingUnit ?? payload.rounding_unit ?? 0),
        sort_order: Number(payload.sortOrder ?? payload.sort_order ?? 0),
      },
    },
  )

  if (!res?.ok) {
    return { ok: false, tier: null, error: normalizeError(res?.error, 'Gagal memperbarui tingkatan harga.') }
  }

  const rawTier = res.data?.data && typeof res.data.data === 'object' ? res.data.data : res.data
  return { ok: true, tier: normalizePriceTier(rawTier), error: null }
}

/**
 * PATCH /api/mobile/businesses/{businessId}/price-tiers/{priceTierId}/toggle
 */
export async function togglePriceTier({
  businessId,
  priceTierId,
  token = null,
  request = apiRequest,
} = {}) {
  const authToken = await resolveBearerToken(token)
  if (!authToken || !businessId || !priceTierId) {
    return {
      ok: false,
      tier: null,
      error: { code: 'MISSING_CONTEXT', status: 0, message: 'Data tingkatan harga tidak lengkap.' },
    }
  }

  const res = await request(
    `/api/mobile/businesses/${encodeURIComponent(businessId)}/price-tiers/${encodeURIComponent(priceTierId)}/toggle`,
    {
      method: 'PATCH',
      token: authToken,
    },
  )

  if (!res?.ok) {
    return { ok: false, tier: null, error: normalizeError(res?.error, 'Gagal mengubah status tingkatan harga.') }
  }

  const rawTier = res.data?.data && typeof res.data.data === 'object' ? res.data.data : res.data
  return { ok: true, tier: normalizePriceTier(rawTier), error: null }
}

/**
 * DELETE /api/mobile/businesses/{businessId}/price-tiers/{priceTierId}
 */
export async function deletePriceTier({
  businessId,
  priceTierId,
  token = null,
  request = apiRequest,
} = {}) {
  const authToken = await resolveBearerToken(token)
  if (!authToken || !businessId || !priceTierId) {
    return {
      ok: false,
      error: { code: 'MISSING_CONTEXT', status: 0, message: 'Data tingkatan harga tidak lengkap.' },
    }
  }

  const res = await request(
    `/api/mobile/businesses/${encodeURIComponent(businessId)}/price-tiers/${encodeURIComponent(priceTierId)}`,
    {
      method: 'DELETE',
      token: authToken,
    },
  )

  if (!res?.ok) {
    return { ok: false, error: normalizeError(res?.error, 'Gagal menghapus tingkatan harga.') }
  }

  return { ok: true, error: null }
}

/**
 * PUT /api/mobile/businesses/{businessId}/products/{productId}/tier-prices
 */
export async function saveProductTierPrices({
  businessId,
  productId,
  outletId = null,
  tierPrices = [],
  token = null,
  request = apiRequest,
} = {}) {
  const authToken = await resolveBearerToken(token)
  if (!authToken || !businessId || !productId) {
    return {
      ok: false,
      error: { code: 'MISSING_CONTEXT', status: 0, message: 'Data produk atau bisnis tidak lengkap.' },
    }
  }

  const body = { tier_prices: tierPrices }
  if (outletId !== null && outletId !== undefined && outletId !== '') {
    body.outlet_id = Number(outletId)
  }

  const res = await request(
    `/api/mobile/businesses/${encodeURIComponent(businessId)}/products/${encodeURIComponent(productId)}/tier-prices`,
    {
      method: 'PUT',
      token: authToken,
      body,
    },
  )

  if (!res?.ok) {
    return { ok: false, error: normalizeError(res?.error, 'Gagal menyimpan override harga produk.') }
  }

  return { ok: true, data: res.data?.data ?? res.data, error: null }
}
