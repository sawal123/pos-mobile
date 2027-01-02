import { App } from '@capacitor/app'
import { Browser } from '@capacitor/browser'
import { Capacitor } from '@capacitor/core'

import { APP_VERSION, APP_VERSION_CODE, PLAY_STORE_URL } from '@/constants/appInfo'
import { apiRequest } from '@/services/cloud/apiClient'

export const APP_VERSION_ENDPOINT = '/api/mobile/version'

export function compareSemver(a, b) {
  const parse = (v) =>
    String(v ?? '')
      .trim()
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((part) => {
        const n = Number(part)
        return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0
      })

  const pa = parse(a)
  const pb = parse(b)
  const len = Math.max(pa.length, pb.length, 3)

  for (let i = 0; i < len; i += 1) {
    const na = pa[i] ?? 0
    const nb = pb[i] ?? 0
    if (na > nb) return 1
    if (na < nb) return -1
  }
  return 0
}

export async function getInstalledAppVersion({ capacitor = Capacitor, app = App } = {}) {
  const fallback = {
    version: APP_VERSION,
    versionCode: APP_VERSION_CODE,
    platform: 'web',
  }

  try {
    const isNative = typeof capacitor?.isNativePlatform === 'function' && capacitor.isNativePlatform()
    if (!isNative || typeof app?.getInfo !== 'function') {
      return fallback
    }

    const info = await app.getInfo()
    const version =
      typeof info?.version === 'string' && info.version.trim() ? info.version.trim() : APP_VERSION
    const parsedBuild = Number(info?.build)
    const versionCode =
      Number.isFinite(parsedBuild) && parsedBuild > 0 ? Math.floor(parsedBuild) : APP_VERSION_CODE
    const platform =
      typeof capacitor?.getPlatform === 'function' ? capacitor.getPlatform() : 'android'

    return {
      version,
      versionCode,
      platform,
    }
  } catch {
    return fallback
  }
}

export function normalizeDownloadUrl(url) {
  if (typeof url === 'string') {
    const trimmed = url.trim()
    if (/^(https?:\/\/|market:\/\/)/i.test(trimmed)) {
      return trimmed
    }
  }
  return PLAY_STORE_URL
}

export function evaluateAppUpdate(installed, remote) {
  const currentVersion = String(installed?.version ?? APP_VERSION).trim() || APP_VERSION
  const rawCurrentCode = Number(installed?.versionCode ?? APP_VERSION_CODE)
  const currentVersionCode =
    Number.isFinite(rawCurrentCode) && rawCurrentCode > 0
      ? Math.floor(rawCurrentCode)
      : APP_VERSION_CODE

  if (!remote || typeof remote !== 'object') {
    return {
      status: 'up_to_date',
      hasUpdate: false,
      forceUpdate: false,
      currentVersion,
      currentVersionCode,
      latestVersion: currentVersion,
      latestVersionCode: currentVersionCode,
      minVersionCode: null,
      downloadUrl: PLAY_STORE_URL,
      releaseNotes: '',
    }
  }

  const latestVersion = String(
    remote.latest_version ?? remote.latestVersion ?? currentVersion,
  ).trim()
  const rawLatestCode = Number(remote.latest_version_code ?? remote.latestVersionCode)
  const latestVersionCode =
    Number.isFinite(rawLatestCode) && rawLatestCode > 0 ? Math.floor(rawLatestCode) : null

  const minVersion = String(remote.min_version ?? remote.minVersion ?? '').trim()
  const rawMinCode = Number(remote.min_version_code ?? remote.minVersionCode)
  const minVersionCode =
    Number.isFinite(rawMinCode) && rawMinCode > 0 ? Math.floor(rawMinCode) : null

  const remoteForceFlag = Boolean(remote.force_update ?? remote.forceUpdate)
  const downloadUrl = normalizeDownloadUrl(remote.download_url ?? remote.downloadUrl)
  const releaseNotes = String(remote.release_notes ?? remote.releaseNotes ?? '').trim()

  const isBelowMin =
    minVersionCode !== null
      ? currentVersionCode < minVersionCode
      : minVersion
        ? compareSemver(currentVersion, minVersion) < 0
        : false

  const isBelowLatest =
    latestVersionCode !== null
      ? currentVersionCode < latestVersionCode
      : latestVersion
        ? compareSemver(currentVersion, latestVersion) < 0
        : false

  const forceUpdate = isBelowMin || (remoteForceFlag && isBelowLatest)
  const hasUpdate = forceUpdate || isBelowLatest
  const status = forceUpdate ? 'required' : isBelowLatest ? 'optional' : 'up_to_date'

  return {
    status,
    hasUpdate,
    forceUpdate,
    currentVersion,
    currentVersionCode,
    latestVersion: latestVersion || currentVersion,
    latestVersionCode,
    minVersionCode,
    downloadUrl,
    releaseNotes,
  }
}

export async function fetchRemoteAppVersion({
  request = apiRequest,
  platform = 'android',
} = {}) {
  const query = platform ? `?platform=${encodeURIComponent(platform)}` : ''
  const response = await request(`${APP_VERSION_ENDPOINT}${query}`, {
    method: 'GET',
  })

  if (!response?.ok || !response.data || typeof response.data !== 'object') {
    return {
      ok: false,
      data: null,
      error: response?.error ?? { code: 'VERSION_CHECK_FAILED', message: 'Gagal memeriksa versi.' },
    }
  }

  const payload =
    response.data.data && typeof response.data.data === 'object'
      ? response.data.data
      : response.data

  return {
    ok: true,
    data: payload,
    error: null,
  }
}

export async function openAppUpdateStore(
  url = PLAY_STORE_URL,
  { capacitor = Capacitor, browser = Browser, windowRef = typeof window !== 'undefined' ? window : null } = {},
) {
  const targetUrl = normalizeDownloadUrl(url)

  try {
    const isNative = typeof capacitor?.isNativePlatform === 'function' && capacitor.isNativePlatform()
    if (isNative && typeof browser?.open === 'function') {
      await browser.open({ url: targetUrl })
      return true
    }
  } catch {
    // Fallback to window.open below
  }

  if (windowRef && typeof windowRef.open === 'function') {
    windowRef.open(targetUrl, '_blank', 'noopener,noreferrer')
    return true
  }

  return false
}
