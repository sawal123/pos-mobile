import { defineStore } from 'pinia'
import { ref } from 'vue'
import { createSyncPushService } from '@/services/sync/syncPushService'
import { useCloudSessionStore } from './cloudSessionStore'
import { useSyncReconciliationStore } from './syncReconciliationStore'

export const useSyncPushStore = defineStore('syncPush', () => {
  const cloudStore = useCloudSessionStore()
  const loading = ref(false)
  const pendingCount = ref(0)
  const lastResult = ref(null)
  const lastError = ref(null)

  let _pushService = null
  let _adapter = null
  let _scheduler = null

  function init({ pushService = null, adapter = null, scheduler = null } = {}) {
    if (pushService) {
      _pushService = pushService
    } else if (adapter) {
      _adapter = adapter
      _scheduler = scheduler
      const reconStore = useSyncReconciliationStore()
      _pushService = createSyncPushService({
        adapter,
        scheduler,
        cloudStore,
        reconciliationService: reconStore.getReconciliationService(),
        capabilityVerifier: () => cloudStore.ensureVerifiedContext(),
        onAuthorizationRejected: () => cloudStore.refreshContext().catch(() => {}),
      })
    }
  }

  async function refreshPendingCount() {
    if (_pushService?.queueService) {
      try {
        pendingCount.value = await _pushService.queueService.countPending()
      } catch {
        // non-blocking
      }
    }
  }

  let _directPushTimer = null
  let _pendingFollowUpPush = false

  async function pushNow(options = {}) {
    if (!_pushService) {
      const activeAdapter = _adapter || cloudStore?.adapter?.value || cloudStore?.adapter
      const activeScheduler = _scheduler || cloudStore?.scheduler?.value || cloudStore?.scheduler
      if (activeAdapter) {
        const reconStore = useSyncReconciliationStore()
        _pushService = createSyncPushService({
          adapter: activeAdapter,
          scheduler: activeScheduler,
          cloudStore,
          reconciliationService: reconStore.getReconciliationService(),
          capabilityVerifier: () => cloudStore.ensureVerifiedContext(),
          onAuthorizationRejected: () => cloudStore.refreshContext().catch(() => {}),
        })
      } else {
        return {
          ok: false,
          code: 'SERVICE_NOT_INITIALIZED',
          message: 'Sync push service is not initialized.',
          error: {
            code: 'SERVICE_NOT_INITIALIZED',
            message: 'Sync push service is not initialized.',
          },
        }
      }
    }

    loading.value = true
    lastError.value = null

    try {
      // PAIR-01: owner/member devices are bound silently; a cashier without a
      // pairing code gets the pairing instruction from the precondition error.
      if (
        options.context == null &&
        cloudStore.isAuthenticated &&
        cloudStore.registeredDeviceId == null &&
        typeof cloudStore.ensureDeviceBinding === 'function'
      ) {
        try {
          await cloudStore.ensureDeviceBinding()
        } catch {
          // Non-blocking: preconditions below report the blocker.
        }
      }

      // INT-02: a cached capability contract is never permanent authorization.
      // Re-confirm it online before an authorization-sensitive push. A failed
      // re-confirmation fails closed for mutation without deleting any data.
      // `ensureVerifiedContext` covers the `legacy`, `unverified` and `revoked`
      // states and short-circuits once the contract is verified.
      if (options.refreshContext !== false && cloudStore.isAuthenticated) {
        const verification = await cloudStore.ensureVerifiedContext()

        if (!verification.ok && verification.skipped !== true) {
          const rawReason =
            typeof verification.message === 'string' ? verification.message.trim() : ''
          const detailReason =
            rawReason && !rawReason.toLowerCase().startsWith('izin sinkronisasi')
              ? rawReason
              : null
          const unverified = {
            ok: false,
            code: 'SYNC_CAPABILITIES_UNVERIFIED',
            authorizationCode: verification.code ?? 'CONTEXT_REFRESH_FAILED',
            message: detailReason
              ? `Izin sinkronisasi belum dapat diverifikasi ulang (${detailReason}). Data lokal tetap aman dan menunggu koneksi.`
              : 'Izin sinkronisasi belum dapat diverifikasi ulang. Data lokal tetap aman dan menunggu koneksi.',
            error: {
              code: 'SYNC_CAPABILITIES_UNVERIFIED',
              message: detailReason
                ? `Izin sinkronisasi belum dapat diverifikasi ulang (${detailReason}).`
                : 'Izin sinkronisasi belum dapat diverifikasi ulang.',
            },
          }
          lastResult.value = unverified
          lastError.value = unverified.message
          return unverified
        }
      }

      let effectiveDeviceId = cloudStore.deviceIdentifier
      if (!effectiveDeviceId && typeof cloudStore.ensureDeviceIdentifier === 'function') {
        try {
          effectiveDeviceId = await cloudStore.ensureDeviceIdentifier()
        } catch {
          // ignore
        }
      }
      if (!effectiveDeviceId) {
        const activeAdapter = _adapter || _pushService?.adapter || cloudStore?.adapter?.value || cloudStore?.adapter
        if (activeAdapter && typeof activeAdapter.loadDeviceIdentifier === 'function') {
          try {
            effectiveDeviceId = await activeAdapter.loadDeviceIdentifier()
          } catch {
            // ignore
          }
        }
      }

      const resolvedContext = options.context ?? {
        user: cloudStore.user,
        selectedBusiness: cloudStore.selectedBusiness
          ? { ...cloudStore.selectedBusiness, id: Number(cloudStore.selectedBusiness.id) }
          : null,
        selectedOutlet: cloudStore.selectedOutlet
          ? { ...cloudStore.selectedOutlet, id: Number(cloudStore.selectedOutlet.id) }
          : null,
        cloudAccess: cloudStore.isOperationalCloudAccess,
        deviceIdentifier: effectiveDeviceId,
        registeredDeviceId: cloudStore.registeredDeviceId,
        ...(cloudStore.role != null ? { role: cloudStore.role } : {}),
        ...(cloudStore.requireDeviceRegistration === true
          ? { requireDeviceRegistration: true }
          : {}),
        syncCapabilities: cloudStore.syncCapabilities,
        capabilityState: cloudStore.capabilityState,
      }

      const result = await _pushService.pushNow({
        ...options,
        context: resolvedContext,
      })

      // Auto-stage bootstrap when first cloud push is blocked by missing bootstrap state
      if (
        !result.ok &&
        result.code === 'SYNC_BOOTSTRAP_REQUIRED' &&
        !options._autoBootstrapped &&
        (cloudStore.isOperationalCloudAccess || resolvedContext?.cloudAccess) &&
        (cloudStore.selectedBusiness?.id || resolvedContext?.selectedBusiness?.id)
      ) {
        const activeAdapter = _adapter || _pushService?.adapter || cloudStore?.adapter?.value || cloudStore?.adapter
        if (activeAdapter && typeof activeAdapter.saveSyncBootstrapState === 'function') {
          try {
            const bizId = Number(cloudStore.selectedBusiness?.id || resolvedContext?.selectedBusiness?.id)
            const outId = Number(cloudStore.selectedOutlet?.id || resolvedContext?.selectedOutlet?.id || 1)
            let devId = resolvedContext?.deviceIdentifier || cloudStore.deviceIdentifier
            if (!devId || devId === 'null' || devId === 'undefined') {
              if (activeAdapter && typeof activeAdapter.loadDeviceIdentifier === 'function') {
                devId = await activeAdapter.loadDeviceIdentifier().catch(() => null)
              }
            }
            if (devId && devId !== 'null' && devId !== 'undefined') {
              await activeAdapter.saveSyncBootstrapState({
                version: 1,
                businessId: bizId,
                outletId: outId,
                deviceIdentifier: String(devId).trim(),
                registeredDeviceId: regId ? Number(regId) : null,
                status: 'staged',
                stagedAt: new Date().toISOString(),
                source: 'push_store_auto_bootstrap',
                counts: {
                  categories: 0,
                  products: 0,
                  customers: 0,
                  expenses: 0,
                  transactions: 0,
                },
              })
            }
            const retryResult = await _pushService.pushNow({
              ...options,
              context: resolvedContext,
              _autoBootstrapped: true,
            })
            lastResult.value = retryResult
            if (retryResult.ok) {
              lastError.value = null
            } else {
              lastError.value = retryResult.error?.message ?? retryResult.message ?? 'Sync push failed'
            }
            pendingCount.value = retryResult.remaining ?? (await _pushService.queueService.countPending())
            return retryResult
          } catch (e) {
            console.warn('Auto-stage bootstrap retry failed:', e)
          }
        }
      }

      // INT-02: the push service itself refreshes role + sync_capabilities via
      // its shared `onAuthorizationRejected` hook when a 403 requires it, so
      // manual push, "Sync Semua" and auto-sync all recover identically.
      lastResult.value = result
      if (!result.ok) {
        const isOutletDenied =
          result.code === 'OUTLET_ACCESS_DENIED' ||
          result.error?.code === 'OUTLET_ACCESS_DENIED'
        lastError.value = isOutletDenied
          ? 'Akun kasir ini hanya memiliki akses untuk cabang yang ditugaskan. Perangkat ini terdaftar di cabang berbeda.'
          : (result.error?.message ?? result.message ?? 'Sync push failed')
      } else {
        lastError.value = null
      }
      pendingCount.value = result.remaining ?? (await _pushService.queueService.countPending())
      return result
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      lastError.value = msg
      return {
        ok: false,
        error: { code: 'EXCEPTION', message: msg },
      }
    } finally {
      loading.value = false
      if (_pendingFollowUpPush) {
        _pendingFollowUpPush = false
        void pushIfOnline({ delay: 150 })
      }
    }
  }

  async function pushIfOnline({ delay = 100 } = {}) {
    if (_directPushTimer) {
      clearTimeout(_directPushTimer)
      _directPushTimer = null
    }

    return new Promise((resolve) => {
      _directPushTimer = setTimeout(async () => {
        try {
          const { useBusinessStore } = await import('@/stores/businessStore')
          const { useSyncStatusStore } = await import('@/stores/syncStatusStore')
          const businessStore = useBusinessStore()
          const syncStatusStore = useSyncStatusStore()

          const isCloudMode =
            businessStore.mode === 'cloud' ||
            (cloudStore.isLinked && cloudStore.hasCloudAccess)

          if (!isCloudMode || !syncStatusStore.online) {
            resolve({ ok: false, code: 'OFFLINE_OR_NOT_CLOUD' })
            return
          }

          if (loading.value) {
            _pendingFollowUpPush = true
            resolve({ ok: true, queuedFollowUp: true })
            return
          }

          const scheduler =
            cloudStore.scheduler ?? cloudStore.getPersistenceScheduler?.()
          await scheduler?.flush?.()

          const result = await pushNow()
          if (result?.code === 'SYNC_PUSH_IN_PROGRESS') {
            _pendingFollowUpPush = true
          }
          await syncStatusStore.refresh()
          resolve(result)
        } catch (err) {
          resolve({ ok: false, error: err })
        }
      }, delay)
    })
  }

  async function listPendingItems(options = {}) {
    if (_pushService?.queueService?.listPending) {
      try {
        return await _pushService.queueService.listPending(options)
      } catch (err) {
        console.error('Failed to list pending items from queueService', err)
      }
    }
    if (_adapter?.listSyncQueueItems) {
      try {
        return await _adapter.listSyncQueueItems(options)
      } catch (err) {
        console.error('Failed to list pending items from adapter', err)
      }
    }
    try {
      const { resolvePersistenceAdapter } = await import('@/services/database')
      const adapter = await resolvePersistenceAdapter()
      if (adapter?.listSyncQueueItems) {
        return await adapter.listSyncQueueItems(options)
      }
    } catch {
      // non-blocking
    }
    return []
  }

  async function removePendingItem(queueId) {
    if (!queueId) return { ok: false }
    try {
      if (_pushService?.queueService?.remove) {
        const res = await _pushService.queueService.remove(queueId)
        await refreshPendingCount()
        const { useSyncStatusStore } = await import('@/stores/syncStatusStore')
        await useSyncStatusStore().refresh()
        return res
      }
      if (_adapter?.deleteSyncQueueItem) {
        await _adapter.deleteSyncQueueItem(queueId)
        await refreshPendingCount()
        const { useSyncStatusStore } = await import('@/stores/syncStatusStore')
        await useSyncStatusStore().refresh()
        return { ok: true }
      }
    } catch (err) {
      return { ok: false, error: err }
    }
    return { ok: false }
  }

  async function requeueOfflineTransactions() {
    let queueService = _pushService?.queueService
    let adapter = _adapter || cloudStore?.adapter?.value || cloudStore?.adapter
    if (!adapter) {
      try {
        const { resolvePersistenceAdapter } = await import('@/services/database')
        adapter = await resolvePersistenceAdapter()
      } catch {
        // non-blocking
      }
    }
    if (!queueService && adapter) {
      try {
        const { createSyncQueueService } = await import('@/services/sync/syncQueueService')
        queueService = createSyncQueueService({ adapter, scheduler: _scheduler })
      } catch {
        // non-blocking
      }
    }
    if (!queueService) {
      return { ok: false, count: 0, message: 'Layanan antrean sinkronisasi tidak tersedia.' }
    }

    try {
      const { backfillUnsyncedOfflineData } = await import('@/services/sync/syncBackfillService')
      const result = await backfillUnsyncedOfflineData({
        queueService,
        adapter,
      })
      const count = result?.total ?? result?.transactionsCount ?? 0

      if (adapter && typeof adapter.saveSyncBootstrapState === 'function') {
        try {
          const existingPushBinding = typeof adapter.loadSyncPushBinding === 'function'
            ? await adapter.loadSyncPushBinding()
            : null
          let devId = cloudStore.deviceIdentifier
          if (!devId || devId === 'null' || devId === 'undefined') {
            if (adapter && typeof adapter.loadDeviceIdentifier === 'function') {
              devId = await adapter.loadDeviceIdentifier().catch(() => null)
            }
          }
          if (!existingPushBinding && cloudStore.selectedBusiness?.id && devId && devId !== 'null' && devId !== 'undefined') {
            await adapter.saveSyncBootstrapState({
              version: 1,
              businessId: Number(cloudStore.selectedBusiness.id),
              outletId: Number(cloudStore.selectedOutlet?.id || 1),
              deviceIdentifier: String(devId).trim(),
              registeredDeviceId: cloudStore.registeredDeviceId ? Number(cloudStore.registeredDeviceId) : null,
              status: 'staged',
              stagedAt: new Date().toISOString(),
              source: 'requeue_offline',
              counts: {
                categories: 0,
                products: 0,
                customers: 0,
                expenses: 0,
                transactions: 0,
              },
            })
          }
        } catch (e) {
          console.warn('Auto-stage bootstrap on requeue failed:', e)
        }
      }

      await refreshPendingCount()
      const { useSyncStatusStore } = await import('@/stores/syncStatusStore')
      await useSyncStatusStore().refresh()

      return { ok: true, count }
    } catch (err) {
      return { ok: false, count: 0, message: err?.message || String(err) }
    }
  }

  return {
    loading,
    pendingCount,
    lastResult,
    lastError,
    init,
    refreshPendingCount,
    pushNow,
    pushIfOnline,
    listPendingItems,
    removePendingItem,
    requeueOfflineTransactions,
    getPushService: () => _pushService,
  }
})
