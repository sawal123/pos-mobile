import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
import './assets/css/main.css'

import { createApp } from 'vue'
import { createPinia } from 'pinia'

import App from './App.vue'
import { createAppRouter } from './router'
import { initializePersistence, isNativePersistenceError } from './services/database'
import {
  createLocalOperationService,
  setActiveLocalOperationService,
} from './services/database/localOperationService'
import { initializeSyncFoundation } from './services/sync'
import { resolveDeviceIdentifier } from './services/cloud/deviceIdentifier'
import { ensureCleanInstallState } from './services/localCacheService'
import {
  RESTORE_RESULT_CODE,
  createRestoreSafetyEngine,
  setActiveRestoreSafetyEngine,
} from './services/restoreSafetyEngine'
import { recoverPendingWorkspaceSwitch } from './services/cloud/businessWorkspaceService'
import { useCloudSessionStore } from './stores/cloudSessionStore'
import { usePremiumCheckoutStore } from './stores/premiumCheckoutStore'
import { usePremiumCloudBackupStore } from './stores/premiumCloudBackupStore'
import { useCloudRestoreStore } from './stores/cloudRestoreStore'
import { useSyncPushStore } from './stores/syncPushStore'
import { useSyncPullStore } from './stores/syncPullStore'
import { useSyncBootstrapStore } from './stores/syncBootstrapStore'
import { useSyncConflictStore } from './stores/syncConflictStore'
import { useSyncOrchestratorStore } from './stores/syncOrchestratorStore'
import { useSyncHealthStore } from './stores/syncHealthStore'
import { useSyncRecoveryStore } from './stores/syncRecoveryStore'
import { useSyncActivityLogStore } from './stores/syncActivityLogStore'
import { useSyncAutoSyncStore } from './stores/syncAutoSyncStore'
import { useSyncStatusStore } from './stores/syncStatusStore'
import { useSyncReconciliationStore } from './stores/syncReconciliationStore'
import { useSyncContextGuardStore } from './stores/syncContextGuardStore'
import { useThemeStore } from './stores/themeStore'
import { createRuntimeSignalService } from './services/runtime/runtimeSignalService'

export function renderNativePersistenceFatal({
  documentRef = typeof document !== 'undefined' ? document : null,
  windowRef = typeof window !== 'undefined' ? window : null,
  mountTarget = '#app',
} = {}) {
  if (!documentRef) {
    return null
  }

  const container =
    typeof mountTarget === 'string' ? documentRef.querySelector(mountTarget) : mountTarget

  if (!container) {
    return null
  }

  container.replaceChildren()
  const section = documentRef.createElement('section')
  const title = documentRef.createElement('h1')
  const message = documentRef.createElement('p')
  const warning = documentRef.createElement('p')
  const retry = documentRef.createElement('button')

  title.textContent = 'Penyimpanan Lokal Bermasalah'
  message.textContent =
    'Database perangkat tidak dapat dibuka. Untuk melindungi data transaksi, aplikasi dihentikan dan tidak akan menggunakan penyimpanan sementara.'
  warning.textContent = 'Jangan hapus data aplikasi atau uninstall sebelum data diperiksa.'
  retry.type = 'button'
  retry.textContent = 'Coba Lagi'
  retry.addEventListener('click', () => windowRef?.location?.reload())

  section.append(title, message, warning, retry)
  container.append(section)
  return section
}

export function renderWorkspaceRecoveryFatal({
  documentRef = typeof document !== 'undefined' ? document : null,
  windowRef = typeof window !== 'undefined' ? window : null,
  mountTarget = '#app',
} = {}) {
  if (!documentRef) {
    return null
  }

  const container =
    typeof mountTarget === 'string' ? documentRef.querySelector(mountTarget) : mountTarget

  if (!container) {
    return null
  }

  container.replaceChildren()
  const section = documentRef.createElement('section')
  const title = documentRef.createElement('h1')
  const message = documentRef.createElement('p')
  const warning = documentRef.createElement('p')
  const retry = documentRef.createElement('button')

  title.textContent = 'Pemulihan Ruang Kerja Diperlukan'
  message.textContent =
    'Perpindahan bisnis sebelumnya terhenti dan pemulihan otomatis tidak selesai. Untuk melindungi data transaksi, aplikasi dihentikan.'
  warning.textContent =
    'Jangan membuat transaksi baru atau beralih bisnis sebelum data diperiksa.'
  retry.type = 'button'
  retry.textContent = 'Coba Lagi'
  retry.addEventListener('click', () => windowRef?.location?.reload())

  section.append(title, message, warning, retry)
  container.append(section)
  return section
}

