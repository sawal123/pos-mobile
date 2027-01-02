import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { mount } from '@vue/test-utils'

import {
  compareSemver,
  evaluateAppUpdate,
  openAppUpdateStore,
} from '@/services/cloud/appVersionService'
import { useAppUpdateStore } from '@/stores/appUpdateStore'
import AppUpdateModal from '@/components/base/AppUpdateModal.vue'
import { PLAY_STORE_URL } from '@/constants/appInfo'

describe('App Update / Force Update (Opsi 1: Backend Version Check + Play Store)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    window.localStorage.clear()
  })

  it('compareSemver compares semantic version strings accurately', () => {
    expect(compareSemver('0.0.16', '0.0.17')).toBe(-1)
    expect(compareSemver('0.0.17', '0.0.17')).toBe(0)
    expect(compareSemver('1.2.0', '1.1.9')).toBe(1)
    expect(compareSemver('v0.0.16', '0.0.16')).toBe(0)
  })

  it('evaluateAppUpdate classifies up_to_date, optional, and required updates', () => {
    const installed = { version: '0.0.16', versionCode: 10018 }

    // Up to date
    const upToDate = evaluateAppUpdate(installed, {
      latest_version: '0.0.16',
      latest_version_code: 10018,
      min_version_code: 10016,
      force_update: false,
    })
    expect(upToDate.status).toBe('up_to_date')
    expect(upToDate.hasUpdate).toBe(false)
    expect(upToDate.forceUpdate).toBe(false)

    // Optional update (between min and latest)
    const optional = evaluateAppUpdate(installed, {
      latest_version: '0.0.17',
      latest_version_code: 10019,
      min_version_code: 10018,
      force_update: false,
      release_notes: 'Perbaikan performa',
    })
    expect(optional.status).toBe('optional')
    expect(optional.hasUpdate).toBe(true)
    expect(optional.forceUpdate).toBe(false)
    expect(optional.downloadUrl).toBe(PLAY_STORE_URL)

    // Required update (below min_version_code)
    const required = evaluateAppUpdate(installed, {
      latest_version: '0.0.17',
      latest_version_code: 10019,
      min_version_code: 10019,
      force_update: true,
      download_url: 'https://play.google.com/store/apps/details?id=com.netkasir.app',
    })
    expect(required.status).toBe('required')
    expect(required.hasUpdate).toBe(true)
    expect(required.forceUpdate).toBe(true)
  })

  it('fails open when offline without cached requirement, and enforces cached force update until APK is updated', async () => {
    const store = useAppUpdateStore()
    const nativeV18 = {
      capacitor: { isNativePlatform: () => true, getPlatform: () => 'android' },
      app: { getInfo: async () => ({ version: '0.0.16', build: '10018' }) },
    }

    // 1. Offline on first check -> fail-open (cashier not blocked)
    const offlineFirst = await store.checkForUpdate({
      force: true,
      ...nativeV18,
      request: async () => ({ ok: false, status: 0, data: null, error: { code: 'NETWORK_ERROR' } }),
    })
    expect(offlineFirst.ok).toBe(false)
    expect(store.isModalOpen).toBe(false)

    // 2. Online check receives force update -> modal opens and caches requirement
    const onlineForced = await store.checkForUpdate({
      force: true,
      ...nativeV18,
      request: async () => ({
        ok: true,
        status: 200,
        data: {
          latest_version: '0.0.17',
          latest_version_code: 10019,
          min_version_code: 10019,
          force_update: true,
          release_notes: 'Wajib update untuk fitur Price Tiers.',
        },
      }),
    })
    expect(onlineForced.ok).toBe(true)
    expect(store.status).toBe('required')
    expect(store.isModalOpen).toBe(true)
    expect(store.dismissOptionalUpdate()).toBe(false)

    // 3. Restart offline while still on v10018 -> cached requirement still enforces update
    setActivePinia(createPinia())
    const storeAfterRestart = useAppUpdateStore()
    await storeAfterRestart.hydrateCachedRequirement(nativeV18)
    expect(storeAfterRestart.status).toBe('required')
    expect(storeAfterRestart.isModalOpen).toBe(true)

    // 4. After updating APK to v10019 -> cache automatically clears and modal stays closed
    setActivePinia(createPinia())
    const storeAfterUpdate = useAppUpdateStore()
    const nativeV19 = {
      capacitor: { isNativePlatform: () => true, getPlatform: () => 'android' },
      app: { getInfo: async () => ({ version: '0.0.17', build: '10019' }) },
    }
    const stillForced = await storeAfterUpdate.hydrateCachedRequirement(nativeV19)
    expect(stillForced).toBe(false)
    expect(storeAfterUpdate.isModalOpen).toBe(false)
  })

  it('openAppUpdateStore uses Capacitor Browser on native and window.open on web', async () => {
    const browserOpen = vi.fn().mockResolvedValue(undefined)
    const openedNative = await openAppUpdateStore(PLAY_STORE_URL, {
      capacitor: { isNativePlatform: () => true },
      browser: { open: browserOpen },
    })
    expect(openedNative).toBe(true)
    expect(browserOpen).toHaveBeenCalledWith({ url: PLAY_STORE_URL })

    const windowOpen = vi.fn()
    const openedWeb = await openAppUpdateStore(PLAY_STORE_URL, {
      capacitor: { isNativePlatform: () => false },
      windowRef: { open: windowOpen },
    })
    expect(openedWeb).toBe(true)
    expect(windowOpen).toHaveBeenCalledWith(PLAY_STORE_URL, '_blank', 'noopener,noreferrer')
  })

  it('AppUpdateModal blocks dismissal on forceUpdate and allows dismissal on optional update', async () => {
    const store = useAppUpdateStore()
    const openStoreSpy = vi.spyOn(store, 'openStore').mockResolvedValue(true)

    // Force update mode
    store.applyEvaluation({
      status: 'required',
      hasUpdate: true,
      forceUpdate: true,
      currentVersion: '0.0.16',
      currentVersionCode: 10018,
      latestVersion: '0.0.17',
      latestVersionCode: 10019,
      minVersionCode: 10019,
      downloadUrl: PLAY_STORE_URL,
      releaseNotes: 'Wajib update keamanan sync.',
    })

    const wrapper = mount(AppUpdateModal, {
      global: {
        stubs: { Teleport: true },
      },
    })

    expect(wrapper.find('[data-testid="app-update-modal"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="app-update-later-btn"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="app-update-release-notes"]').text()).toContain(
      'Wajib update keamanan sync.',
    )

    await wrapper.find('[data-testid="app-update-confirm-btn"]').trigger('click')
    expect(openStoreSpy).toHaveBeenCalledTimes(1)

    // Optional update mode
    store.applyEvaluation({
      status: 'optional',
      hasUpdate: true,
      forceUpdate: false,
      currentVersion: '0.0.16',
      currentVersionCode: 10018,
      latestVersion: '0.0.17',
      latestVersionCode: 10019,
      minVersionCode: 10018,
      downloadUrl: PLAY_STORE_URL,
      releaseNotes: '',
    })
    await wrapper.vm.$nextTick()

    expect(wrapper.find('[data-testid="app-update-later-btn"]').exists()).toBe(true)
    await wrapper.find('[data-testid="app-update-later-btn"]').trigger('click')
    expect(store.isModalOpen).toBe(false)
  })
})
