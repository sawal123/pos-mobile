/**
 * Cloud authentication service.
 *
 * Handles:
 * - POST /api/v2/auth/login
 * - GET  /api/auth/me
 * - DELETE /api/auth/logout
 * - GET  /api/mobile/context
 * - POST /api/mobile/devices
 * - POST /api/v2/auth/register
 * - POST /api/v2/auth/otp/verify
 * - POST /api/v2/auth/otp/resend
 * - POST /api/v2/auth/google
 * - POST /api/v2/auth/reauthenticate
 * - POST /api/v2/auth/google/link
 * - GET  /api/v2/auth/me
 * - POST /api/v2/auth/password/forgot
 * - POST /api/v2/auth/password/reset
 * - POST /api/v2/auth/email/change/request
 * - POST /api/v2/auth/email/change/verify
 *
 * Does NOT implement:
 * - 2FA completion flow
 * - Sync push/pull
 */

import { apiRequest } from './apiClient'

const PENDING_REGISTRATION_STORAGE_KEY = 'cloud_pending_registration_v2'
const REGISTRATION_KEY_TTL_MS = 15 * 60 * 1000
let inMemoryPendingRegistration = null
const registrationKeys = new Map()
let registrationFingerprintSecret = null

function createIdempotencyKey() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID()

  const bytes = new Uint8Array(16)
  globalThis.crypto?.getRandomValues?.(bytes)
  if (bytes.some((byte) => byte !== 0)) {
    bytes[6] = (bytes[6] & 0x0f) | 0x40
    bytes[8] = (bytes[8] & 0x3f) | 0x80
    const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
  }

  throw new Error('Secure random source unavailable')
}

function getRegistrationFingerprintSecret() {
  if (registrationFingerprintSecret) return registrationFingerprintSecret
  if (!globalThis.crypto?.getRandomValues) {
    throw new Error('Secure random source unavailable')
  }
  registrationFingerprintSecret = new Uint8Array(32)
  globalThis.crypto.getRandomValues(registrationFingerprintSecret)
  return registrationFingerprintSecret
}

