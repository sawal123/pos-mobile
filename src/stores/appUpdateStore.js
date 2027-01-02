import { defineStore } from 'pinia'

import { APP_VERSION, APP_VERSION_CODE, PLAY_STORE_URL } from '@/constants/appInfo'
import {
  evaluateAppUpdate,
  fetchRemoteAppVersion,
  getInstalledAppVersion,
  openAppUpdateStore,
} from '@/services/cloud/appVersionService'

const UPDATE_CACHE_KEY = 'netkasir_app_update_cache_v1'
const CHECK_THROTTLE_MS = 5 * 60 * 1000

function readCachedRemote() {
  if (typeof window === 'undefined' || !window.localStorage) return null
  try {
    const raw = window.localStorage.getItem(UPDATE_CACHE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

function writeCachedRemote(payload) {
  if (typeof window === 'undefined' || !window.localStorage) return
  try {
    if (!payload) {
      window.localStorage.removeItem(UPDATE_CACHE_KEY)
      return
    }
    window.localStorage.setItem(UPDATE_CACHE_KEY, JSON.stringify(payload))
  } catch {
    // Ignore storage quota errors
  }
}

export const useAppUpdateStore = defineStore('appUpdate', {
  state: () => ({
    checking: false,
    status: 'idle', // 'idle' | 'up_to_date' | 'optional' | 'required'
    hasUpdate: false,
    forceUpdate: false,
    currentVersion: APP_VERSION,
    currentVersionCode: APP_VERSION_CODE,
    latestVersion: APP_VERSION,
    latestVersionCode: null,
    minVersionCode: null,
    downloadUrl: PLAY_STORE_URL,
    releaseNotes: '',
    dismissedVersionKey: null,
    lastCheckedAt: 0,
  }),
  getters: {
    versionKey(state) {
      return String(state.latestVersionCode ?? state.latestVersion ?? '')
    },
    isModalOpen(state) {
      if (state.status === 'required' || state.forceUpdate) {
        return true
      }
      if (state.status === 'optional' && state.hasUpdate) {
        const key = String(state.latestVersionCode ?? state.latestVersion ?? '')
        return key !== state.dismissedVersionKey
      }
      return false
    },
  },
  actions: {
    applyEvaluation(result) {
      this.status = result.status
      this.hasUpdate = result.hasUpdate
      this.forceUpdate = result.forceUpdate
      this.currentVersion = result.currentVersion
      this.currentVersionCode = result.currentVersionCode
      this.latestVersion = result.latestVersion
      this.latestVersionCode = result.latestVersionCode
      this.minVersionCode = result.minVersionCode
      this.downloadUrl = result.downloadUrl
      this.releaseNotes = result.releaseNotes
    },
    async hydrateCachedRequirement(deps = {}) {
      const cached = readCachedRemote()
      if (!cached) return false

      const installed = await getInstalledAppVersion(deps)
      const evaluated = evaluateAppUpdate(installed, cached)

      if (evaluated.forceUpdate) {
        this.applyEvaluation(evaluated)
        return true
      }

      // Installed APK is now up to date (or no longer forced): clear stale cache.
      writeCachedRemote(null)
      return false
    },
    async checkForUpdate({ force = false, request, capacitor, app } = {}) {
      if (this.checking) return { ok: false, skipped: true }

      const now = Date.now()
      if (!force && this.lastCheckedAt > 0 && now - this.lastCheckedAt < CHECK_THROTTLE_MS) {
        return { ok: true, skipped: true, status: this.status }
      }

      this.checking = true
      try {
        const installed = await getInstalledAppVersion({ capacitor, app })
        const platform = installed.platform === 'web' ? 'android' : installed.platform
        const response = await fetchRemoteAppVersion({ request, platform })

        if (!response.ok) {
          // Offline / unreachable: fail-open unless a force update was already cached.
          await this.hydrateCachedRequirement({ capacitor, app })
          return { ok: false, status: this.status, error: response.error }
        }

        const evaluated = evaluateAppUpdate(installed, response.data)
        this.applyEvaluation(evaluated)
        this.lastCheckedAt = Date.now()

        if (evaluated.forceUpdate) {
          writeCachedRemote(response.data)
        } else {
          writeCachedRemote(null)
        }

        return { ok: true, status: evaluated.status, result: evaluated }
      } finally {
        this.checking = false
      }
    },
    dismissOptionalUpdate() {
      if (this.forceUpdate || this.status === 'required') {
        return false
      }
      this.dismissedVersionKey = String(this.latestVersionCode ?? this.latestVersion ?? '')
      return true
    },
    async openStore(deps = {}) {
      return openAppUpdateStore(this.downloadUrl, deps)
    },
  },
})