export function renderRestoreRecoveryFatal({
  documentRef = typeof document !== 'undefined' ? document : null,
  windowRef = typeof window !== 'undefined' ? window : null,
  mountTarget = '#app',
} = {}) {
  if (!documentRef) {
    return null
  }

  const container =
    typeof mountTarget === 'string' ? documentRef.querySelector(mountTarget) : mountTarget

  if (!container) {
    return null
  }

  container.replaceChildren()
  const section = documentRef.createElement('section')
  const title = documentRef.createElement('h1')
  const message = documentRef.createElement('p')
  const warning = documentRef.createElement('p')
  const retry = documentRef.createElement('button')

  title.textContent = 'Pemulihan Restore Diperlukan'
  message.textContent =
    'Restore data sebelumnya terhenti dan rollback otomatis tidak selesai. Untuk melindungi data transaksi, aplikasi dihentikan.'
  warning.textContent = 'Jangan buat transaksi baru sebelum data diperiksa.'
  retry.type = 'button'
  retry.textContent = 'Coba Lagi'
  retry.addEventListener('click', () => windowRef?.location?.reload())

  section.append(title, message, warning, retry)
  container.append(section)
  return section
}

export async function bootstrapApp({
  appFactory = createApp,
  piniaFactory = createPinia,
  routerFactory = createAppRouter,
  initialize = initializePersistence,
  initializeSync = initializeSyncFoundation,
  runtimeSignalFactory = createRuntimeSignalService,
  fatalPersistenceRenderer = renderNativePersistenceFatal,
  fatalRestoreRecoveryRenderer = renderRestoreRecoveryFatal,
  fatalWorkspaceRecoveryRenderer = renderWorkspaceRecoveryFatal,
  documentRef = typeof document !== 'undefined' ? document : null,
  windowRef = typeof window !== 'undefined' ? window : null,
  rootComponent = App,
  mountTarget = '#app',
} = {}) {
  const app = appFactory(rootComponent)
  const pinia = piniaFactory()

  app.use(pinia)
  if (pinia && typeof pinia === 'object' && pinia._s) {
    try {
      useThemeStore(pinia).initTheme()
    } catch {
      // non-blocking in tests with stubbed pinia
    }
  }

  let persistence

  try {
    persistence = await initialize(pinia)
  } catch (error) {
    if (!isNativePersistenceError(error)) {
      throw error
    }

    fatalPersistenceRenderer({ documentRef, windowRef, mountTarget })
    return {
      app,
      pinia,
      router: null,
      persistence: null,
      syncFoundation: null,
      runtimeSignalService: null,
      fatalPersistenceError: error,
    }
  }

  let restoreSafetyEngine = null

  if (persistence) {
    restoreSafetyEngine = createRestoreSafetyEngine({
      adapter: persistence.adapter,
      scheduler: persistence,
    })
    setActiveRestoreSafetyEngine(restoreSafetyEngine)

    let recoveryResult
    try {
      recoveryResult = await restoreSafetyEngine.recoverPendingRestore()
    } catch (error) {
      recoveryResult = {
        ok: false,
        code: RESTORE_RESULT_CODE.ROLLBACK_FAILED,
        error: error instanceof Error ? error.message : String(error ?? ''),
      }
    }

    if (!recoveryResult.ok) {
      fatalRestoreRecoveryRenderer({ documentRef, windowRef, mountTarget })
      return {
        app,
        pinia,
        router: null,
        persistence,
        syncFoundation: null,
        runtimeSignalService: null,
        restoreSafetyEngine,
        fatalRestoreRecovery: recoveryResult,
      }
    }

    // A workspace switch interrupted by a forced close is healed here, before
    // any store is hydrated or any sync can run, so the registry and the
    // materialised data always agree.
    let workspaceRecoveryResult
    try {
      workspaceRecoveryResult = await recoverPendingWorkspaceSwitch({
        adapter: persistence.adapter,
        scheduler: persistence,
      })
    } catch (error) {
      workspaceRecoveryResult = {
        ok: false,
        code: 'WORKSPACE_RECOVERY_REQUIRED',
        message: error instanceof Error ? error.message : String(error ?? ''),
      }
    }

    if (!workspaceRecoveryResult.ok) {
      fatalWorkspaceRecoveryRenderer({ documentRef, windowRef, mountTarget })
      return {
        app,
        pinia,
        router: null,
        persistence,
        syncFoundation: null,
        runtimeSignalService: null,
        restoreSafetyEngine,
        workspaceRecovery: workspaceRecoveryResult,
      }
    }

    if (persistence.adapter) {
      try {
        await ensureCleanInstallState({
          pinia,
          adapter: persistence.adapter,
          scheduler: persistence,
        })
      } catch (error) {
        console.warn('Failed to verify clean install state.', error)
      }
    }
  }

  const syncFoundation = persistence
    ? await initializeSync({
        pinia,
        adapter: persistence.adapter,
        scheduler: persistence,
      })
    : null

  const router = routerFactory()

  app.use(router)

  let runtimeSignalService = null

  // P10: hydrate cloud session and device identifier after persistence is ready.
  // Non-blocking – POS continues offline if cloud storage fails.
  if (persistence) {
    try {
      const adapter = persistence.adapter
      // Ensure device identifier is generated once and persisted
      const devId = await resolveDeviceIdentifier(adapter)
      const cloudStore = useCloudSessionStore(pinia)
      cloudStore.deviceIdentifier = devId
      // The scheduler lets a business switch flush pending writes and rehydrate
      // the reactive stores after a safe workspace swap.
      cloudStore.setPersistenceAdapter(adapter, persistence)
      // Restore token + non-sensitive cloud context (no push/pull)
      await cloudStore.hydrateFromStorage(adapter)

      if (cloudStore.isAuthenticated) {
        void cloudStore.refreshContext().catch(() => {})
      }

      if (syncFoundation?.contextGuardService) {
        const syncContextGuardStore = useSyncContextGuardStore(pinia)
        syncContextGuardStore.init({
          contextGuardService: syncFoundation.contextGuardService,
        })
      }
      if (syncFoundation?.pushService) {
        const syncPushStore = useSyncPushStore(pinia)
        syncPushStore.init({ pushService: syncFoundation.pushService })
      }
      if (syncFoundation?.pullService) {
        const syncPullStore = useSyncPullStore(pinia)
        syncPullStore.init({
          pullService: syncFoundation.pullService,
          adapter,
          scheduler: persistence,
        })
      }
      if (syncFoundation?.bootstrapService) {
        const syncBootstrapStore = useSyncBootstrapStore(pinia)
        syncBootstrapStore.init({ bootstrapService: syncFoundation.bootstrapService, adapter })
        await syncBootstrapStore.loadBootstrapState()
      }
      if (syncFoundation?.conflictService) {
        const syncConflictStore = useSyncConflictStore(pinia)
        syncConflictStore.init({ conflictService: syncFoundation.conflictService, adapter })
        await syncConflictStore.loadConflicts()
      }
      if (syncFoundation?.orchestratorService) {
        const syncOrchestratorStore = useSyncOrchestratorStore(pinia)
        syncOrchestratorStore.init({ orchestratorService: syncFoundation.orchestratorService })
      }
      if (syncFoundation?.healthService) {
        const syncHealthStore = useSyncHealthStore(pinia)
        syncHealthStore.init({ healthService: syncFoundation.healthService })
      }
      if (syncFoundation?.recoveryService) {
        const syncRecoveryStore = useSyncRecoveryStore(pinia)
        syncRecoveryStore.init({ recoveryService: syncFoundation.recoveryService })
      }
      if (syncFoundation?.reconciliationService) {
        const syncReconciliationStore = useSyncReconciliationStore(pinia)
        syncReconciliationStore.init({
          reconciliationService: syncFoundation.reconciliationService,
        })
      }
      if (syncFoundation?.activityLogService) {
        const syncActivityLogStore = useSyncActivityLogStore(pinia)
        syncActivityLogStore.init({
          activityLogService: syncFoundation.activityLogService,
          adapter,
        })
      }

      // P38: register the durable local operation journal and recover any
      // operation interrupted by a crash. This runs after hydration and after
      // the sync tracker is attached, so recovered mutations are persisted to
      // the domain stores and re-enqueued to the outbox exactly once.
      const localOperations = createLocalOperationService({
        adapter,
        scheduler: persistence,
        pinia,
      })
      setActiveLocalOperationService(localOperations)
      try {
        await localOperations.recoverPendingOperations()
      } catch (error) {
        console.error('Failed to recover interrupted local operations.', error)
      }

      // FIX: repair the missing sale relation on legacy stock movements created
      // before the cashier fix. Movements are repaired in place (same id, stock
      // untouched, queue payload updated) and any unprovable relation is left
      // untouched for manual recovery.
      try {
        const legacyRepair = await localOperations.repairLegacySaleStockMovementLinks()
        if (legacyRepair.failedMovementIds.length > 0) {
          console.warn(
            `Legacy stock movement repair deferred after a queue write failure: ${legacyRepair.failedMovementIds.length}`,
          )
        }
        if (legacyRepair.manualRecoveryRequiredIds.length > 0) {
          console.warn(
            `Legacy stock movements require manual recovery: ${legacyRepair.manualRecoveryRequiredIds.length}`,
          )
        }
      } catch (error) {
        console.error('Failed to repair legacy sale stock movements.', error)
      }

      // Backfill any local catalog & transactions created while offline or in Free mode
      if (syncFoundation?.queueService) {
        try {
          const { backfillUnsyncedOfflineData } = await import(
            './services/sync/syncBackfillService'
          )
          await backfillUnsyncedOfflineData({
            pinia,
            queueService: syncFoundation.queueService,
            adapter: persistence.adapter,
          })
        } catch (error) {
          console.warn('Failed to backfill unsynced offline data.', error)
        }
      }

      // P22: Single shared runtime signal bridge for native & browser events
      runtimeSignalService = runtimeSignalFactory()
      runtimeSignalService.subscribe((event) => {
        if (event.type !== 'app-state' || event.transition !== 'pause') {
          return
        }

        void Promise.resolve()
          .then(() => persistence.flush())
          .catch((error) => {
            console.error('Failed to flush persistence when app entered background.', error)
          })
      })
      try {
        await runtimeSignalService.start()
      } catch {
        // Startup failure does not block POS startup (fail-closed)
      }

      if (syncFoundation?.autoSyncService) {
        const syncAutoSyncStore = useSyncAutoSyncStore(pinia)
        syncAutoSyncStore.init({
          autoSyncService: syncFoundation.autoSyncService,
          runtimeSignalService,
        })
        syncAutoSyncStore.startListeners()
      }
      if (syncFoundation?.statusService) {
        const syncStatusStore = useSyncStatusStore(pinia)
        syncStatusStore.init({
          statusService: syncFoundation.statusService,
          runtimeSignalService,
        })
        syncStatusStore.startListeners()
        void syncStatusStore.refresh()
      }

      // PREM-M06A: gate Cloud Backup by the shared runtime signal so an offline
      // device never POSTs. Non-blocking: a failure never stops POS startup.
      const cloudBackupStore = usePremiumCloudBackupStore(pinia)
      cloudBackupStore.init({ runtimeSignalService, adapter, scheduler: persistence })

      // PREM-M06B3: Cloud Restore downloads through the same runtime signal and
      // delegates every destructive step to the restore safety engine.
      const cloudRestoreStore = useCloudRestoreStore(pinia)
      cloudRestoreStore.init({ runtimeSignalService, engine: restoreSafetyEngine })

      // PREM-M04: restore a pending Premium payment (display only — never
      // "paid") and gate payment polling with the shared runtime signal.
      // Non-blocking: a failure never stops POS startup.
      const premiumCheckoutStore = usePremiumCheckoutStore(pinia)
      premiumCheckoutStore.setPersistenceAdapter(adapter)
      premiumCheckoutStore.init({ runtimeSignalService })
      try {
        await premiumCheckoutStore.hydratePending()
      } catch {
        // non-blocking
      }
    } catch {
      // Never block POS startup on cloud errors
    }
  }

  app.mount(mountTarget)

  return {
    app,
    pinia,
    router,
    persistence,
    syncFoundation,
    runtimeSignalService,
    restoreSafetyEngine,
  }
}

if (!import.meta.env.VITEST) {
  void bootstrapApp()
}
