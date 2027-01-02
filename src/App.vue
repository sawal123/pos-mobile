<script setup>
import { onBeforeUnmount, onMounted } from 'vue'
import { App as CapacitorApp } from '@capacitor/app'
import { Capacitor } from '@capacitor/core'

import AppUpdateModal from '@/components/base/AppUpdateModal.vue'
import { useAppUpdateStore } from '@/stores/appUpdateStore'

let appStateListener = null

onMounted(async () => {
  if (import.meta.env?.VITEST) return

  const appUpdateStore = useAppUpdateStore()
  await appUpdateStore.hydrateCachedRequirement()
  void appUpdateStore.checkForUpdate()

  if (Capacitor.isNativePlatform()) {
    try {
      appStateListener = await CapacitorApp.addListener('appStateChange', ({ isActive }) => {
        if (isActive) {
          void appUpdateStore.checkForUpdate()
        }
      })
    } catch {
      // Non-blocking on platforms without App listener support
    }
  }
})

onBeforeUnmount(async () => {
  if (appStateListener && typeof appStateListener.remove === 'function') {
    try {
      await appStateListener.remove()
    } catch {
      // Ignore cleanup errors
    }
    appStateListener = null
  }
})
</script>

<template>
  <RouterView />
  <AppUpdateModal />
</template>
