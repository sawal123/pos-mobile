import { defineStore } from 'pinia'
import { ref } from 'vue'
import { createSyncOrchestratorService } from '@/services/sync/syncOrchestratorService'
import { useCloudSessionStore } from '@/stores/cloudSessionStore'

export const useSyncOrchestratorStore = defineStore('syncOrchestrator', () => {
  const loading = ref(false)
  const lastResult = ref(null)
  const lastError = ref(null)
  const lastSyncedAt = ref(null)

  let _orchestratorService = null

  function init({
    orchestratorService = null,
    pushService = null,
    pullService = null,
    conflictService = null,
  } = {}) {
    if (orchestratorService) {
      _orchestratorService = orchestratorService
    } else if (pushService && pullService) {
      _orchestratorService = createSyncOrchestratorService({
        pushService,
        pullService,
        conflictService,
      })
    }
  }

  async function syncAll(options = {}) {
    if (loading.value === true) {
      return {
        ok: false,
        code: 'SYNC_ALREADY_IN_PROGRESS',
        stage: 'init',
        message: 'A full sync operation is already in progress.',
        error: {
          code: 'SYNC_ALREADY_IN_PROGRESS',
          message: 'A full sync operation is already in progress.',
        },
      }
    }

    if (!_orchestratorService) {
      return {
        ok: false,
        code: 'SERVICE_NOT_INITIALIZED',
        message: 'Sync orchestrator service is not initialized.',
        stage: 'init',
        error: {
          code: 'SERVICE_NOT_INITIALIZED',
          message: 'Sync orchestrator service is not initialized.',
        },
      }
    }

    loading.value = true
    lastError.value = null

    try {
      const cloudStore = useCloudSessionStore()

      if (
        options.context == null &&
        cloudStore.isAuthenticated &&
        cloudStore.registeredDeviceId == null &&
        typeof cloudStore.ensureDeviceBinding === 'function'
      ) {
        try {
          await cloudStore.ensureDeviceBinding()
        } catch {
          // Non-blocking
        }
      }

      if (cloudStore.adapter && typeof cloudStore.adapter.loadSyncPullBinding === 'function') {
        try {
          const pb = await cloudStore.adapter.loadSyncPullBinding()
          if (pb?.deviceIdentifier && pb.deviceIdentifier.trim()) {
            cloudStore.deviceIdentifier = pb.deviceIdentifier.trim()
          }
        } catch {
          // Non-blocking
        }
      }

      if (!cloudStore.deviceIdentifier && typeof cloudStore.ensureDeviceIdentifier === 'function') {
        try {
          await cloudStore.ensureDeviceIdentifier()
        } catch {
          // Non-blocking
        }
      }

      const context = options.context ?? {
        user: cloudStore.user ? { ...cloudStore.user } : null,
        selectedBusiness: cloudStore.selectedBusiness
          ? { ...cloudStore.selectedBusiness, id: Number(cloudStore.selectedBusiness.id) }
          : null,
        selectedOutlet: cloudStore.selectedOutlet
          ? { ...cloudStore.selectedOutlet, id: Number(cloudStore.selectedOutlet.id) }
          : null,
        cloudAccess: cloudStore.isOperationalCloudAccess === true,
        deviceIdentifier: cloudStore.deviceIdentifier,
        registeredDeviceId: cloudStore.registeredDeviceId,
        ...(cloudStore.role != null ? { role: cloudStore.role } : {}),
        ...(cloudStore.requireDeviceRegistration === true
          ? { requireDeviceRegistration: true }
          : {}),
        ...(cloudStore.syncCapabilities != null
          ? { syncCapabilities: cloudStore.syncCapabilities }
          : {}),
        ...(cloudStore.role != null || cloudStore.syncCapabilities != null
          ? { capabilityState: cloudStore.capabilityState }
          : {}),
      }

      const result = await _orchestratorService.syncAll({
        ...options,
        context,
      })
      lastResult.value = result

      if (result.ok && result.code === 'SYNC_ALL_COMPLETED') {
        lastSyncedAt.value = new Date().toISOString()
        lastError.value = null
      } else {
        const isOutletDenied =
          result.code === 'OUTLET_ACCESS_DENIED' ||
          result.error?.code === 'OUTLET_ACCESS_DENIED' ||
          result.pull?.code === 'OUTLET_ACCESS_DENIED' ||
          result.push?.code === 'OUTLET_ACCESS_DENIED'
        lastError.value = isOutletDenied
          ? 'Akun kasir ini hanya memiliki akses untuk cabang yang ditugaskan. Perangkat ini terdaftar di cabang berbeda.'
          : (result.error?.message ?? result.message ?? 'Sinkronisasi gagal.')
      }

      return result
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      lastError.value = msg
      const errorResult = {
        ok: false,
        code: 'EXCEPTION',
        stage: 'exception',
        message: msg,
        error: { code: 'EXCEPTION', message: msg },
      }
      lastResult.value = errorResult
      return errorResult
    } finally {
      loading.value = false
    }
  }

  return {
    loading,
    lastResult,
    lastError,
    lastSyncedAt,
    init,
    syncAll,
    getOrchestratorService: () => _orchestratorService,
  }
})

