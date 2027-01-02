import { apiRequest } from '@/services/cloud/apiClient'
import { getToken } from '@/services/cloud/tokenRepository'

async function resolveBearerToken(explicitToken) {
  if (explicitToken) return explicitToken
  try {
    return await getToken()
  } catch {
    return null
  }
}

function normalizeApiError(error, fallbackMessage) {
  if (!error) {
    return { code: 'UNKNOWN_ERROR', status: 0, message: fallbackMessage }
  }
  if (error.status === 404 || error.status === 501) {
    return {
      code: 'ENDPOINT_NOT_AVAILABLE',
      status: error.status,
      message:
        'Endpoint manajemen pengguna & kode login kasir belum tersedia di server. Silakan perbarui backend terlebih dahulu.',
    }
  }
  if (error.status === 403) {
    return {
      code: error.code || 'FORBIDDEN',
      status: 403,
      message: error.message || 'Hanya Pemilik (Owner) bisnis yang dapat mengelola pengguna & kasir.',
    }
  }
  if (error.status === 0 || error.code === 'NETWORK_ERROR') {
    return {
      code: 'NETWORK_ERROR',
      status: 0,
      message: 'Tidak dapat terhubung ke server. Periksa koneksi internet Anda lalu coba lagi.',
    }
  }
  return {
    code: error.code || `HTTP_${error.status ?? 0}`,
    status: error.status ?? 0,
    message: error.message || fallbackMessage,
  }
}

export function normalizeMember(raw) {
  if (!raw || typeof raw !== 'object') return null
  const id = raw.id ?? raw.user_id
  if (id === undefined || id === null) return null

  return {
    id,
    name: String(raw.name ?? '').trim() || 'Tanpa Nama',
    email: String(raw.email ?? '').trim(),
    role: String(raw.role ?? 'member').toLowerCase(),
    outletId: raw.outlet_id ?? raw.outletId ?? null,
    outletName: raw.outlet_name ?? raw.outletName ?? null,
    emailVerified: Boolean(raw.email_verified ?? raw.emailVerified ?? raw.email_verified_at),
    joinedAt: raw.joined_at ?? raw.joinedAt ?? raw.created_at ?? null,
  }
}

export function normalizeOutlet(raw) {
  if (!raw || typeof raw !== 'object') return null
  if (raw.id === undefined || raw.id === null) return null
  return {
    id: raw.id,
    name: String(raw.name ?? 'Outlet').trim(),
    isPrimary: Boolean(raw.is_primary ?? raw.isPrimary),
  }
}

export function normalizeInvitation(raw) {
  if (!raw || typeof raw !== 'object') return null
  if (raw.id === undefined || raw.id === null) return null
  return {
    id: raw.id,
    email: String(raw.email ?? '').trim(),
    role: String(raw.role ?? 'cashier').toLowerCase(),
    outletId: raw.outlet_id ?? raw.outletId ?? null,
    outletName: raw.outlet_name ?? raw.outletName ?? null,
    status: String(raw.status ?? 'pending').toLowerCase(),
    expiresAt: raw.expires_at ?? raw.expiresAt ?? null,
  }
}

/**
 * GET /api/mobile/businesses/{businessId}/members
 */
export async function fetchBusinessMembers({
  businessId,
  token = null,
  request = apiRequest,
} = {}) {
  const authToken = await resolveBearerToken(token)
  if (!authToken || !businessId) {
    return {
      ok: false,
      members: [],
      invitations: [],
      outlets: [],
      error: { code: 'MISSING_CONTEXT', status: 0, message: 'Sesi Cloud atau bisnis aktif tidak ditemukan.' },
    }
  }

  const res = await request(`/api/mobile/businesses/${encodeURIComponent(businessId)}/members`, {
    method: 'GET',
    token: authToken,
  })

  if (!res?.ok) {
    return {
      ok: false,
      members: [],
      invitations: [],
      outlets: [],
      error: normalizeApiError(res?.error, 'Gagal memuat daftar pengguna & kasir.'),
    }
  }

  const payload = res.data?.data && typeof res.data.data === 'object' ? res.data.data : res.data || {}
  const members = (Array.isArray(payload.members) ? payload.members : [])
    .map(normalizeMember)
    .filter(Boolean)
  const invitations = (Array.isArray(payload.invitations) ? payload.invitations : [])
    .map(normalizeInvitation)
    .filter(Boolean)
  const outlets = (Array.isArray(payload.outlets) ? payload.outlets : [])
    .map(normalizeOutlet)
    .filter(Boolean)

  return {
    ok: true,
    members,
    invitations,
    outlets,
    error: null,
  }
}

/**
 * POST /api/mobile/businesses/{businessId}/members/{userId}/login-code
 */