async function keyedPayloadDigest(payload) {
  if (!globalThis.crypto?.subtle || typeof TextEncoder === 'undefined') {
    throw new Error('Secure digest unavailable')
  }
  const cryptoKey = await globalThis.crypto.subtle.importKey(
    'raw',
    getRegistrationFingerprintSecret(),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const canonicalPayload = JSON.stringify({
    name: payload.name,
    email: payload.email,
    password: payload.password,
    password_confirmation: payload.password_confirmation,
    business_name: payload.business_name,
  })
  const digest = await globalThis.crypto.subtle.sign(
    'HMAC',
    cryptoKey,
    new TextEncoder().encode(canonicalPayload),
  )
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

function clearExpiredRegistrationKeys() {
  const now = Date.now()
  for (const [digest, entry] of registrationKeys) {
    if (entry.expiresAt <= now) registrationKeys.delete(digest)
  }
}

async function getRegistrationKey(payload, explicitKey) {
  if (explicitKey) return explicitKey
  clearExpiredRegistrationKeys()
  const digest = await keyedPayloadDigest(payload)
  const existing = registrationKeys.get(digest)
  if (existing && existing.expiresAt > Date.now()) return existing.key
  const key = createIdempotencyKey()
  registrationKeys.set(digest, { key, expiresAt: Date.now() + REGISTRATION_KEY_TTL_MS })
  return key
}

export function clearRegistrationAttemptCache() {
  registrationKeys.clear()
  registrationFingerprintSecret = null
}

function responseData(result) {
  return (
    result?.data?.data ??
    result?.data ??
    result?.error?.data?.data ??
    result?.error?.data ??
    null
  )
}

function maskEmail(email) {
  const [local, domain] = String(email ?? '').split('@')
  if (!local || !domain) return ''
  const visible = local.length <= 2 ? local.slice(0, 1) : local.slice(0, 2)
  return `${visible}${'*'.repeat(Math.max(1, local.length - visible.length))}@${domain}`
}

export function savePendingRegistrationMetadata(metadata) {
  const safe = {
    registrationId: metadata.registrationId,
    maskedEmail: metadata.maskedEmail || maskEmail(metadata.email),
    otpExpiresAt: metadata.otpExpiresAt ?? null,
    resendAvailableAt: metadata.resendAvailableAt ?? null,
  }
  inMemoryPendingRegistration = safe
  try {
    globalThis.localStorage?.setItem(PENDING_REGISTRATION_STORAGE_KEY, JSON.stringify(safe))
  } catch {
    // Storage may be unavailable in private or native webviews.
  }
  return safe
}

export function getPendingRegistrationMetadata() {
  if (inMemoryPendingRegistration) return inMemoryPendingRegistration
  try {
    const raw = globalThis.localStorage?.getItem(PENDING_REGISTRATION_STORAGE_KEY)
    if (raw) inMemoryPendingRegistration = JSON.parse(raw)
  } catch {
    inMemoryPendingRegistration = null
  }
  return inMemoryPendingRegistration
}

export function clearPendingRegistrationMetadata() {
  inMemoryPendingRegistration = null
  clearRegistrationAttemptCache()
  try {
    globalThis.localStorage?.removeItem(PENDING_REGISTRATION_STORAGE_KEY)
  } catch {
    // Best effort only.
  }
}

/**
 * Register a new Cloud account. The v2 endpoint intentionally returns a pending
 * email-verification state and never creates a local Cloud session.
 *
 * @param {object} payload
 * @param {string} payload.name
 * @param {string} payload.email
 * @param {string} payload.password
 * @param {string} [payload.password_confirmation]
 * @param {string} payload.business_name
 * @param {object} [options]
 * @returns {Promise<{ok: boolean, state?: string, registration?: object, error?: object}>}
 */
export async function cloudRegister({
  name,
  email,
  password,
  password_confirmation,
  business_name,
}, { idempotencyKey } = {}) {
  const payload = {
    name,
    email,
    password,
    password_confirmation: password_confirmation || password,
    business_name,
  }

  let registrationKey
  try {
    registrationKey = await getRegistrationKey(payload, idempotencyKey)
  } catch {
    return {
      ok: false,
      error: {
        status: 0,
        code: 'SECURE_RANDOM_UNAVAILABLE',
        message: 'Registrasi tidak dapat diproses dengan aman pada perangkat ini.',
        data: null,
      },
    }
  }

  const result = await apiRequest('/api/v2/auth/register', {
    method: 'POST',
    body: payload,
    idempotencyKey: registrationKey,
  })

  if (!result.ok) {
    return { ok: false, error: result.error }
  }

  const data = responseData(result)
  if (result.status !== 202 || !data?.registration_id || data.state !== 'pending_email') {
    return {
      ok: false,
      error: {
        status: result.status,
        code: data?.state || 'INVALID_REGISTRATION_RESPONSE',
        message: 'Respons pendaftaran tidak dapat diproses.',
        data: result.data ?? null,
      },
    }
  }

  return {
    ok: true,
    state: 'pending_email',
    registration: {
      registrationId: data.registration_id,
      maskedEmail: maskEmail(email),
      otpExpiresAt: data.otp_expires_at ?? null,
      resendAvailableAt: data.resend_available_at ?? null,
    },
  }
}

/**
 * Login with email + password using the v2 contract.
 * Only saves the returned token after a confirmed success response.
 *
 * @param {string} email
 * @param {string} password
 * @returns {Promise<{ok: boolean, token?: string, user?: object, error?: object}>}
 */
export async function cloudLogin(email, password) {
  const result = await apiRequest('/api/v2/auth/login', {
    method: 'POST',
    body: { email, password },
  })

  const data = responseData(result)

  const responseCode = String(result.data?.code ?? result.error?.code ?? '').toUpperCase()
  if (
    result.status === 202 &&
    (responseCode === 'TWO_FACTOR_REQUIRED' || data?.state === 'two_factor_required')
  ) {
    const challenge = data
    const validChallenge =
      typeof challenge?.challenge_id === 'string' &&
      challenge.challenge_id.length > 0 &&
      typeof challenge?.expires_at === 'string' &&
      Number.isFinite(Date.parse(challenge.expires_at)) &&
      Array.isArray(challenge?.methods) &&
      challenge.methods.length > 0 &&
      challenge.methods.every((method) => typeof method === 'string' && method.length > 0)

    if (!validChallenge) {
      return {
        ok: false,
        error: {
          status: 202,
          code: 'MALFORMED_TWO_FACTOR_CHALLENGE',
          message: 'Respons verifikasi dua langkah tidak valid.',
          data: null,
        },
      }
    }

    return {
      ok: false,
      state: 'two_factor_required',
      challenge,
      error: {
        status: 202,
        code: 'TWO_FACTOR_REQUIRED',
        message: 'Verifikasi dua faktor diperlukan.',
        data: result.data ?? null,
      },
    }
  }

  if (!result.ok) {
    return { ok: false, error: result.error }
  }

  const token = data?.token
  const user = data?.user

  if (!token || !isValidAuthenticatedUser(user)) {
    return {
      ok: false,
      error: {
        status: result.status,
        code: !token ? 'MISSING_TOKEN' : 'MALFORMED_LOGIN_SUCCESS',
        message: !token
          ? 'Token not returned by server'
          : 'Respons login tidak valid.',
        data: null,
      },
    }
  }

  return { ok: true, token, user }
}

/**
 * Passwordless cashier login + automatic device pairing via 6-character code.
 *
 * @param {object} params
 * @param {string} params.code
 * @param {string} params.deviceIdentifier
 * @param {string} [params.deviceName]
 * @param {string|null} [params.platform]
 * @param {string|null} [params.appVersion]
 * @param {string|null} [params.deviceModel]
 * @returns {Promise<{ok: boolean, token?: string, user?: object, businessId?: number, outletId?: number, device?: object|null, error?: object}>}
 */
export async function cloudCashierCodeLogin({
  code,
  deviceIdentifier,
  deviceName = '',
  platform = null,
  appVersion = null,
  deviceModel = null,
} = {}) {
  const normalizedCode = String(code ?? '')
    .trim()
    .replace(/[\s-]+/g, '')
    .toUpperCase()

  const result = await apiRequest('/api/v2/auth/cashier-code', {
    method: 'POST',
    body: {
      code: normalizedCode,
      device_identifier: deviceIdentifier,
      device_name: deviceName || undefined,
      platform: platform || undefined,
      app_version: appVersion || undefined,
      device_model: deviceModel || undefined,
    },
  })

  if (!result.ok) {
    return { ok: false, error: result.error }
  }

  const data = responseData(result)
  const token = data?.token
  const user = data?.user

  if (!token || !isValidAuthenticatedUser(user)) {
    return {
      ok: false,
      error: {
        status: result.status,
        code: !token ? 'MISSING_TOKEN' : 'MALFORMED_LOGIN_SUCCESS',
        message: !token
          ? 'Token not returned by server'
          : 'Respons login kasir tidak valid.',
        data: null,
      },
    }
  }

  return {
    ok: true,
    token,
    user,
    businessId: data?.business_id ?? null,
    outletId: data?.outlet_id ?? null,
    device: data?.device ?? null,
  }
}

function isValidAuthenticatedUser(user) {
  return (
    user &&
    (typeof user.id === 'string' || typeof user.id === 'number') &&
    String(user.id).trim() !== '' &&
    typeof user.name === 'string' &&
    user.name.trim() !== '' &&
    typeof user.email === 'string' &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(user.email)
  )
}

function parseTwoFactorChallenge(result) {
  const data = responseData(result)
  const challenge = data
  const validChallenge =
    typeof challenge?.challenge_id === 'string' &&
    challenge.challenge_id.trim() !== '' &&
    typeof challenge?.expires_at === 'string' &&
    Number.isFinite(Date.parse(challenge.expires_at)) &&
    Array.isArray(challenge?.methods) &&
    challenge.methods.length > 0 &&
    challenge.methods.every((method) => typeof method === 'string' && method.trim() !== '')

  if (!validChallenge) {
    return {
      ok: false,
      error: {
        status: 202,
        code: 'MALFORMED_TWO_FACTOR_CHALLENGE',
        message: 'Respons verifikasi dua langkah tidak valid.',
        data: null,
      },
    }
  }

  return {
    ok: false,
    state: 'two_factor_required',
    challenge,
    error: {
      status: 202,
      code: 'TWO_FACTOR_REQUIRED',
      message: 'Verifikasi dua faktor diperlukan.',
      data: result.data ?? null,
    },
  }
}

/**
 * Exchange one fresh Android Google ID token for a Cloud Sanctum token.
 * The assertion is never saved here; the caller owns it only for this request.
 */
export async function cloudGoogleLogin(idToken, platform = 'android') {
  if (typeof idToken !== 'string' || idToken.trim() === '') {
    return {
      ok: false,
      error: {
        status: 0,
        code: 'GOOGLE_ID_TOKEN_MISSING',
        message: 'Kredensial Google tidak tersedia.',
        data: null,
      },
    }
  }

  const clientPlatform = platform === 'android' ? 'android' : null
  if (!clientPlatform) {
    return {
      ok: false,
      error: {
        status: 0,
        code: 'UNSUPPORTED_PLATFORM',
        message: 'Login Google hanya tersedia pada aplikasi Android.',
        data: null,
      },
    }
  }

  const result = await apiRequest('/api/v2/auth/google', {
    method: 'POST',
    body: { id_token: idToken, client_platform: clientPlatform },
  })

  const responseCode = String(result?.data?.code ?? result?.error?.code ?? '').toUpperCase()
  if (result.status === 202 && responseCode === 'TWO_FACTOR_REQUIRED') {
    return parseTwoFactorChallenge(result)
  }

  if (!result.ok) return { ok: false, error: result.error }

  const data = responseData(result)
  const tokenType = data?.token_type
  const token = data?.token
  const user = data?.user

  if (
    result.status !== 200 ||
    tokenType !== 'Bearer' ||
    typeof token !== 'string' ||
    token.trim() === '' ||
    !isValidAuthenticatedUser(user)
  ) {
    return {
      ok: false,
      error: {
        status: result.status,
        code: 'MALFORMED_GOOGLE_SUCCESS',
        message: 'Respons login Google tidak valid.',
        data: null,
      },
    }
  }

  return { ok: true, token, user }
}

function parseOtpRegistration(result, fallbackEmail = '', fallbackRegistrationId = null) {
  if (!result.ok) return { ok: false, error: result.error }
  const data = responseData(result)
  return {
    ok: true,
    state: data?.state ?? 'pending_email',
    registration: {
      registrationId: data?.registration_id ?? fallbackRegistrationId,
      maskedEmail: data?.masked_email || maskEmail(fallbackEmail),
      otpExpiresAt: data?.otp_expires_at ?? null,
      resendAvailableAt: data?.resend_available_at ?? null,
    },
  }
}

/** Verify a registration OTP. This endpoint never returns a Sanctum token. */
export async function cloudVerifyOtp(registrationId, code) {
  const result = await apiRequest('/api/v2/auth/otp/verify', {
    method: 'POST',
    body: { registration_id: registrationId, code },
  })

  if (!result.ok) return { ok: false, error: result.error }
  const data = responseData(result)
  if (result.status !== 200 || data?.state !== 'verified') {
    return {
      ok: false,
      error: {
        status: result.status,
        code: data?.state || 'INVALID_OTP_RESPONSE',
        message: 'Verifikasi email belum selesai.',
        data: result.data ?? null,
      },
    }
  }
  return { ok: true, state: 'verified', provisioning: data.provisioning ?? null }
}

/** Request a fresh OTP. Server timestamps are returned to the UI unchanged. */
export async function cloudResendOtp(registrationId, email = '') {
  const result = await apiRequest('/api/v2/auth/otp/resend', {
    method: 'POST',
    body: { registration_id: registrationId },
  })

  return parseOtpRegistration(result, email, registrationId)
}

export const verifyCloudOtp = cloudVerifyOtp
export const resendCloudOtp = cloudResendOtp

/**
 * Fetch authenticated user info.
 *
 * @param {string} token
 * @returns {Promise<{ok: boolean, user?: object, error?: object}>}
 */
export async function fetchMe(token) {
  const result = await apiRequest('/api/auth/me', { token })

  if (!result.ok) {
    return { ok: false, error: result.error }
  }

  return { ok: true, user: result.data?.data ?? result.data }
}

/**
 * Fetch the v2 authentication methods for the current mobile session.
 * This is intentionally separate from the legacy fetchMe() contract.
 */
export async function fetchMobileAuthMethods(token) {
  const result = await apiRequest('/api/v2/auth/me', { token })

  if (!result.ok) return { ok: false, error: result.error }

  const data = responseData(result)
  const authenticatedUser = data?.user
  const methods = data?.authentication_methods
  const validUser = isValidAuthenticatedUser(authenticatedUser)
  const validMethods =
    Array.isArray(methods) &&
    methods.length > 0 &&
    methods.every((method) => typeof method === 'string' && method.trim() !== '')
  const validFlags =
    typeof data.email_verified === 'boolean' && typeof data.two_factor_enabled === 'boolean'

  if (result.status !== 200 || !validUser || !validMethods || !validFlags) {
    return {
      ok: false,
      error: {
        status: result.status,
        code: 'MALFORMED_AUTH_METHODS_RESPONSE',
        message: 'Respons metode autentikasi tidak valid.',
        data: null,
      },
    }
  }

  return {
    ok: true,
    user: authenticatedUser,
    emailVerified: data.email_verified === true,
    twoFactorEnabled: data.two_factor_enabled === true,
    authenticationMethods: methods.map((method) => method.trim().toLowerCase()),
  }
}

/**
 * Obtain a short-lived, single-use grant for Google account linking.
 * The raw grant is returned to the caller only so it can be held in memory.
 */
export async function cloudReauthenticateForGoogleLink(token, password, totpCode = null) {
  const body = { password }
  if (totpCode !== null && totpCode !== undefined && totpCode !== '') {
    body.totp_code = totpCode
  }

  const result = await apiRequest('/api/v2/auth/reauthenticate', {
    method: 'POST',
    body,
    token,
  })

  if (!result.ok) return { ok: false, error: result.error }

  const data = responseData(result)
  const grant = data?.reauthentication_token
  const expiresIn = data?.expires_in
  if (
    result.status !== 200 ||
    typeof grant !== 'string' ||
    grant.trim() === '' ||
    !Number.isFinite(expiresIn) ||
    expiresIn <= 0 ||
    data?.purpose !== 'google_link'
  ) {
    return {
      ok: false,
      error: {
        status: result.status,
        code: 'MALFORMED_REAUTHENTICATION_RESPONSE',
        message: 'Respons verifikasi ulang tidak valid.',
        data: null,
      },
    }
  }

  return {
    ok: true,
    reauthenticationToken: grant,
    expiresIn,
    expiresAt: Date.now() + expiresIn * 1000,
    purpose: data.purpose,
  }
}

/**
 * Link a fresh Google assertion to the existing mobile Sanctum session.
 * This endpoint never returns or replaces a Sanctum token.
 */
export async function cloudLinkGoogleAccount(
  token,
  reauthenticationToken,
  idToken,
  platform = 'android',
) {
  if (typeof reauthenticationToken !== 'string' || reauthenticationToken.trim() === '') {
    return {
      ok: false,
      error: {
        status: 0,
        code: 'REAUTHENTICATION_REQUIRED',
        message: 'Verifikasi ulang diperlukan.',
        data: null,
      },
    }
  }
  if (typeof idToken !== 'string' || idToken.trim() === '') {
    return {
      ok: false,
      error: {
        status: 0,
        code: 'GOOGLE_ID_TOKEN_MISSING',
        message: 'Kredensial Google tidak tersedia.',
        data: null,
      },
    }
  }
  if (platform !== 'android') {
    return {
      ok: false,
      error: {
        status: 0,
        code: 'UNSUPPORTED_PLATFORM',
        message: 'Account linking hanya tersedia pada aplikasi Android.',
        data: null,
      },
    }
  }

  const result = await apiRequest('/api/v2/auth/google/link', {
    method: 'POST',
    body: {
      reauthentication_token: reauthenticationToken,
      id_token: idToken,
      client_platform: platform,
    },
    token,
  })

  if (!result.ok) return { ok: false, error: result.error }

  const data = responseData(result)
  if (result.status !== 200 || data?.provider !== 'google' || typeof data?.linked !== 'boolean') {
    return {
      ok: false,
      error: {
        status: result.status,
        code: 'MALFORMED_GOOGLE_LINK_RESPONSE',
        message: 'Respons penghubungan Google tidak valid.',
        data: null,
      },
    }
  }

  return { ok: true, provider: data.provider, linked: data.linked }
}

/**
 * Fetch mobile context (business / outlet / subscription / role /
 * sync_capabilities data).
 *
 * INT-02: passing the stable `device_identifier` lets the backend return a
 * `device_context` for owner-pre-registered cashier devices. The request is
 * otherwise unchanged, so a legacy backend simply ignores the query parameter.
 *
 * @param {string} token
 * @param {object} [options]
 * @param {string|null} [options.deviceIdentifier]
 * @returns {Promise<{ok: boolean, data?: object, error?: object}>}
 */
export async function fetchMobileContext(token, { deviceIdentifier = null } = {}) {
  const query =
    typeof deviceIdentifier === 'string' && deviceIdentifier.trim().length > 0
      ? `?device_identifier=${encodeURIComponent(deviceIdentifier.trim())}`
      : ''

  const result = await apiRequest(`/api/mobile/context${query}`, { token })

  if (!result || result.ok !== true) {
    return {
      ok: false,
      error: result?.error ?? {
        status: 0,
        code: 'CONTEXT_REQUEST_FAILED',
        message: 'Mobile context request failed',
        data: null,
      },
    }
  }

  return { ok: true, data: result.data?.data ?? result.data }
}

/**
 * Register or resolve device on the server.
 *
 * @param {string} token
 * @param {object} payload
 * @param {number} payload.business_id
 * @param {number} payload.outlet_id
 * @param {string} payload.device_identifier
 * @param {string} payload.name
 * @param {'android'|'ios'|null} payload.platform
 * @returns {Promise<{ok: boolean, device?: object, error?: object}>}
 */
export async function registerDevice(token, payload) {
  const result = await apiRequest('/api/mobile/devices', {
    method: 'POST',
    body: payload,
    token,
  })

  if (!result.ok) {
    return { ok: false, error: result.error }
  }

  return { ok: true, device: result.data?.data ?? result.data }
}

/**
 * Logout from cloud.
 * Best-effort: caller must clean up local session regardless of network result.
 *
 * @param {string} token
 * @returns {Promise<{ok: boolean, networkError?: boolean}>}
 */
export async function cloudLogout(token) {
  const result = await apiRequest('/api/auth/logout', {
    method: 'DELETE',
    token,
  })

  if (!result.ok && result.error?.code === 'NETWORK_ERROR') {
    return { ok: false, networkError: true }
  }

  return { ok: result.ok }
}

/**
 * Request a password-reset email for the given account.
 * Returns a generic success message regardless of whether the email exists
 * (never reveals account existence).
 *
 * @param {string} email
 * @returns {Promise<{ok: boolean, message?: string, error?: object}>}
 */
export async function cloudForgotPassword(email) {
  const normalizedEmail = typeof email === 'string' ? email.trim() : ''
  if (!normalizedEmail) {
    return {
      ok: false,
      error: {
        status: 422,
        code: 'VALIDATION_ERROR',
        message: 'Alamat email tidak valid.',
        data: null,
      },
    }
  }

  const result = await apiRequest('/api/v2/auth/password/forgot', {
    method: 'POST',
    body: { email: normalizedEmail },
  })

  if (!result.ok) {
    return { ok: false, error: result.error }
  }

  const data = responseData(result)
  if (result.status !== 202 || data?.token || result.data?.token) {
    return {
      ok: false,
      error: {
        status: result.status,
        code: 'INVALID_FORGOT_PASSWORD_RESPONSE',
        message: 'Respons permintaan pemulihan tidak dapat diproses.',
        data: null,
      },
    }
  }

  return {
    ok: true,
    message:
      'Jika akun memenuhi syarat, instruksi pemulihan akan dikirim ke alamat email tersebut. Periksa kotak masuk dan folder spam.',
  }
}

/**
 * Reset password using the token from the password-reset email.
 * Does NOT create a session or save any token.
 *
 * @param {object} params
 * @param {string} params.email
 * @param {string} params.token
 * @param {string} params.password
 * @param {string} params.password_confirmation
 * @returns {Promise<{ok: boolean, message?: string, error?: object}>}
 */
export async function cloudResetPassword({ email, token, password, password_confirmation } = {}) {
  const normalizedEmail = typeof email === 'string' ? email.trim() : ''
  const normalizedToken = typeof token === 'string' ? token.trim() : ''

  if (!normalizedEmail || !normalizedToken || typeof password !== 'string' || !password) {
    return {
      ok: false,
      error: {
        status: 422,
        code: 'VALIDATION_ERROR',
        message: 'Data reset password tidak valid.',
        data: null,
      },
    }
  }

  if (password !== password_confirmation) {
    return {
      ok: false,
      error: {
        status: 422,
        code: 'PASSWORD_CONFIRMATION_MISMATCH',
        message: 'Konfirmasi password tidak cocok.',
        data: { errors: { password: ['Konfirmasi password tidak cocok.'] } },
      },
    }
  }

  const result = await apiRequest('/api/v2/auth/password/reset', {
    method: 'POST',
    body: {
      email: normalizedEmail,
      token: normalizedToken,
      password,
      password_confirmation,
    },
  })

  if (!result.ok) {
    return { ok: false, error: result.error }
  }

  const data = responseData(result)
  if (result.status !== 200 || data?.token || result.data?.token) {
    return {
      ok: false,
      error: {
        status: result.status,
        code: 'INVALID_RESET_PASSWORD_RESPONSE',
        message: 'Respons reset password tidak dapat diproses.',
        data: null,
      },
    }
  }

  return {
    ok: true,
    message: 'Password berhasil diubah. Silakan masuk kembali.',
  }
}

/**
 * Request an email address change for the authenticated user.
 * Requires identity proof (password, Google ID token, or TOTP code).
 *
 * @param {string} token Bearer token
 * @param {object} params
 * @param {string} params.newEmail
 * @param {string} [params.currentPassword]
 * @param {string} [params.totpCode]
 * @param {string} [params.idToken]
 * @param {string} [params.clientPlatform]
 * @returns {Promise<{ok: boolean, changeId?: string, state?: string, otpExpiresAt?: string, resendAvailableAt?: string, error?: object}>}
 */
export async function cloudRequestEmailChange(
  token,
  { newEmail, currentPassword = null, totpCode = null, idToken = null, clientPlatform = null } = {},
) {
  if (typeof token !== 'string' || token.trim() === '') {
    return {
      ok: false,
      error: {
        status: 401,
        code: 'UNAUTHENTICATED',
        message: 'Sesi Cloud belum aktif.',
        data: null,
      },
    }
  }

  const normalizedEmail = typeof newEmail === 'string' ? newEmail.trim() : ''
  if (!normalizedEmail) {
    return {
      ok: false,
      error: {
        status: 422,
        code: 'VALIDATION_ERROR',
        message: 'Alamat email baru wajib diisi.',
        data: null,
      },
    }
  }

  const body = { new_email: normalizedEmail }
  if (typeof currentPassword === 'string' && currentPassword.length > 0) {
    body.current_password = currentPassword
  }
  if (typeof idToken === 'string' && idToken.trim().length > 0) {
    body.id_token = idToken.trim()
    if (typeof clientPlatform === 'string' && clientPlatform.trim().length > 0) {
      body.client_platform = clientPlatform.trim()
    }
  }
  if (typeof totpCode === 'string' && totpCode.trim().length > 0) {
    body.totp_code = totpCode.trim()
  }

  const result = await apiRequest('/api/v2/auth/email/change/request', {
    method: 'POST',
    body,
    token,
  })

  if (!result.ok) {
    return { ok: false, error: result.error }
  }

  const data = responseData(result)
  const validChangeId = typeof data?.change_id === 'string' && data.change_id.trim().length > 0
  const validOtpExpiresAt =
    typeof data?.otp_expires_at === 'string' && Number.isFinite(Date.parse(data.otp_expires_at))
  const validResendAvailableAt =
    typeof data?.resend_available_at === 'string' &&
    Number.isFinite(Date.parse(data.resend_available_at))

  if (
    result.status !== 202 ||
    !validChangeId ||
    data?.state !== 'pending_verification' ||
    !validOtpExpiresAt ||
    !validResendAvailableAt ||
    data?.token ||
    result.data?.token
  ) {
    return {
      ok: false,
      error: {
        status: result.status,
        code: data?.state || 'INVALID_EMAIL_CHANGE_RESPONSE',
        message: 'Respons permintaan perubahan email tidak dapat diproses.',
        data: null,
      },
    }
  }

  return {
    ok: true,
    changeId: data.change_id.trim(),
    state: 'pending_verification',
    otpExpiresAt: data.otp_expires_at,
    resendAvailableAt: data.resend_available_at,
  }
}

/**
 * Verify the email change with the OTP code sent to the new email.
 *
 * @param {string} token Bearer token
 * @param {object} params
 * @param {string} params.changeId
 * @param {string} params.code
 * @returns {Promise<{ok: boolean, state?: string, reauthenticationRequired?: boolean, message?: string, error?: object}>}
 */
export async function cloudVerifyEmailChange(token, { changeId, code } = {}) {
  if (typeof token !== 'string' || token.trim() === '') {
    return {
      ok: false,
      error: {
        status: 401,
        code: 'UNAUTHENTICATED',
        message: 'Sesi Cloud belum aktif.',
        data: null,
      },
    }
  }

  const normalizedChangeId = typeof changeId === 'string' ? changeId.trim() : ''
  const normalizedCode = typeof code === 'string' ? code.trim() : ''

  if (!normalizedChangeId) {
    return {
      ok: false,
      error: {
        status: 409,
        code: 'EMAIL_CHANGE_CONFLICT',
        message: 'Permintaan perubahan email tidak valid.',
        data: null,
      },
    }
  }

  if (!/^\d{6}$/.test(normalizedCode)) {
    return {
      ok: false,
      error: {
        status: 422,
        code: 'EMAIL_CHANGE_INVALID_OTP',
        message: 'Kode verifikasi harus terdiri dari 6 digit angka.',
        data: null,
      },
    }
  }

  const result = await apiRequest('/api/v2/auth/email/change/verify', {
    method: 'POST',
    body: { change_id: normalizedChangeId, code: normalizedCode },
    token,
  })

  if (!result.ok) {
    return { ok: false, error: result.error }
  }

  const data = responseData(result)

  if (
    result.status !== 200 ||
    data?.state !== 'verified' ||
    data?.reauthentication_required !== true ||
    data?.token ||
    result.data?.token
  ) {
    return {
      ok: false,
      error: {
        status: result.status,
        code: data?.state || 'INVALID_EMAIL_VERIFY_RESPONSE',
        message: 'Respons verifikasi perubahan email tidak dapat diproses.',
        data: null,
      },
    }
  }

  return {
    ok: true,
    state: 'verified',
    reauthenticationRequired: true,
    message: 'Email berhasil diperbarui. Silakan masuk kembali.',
  }
}