export async function generateCashierLoginCode({
  businessId,
  userId,
  outletId = null,
  token = null,
  request = apiRequest,
} = {}) {
  const authToken = await resolveBearerToken(token)
  if (!authToken || !businessId || !userId) {
    return {
      ok: false,
      data: null,
      error: { code: 'MISSING_CONTEXT', status: 0, message: 'Data kasir atau bisnis tidak lengkap.' },
    }
  }

  const body = {}
  if (outletId !== null && outletId !== undefined && outletId !== '') {
    body.outlet_id = Number(outletId)
  }

  const res = await request(
    `/api/mobile/businesses/${encodeURIComponent(businessId)}/members/${encodeURIComponent(userId)}/login-code`,
    {
      method: 'POST',
      token: authToken,
      body,
    },
  )

  if (!res?.ok) {
    return {
      ok: false,
      data: null,
      error: normalizeApiError(res?.error, 'Gagal membuat kode login kasir.'),
    }
  }

  const payload = res.data?.data && typeof res.data.data === 'object' ? res.data.data : res.data || {}
  return {
    ok: true,
    data: {
      code: String(payload.code ?? '').trim(),
      userId: payload.user_id ?? userId,
      userName: payload.user_name ?? '',
      outletId: payload.outlet_id ?? outletId ?? null,
      outletName: payload.outlet_name ?? 'Outlet',
      expiresAt: payload.expires_at ?? null,
      ttlMinutes: Number(payload.ttl_minutes ?? 30),
    },
    error: null,
  }
}

/**
 * POST /api/mobile/businesses/{businessId}/invitations
 */
export async function inviteBusinessMember({
  businessId,
  email,
  role = 'cashier',
  outletId = null,
  token = null,
  request = apiRequest,
} = {}) {
  const authToken = await resolveBearerToken(token)
  if (!authToken || !businessId) {
    return {
      ok: false,
      data: null,
      error: { code: 'MISSING_CONTEXT', status: 0, message: 'Sesi Cloud tidak ditemukan.' },
    }
  }

  const body = {
    email: String(email ?? '').trim(),
    role,
  }
  if (outletId !== null && outletId !== undefined && outletId !== '') {
    body.outlet_id = Number(outletId)
  }

  const res = await request(
    `/api/mobile/businesses/${encodeURIComponent(businessId)}/invitations`,
    {
      method: 'POST',
      token: authToken,
      body,
    },
  )

  if (!res?.ok) {
    return {
      ok: false,
      data: null,
      error: normalizeApiError(res?.error, 'Gagal mengirim undangan anggota.'),
    }
  }

  return {
    ok: true,
    data: res.data?.data ?? res.data,
    error: null,
  }
}

/**
 * PATCH /api/mobile/businesses/{businessId}/members/{userId}/role
 */
export async function updateBusinessMemberRole({
  businessId,
  userId,
  role,
  outletId = null,
  token = null,
  request = apiRequest,
} = {}) {
  const authToken = await resolveBearerToken(token)
  if (!authToken || !businessId || !userId) {
    return {
      ok: false,
      error: { code: 'MISSING_CONTEXT', status: 0, message: 'Data anggota tidak lengkap.' },
    }
  }

  const body = { role }
  if (outletId !== null && outletId !== undefined && outletId !== '') {
    body.outlet_id = Number(outletId)
  }

  const res = await request(
    `/api/mobile/businesses/${encodeURIComponent(businessId)}/members/${encodeURIComponent(userId)}/role`,
    {
      method: 'PATCH',
      token: authToken,
      body,
    },
  )

  if (!res?.ok) {
    return {
      ok: false,
      error: normalizeApiError(res?.error, 'Gagal mengubah peran anggota.'),
    }
  }

  return { ok: true, data: res.data?.data ?? res.data, error: null }
}

/**
 * DELETE /api/mobile/businesses/{businessId}/members/{userId}
 */
export async function removeBusinessMember({
  businessId,
  userId,
  token = null,
  request = apiRequest,
} = {}) {
  const authToken = await resolveBearerToken(token)
  if (!authToken || !businessId || !userId) {
    return {
      ok: false,
      error: { code: 'MISSING_CONTEXT', status: 0, message: 'Data anggota tidak lengkap.' },
    }
  }

  const res = await request(
    `/api/mobile/businesses/${encodeURIComponent(businessId)}/members/${encodeURIComponent(userId)}`,
    {
      method: 'DELETE',
      token: authToken,
    },
  )

  if (!res?.ok) {
    return {
      ok: false,
      error: normalizeApiError(res?.error, 'Gagal menghapus anggota.'),
    }
  }

  return { ok: true, error: null }
}
