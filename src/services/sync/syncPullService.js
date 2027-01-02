import { isValidProductCode, normalizeProductCode } from '@/services/products/productCodeService'
import { pullSyncChanges } from './syncPullTransport'
import { isUuid } from './syncIdentityRegistry'
import { createSyncIdentityRegistry } from './syncIdentityRegistry'
import { createSyncQueueService } from './syncQueueService'
import { describeSyncPreconditions } from './syncPreconditions'
import { getToken } from '@/services/cloud/tokenRepository'
import { useCloudSessionStore } from '@/stores/cloudSessionStore'
import { useProductStore } from '@/stores/productStore'
import { useCashStore } from '@/stores/cashStore'
import { useCustomerStore } from '@/stores/customerStore'
import { useExpenseStore } from '@/stores/expenseStore'
import { useShiftStore } from '@/stores/shiftStore'
import { useTransactionStore } from '@/stores/transactionStore'
import { usePromoStore } from '@/stores/promoStore'
import { useVariantStore } from '@/stores/variantStore'
import { useTableStore } from '@/stores/tableStore'
import { useBusinessStore } from '@/stores/businessStore'
import { usePriceTierStore, normalizePriceTier } from '@/stores/priceTierStore'
import { normalizeTierPrices } from '@/utils/priceTierPricing'
import {
  inspectCloudFirstWorkspace,
  isTransactionMapped,
  isCashEntryMapped,
  isShiftMapped,
} from '@/services/cloud/businessContextActivation'

const KNOWN_ENTITIES = new Set([
  'categories',
  'products',
  'customers',
  'shifts',
  'sales',
  'sale_items',
  'expenses',
  'cash_ledger',
  'stock_movements',
  'promos',
  'promo_targets',
  'variant_groups',
  'dining_tables',
  'price_tiers',
])

const BASE_URL = (import.meta.env?.VITE_API_BASE_URL ?? '').replace(/\/+$/, '')

function resolveRemoteImageUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return ''
  const trimmed = rawUrl.trim()
  if (!trimmed) return ''
  if (/^(https?:\/\/|data:)/i.test(trimmed)) {
    return trimmed
  }
  if (BASE_URL) {
    return `${BASE_URL}/${trimmed.replace(/^\/+/, '')}`
  }
  return trimmed
}

export function isProductionApiConfigured(url = BASE_URL) {
  const target = (url ?? '').trim()
  if (!target) {
    return false
  }

  if (/^(https?:\/\/)?localhost([:/]|$)/i.test(target)) {
    return false
  }

  return /^https?:\/\//i.test(target)
}

function isAutoOpenShiftQueueItem(item) {
  if (!item || typeof item !== 'object') return false
  const entityType = item.entityType ?? item.entity_type
  if (entityType !== 'shift') return false
  const payload = item.payload
  if (!payload || typeof payload !== 'object') return true
  return !payload.shiftNumber || String(payload.shiftNumber) === String(payload.id)
}

function shouldIgnoreAutoOpenShift(shift, { hasLocalTransactions = false, hasLocalCash = false } = {}) {
  if (!shift || typeof shift !== 'object') return false
  if (shift.isCloudAutoShift === true) return true
  return !hasLocalTransactions && !hasLocalCash && shift.shiftNumber === null
}

function filterOperationalQueueItems(queue, { hasLocalTransactions = false, hasLocalCash = false } = {}) {
  return (Array.isArray(queue) ? queue : []).filter((item) => {
    if (!item || item.entityType === 'business' || item.entity_type === 'business') {
      return false
    }
    if (!hasLocalTransactions && !hasLocalCash && isAutoOpenShiftQueueItem(item)) {
      return false
    }
    return true
  })
}

async function verifyProvenance({
  baselineTransactionIds,
  baselineCashEntryIds,
  baselineShift,
  allRecords = [],
  serverVersionsToSave = {},
  identityMap = null,
  serverVersions = null,
  activeRegistry = null,
}) {
  if (baselineTransactionIds && baselineTransactionIds.size > 0) {
    for (const txId of baselineTransactionIds) {
      const normId = String(txId).trim().toLowerCase()
      const inAllRecords = allRecords.some(
        (r) => r.entity === 'sales' && r.data && String(r.data.sync_id).trim().toLowerCase() === normId,
      )
      const inServerVersionsToSave = Boolean(
        serverVersionsToSave && (serverVersionsToSave[`sales:${normId}`] || serverVersionsToSave[`sales:${txId}`]),
      )
      const inDurableMap = isTransactionMapped(txId, identityMap, serverVersions)
      let inRegistry = false
      if (!inAllRecords && !inServerVersionsToSave && !inDurableMap && activeRegistry) {
        try {
          inRegistry = await activeRegistry.hasSyncId('transaction', txId)
        } catch {
          inRegistry = false
        }
      }
      if (!inAllRecords && !inServerVersionsToSave && !inDurableMap && !inRegistry) {
        return { ok: false, reason: 'transactions' }
      }
    }
  }

  if (baselineCashEntryIds && baselineCashEntryIds.size > 0) {
    for (const cashId of baselineCashEntryIds) {
      const normId = String(cashId).trim().toLowerCase()
      const inAllRecords = allRecords.some(
        (r) => r.entity === 'cash_ledger' && r.data && String(r.data.sync_id).trim().toLowerCase() === normId,
      )
      const inServerVersionsToSave = Boolean(
        serverVersionsToSave && (serverVersionsToSave[`cash_ledger:${normId}`] || serverVersionsToSave[`cash_ledger:${cashId}`]),
      )
      const inDurableMap = isCashEntryMapped(cashId, identityMap, serverVersions)
      let inRegistry = false
      if (!inAllRecords && !inServerVersionsToSave && !inDurableMap && activeRegistry) {
        try {
          inRegistry = await activeRegistry.hasSyncId('cash_entry', cashId)
        } catch {
          inRegistry = false
        }
      }
      if (!inAllRecords && !inServerVersionsToSave && !inDurableMap && !inRegistry) {
        return { ok: false, reason: 'cash' }
      }
    }
  }

  const hasLocalTransactions = Boolean(baselineTransactionIds && baselineTransactionIds.size > 0)
  const hasLocalCash = Boolean(baselineCashEntryIds && baselineCashEntryIds.size > 0)
  const isActualShift = Boolean(
    baselineShift &&
      !shouldIgnoreAutoOpenShift(baselineShift, { hasLocalTransactions, hasLocalCash }) &&
      (baselineShift.id ||
        baselineShift.openedAt ||
        baselineShift.isOpen === true ||
        baselineShift.status === 'open' ||
        baselineShift.closedAt),
  )
  if (isActualShift) {
    const normId = baselineShift.id ? String(baselineShift.id).trim().toLowerCase() : ''
    const shiftNum = baselineShift.shiftNumber ? String(baselineShift.shiftNumber).trim() : ''
    const inAllRecords = allRecords.some(
      (r) =>
        r.entity === 'shifts' &&
        r.data &&
        ((normId && String(r.data.sync_id).trim().toLowerCase() === normId) ||
          (shiftNum && String(r.data.shift_number).trim() === shiftNum)),
    )
    const inServerVersionsToSave = Boolean(
      serverVersionsToSave && normId && (serverVersionsToSave[`shifts:${normId}`] || serverVersionsToSave[`shifts:${baselineShift.id}`]),
    )
    const inDurableMap = isShiftMapped(baselineShift, identityMap, serverVersions)
    let inRegistry = false
    if (!inAllRecords && !inServerVersionsToSave && !inDurableMap && activeRegistry) {
      try {
        inRegistry = normId ? await activeRegistry.hasSyncId('shift', baselineShift.id) : false
      } catch {
        inRegistry = false
      }
    }
    if (!inAllRecords && !inServerVersionsToSave && !inDurableMap && !inRegistry) {
      return { ok: false, reason: 'shift' }
    }
  }

  return { ok: true }
}

const MAX_PULL_PAGES = 1000

function normalizeRemoteIsActive(record) {
  const status = typeof record?.status === 'string' ? record.status.trim().toLowerCase() : null

  if (status) {
    return status === 'active'
  }

  const rawActive = record?.is_active ?? record?.isActive ?? record?.active
  if (rawActive === undefined || rawActive === null) {
    // Some deployed API serializers omit the status field for active rows.
    return true
  }

  if (typeof rawActive === 'boolean') return rawActive
  if (typeof rawActive === 'number') return rawActive !== 0

  const normalized = String(rawActive).trim().toLowerCase()
  if (['1', 'true', 'active', 'enabled', 'yes'].includes(normalized)) return true
  if (['0', 'false', 'inactive', 'disabled', 'no'].includes(normalized)) return false

  return false
}

/**
 * Creates the durable manual pull & apply service for Laravel /api/sync/pull.
 *
 * @param {object} [options]
 * @param {object} [options.adapter] Database persistence adapter.
 * @param {object} [options.scheduler] Serialized persistence writer / flush mechanism.
 * @param {object} [options.queueService] P9 sync queue service for conflict detection.
 * @param {object} [options.registry] P11/P13 sync identity registry.
 * @param {Function} [options.tokenFetcher] Function returning Bearer token.
 * @param {object} [options.cloudStore] Pinia CloudSessionStore.
 * @param {Function} [options.transport] Pure HTTP pull transport function.
 * @param {object} [options.stores] Object containing domain stores { productStore, customerStore, expenseStore, transactionStore }.
 * @param {object} [options.pinia] Pinia instance.
 */
export function createSyncPullService({
  adapter = null,
  scheduler = null,
  queueService = null,
  registry = null,
  tokenFetcher = null,
  cloudStore = null,
  transport = pullSyncChanges,
  stores = null,
  pinia = null,
  contextGuardService = null,
} = {}) {
  const activeRegistry =
    registry ??
    createSyncIdentityRegistry({
      adapter,
      scheduler,
    })

  const activeQueueService =
    queueService ??
    createSyncQueueService({
      adapter,
      scheduler,
    })

  let isInitialPulling = false

  function resolveStore(explicitStore, useStoreFn) {
    if (explicitStore) return explicitStore
    try {
      return pinia ? useStoreFn(pinia) : useStoreFn()
    } catch {
      return null
    }
  }

  async function resolveToken(overrideContext = {}) {
    if (overrideContext.token) return overrideContext.token
    if (typeof tokenFetcher === 'function') {
      try {
        const t = await tokenFetcher()
        if (t) return t
      } catch {
        // continue
      }
    }
    if (cloudStore?.token) return cloudStore.token
    try {
      return await getToken()
    } catch {
      return null
    }
  }

  /**
   * Performs a complete, snapshot-safe manual pull from Laravel /api/sync/pull
   * and applies changes idempotently to local Pinia stores and persistence.
   *
   * @param {object} [options]
   * @param {object} [options.context]
   * @returns {Promise<{ok: boolean, fetched?: number, applied?: number, ignored?: number, warnings?: string[], cursorBefore?: number, cursorAfter?: number, serverSequence?: number, pages?: number, error?: any, code?: string, conflict?: any}>}
   */
  async function pullNow(options = {}) {
    if (options.initialCloudRead === true) {
      if (isInitialPulling) {
        return {
          ok: false,
          code: 'INITIAL_PULL_ALREADY_IN_PROGRESS',
          message: 'Data Cloud sedang dimuat. Tunggu prosesnya selesai lalu coba lagi.',
          error: {
            code: 'INITIAL_PULL_ALREADY_IN_PROGRESS',
            message: 'Data Cloud sedang dimuat. Tunggu prosesnya selesai lalu coba lagi.',
          },
        }
      }
      isInitialPulling = true
    }

    try {
      const overrideContext = options.context ?? {}
    const activeCloudStore = resolveStore(cloudStore, useCloudSessionStore)

    const token = await resolveToken(overrideContext)
    const user = overrideContext.user ?? activeCloudStore?.user
    const selectedBusiness = overrideContext.selectedBusiness ?? activeCloudStore?.selectedBusiness
    const selectedOutlet = overrideContext.selectedOutlet ?? activeCloudStore?.selectedOutlet
    const cloudAccess = overrideContext.cloudAccess ?? activeCloudStore?.cloudAccess
    const deviceIdentifier = overrideContext.deviceIdentifier ?? activeCloudStore?.deviceIdentifier
    const registeredDeviceId =
      overrideContext.registeredDeviceId ?? activeCloudStore?.registeredDeviceId
    const role =
      overrideContext.role ??
      activeCloudStore?.role ??
      activeCloudStore?.pushPolicy?.role ??
      null
    const requireDeviceRegistration =
      overrideContext.requireDeviceRegistration ??
      (role === 'cashier' || activeCloudStore?.isCashierContext === true)

    // ── 1. Preconditions check ────────────────────────────────────────────────
    const preconditions = describeSyncPreconditions({
      token,
      user,
      selectedBusiness,
      selectedOutlet,
      cloudAccess,
      deviceIdentifier,
      registeredDeviceId,
      requireDeviceRegistration,
      role,
    })

    if (!preconditions.ok) {
      return {
        ok: false,
        code: 'PRECONDITION_FAILED',
        missing: preconditions.missing,
        message: preconditions.message,
        error: {
          code: 'PRECONDITION_FAILED',
          missing: preconditions.missing,
          message: preconditions.message,
        },
      }
    }

    // ── 1.5. P23 Context Guard Inspection ────────────────────────────────────
    const guardContext = {
      user: user ? { id: user.id } : null,
      selectedBusiness: selectedBusiness ? { id: selectedBusiness.id } : null,
      selectedOutlet: selectedOutlet ? { id: selectedOutlet.id } : null,
      cloudAccess: cloudAccess === true,
      deviceIdentifier,
      registeredDeviceId,
      role,
      requireDeviceRegistration: requireDeviceRegistration === true,
    }

    if (contextGuardService && typeof contextGuardService.inspect === 'function') {
      const guard = await contextGuardService.inspect({ context: guardContext })
      if (!guard.ok) {
        return {
          ok: false,
          code: 'SYNC_CONTEXT_GUARD_BLOCKED',
          contextGuardCode: guard.code,
          message: 'Sync pull operation blocked by context guard.',
          error: {
            code: 'SYNC_CONTEXT_GUARD_BLOCKED',
            contextGuardCode: guard.code,
          },
        }
      }
    }

    // ── 2. P12 Business Binding check ─────────────────────────────────────────
    let existingPullBinding = null
    if (adapter && typeof adapter.loadSyncPullBinding === 'function') {
      existingPullBinding = await adapter.loadSyncPullBinding()
    }
    let existingInitJournal = null
    if (adapter && typeof adapter.loadCloudInitializationJournal === 'function') {
      try {
        existingInitJournal = await adapter.loadCloudInitializationJournal()
      } catch {
        existingInitJournal = null
      }
    }

    const isInitialCloudPull = Boolean(
      options.initialCloudRead === true ||
      (existingPullBinding && existingPullBinding.mode === 'cloud_first_read' && existingPullBinding.status === 'initializing') ||
      (existingInitJournal && existingInitJournal.phase === 'initializing')
    )

    let baselineTransactionIds = new Set()
    let baselineCashEntryIds = new Set()
    let baselineShift = null

    if (adapter && typeof adapter.loadSyncPushBinding === 'function') {
      const pushBinding = await adapter.loadSyncPushBinding()
      if (!pushBinding && isInitialCloudPull) {
        if (scheduler && typeof scheduler.flush === 'function') {
          try {
            await scheduler.flush()
          } catch (err) {
            return {
              ok: false,
              code: 'CLOUD_INITIALIZATION_PERSISTENCE_PENDING',
              message: 'Local persistence has not finished. Complete recovery before loading Cloud data.',
              error: {
                code: 'CLOUD_INITIALIZATION_PERSISTENCE_PENDING',
                message: err instanceof Error ? err.message : String(err),
              },
            }
          }
        }

        let activeShiftStore = null
        try {
          activeShiftStore = resolveStore(stores?.shiftStore, useShiftStore)
        } catch {
          activeShiftStore = stores?.shiftStore ?? null
        }

        // Bersihkan sisa antrean auto-open shift agar akun Cloud baru tidak tertahan "1 Data Pending"
        try {
          const [storedTrxCheck, storedCashCheck, storedShiftCheck] = await Promise.all([
            typeof adapter.loadTransactions === 'function' ? adapter.loadTransactions() : [],
            typeof adapter.loadCashState === 'function' ? adapter.loadCashState() : null,
            typeof adapter.loadShiftState === 'function' ? adapter.loadShiftState() : null,
          ])
          const hasTrx = Array.isArray(storedTrxCheck) && storedTrxCheck.length > 0
          const hasCash = Array.isArray(storedCashCheck?.entries) && storedCashCheck.entries.length > 0
          const isAutoShiftPresent = Boolean(
            activeShiftStore?.isCloudAutoShift === true ||
              (storedShiftCheck &&
                (storedShiftCheck.isCloudAutoShift === true || storedShiftCheck.shiftNumber === null)),
          )

          if (!hasTrx && !hasCash && isAutoShiftPresent) {
            let pendingQueue = []
            if (activeQueueService && typeof activeQueueService.listPending === 'function') {
              pendingQueue = await activeQueueService.listPending({ limit: 50 })
            } else if (typeof adapter.listSyncQueueItems === 'function') {
              pendingQueue = await adapter.listSyncQueueItems({ limit: 50 })
            }
            const autoShiftItems = (Array.isArray(pendingQueue) ? pendingQueue : []).filter(
              isAutoOpenShiftQueueItem,
            )
            if (autoShiftItems.length > 0) {
              for (const item of autoShiftItems) {
                if (activeQueueService && typeof activeQueueService.remove === 'function') {
                  await activeQueueService.remove(item.id)
                } else if (typeof adapter.deleteSyncQueueItem === 'function') {
                  await adapter.deleteSyncQueueItem(item.id)
                }
              }
              if (activeShiftStore && activeShiftStore.shiftNumber === null) {
                activeShiftStore.isCloudAutoShift = true
              }
              if (scheduler && typeof scheduler.flush === 'function') {
                await scheduler.flush()
              }
            }
          }
        } catch {
          // Best-effort cleanup; workspace guard below still enforces safety.
        }

        const workspace = await inspectCloudFirstWorkspace({
          adapter,
          scheduler,
          context: guardContext,
        })
        if (!workspace.ok || !workspace.safeToInitialize) {
          return {
            ok: false,
            code: !workspace.ok
              ? 'CLOUD_INITIALIZATION_SAFETY_CHECK_FAILED'
              : 'CLOUD_INITIALIZATION_WORKSPACE_NOT_EMPTY',
            message: !workspace.ok
              ? 'Pemeriksaan keamanan ruang kerja lokal gagal. Selesaikan pemulihan sebelum memuat data Cloud.'
              : 'Data Cloud hanya dapat dimuat ke ruang kerja kosong. Data lokal Anda tidak diubah dan tetap aman.',
            error: {
              code: !workspace.ok
                ? (workspace.code || 'CLOUD_INITIALIZATION_SAFETY_CHECK_FAILED')
                : 'CLOUD_INITIALIZATION_WORKSPACE_NOT_EMPTY',
              reasons: workspace.reasons ?? [],
            },
          }
        }

        if (adapter && typeof adapter.loadTransactions === 'function') {
          try {
            const currentTrx = await adapter.loadTransactions()
            if (Array.isArray(currentTrx)) {
              for (const t of currentTrx) {
                if (t && t.id) baselineTransactionIds.add(String(t.id))
              }
            }
          } catch {
            baselineTransactionIds = new Set()
          }
        }
        if (stores?.transactionStore?.items && Array.isArray(stores.transactionStore.items)) {
          for (const t of stores.transactionStore.items) {
            if (t && t.id) baselineTransactionIds.add(String(t.id))
          }
        }

        if (adapter && typeof adapter.loadCashState === 'function') {
          try {
            const currentCash = await adapter.loadCashState()
            const entries = currentCash?.entries
            if (Array.isArray(entries)) {
              for (const e of entries) {
                if (e && e.id) baselineCashEntryIds.add(String(e.id))
              }
            }
          } catch {
            baselineCashEntryIds = new Set()
          }
        }
        if (stores?.cashStore?.entries && Array.isArray(stores.cashStore.entries)) {
          for (const e of stores.cashStore.entries) {
            if (e && e.id) baselineCashEntryIds.add(String(e.id))
          }
        }

        const hasBaseTrx = baselineTransactionIds.size > 0
        const hasBaseCash = baselineCashEntryIds.size > 0

        if (adapter && typeof adapter.loadShiftState === 'function') {
          try {
            const currentShift = await adapter.loadShiftState()
            if (
              currentShift &&
              typeof currentShift === 'object' &&
              !shouldIgnoreAutoOpenShift(currentShift, {
                hasLocalTransactions: hasBaseTrx,
                hasLocalCash: hasBaseCash,
              }) &&
              (currentShift.id || currentShift.openedAt || currentShift.isOpen === true || currentShift.status === 'open')
            ) {
              baselineShift = currentShift
            }
          } catch {
            baselineShift = null
          }
        }
        if (
          !baselineShift &&
          activeShiftStore &&
          !shouldIgnoreAutoOpenShift(activeShiftStore, {
            hasLocalTransactions: hasBaseTrx,
            hasLocalCash: hasBaseCash,
          }) &&
          (activeShiftStore.id || activeShiftStore.openedAt || activeShiftStore.isOpen === true || activeShiftStore.status === 'open')
        ) {
          baselineShift = {
            id: activeShiftStore.id,
            shiftNumber: activeShiftStore.shiftNumber,
            openedAt: activeShiftStore.openedAt,
            isOpen: activeShiftStore.isOpen,
            status: activeShiftStore.status,
            isCloudAutoShift: activeShiftStore.isCloudAutoShift,
          }
        }

        if (adapter && typeof adapter.saveCloudInitializationJournal === 'function') {
          try {
            await adapter.saveCloudInitializationJournal({
              version: 1,
              phase: 'initializing',
              businessId: selectedBusiness.id,
              outletId: selectedOutlet.id,
              deviceIdentifier,
              registeredDeviceId,
              startedAt: existingInitJournal?.startedAt || new Date().toISOString(),
              completedAt: null,
              updatedAt: new Date().toISOString(),
            })
          } catch (err) {
            return {
              ok: false,
              code: 'CLOUD_INITIALIZATION_JOURNAL_PERSIST_FAILED',
              message: 'Failed to persist the Cloud initialization journal.',
              error: {
                code: 'CLOUD_INITIALIZATION_JOURNAL_PERSIST_FAILED',
                message: err instanceof Error ? err.message : String(err),
              },
            }
          }
        }

        try {
          await adapter.saveSyncPullBinding({
            businessId: selectedBusiness.id,
            outletId: selectedOutlet.id,
            deviceIdentifier,
            registeredDeviceId,
            boundAt: existingPullBinding?.boundAt || new Date().toISOString(),
            mode: 'cloud_first_read',
            status: 'initializing',
          })
          existingPullBinding = await adapter.loadSyncPullBinding()
        } catch (err) {
          return {
            ok: false,
            code: 'SYNC_PULL_BINDING_PERSIST_FAILED',
            message: 'Failed to persist the Cloud data binding before download.',
            error: {
              code: 'SYNC_PULL_BINDING_PERSIST_FAILED',
              message: err instanceof Error ? err.message : String(err),
            },
          }
        }
      }

      if (!pushBinding) {
        if (
          existingPullBinding &&
          (isInitialCloudPull || existingPullBinding.status !== 'initializing')
        ) {
          // A durable Cloud-first read binding is sufficient for future pulls once completed.
          // Push remains independently controlled by the push binding/policy.
        } else {
          return {
            ok: false,
            code: 'SYNC_BUSINESS_NOT_BOUND',
            message:
              'Perangkat ini belum pernah memuat data Cloud. Tekan "Muat Data Cloud" untuk mengunduh dan menyimpannya ke SQLite.',
            error: {
              code: 'SYNC_BUSINESS_NOT_BOUND',
              message:
                'Perangkat ini belum pernah memuat data Cloud. Tekan "Muat Data Cloud" untuk mengunduh dan menyimpannya ke SQLite.',
            },
          }
        }
      }

      if (pushBinding && Number(pushBinding.businessId) !== Number(selectedBusiness.id)) {
        return {
          ok: false,
          code: 'SYNC_BUSINESS_BINDING_MISMATCH',
          message: `Business binding mismatch: current business ID ${selectedBusiness.id} does not match bound business ID ${pushBinding.businessId}.`,
          error: {
            code: 'SYNC_BUSINESS_BINDING_MISMATCH',
            message: `Business binding mismatch: current business ID ${selectedBusiness.id} does not match bound business ID ${pushBinding.businessId}.`,
          },
        }
      }

      // ── 2.5. Push-only workspace initial pull gate ───────────────────────────
      // A valid push binding without any pull binding is a legitimate legacy
      // workspace. It pulls through the regular snapshot-safe path (existing
      // local data is allowed; pending-outbox conflicts are enforced below), but
      // only when persistence, in-flight push and conflict state are all clean.
      // The push binding is never touched; a complete pull binding is written
      // only after the pull succeeds.
      if (pushBinding && !existingPullBinding && !isInitialCloudPull) {
        const blocked = (code, message) => ({
          ok: false,
          code,
          message,
          error: { code, message },
        })

        if (scheduler && typeof scheduler.flush === 'function') {
          try {
            await scheduler.flush()
          } catch {
            return blocked(
              'SYNC_PUSH_ONLY_PULL_PERSISTENCE_PENDING',
              'Local persistence has not finished. Complete recovery before pulling Cloud data.',
            )
          }
        }

        try {
          if (adapter && typeof adapter.loadSyncPushInflight === 'function') {
            const inflight = await adapter.loadSyncPushInflight()
            if (inflight) {
              return blocked(
                'SYNC_PUSH_ONLY_PULL_INFLIGHT_PENDING',
                'A previous push is still awaiting recovery. Resolve it before pulling Cloud data.',
              )
            }
          }
          if (adapter && typeof adapter.loadSyncConflicts === 'function') {
            const conflictState = await adapter.loadSyncConflicts()
            const conflicts = Array.isArray(conflictState?.conflicts) ? conflictState.conflicts : []
            if (conflicts.some((c) => c && c.status === 'open')) {
              return blocked(
                'SYNC_PUSH_ONLY_PULL_OPEN_CONFLICTS',
                'Resolve open sync conflicts before pulling Cloud data.',
              )
            }
          }
        } catch {
          return blocked(
            'SYNC_PUSH_ONLY_PULL_SAFETY_CHECK_FAILED',
            'Local sync safety check failed. Complete recovery before pulling Cloud data.',
          )
        }
      }
    }

    // ── 3. P13 Pull Context Binding check ─────────────────────────────────────
    if (adapter && typeof adapter.loadSyncPullBinding === 'function') {
      existingPullBinding = await adapter.loadSyncPullBinding()
      if (existingPullBinding) {
        const isMatch =
          Number(existingPullBinding.businessId) === Number(selectedBusiness.id) &&
          Number(existingPullBinding.outletId) === Number(selectedOutlet.id) &&
          String(existingPullBinding.deviceIdentifier) === String(deviceIdentifier) &&
          Number(existingPullBinding.registeredDeviceId) === Number(registeredDeviceId)

        if (!isMatch) {
          return {
            ok: false,
            code: 'SYNC_PULL_CONTEXT_MISMATCH',
            message:
              'Sync pull context mismatch: local dataset is bound to a different business/outlet/device context.',
            error: {
              code: 'SYNC_PULL_CONTEXT_MISMATCH',
              message:
                'Sync pull context mismatch: local dataset is bound to a different business/outlet/device context.',
            },
          }
        }
      }
    }

    // ── 4. Durable pull cursor ────────────────────────────────────────────────
    let pullState = null
    if (adapter && typeof adapter.loadSyncPullState === 'function') {
      pullState = await adapter.loadSyncPullState()
    }
    const cursorBefore = pullState?.cursor != null ? Number(pullState.cursor) : 0
    let currentAfter = cursorBefore
    let finalServerSequence =
      pullState?.serverSequence != null ? Number(pullState.serverSequence) : 0

    // ── 5. Paginated Fetch Loop ───────────────────────────────────────────────
    let pagesCount = 0
    let hasMore = true
    const allRecords = []

    while (hasMore) {
      if (pagesCount >= MAX_PULL_PAGES) {
        return {
          ok: false,
          code: 'PULL_PAGE_GUARD_EXCEEDED',
          message: `Pull page guard exceeded maximum allowed pages (${MAX_PULL_PAGES}).`,
          error: {
            code: 'PULL_PAGE_GUARD_EXCEEDED',
            message: `Pull page guard exceeded maximum allowed pages (${MAX_PULL_PAGES}).`,
          },
        }
      }

      const response = await transport({
        token,
        businessId: selectedBusiness.id,
        deviceIdentifier,
        after: currentAfter,
        limit: 200,
      })

      pagesCount++

      if (!response.ok) {
        const errorCode = response.error?.code ?? response.code ?? 'PULL_TRANSPORT_ERROR'
        let errorMessage = response.error?.message ?? response.message ?? 'Failed to pull changes from server.'
        if (errorCode === 'OUTLET_ACCESS_DENIED') {
          errorMessage =
            'Akun kasir ini hanya memiliki akses untuk cabang yang ditugaskan. Perangkat ini terdaftar di cabang berbeda.'
        }
        return {
          ok: false,
          code: errorCode,
          message: errorMessage,
          error: {
            code: errorCode,
            message: errorMessage,
            ...(response.error && typeof response.error === 'object' ? response.error : {}),
          },
        }
      }

      const respData = response.data?.data ?? response.data
      if (!respData || typeof respData !== 'object') {
        return {
          ok: false,
          code: 'INVALID_PULL_RESPONSE',
          message: 'Server returned invalid sync pull response structure.',
          error: { code: 'INVALID_PULL_RESPONSE', message: 'Invalid response body' },
        }
      }

      const records = respData.records
      const nextCursor = respData.next_cursor
      const serverSeq = respData.server_sequence
      const respHasMore = respData.has_more

      if (
        !Array.isArray(records) ||
        !Number.isInteger(nextCursor) ||
        nextCursor < 0 ||
        !Number.isInteger(serverSeq) ||
        serverSeq < 0 ||
        typeof respHasMore !== 'boolean'
      ) {
        return {
          ok: false,
          code: 'INVALID_PULL_RESPONSE',
          message:
            'Server returned invalid response fields (records, next_cursor, server_sequence, has_more).',
          error: { code: 'INVALID_PULL_RESPONSE', message: 'Invalid response fields' },
        }
      }

      if (nextCursor < currentAfter) {
        return {
          ok: false,
          code: 'REGRESSIVE_PULL_CURSOR',
          message: `Server returned next_cursor (${nextCursor}) which regressed before after (${currentAfter}).`,
          error: { code: 'REGRESSIVE_PULL_CURSOR', message: 'Regressive cursor' },
        }
      }

      if (respHasMore && nextCursor <= currentAfter) {
        return {
          ok: false,
          code: 'NON_ADVANCING_PULL_CURSOR',
          message: `Server returned has_more=true but next_cursor (${nextCursor}) did not advance past after (${currentAfter}).`,
          error: { code: 'NON_ADVANCING_PULL_CURSOR', message: 'Non-advancing cursor' },
        }
      }

      const tableMgmtFlag =
        respData.table_management_enabled ??
        respData.business?.table_management_enabled ??
        respData.business?.tableManagementEnabled ??
        respData.settings?.table_management_enabled ??
        response.data?.table_management_enabled ??
        response.data?.business?.table_management_enabled
      if (tableMgmtFlag !== undefined) {
        const bStore = resolveStore(stores?.businessStore, useBusinessStore)
        if (bStore && typeof bStore.setBusiness === 'function') {
          bStore.setBusiness({ table_management_enabled: Boolean(tableMgmtFlag) })
        }
      }

      for (const record of records) {
        if (
          !record ||
          typeof record !== 'object' ||
          !KNOWN_ENTITIES.has(record.entity) ||
          !Number.isInteger(record.sync_sequence) ||
          record.sync_sequence <= 0 ||
          !record.data ||
          typeof record.data !== 'object' ||
          !isUuid(record.data.sync_id) ||
          !Number.isInteger(record.data.sync_version) ||
          record.data.sync_version < 1
        ) {
          return {
            ok: false,
            code: 'INVALID_PULL_RECORD',
            message: `Server returned an invalid record: ${JSON.stringify(record)}`,
            error: { code: 'INVALID_PULL_RECORD', message: 'Invalid record shape' },
          }
        }
        if (record.entity === 'products' && record.data.barcode != null && !isValidProductCode(record.data.barcode, { allowEmpty: true })) {
          return { ok: false, code: 'INVALID_PULL_RECORD', message: 'Kode barcode produk Cloud tidak valid.', error: { code: 'INVALID_PULL_RECORD', message: 'Invalid product barcode' } }
        }
        allRecords.push(record)
      }

      currentAfter = nextCursor
      finalServerSequence = serverSeq
      hasMore = respHasMore

      if (typeof options.onProgress === 'function') {
        const pct =
          finalServerSequence > 0
            ? Math.min(78, Math.max(15, Math.round(15 + (currentAfter / finalServerSequence) * 63)))
            : 50
        options.onProgress(
          pct,
          `Mengunduh data dari Cloud... (${allRecords.length.toLocaleString('id-ID')} data)`,
        )
      }
    }

    const cursorAfter = currentAfter

    // ── 6. Resolve domain stores ──────────────────────────────────────────────
    const productStore = resolveStore(stores?.productStore, useProductStore)
    const cashStore = resolveStore(stores?.cashStore, useCashStore)
    const customerStore = resolveStore(stores?.customerStore, useCustomerStore)
    const expenseStore = resolveStore(stores?.expenseStore, useExpenseStore)
    const transactionStore = resolveStore(stores?.transactionStore, useTransactionStore)
    const shiftStore = resolveStore(stores?.shiftStore, useShiftStore)
    const promoStore = resolveStore(stores?.promoStore, usePromoStore)
    const variantStore = resolveStore(stores?.variantStore, useVariantStore)
    const tableStore = resolveStore(stores?.tableStore, useTableStore)
    const priceTierStore = resolveStore(stores?.priceTierStore, usePriceTierStore)
    const businessStore = resolveStore(stores?.businessStore, useBusinessStore)

    // ── 6.1. Auto-Backfill missing product images for already-synced devices ─
    if (
      options.backfillProductImages === true &&
      cursorBefore > 0 &&
      !isInitialCloudPull &&
      productStore &&
      productStore.products.length > 0 &&
      productStore.products.some((p) => isUuid(p.id)) &&
      productStore.products.every((p) => !p.imageData)
    ) {
      try {
        const seenProductSyncIds = new Set(
          allRecords
            .filter((r) => r.entity === 'products' && r.data?.sync_id)
            .map((r) => String(r.data.sync_id).toLowerCase()),
        )
        let backfillAfter = 0
        let backfillPages = 0
        let backfillHasMore = true
        let sawProducts = false

        while (backfillHasMore && backfillPages < 3) {
          const bfResp = await transport({
            token,
            businessId: selectedBusiness.id,
            deviceIdentifier,
            after: backfillAfter,
            limit: 200,
          })
          backfillPages++
          if (!bfResp?.ok) break
          const bfData = bfResp.data?.data ?? bfResp.data
          const bfRecords = bfData?.records
          if (!Array.isArray(bfRecords) || bfRecords.length === 0) break

          let pageProductsCount = 0
          for (const rec of bfRecords) {
            if (
              rec &&
              rec.entity === 'products' &&
              Number.isInteger(rec.sync_sequence) &&
              rec.sync_sequence > 0 &&
              rec.data &&
              typeof rec.data === 'object' &&
              isUuid(rec.data.sync_id) &&
              Number.isInteger(rec.data.sync_version) &&
              rec.data.sync_version >= 1
            ) {
              pageProductsCount++
              const sid = String(rec.data.sync_id).toLowerCase()
              const hasRemoteImg = Boolean(resolveRemoteImageUrl(rec.data.image_url ?? rec.data.image_path))
              if (hasRemoteImg && !seenProductSyncIds.has(sid)) {
                seenProductSyncIds.add(sid)
                allRecords.push(rec)
              }
            }
          }

          if (pageProductsCount > 0) {
            sawProducts = true
          } else if (sawProducts) {
            break
          }

          const bfNextCursor = bfData.next_cursor
          backfillHasMore = Boolean(bfData.has_more) && Number.isInteger(bfNextCursor) && bfNextCursor > backfillAfter
          backfillAfter = bfNextCursor
        }
      } catch {
        // Non-blocking: normal incremental pull continues even if image backfill fails
      }
    }

    // ── 6.5. Handle empty snapshot ────────────────────────────────────────────
    if (allRecords.length === 0) {
      if (isInitialCloudPull) {
        if (scheduler && typeof scheduler.flush === 'function') {
          try {
            await scheduler.flush()
          } catch (err) {
            return {
              ok: false,
              code: 'CLOUD_INITIALIZATION_PERSISTENCE_PENDING',
              message: 'Local persistence has not finished. Complete recovery before loading Cloud data.',
              error: {
                code: 'CLOUD_INITIALIZATION_PERSISTENCE_PENDING',
                message: err instanceof Error ? err.message : String(err),
              },
            }
          }
        }

        const workspace = await inspectCloudFirstWorkspace({
          adapter,
          scheduler,
          context: guardContext,
        })
        if (!workspace.ok || !workspace.safeToInitialize) {
          return {
            ok: false,
            code: !workspace.ok
              ? 'CLOUD_INITIALIZATION_SAFETY_CHECK_FAILED'
              : 'CLOUD_INITIALIZATION_WORKSPACE_NOT_EMPTY',
            message: !workspace.ok
              ? 'Pemeriksaan keamanan ruang kerja lokal gagal. Selesaikan pemulihan sebelum memuat data Cloud.'
              : 'Data Cloud hanya dapat dimuat ke ruang kerja kosong. Data lokal Anda tidak diubah dan tetap aman.',
            error: {
              code: !workspace.ok
                ? (workspace.code || 'CLOUD_INITIALIZATION_SAFETY_CHECK_FAILED')
                : 'CLOUD_INITIALIZATION_WORKSPACE_NOT_EMPTY',
              reasons: workspace.reasons ?? [],
            },
          }
        }

        let freshTrx = []
        if (adapter && typeof adapter.loadTransactions === 'function') {
          freshTrx = await adapter.loadTransactions()
        }
        const allTransactionIds = new Set(baselineTransactionIds)
        if (Array.isArray(freshTrx)) {
          for (const tx of freshTrx) {
            if (tx && tx.id) allTransactionIds.add(String(tx.id))
          }
        }

        let freshCash = []
        if (adapter && typeof adapter.loadCashState === 'function') {
          const cashState = await adapter.loadCashState()
          freshCash = cashState?.entries ?? []
        }
        const allCashEntryIds = new Set(baselineCashEntryIds)
        if (Array.isArray(freshCash)) {
          for (const c of freshCash) {
            if (c && c.id) allCashEntryIds.add(String(c.id))
          }
        }

        let freshQueue = []
        if (activeQueueService && typeof activeQueueService.listPending === 'function') {
          freshQueue = await activeQueueService.listPending()
        } else if (adapter && typeof adapter.listSyncQueueItems === 'function') {
          freshQueue = await adapter.listSyncQueueItems()
        }
        const freshOperationalQueue = filterOperationalQueueItems(freshQueue, {
          hasLocalTransactions: allTransactionIds.size > 0,
          hasLocalCash: allCashEntryIds.size > 0,
        })
        if (freshOperationalQueue.length > 0) {
          return {
            ok: false,
            code: 'CLOUD_INITIALIZATION_WORKSPACE_NOT_EMPTY',
            message: 'Local operations were created during Cloud initialization. Initial pull cannot merge local changes.',
            error: {
              code: 'CLOUD_INITIALIZATION_WORKSPACE_NOT_EMPTY',
              reasons: ['sync_queue'],
            },
          }
        }

        let activeShift = baselineShift
        if (adapter && typeof adapter.loadShiftState === 'function') {
          const shiftState = await adapter.loadShiftState()
          if (
            shiftState &&
            typeof shiftState === 'object' &&
            !shouldIgnoreAutoOpenShift(shiftState, {
              hasLocalTransactions: allTransactionIds.size > 0,
              hasLocalCash: allCashEntryIds.size > 0,
            }) &&
            (shiftState.id || shiftState.openedAt || shiftState.isOpen === true || shiftState.status === 'open')
          ) {
            activeShift = shiftState
          }
        }

        const currentIdentityMap = adapter && typeof adapter.loadSyncIdentityMap === 'function'
          ? await adapter.loadSyncIdentityMap()
          : null
        const currentServerVersions = adapter && typeof adapter.loadSyncServerVersions === 'function'
          ? await adapter.loadSyncServerVersions()
          : null

        const provenanceCheck = await verifyProvenance({
          baselineTransactionIds: allTransactionIds,
          baselineCashEntryIds: allCashEntryIds,
          baselineShift: activeShift,
          allRecords: [],
          serverVersionsToSave: {},
          identityMap: currentIdentityMap,
          serverVersions: currentServerVersions,
          activeRegistry,
        })

        if (!provenanceCheck.ok) {
          return {
            ok: false,
            code: 'CLOUD_INITIALIZATION_WORKSPACE_NOT_EMPTY',
            message: `Unverified local ${provenanceCheck.reason} detected during Cloud initialization. Initial pull cannot merge local changes.`,
            error: {
              code: 'CLOUD_INITIALIZATION_WORKSPACE_NOT_EMPTY',
              reasons: [provenanceCheck.reason],
            },
          }
        }

        // When initializing from Cloud into a fresh/linked workspace and Cloud is empty,
        // clear any offline template/dummy products so the workspace accurately mirrors Cloud.
        // Never clear products if the workspace has real user data (e.g. transactions, cash entries).
        if (productStore) {
          const remoteProducts = productStore.products.filter((p) => isUuid(p.id))
          const hasUserData = allTransactionIds.size > 0 || allCashEntryIds.size > 0
          if (!hasUserData && remoteProducts.length === 0 && productStore.products.length > 0) {
            productStore.$patch({
              products: [],
              categories: [],
              stockMovements: [],
            })
            if (scheduler && typeof scheduler.flush === 'function') {
              await scheduler.flush()
            } else if (adapter && typeof adapter.saveProducts === 'function') {
              await adapter.saveProducts([], [], [])
            }
          }
        }
      }
      if (
        options.initialCloudRead === true &&
        adapter &&
        typeof adapter.saveSyncServerVersions === 'function'
      ) {
        try {
          const existingVersions = typeof adapter.loadSyncServerVersions === 'function'
            ? await adapter.loadSyncServerVersions()
            : null
          const versionsToSave =
            existingVersions && typeof existingVersions === 'object' && !Array.isArray(existingVersions)
              ? existingVersions
              : {}
          await adapter.saveSyncServerVersions(versionsToSave)
        } catch (err) {
          return {
            ok: false,
            code: 'SYNC_SERVER_VERSIONS_PERSIST_FAILED',
            message: 'Failed to persist sync server versions metadata during initial pull.',
            error: {
              code: 'SYNC_SERVER_VERSIONS_PERSIST_FAILED',
              message: err instanceof Error ? err.message : String(err),
            },
          }
        }
      }

      if (
        (cursorAfter !== cursorBefore || options.initialCloudRead === true) &&
        adapter &&
        typeof adapter.saveSyncPullState === 'function'
      ) {
        try {
          await adapter.saveSyncPullState({
            version: 1,
            cursor: cursorAfter,
            serverSequence: finalServerSequence,
            updatedAt: new Date().toISOString(),
          })
        } catch (err) {
          return {
            ok: false,
            code: 'SYNC_PULL_CURSOR_PERSIST_FAILED',
            message: 'Failed to persist sync pull cursor after empty pull.',
            error: {
              code: 'SYNC_PULL_CURSOR_PERSIST_FAILED',
              message: err instanceof Error ? err.message : String(err),
            },
          }
        }
      }

      if (
        isInitialCloudPull &&
        adapter &&
        typeof adapter.saveCloudInitializationJournal === 'function'
      ) {
        try {
          await adapter.saveCloudInitializationJournal({
            version: 1,
            phase: 'completed',
            businessId: selectedBusiness.id,
            outletId: selectedOutlet.id,
            deviceIdentifier,
            registeredDeviceId,
            completedAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          })
        } catch (err) {
          return {
            ok: false,
            code: 'CLOUD_INITIALIZATION_JOURNAL_PERSIST_FAILED',
            message: 'Failed to persist completed Cloud initialization journal.',
            error: {
              code: 'CLOUD_INITIALIZATION_JOURNAL_PERSIST_FAILED',
              message: err instanceof Error ? err.message : String(err),
            },
          }
        }
      }

      if (adapter && typeof adapter.saveSyncPullBinding === 'function') {
        try {
          await adapter.saveSyncPullBinding({
            businessId: selectedBusiness.id,
            outletId: selectedOutlet.id,
            deviceIdentifier,
            registeredDeviceId,
            boundAt: existingPullBinding?.boundAt || new Date().toISOString(),
            mode: isInitialCloudPull ? 'cloud_first_read' : (existingPullBinding?.mode ?? undefined),
            status: 'completed',
          })
        } catch (err) {
          return {
            ok: false,
            code: 'SYNC_PULL_BINDING_PERSIST_FAILED',
            message: 'Failed to persist completed sync pull binding.',
            error: {
              code: 'SYNC_PULL_BINDING_PERSIST_FAILED',
              message: err instanceof Error ? err.message : String(err),
            },
          }
        }
      }

      return {
        ok: true,
        fetched: 0,
        applied: 0,
        ignored: 0,
        warnings: [],
        cursorBefore,
        cursorAfter,
        serverSequence: finalServerSequence,
        pages: pagesCount,
        error: null,
      }
    }

    // ── 7. Sort records by sync_sequence ASC ──────────────────────────────────
    allRecords.sort((a, b) => a.sync_sequence - b.sync_sequence)

    // ── 8. Build prospective next state and check conflicts ──────────────────
    // Reload durable identity registry from adapter so any cache clear (e.g. "Muat Ulang dari Cloud")
    // cannot leave stale in-memory category/product bindings behind.
    if (activeRegistry?.isDurable && typeof activeRegistry.reload === 'function') {
      await activeRegistry.reload()
    }

    // Helper to scan for conflicts against all pending outbox mutations
    async function checkForPendingConflicts(records) {
      let pendingItems = []
      if (activeQueueService && typeof activeQueueService.listPending === 'function') {
        if (typeof activeQueueService.countPending === 'function') {
          const totalPending = await activeQueueService.countPending()
          if (totalPending > 0) {
            pendingItems = await activeQueueService.listPending({ limit: totalPending })
          }
        } else {
          pendingItems = await activeQueueService.listPending({ limit: 100000 })
        }
      }

      if (!pendingItems || pendingItems.length === 0) {
        return null
      }

      for (const record of records) {
        let syncId = (record.data.sync_id || '').toLowerCase()
        let outboxType = null
        if (record.entity === 'categories') outboxType = 'category'
        else if (record.entity === 'products') outboxType = 'product'
        else if (record.entity === 'customers') outboxType = 'customer'
        else if (record.entity === 'expenses') outboxType = 'expense'
        else if (record.entity === 'shifts') outboxType = 'shift'
        else if (record.entity === 'cash_ledger') outboxType = 'cash_entry'
        else if (record.entity === 'stock_movements') outboxType = 'stock_movement'
        else if (record.entity === 'sales') outboxType = 'transaction'
        else if (record.entity === 'price_tiers') outboxType = 'price_tier'
        else if (record.entity === 'sale_items') {
          outboxType = 'transaction'
          syncId = (record.data.sale_sync_id || '').toLowerCase()
        }

        if (!syncId) continue

        // Check if category rename affects any local product with pending outbox mutations
        if (record.entity === 'categories') {
          const newCatName = record.data.name
          let existingLocalName = null
          if (activeRegistry) {
            existingLocalName = await activeRegistry.findLocalKeyBySyncId('category', syncId)
          }
          if (existingLocalName && existingLocalName !== newCatName) {
            const localProducts = productStore ? productStore.products : []
            const affectedProducts = localProducts.filter((p) => p.category === existingLocalName)

            for (const affProd of affectedProducts) {
              for (const pending of pendingItems) {
                if (pending.entityType !== 'product') continue

                let isProdMatch = false
                if (String(pending.entityId) === String(affProd.id)) {
                  isProdMatch = true
                } else if (
                  String(pending.entityId).toLowerCase() === String(affProd.id).toLowerCase()
                ) {
                  isProdMatch = true
                } else if (activeRegistry) {
                  const resolvedProdSyncId = activeRegistry.peekSyncId('product', pending.entityId)
                  if (
                    resolvedProdSyncId &&
                    String(resolvedProdSyncId).toLowerCase() === String(affProd.id).toLowerCase()
                  ) {
                    isProdMatch = true
                  }
                  const affProdSyncId = activeRegistry.peekSyncId('product', affProd.id)
                  if (
                    affProdSyncId &&
                    String(affProdSyncId).toLowerCase() === String(pending.entityId).toLowerCase()
                  ) {
                    isProdMatch = true
                  }
                }

                if (isProdMatch) {
                  return {
                    ok: false,
                    code: 'LOCAL_PENDING_SYNC_CONFLICT',
                    conflict: {
                      entity: 'categories',
                      syncId: record.data.sync_id,
                      localEntityId: pending.entityId,
                      syncSequence: record.sync_sequence,
                    },
                    message: `Remote category rename for ${existingLocalName} -> ${newCatName} (sync_id: ${record.data.sync_id}) conflicts with pending local product outbox item ${pending.entityId}.`,
                    error: {
                      code: 'LOCAL_PENDING_SYNC_CONFLICT',
                      message: `Remote category rename for ${existingLocalName} -> ${newCatName} (sync_id: ${record.data.sync_id}) conflicts with pending local product outbox item ${pending.entityId}.`,
                    },
                  }
                }
              }
            }
          }
        }

        for (const pending of pendingItems) {
          let isMatch = false
          const matchedLocalId = pending.entityId

          if (
            pending.entityType === outboxType ||
            (record.entity === 'sale_items' && pending.entityType === 'transaction')
          ) {
            if (String(pending.entityId).toLowerCase() === syncId) {
              isMatch = true
            } else {
              const resolvedSyncId = activeRegistry
                ? activeRegistry.peekSyncId(pending.entityType, pending.entityId)
                : null
              if (resolvedSyncId && resolvedSyncId.toLowerCase() === syncId) {
                isMatch = true
              } else if (activeRegistry) {
                const localKey = await activeRegistry.findLocalKeyBySyncId(
                  pending.entityType,
                  syncId,
                )
                if (localKey && String(localKey) === String(pending.entityId)) {
                  isMatch = true
                }
              }

              if (
                !isMatch &&
                record.entity === 'categories' &&
                String(pending.entityId) === String(record.data.name)
              ) {
                isMatch = true
              }
            }
          }

          if (isMatch) {
            return {
              ok: false,
              code: 'LOCAL_PENDING_SYNC_CONFLICT',
              conflict: {
                entity: record.entity,
                syncId: record.data.sync_id,
                localEntityId: matchedLocalId,
                syncSequence: record.sync_sequence,
              },
              message: `Remote change for ${record.entity} (sync_id: ${record.data.sync_id}) conflicts with pending local outbox item ${matchedLocalId}.`,
              error: {
                code: 'LOCAL_PENDING_SYNC_CONFLICT',
                message: `Remote change for ${record.entity} (sync_id: ${record.data.sync_id}) conflicts with pending local outbox item ${matchedLocalId}.`,
              },
            }
          }
        }
      }

      return null
    }

    // ── 8.5. Early local pending outbox conflict check ────────────────────────
    const earlyConflict = await checkForPendingConflicts(allRecords)
    if (earlyConflict) {
      return earlyConflict
    }

    const hasRemoteProducts = Boolean(productStore?.products?.some((p) => isUuid(p.id)))
    const hasUserData = baselineTransactionIds.size > 0 || baselineCashEntryIds.size > 0
    const nextCategories = (isInitialCloudPull && !hasRemoteProducts && !hasUserData)
      ? []
      : (productStore ? [...productStore.categories] : [])
    const nextProducts = productStore
      ? productStore.products
          .filter((p) => !isInitialCloudPull || isUuid(p.id) || hasUserData)
          .map((p) => ({ ...p }))
      : []
    const nextCustomers = customerStore ? customerStore.customers.map((c) => ({ ...c })) : []
    const nextExpenses = expenseStore ? expenseStore.expenses.map((e) => ({ ...e })) : []
    const nextCashEntries = cashStore ? cashStore.entries.map((e) => ({ ...e })) : []
    const nextStockMovements = productStore
      ? productStore.stockMovements.map((m) => ({ ...m }))
      : []
    const nextPromos = promoStore ? promoStore.promos.map((p) => ({ ...p })) : []
    const nextVariantGroups = variantStore ? variantStore.groups.map((g) => ({ ...g })) : []
    const nextDiningTables = tableStore ? tableStore.tables.map((t) => ({ ...t })) : []
    const nextPriceTiers = priceTierStore ? priceTierStore.tiers.map((t) => ({ ...t })) : []
    const nextShift = shiftStore
      ? {
          id: shiftStore.id,
          shiftNumber: shiftStore.shiftNumber,
          status: shiftStore.status,
          openingBalance: shiftStore.openingBalance,
          openedAt: shiftStore.openedAt,
          closingBalance: shiftStore.closingBalance,
          closedAt: shiftStore.closedAt,
          notes: shiftStore.notes,
          isOpen: shiftStore.isOpen,
          isCloudAutoShift: Boolean(shiftStore.isCloudAutoShift),
        }
      : null
    let prospectiveTransactions = []
    if (isInitialCloudPull) {
      if (adapter && typeof adapter.loadTransactions === 'function') {
        try {
          const storedTrx = await adapter.loadTransactions()
          if (Array.isArray(storedTrx)) {
            prospectiveTransactions = storedTrx
          }
        } catch {
          prospectiveTransactions = []
        }
      }
    } else {
      prospectiveTransactions = transactionStore?.items ?? []
      if (
        prospectiveTransactions.length === 0 &&
        adapter &&
        typeof adapter.loadTransactions === 'function'
      ) {
        try {
          const storedTrx = await adapter.loadTransactions()
          if (Array.isArray(storedTrx) && storedTrx.length > 0) {
            prospectiveTransactions = storedTrx
          }
        } catch {
          // ignore
        }
      }
    }
    const nextTransactions = prospectiveTransactions.map((t) => ({
      ...t,
      items: Array.isArray(t.items) ? t.items.map((it) => ({ ...it })) : [],
    }))
    const nextTransactionsById = new Map()
    for (const t of nextTransactions) {
      if (t && t.id !== undefined && t.id !== null) {
        nextTransactionsById.set(String(t.id).toLowerCase(), t)
      }
    }

    const warnings = []
    let appliedCount = 0
    let ignoredCount = 0
    const plannedRegistryBinds = []
    const plannedBindByEntitySyncId = new Map()

    function pushPlannedBind(plan) {
      plannedRegistryBinds.push(plan)
      if (plan && plan.entityType && plan.syncId) {
        plannedBindByEntitySyncId.set(`${plan.entityType}:${String(plan.syncId).toLowerCase()}`, plan)
      }
    }

    let serverVersionsToSave = {}
    if (adapter && typeof adapter.loadSyncServerVersions === 'function') {
      const existingVersions = await adapter.loadSyncServerVersions()
      if (existingVersions && typeof existingVersions === 'object') {
        serverVersionsToSave = { ...existingVersions }
      }
    }

    // Index pulled sale_items by sale_sync_id
    const pulledSaleItemsBySaleId = {}
    const standaloneSaleItems = []
    const pulledSalesSyncIds = new Set()

    for (const record of allRecords) {
      if (record.entity === 'sales') {
        pulledSalesSyncIds.add(record.data.sync_id.toLowerCase())
      }
    }

    for (const record of allRecords) {
      if (record.entity === 'sale_items') {
        const saleSyncId = record.data.sale_sync_id?.toLowerCase()
        if (saleSyncId && pulledSalesSyncIds.has(saleSyncId)) {
          if (!pulledSaleItemsBySaleId[saleSyncId]) {
            pulledSaleItemsBySaleId[saleSyncId] = []
          }
          pulledSaleItemsBySaleId[saleSyncId].push(record)
        } else {
          standaloneSaleItems.push(record)
        }
      }
    }

    if (typeof options.onProgress === 'function') {
      options.onProgress(82, `Memproses ${allRecords.length.toLocaleString('id-ID')} data Cloud...`)
    }

    // Process non-sale records and sales in order
    for (const record of allRecords) {
      const { entity, sync_sequence, data } = record
      const syncId = data.sync_id.toLowerCase()
      const syncVersion = data.sync_version

      if (entity === 'categories') {
        const { name, status } = data

        // Tombstone: a deleted category disappears from the local master and
        // is detached from products (which keep selling under no category).
        if (status === 'deleted') {
          const existingLocalName = await activeRegistry.findLocalKeyBySyncId('category', syncId)

          if (existingLocalName) {
            const catIdx = nextCategories.indexOf(existingLocalName)
            if (catIdx !== -1) {
              nextCategories.splice(catIdx, 1)
            }
            for (const prod of nextProducts) {
              if (prod.category === existingLocalName) {
                prod.category = ''
              }
            }
          }

          appliedCount++
          serverVersionsToSave[`categories:${syncId}`] = {
            syncVersion,
            syncSequence: sync_sequence,
          }
          continue
        }

        if (status && status !== 'active') {
          warnings.push('UNSUPPORTED_LOCAL_CATEGORY_STATUS')
        }

        const existingLocalName = await activeRegistry.findLocalKeyBySyncId('category', syncId)

        if (existingLocalName) {
          if (existingLocalName === name) {
            if (!nextCategories.includes(name)) {
              nextCategories.push(name)
            }
          } else {
            // Category renamed
            const boundSyncId = activeRegistry.peekSyncId('category', name)
            if (boundSyncId && boundSyncId.toLowerCase() !== syncId) {
              return {
                ok: false,
                code: 'CATEGORY_SYNC_IDENTITY_COLLISION',
                message: `Category name "${name}" is already bound to sync identity "${boundSyncId}".`,
                error: {
                  code: 'CATEGORY_SYNC_IDENTITY_COLLISION',
                  message: `Category name "${name}" is already bound to sync identity "${boundSyncId}".`,
                },
              }
            }

            const catIdx = nextCategories.indexOf(existingLocalName)
            if (catIdx !== -1) {
              nextCategories[catIdx] = name
            } else if (!nextCategories.includes(name)) {
              nextCategories.push(name)
            }

            for (const prod of nextProducts) {
              if (prod.category === existingLocalName) {
                prod.category = name
              }
            }

            pushPlannedBind({
              type: 'rebind',
              entityType: 'category',
              oldKey: existingLocalName,
              newKey: name,
              syncId,
            })
          }
        } else {
          // New category sync_id
          const boundSyncId = activeRegistry.peekSyncId('category', name)
          if (boundSyncId && boundSyncId.toLowerCase() !== syncId) {
            return {
              ok: false,
              code: 'CATEGORY_SYNC_IDENTITY_COLLISION',
              message: `Category name "${name}" is already bound to sync identity "${boundSyncId}".`,
              error: {
                code: 'CATEGORY_SYNC_IDENTITY_COLLISION',
                message: `Category name "${name}" is already bound to sync identity "${boundSyncId}".`,
              },
            }
          }

          if (!nextCategories.includes(name)) {
            nextCategories.push(name)
          }

          pushPlannedBind({
            type: 'bind',
            entityType: 'category',
            key: name,
            syncId,
          })
        }

        appliedCount++
        serverVersionsToSave[`categories:${syncId}`] = {
          syncVersion,
          syncSequence: sync_sequence,
        }
      } else if (entity === 'products') {
        const {
          category_sync_id,
          name,
          sku,
          barcode,
          image_url,
          image_path,
          price,
          status,
          kind,
          cost,
          cost_price,
          stock,
          unit,
          min_stock,
          pricing_unit,
          min_quantity,
          estimated_duration,
        } = data

        // Tombstone deletes must never require a live category: a deleted
        // product is removed purely by identity, even when its category is
        // gone or unknown.
        if (status === 'deleted') {
          const localKey = await activeRegistry.findLocalKeyBySyncId('product', syncId)
          const existingGone = localKey
            ? nextProducts.find((p) => String(p.id) === String(localKey))
            : nextProducts.find((p) => String(p.id).toLowerCase() === syncId)

          if (existingGone) {
            const prodIdx = nextProducts.findIndex((p) => p === existingGone)
            if (prodIdx !== -1) {
              nextProducts.splice(prodIdx, 1)
            }
          }

          appliedCount++
          serverVersionsToSave[`products:${syncId}`] = {
            syncVersion,
            syncSequence: sync_sequence,
          }
          continue
        }

        let existingProd = nextProducts.find((p) => String(p.id).toLowerCase() === syncId)
        if (!existingProd) {
          const localKey = await activeRegistry.findLocalKeyBySyncId('product', syncId)
          if (localKey) {
            existingProd = nextProducts.find((p) => String(p.id) === String(localKey))
          }
        }

        let resolvedCategoryName = null

        if (category_sync_id) {
          resolvedCategoryName = await activeRegistry.findLocalKeyBySyncId(
            'category',
            category_sync_id,
          )

          if (!resolvedCategoryName) {
            const plannedBind = plannedBindByEntitySyncId.get(
              `category:${category_sync_id.toLowerCase()}`,
            )
            if (plannedBind) {
              resolvedCategoryName = plannedBind.newKey ?? plannedBind.key
            }
          }
        }

        // When a remote product has no category (category_sync_id is null / undefined)
        // or its category cannot be resolved locally, gracefully fall back instead of failing sync.
        if (!resolvedCategoryName || !nextCategories.includes(resolvedCategoryName)) {
          if (existingProd && existingProd.category && nextCategories.includes(existingProd.category)) {
            resolvedCategoryName = existingProd.category
          } else {
            const fallbackCategory =
              nextCategories.find((c) =>
                ['Tanpa Kategori', 'Umum', 'Lainnya', 'Bahan Baku'].includes(c),
              ) ||
              (nextCategories.length > 0 ? nextCategories[0] : 'Tanpa Kategori')

            if (!nextCategories.includes(fallbackCategory)) {
              nextCategories.push(fallbackCategory)
            }
            resolvedCategoryName = fallbackCategory
          }
        }

        const remoteKind = kind === 'service' ? 'service' : 'product'
        const remoteCost = Number(cost ?? cost_price)
        const remoteStock = Number(stock)
        const remoteMinStock = Number(min_stock)
        const remoteMinQuantity = Number(min_quantity)
        const remoteSku = typeof sku === 'string' ? sku : ''
        const hasRemoteBarcode = Object.prototype.hasOwnProperty.call(data, 'barcode')
        const remoteBarcode = normalizeProductCode(barcode)
        const remoteIsActive = normalizeRemoteIsActive(data)
        const hasRemoteImageUrl = Object.prototype.hasOwnProperty.call(data, 'image_url')
        const hasRemoteImagePath = Object.prototype.hasOwnProperty.call(data, 'image_path')
        const remoteImageUrl = resolveRemoteImageUrl(image_url ?? image_path)

        const hasOutletPrice =
          data.outlet_price !== null &&
          data.outlet_price !== undefined &&
          data.outlet_price !== ''
        const effectivePrice = hasOutletPrice ? Number(data.outlet_price) : Number(price)
        const isAvailableInOutlet =
          data.is_available_in_outlet !== undefined
            ? Boolean(data.is_available_in_outlet) &&
              data.is_available_in_outlet !== 0 &&
              data.is_available_in_outlet !== '0'
            : data.isAvailableInOutlet !== undefined
              ? Boolean(data.isAvailableInOutlet)
              : true

        // Accepted remote records converge normal mutable fields to the server
        // value (this branch only runs when no pending local mutation
        // conflicts). Stock is the deliberate exception handled below.
        if (existingProd) {
          existingProd.name = name
          existingProd.category = resolvedCategoryName
          if (remoteSku) existingProd.sku = remoteSku
          if (hasRemoteBarcode) existingProd.barcode = remoteBarcode
          if (remoteImageUrl) {
            existingProd.imageData = remoteImageUrl
          } else if (
            (hasRemoteImageUrl || hasRemoteImagePath) &&
            typeof existingProd.imageData === 'string' &&
            /^https?:\/\//i.test(existingProd.imageData)
          ) {
            existingProd.imageData = ''
          }
          existingProd.price = effectivePrice
          existingProd.unitPrice = effectivePrice
          if (hasOutletPrice) {
            existingProd.outletPrice = effectivePrice
            existingProd.outlet_price = effectivePrice
          }
          existingProd.isAvailableInOutlet = isAvailableInOutlet
          existingProd.is_available_in_outlet = isAvailableInOutlet ? 1 : 0
          if (data.promo_price !== undefined) {
            existingProd.promoPrice = (data.promo_price !== null && data.promo_price !== '') ? Number(data.promo_price) : null
          }
          existingProd.kind = remoteKind
          if (Number.isFinite(remoteCost) && remoteCost >= 0) {
            existingProd.cost = remoteCost
          }
          if (typeof unit === 'string' && unit.trim()) {
            existingProd.unit = unit.trim()
          }
          if (Number.isFinite(remoteMinStock) && remoteMinStock >= 0) {
            existingProd.minStock = remoteMinStock
          }
          if (typeof pricing_unit === 'string' && pricing_unit.trim()) {
            existingProd.pricingUnit = pricing_unit.trim()
          }
          if (Number.isFinite(remoteMinQuantity) && remoteMinQuantity >= 0) {
            existingProd.minQuantity = remoteMinQuantity
          }
          // An emptied remote duration clears the local value: it is a real
          // server-side edit, not a missing field.
          existingProd.estimatedDuration = typeof estimated_duration === 'string'
            ? estimated_duration
            : ''
          existingProd.isSellable = data.is_sellable !== undefined ? Boolean(data.is_sellable) : true
          existingProd.isActive = isAvailableInOutlet ? remoteIsActive : false
          if (Array.isArray(data.variant_group_sync_ids)) {
            existingProd.variantGroupIds = data.variant_group_sync_ids
          }
          if (Array.isArray(data.tier_prices)) {
            existingProd.tierPrices = normalizeTierPrices(data.tier_prices)
          }
        } else if (status !== 'deleted') {
          nextProducts.push({
            id: syncId,
            name,
            category: resolvedCategoryName,
            sku: remoteSku,
            barcode: remoteBarcode,
            imageData: remoteImageUrl,
            price: effectivePrice,
            outletPrice: hasOutletPrice ? effectivePrice : null,
            outlet_price: hasOutletPrice ? effectivePrice : null,
            isAvailableInOutlet,
            is_available_in_outlet: isAvailableInOutlet ? 1 : 0,
            promoPrice: (data.promo_price !== null && data.promo_price !== undefined && data.promo_price !== '') ? Number(data.promo_price) : null,
            unitPrice: effectivePrice,
            kind: remoteKind,
            cost: Number.isFinite(remoteCost) && remoteCost >= 0 ? remoteCost : 0,
            stock: Number.isFinite(remoteStock) && remoteStock >= 0 ? remoteStock : 0,
            unit: typeof unit === 'string' && unit.trim() ? unit.trim() : remoteKind === 'service' ? 'kg' : 'pcs',
            minStock: Number.isFinite(remoteMinStock) && remoteMinStock >= 0 ? remoteMinStock : 0,
            pricingUnit: typeof pricing_unit === 'string' && pricing_unit.trim() ? pricing_unit.trim() : remoteKind === 'service' ? 'kg' : 'pcs',
            minQuantity: Number.isFinite(remoteMinQuantity) && remoteMinQuantity >= 0 ? remoteMinQuantity : 0,
            estimatedDuration: typeof estimated_duration === 'string' ? estimated_duration : '',
            isSellable: data.is_sellable !== undefined ? Boolean(data.is_sellable) : true,
            isActive: isAvailableInOutlet ? remoteIsActive : false,
            variantGroupIds: Array.isArray(data.variant_group_sync_ids) ? data.variant_group_sync_ids : [],
            tierPrices: Array.isArray(data.tier_prices) ? normalizeTierPrices(data.tier_prices) : [],
          })
          pushPlannedBind({
            type: 'bind',
            entityType: 'product',
            key: syncId,
            syncId,
          })
        }

        appliedCount++
        serverVersionsToSave[`products:${syncId}`] = {
          syncVersion,
          syncSequence: sync_sequence,
        }
      } else if (entity === 'promos') {
        const promoRecord = {
          id: syncId,
          syncId,
          syncVersion,
          name: data.name,
          code: data.code ?? null,
          discountType: data.discount_type,
          discountValue: Number(data.discount_value ?? 0),
          scope: data.scope ?? 'all',
          minPurchase: Number(data.min_purchase ?? 0),
          maxDiscount: data.max_discount !== null && data.max_discount !== undefined ? Number(data.max_discount) : null,
          weekdays: data.weekdays ?? null,
          startsAt: data.starts_at ?? null,
          endsAt: data.ends_at ?? null,
          startTime: data.start_time ?? null,
          endTime: data.end_time ?? null,
          usageLimitTotal: data.usage_limit_total !== null && data.usage_limit_total !== undefined ? Number(data.usage_limit_total) : null,
          usageLimitPerCustomer: data.usage_limit_per_customer !== null && data.usage_limit_per_customer !== undefined ? Number(data.usage_limit_per_customer) : null,
          usageCount: Number(data.usage_count ?? data.usageCount ?? 0),
          isStackable: Boolean(data.is_stackable),
          status: data.status ?? 'active',
          targets: Array.isArray(data.targets) ? data.targets : [],
          updatedAt: new Date().toISOString(),
        }

        const existingPromoIndex = nextPromos.findIndex(
          (p) => String(p.id).toLowerCase() === syncId || String(p.syncId).toLowerCase() === syncId,
        )

        if (data.status === 'deleted') {
          if (existingPromoIndex !== -1) {
            nextPromos.splice(existingPromoIndex, 1)
          }
        } else {
          if (existingPromoIndex !== -1) {
            nextPromos[existingPromoIndex] = promoRecord
          } else {
            nextPromos.push(promoRecord)
          }
        }

        appliedCount++
        serverVersionsToSave[`promos:${syncId}`] = {
          syncVersion,
          syncSequence: sync_sequence,
        }
      } else if (entity === 'variant_groups') {
        const groupRecord = {
          id: syncId,
          syncId,
          syncVersion,
          name: data.name,
          selectionType: data.selection_type ?? 'single',
          isRequired: Boolean(data.is_required),
          minSelection: Number(data.min_selection ?? 1),
          maxSelection: data.max_selection !== null && data.max_selection !== undefined ? Number(data.max_selection) : null,
          sortOrder: Number(data.sort_order ?? 0),
          status: data.status ?? 'active',
          options: Array.isArray(data.options)
            ? data.options.map((opt) => ({
                id: opt.sync_id ?? opt.id,
                syncId: opt.sync_id ?? opt.id,
                syncVersion: Number(opt.sync_version ?? 1),
                name: opt.name,
                priceAdjustment: Number(opt.price_adjustment ?? 0),
                costAdjustment: Number(opt.cost_adjustment ?? 0),
                ingredientProductSyncId: opt.ingredient_product_sync_id ?? null,
                ingredientQuantity: Number(opt.ingredient_quantity ?? 0),
                isDefault: Boolean(opt.is_default),
                sortOrder: Number(opt.sort_order ?? 0),
                status: opt.status ?? 'active',
              }))
            : [],
          updatedAt: new Date().toISOString(),
        }

        const existingGroupIndex = nextVariantGroups.findIndex(
          (g) => String(g.id).toLowerCase() === syncId || String(g.syncId).toLowerCase() === syncId,
        )

        if (data.status === 'deleted') {
          if (existingGroupIndex !== -1) {
            nextVariantGroups.splice(existingGroupIndex, 1)
          }
        } else {
          if (existingGroupIndex !== -1) {
            nextVariantGroups[existingGroupIndex] = groupRecord
          } else {
            nextVariantGroups.push(groupRecord)
          }
        }

        appliedCount++
        serverVersionsToSave[`variant_groups:${syncId}`] = {
          syncVersion,
          syncSequence: sync_sequence,
        }
      } else if (entity === 'dining_tables') {
        const tableRecord = {
          id: syncId,
          outlet_id: data.outlet_id ?? data.outletId ?? null,
          outletId: data.outlet_id ?? data.outletId ?? null,
          name: data.name,
          capacity: Number(data.capacity ?? 4),
          status: data.status ?? 'available',
          sort_order: Number(data.sort_order ?? data.sortOrder ?? 0),
          sortOrder: Number(data.sort_order ?? data.sortOrder ?? 0),
          updated_at: data.updated_at ?? data.updatedAt ?? new Date().toISOString(),
          updatedAt: data.updated_at ?? data.updatedAt ?? new Date().toISOString(),
        }

        const existingTableIndex = nextDiningTables.findIndex(
          (t) => String(t.id).toLowerCase() === syncId,
        )

        if (data.status === 'deleted') {
          if (existingTableIndex !== -1) {
            nextDiningTables.splice(existingTableIndex, 1)
          }
        } else {
          if (existingTableIndex !== -1) {
            nextDiningTables[existingTableIndex] = tableRecord
          } else {
            nextDiningTables.push(tableRecord)
          }
        }

        appliedCount++
        serverVersionsToSave[`dining_tables:${syncId}`] = {
          syncVersion,
          syncSequence: sync_sequence,
        }
      } else if (entity === 'price_tiers') {
        const tierRecord = normalizePriceTier({
          ...data,
          syncId,
          syncVersion,
        })

        const existingTierIndex = nextPriceTiers.findIndex(
          (t) => String(t.syncId ?? t.id).toLowerCase() === syncId,
        )

        if (data.status === 'deleted' || !tierRecord) {
          if (existingTierIndex !== -1) {
            nextPriceTiers.splice(existingTierIndex, 1)
          }
        } else {
          if (existingTierIndex !== -1) {
            nextPriceTiers[existingTierIndex] = tierRecord
          } else {
            nextPriceTiers.push(tierRecord)
          }
        }

        appliedCount++
        serverVersionsToSave[`price_tiers:${syncId}`] = {
          syncVersion,
          syncSequence: sync_sequence,
        }
      } else if (entity === 'customers') {
        const { name, phone, email, status: customerStatus } = data

        let existingCust = nextCustomers.find((c) => String(c.id).toLowerCase() === syncId)
        if (!existingCust) {
          const localKey = await activeRegistry.findLocalKeyBySyncId('customer', syncId)
          if (localKey) {
            existingCust = nextCustomers.find((c) => String(c.id) === String(localKey))
          }
        }

        if (existingCust) {
          existingCust.name = name
          existingCust.phone = phone ?? ''
          existingCust.email = email ?? ''

          // Tombstone: a deleted customer disappears from the local master.
          if (customerStatus === 'deleted') {
            const custIdx = nextCustomers.findIndex((c) => c === existingCust)
            if (custIdx !== -1) {
              nextCustomers.splice(custIdx, 1)
            }
          }
        } else if (customerStatus !== 'deleted') {
          nextCustomers.push({
            id: syncId,
            name,
            phone: phone ?? '',
            email: email ?? '',
          })
          pushPlannedBind({
            type: 'bind',
            entityType: 'customer',
            key: syncId,
            syncId,
          })
        }

        appliedCount++
        serverVersionsToSave[`customers:${syncId}`] = {
          syncVersion,
          syncSequence: sync_sequence,
        }
      } else if (entity === 'expenses') {
        const { description, amount, occurred_at, notes, category } = data

        let existingExp = nextExpenses.find((e) => String(e.id).toLowerCase() === syncId)
        if (!existingExp) {
          const localKey = await activeRegistry.findLocalKeyBySyncId('expense', syncId)
          if (localKey) {
            existingExp = nextExpenses.find((e) => String(e.id) === String(localKey))
          }
        }

        if (existingExp) {
          existingExp.title = description
          // Restore the authoritative server category instead of forcing
          // every pulled expense into 'Lainnya'.
          if (typeof category === 'string' && category.trim()) {
            existingExp.category = category.trim()
          }
          existingExp.amount = Number(amount)
          existingExp.note = notes ?? ''
          existingExp.createdAt = occurred_at
        } else {
          nextExpenses.push({
            id: syncId,
            title: description,
            category: typeof category === 'string' && category.trim() ? category.trim() : 'Lainnya',
            amount: Number(amount),
            note: notes ?? '',
            createdAt: occurred_at,
          })
          pushPlannedBind({
            type: 'bind',
            entityType: 'expense',
            key: syncId,
            syncId,
          })
        }

        // Tombstone: a deleted/void expense disappears from the local master,
        // exactly like product/customer tombstones. Historical sales keep
        // their own copies and are never touched.
        if (data.status === 'deleted' || data.status === 'void') {
          const idx = existingExp
            ? nextExpenses.findIndex((e) => e === existingExp)
            : nextExpenses.findIndex((e) => String(e.id).toLowerCase() === syncId)
          if (idx !== -1) {
            nextExpenses.splice(idx, 1)
          }
        }

        appliedCount++
        serverVersionsToSave[`expenses:${syncId}`] = {
          syncVersion,
          syncSequence: sync_sequence,
        }
      } else if (entity === 'shifts') {
        const {
          shift_number,
          status: shiftStatus,
          opening_cash,
          closing_cash,
          opened_at,
          closed_at,
          notes: shiftNotes,
        } = data

        if (nextShift) {
          const isIncomingOpen = (shiftStatus ?? '').toLowerCase() === 'open'
          const isCurrentOpen = (nextShift.status ?? '').toLowerCase() === 'open'

          let shouldApplyToNextShift = false
          if (!nextShift.id || nextShift.isCloudAutoShift === true) {
            shouldApplyToNextShift = true
          } else if (isIncomingOpen && !isCurrentOpen) {
            // An incoming open shift ALWAYS supersedes a closed shift
            shouldApplyToNextShift = true
          } else if (isIncomingOpen === isCurrentOpen) {
            // Both open or both closed: the more recent opened_at wins
            const incomingTime = opened_at ? new Date(opened_at).getTime() : 0
            const currentTime = nextShift.openedAt ? new Date(nextShift.openedAt).getTime() : 0
            if (incomingTime >= currentTime) {
              shouldApplyToNextShift = true
            }
          }

          if (shouldApplyToNextShift) {
            nextShift.id = syncId
            nextShift.shiftNumber = shift_number ?? nextShift.shiftNumber
            nextShift.status = shiftStatus ?? nextShift.status
            nextShift.openingBalance =
              opening_cash !== null && opening_cash !== undefined
                ? Number(opening_cash)
                : nextShift.openingBalance
            nextShift.openedAt = opened_at ?? nextShift.openedAt
            nextShift.closingBalance =
              closing_cash !== null && closing_cash !== undefined
                ? Number(closing_cash)
                : nextShift.closingBalance
            nextShift.closedAt = closed_at ?? nextShift.closedAt
            nextShift.notes = shiftNotes ?? nextShift.notes
            nextShift.isOpen = (shiftStatus ?? nextShift.status) === 'open'
            nextShift.isCloudAutoShift = false
          }
        }

        pushPlannedBind({
          type: 'bind',
          entityType: 'shift',
          key: shift_number ?? syncId,
          syncId,
        })

        appliedCount++
        serverVersionsToSave[`shifts:${syncId}`] = {
          syncVersion,
          syncSequence: sync_sequence,
        }
      } else if (entity === 'cash_ledger') {
        const {
          type: cashType,
          amount: cashAmount,
          category: cashCategory,
          note: cashNote,
          reference_id,
          occurred_at: cashOccurredAt,
        } = data

        let existingCash = nextCashEntries.find((e) => String(e.id).toLowerCase() === syncId)
        if (!existingCash) {
          const localKey = await activeRegistry.findLocalKeyBySyncId('cash_entry', syncId)
          if (localKey) {
            existingCash = nextCashEntries.find((e) => String(e.id) === String(localKey))
          }
        }
        if (!existingCash && reference_id) {
          existingCash = nextCashEntries.find((e) => e.referenceId === reference_id)
        }

        if (existingCash) {
          existingCash.type = cashType ?? existingCash.type
          existingCash.amount = Number(cashAmount ?? existingCash.amount)
          existingCash.category = cashCategory ?? existingCash.category
          existingCash.note = cashNote ?? existingCash.note
          if (reference_id && !existingCash.referenceId) {
            existingCash.referenceId = reference_id
          }
          if (data.sale_sync_id && !existingCash.transactionId) {
            const saleLocalKey = activeRegistry
              ? await activeRegistry.findLocalKeyBySyncId('transaction', data.sale_sync_id)
              : null
            existingCash.transactionId = saleLocalKey ?? data.sale_sync_id
          }
          existingCash.createdAt = cashOccurredAt ?? existingCash.createdAt
        } else {
          const cashLocalKey = activeRegistry && data.sale_sync_id
            ? await activeRegistry.findLocalKeyBySyncId('transaction', data.sale_sync_id)
            : null
          nextCashEntries.push({
            id: syncId,
            type: cashType,
            amount: Number(cashAmount),
            category: cashCategory ?? (cashType === 'out' ? 'Kas Keluar' : 'Kas Masuk'),
            note: cashNote ?? '',
            referenceId: reference_id ?? null,
            transactionId: data.sale_sync_id ? (cashLocalKey ?? data.sale_sync_id) : null,
            createdAt: cashOccurredAt,
          })
          pushPlannedBind({
            type: 'bind',
            entityType: 'cash_entry',
            key: syncId,
            syncId,
          })
        }

        appliedCount++
        serverVersionsToSave[`cash_ledger:${syncId}`] = {
          syncVersion,
          syncSequence: sync_sequence,
        }
      } else if (entity === 'stock_movements') {
        const {
          product_sync_id,
          movement_type,
          quantity_change,
          stock_before,
          stock_after,
          reference_id: movementRef,
          category: movementCategory,
          note: movementNote,
          occurred_at: movementOccurredAt,
        } = data

        let resolvedProductId = await activeRegistry.findLocalKeyBySyncId('product', product_sync_id)
        if (!resolvedProductId && product_sync_id) {
          const plannedProdBind = plannedBindByEntitySyncId.get(
            `product:${String(product_sync_id).toLowerCase()}`,
          )
          if (plannedProdBind) {
            resolvedProductId = plannedProdBind.key
          }
        }
        const targetProductId = resolvedProductId ?? product_sync_id

        const targetProduct = nextProducts.find(
          (p) => String(p.id) === String(targetProductId) || String(p.id).toLowerCase() === syncId,
        )

        let existingMovement = nextStockMovements.find((m) => String(m.id).toLowerCase() === syncId)
        if (!existingMovement) {
          const localKey = await activeRegistry.findLocalKeyBySyncId('stock_movement', syncId)
          if (localKey) {
            existingMovement = nextStockMovements.find((m) => String(m.id) === String(localKey))
          }
        }
        if (!existingMovement && movementRef) {
          existingMovement = nextStockMovements.find((m) => m.referenceId === movementRef)
        }

        if (!existingMovement) {
          const movementLocalKey = activeRegistry && data.sale_sync_id
            ? await activeRegistry.findLocalKeyBySyncId('transaction', data.sale_sync_id)
            : null
          nextStockMovements.push({
            id: syncId,
            productId: targetProductId,
            productName: targetProduct?.name ?? '',
            type: movement_type,
            movementType: movement_type,
            quantityChange: Number(quantity_change),
            stockBefore: Number(stock_before ?? targetProduct?.stock ?? 0),
            stockAfter: Number(stock_after ?? targetProduct?.stock ?? 0),
            referenceId: movementRef ?? null,
            transactionId: data.sale_sync_id ? (movementLocalKey ?? data.sale_sync_id) : null,
            category: movementCategory ?? 'Adjustment',
            note: movementNote ?? '',
            createdAt: movementOccurredAt,
          })
          pushPlannedBind({
            type: 'bind',
            entityType: 'stock_movement',
            key: syncId,
            syncId,
          })

          // Server delta authority (P38): quantity_change is the authoritative
          // mutation. The remote stock_before/stock_after are historical
          // evidence only, so a concurrent peer's stale snapshot can never
          // overwrite the local current stock. Applying the delta is
          // idempotent because this branch only runs for a movement the device
          // has not seen yet (deduped by sync_id above).
          const movementDelta = Number(quantity_change)
          if (targetProduct && Number.isFinite(movementDelta)) {
            targetProduct.stock = Number(targetProduct.stock ?? 0) + movementDelta
          }
        }

        appliedCount++
        serverVersionsToSave[`stock_movements:${syncId}`] = {
          syncVersion,
          syncSequence: sync_sequence,
        }
      } else if (entity === 'sales') {
        const {
          transaction_number,
          status,
          subtotal,
          tax_amount,
          total_amount,
          sold_at,
          discount_amount,
          customer_sync_id,
          payment_method,
          payment_status,
          paid_at,
          cash_received,
          change_amount,
          gross_profit,
          order_status,
          estimated_completed_at,
          note,
          customer_snapshot,
          business_snapshot,
        } = data

        const saleItemRecords = pulledSaleItemsBySaleId[syncId] ?? []

        let existingTrx = nextTransactionsById.get(syncId)
        if (!existingTrx) {
          const localKey = await activeRegistry.findLocalKeyBySyncId('transaction', syncId)
          if (localKey) {
            const candidate = nextTransactionsById.get(String(localKey).toLowerCase())
            if (candidate && String(candidate.id) === String(localKey)) {
              existingTrx = candidate
            }
          }
        }

        // If no sale_items exist in snapshot, we fallback gracefully below instead of failing closed
        let customerName =
          (customer_snapshot && typeof customer_snapshot === 'object' && customer_snapshot.name) ||
          (typeof data.customer_name === 'string' && data.customer_name.trim()) ||
          (typeof data.customer === 'string' && data.customer.trim()) ||
          (existingTrx?.customer && existingTrx.customer !== 'Walk-in Customer' ? existingTrx.customer : null) ||
          'Walk-in Customer'
        let resolvedCustomerId = null
        let customerSnapshot = null

        if (customer_sync_id) {
          let localCustKey = null
          if (activeRegistry) {
            localCustKey = await activeRegistry.findLocalKeyBySyncId('customer', customer_sync_id)
          }
          if (!localCustKey) {
            const plannedCustBind = plannedBindByEntitySyncId.get(
              `customer:${String(customer_sync_id).toLowerCase()}`,
            )
            if (plannedCustBind) {
              localCustKey = plannedCustBind.key
            }
          }

          const targetCustId = localCustKey ?? customer_sync_id
          resolvedCustomerId = targetCustId

          let matchedCust = nextCustomers.find(
            (c) => String(c.id).toLowerCase() === String(targetCustId).toLowerCase(),
          )
          if (!matchedCust && localCustKey) {
            matchedCust = nextCustomers.find(
              (c) => String(c.id).toLowerCase() === String(localCustKey).toLowerCase(),
            )
          }
          if (!matchedCust) {
            matchedCust = nextCustomers.find(
              (c) => String(c.id).toLowerCase() === customer_sync_id.toLowerCase(),
            )
          }

          if (matchedCust) {
            customerName = matchedCust.name
            resolvedCustomerId = matchedCust.id
            customerSnapshot = {
              id: matchedCust.id,
              name: matchedCust.name,
              phone: matchedCust.phone,
              email: matchedCust.email,
            }
          }
        }

        let mappedItems = []
        if (saleItemRecords.length > 0) {
          mappedItems = await Promise.all(
            saleItemRecords.map(async (siRecord) => {
              const siData = siRecord.data
              let localProdKey = null
              if (activeRegistry && siData.product_sync_id) {
                localProdKey = await activeRegistry.findLocalKeyBySyncId(
                  'product',
                  siData.product_sync_id,
                )
              }
              if (!localProdKey && siData.product_sync_id) {
                const plannedProdBind = plannedBindByEntitySyncId.get(
                  `product:${String(siData.product_sync_id).toLowerCase()}`,
                )
                if (plannedProdBind) {
                  localProdKey = plannedProdBind.key
                }
              }
              const resolvedProductId = localProdKey ?? siData.product_sync_id ?? `item-${siData.sync_id}`
              const snapshotHpp = Number(siData.cost_snapshot)
              const snapshotLineCost = Number(siData.line_cost)

              return {
                id: resolvedProductId,
                name: siData.product_name,
                price: Number(siData.unit_price),
                qty: Number(siData.quantity),
                hppSnapshot: Number.isFinite(snapshotHpp) && snapshotHpp >= 0 ? snapshotHpp : 0,
                costSnapshot: Number.isFinite(snapshotHpp) && snapshotHpp >= 0 ? snapshotHpp : 0,
                unit: typeof siData.unit === 'string' && siData.unit.trim() ? siData.unit.trim() : 'pcs',
                kind: siData.kind === 'service' ? 'service' : 'product',
                pricingUnit: typeof siData.pricing_unit === 'string' && siData.pricing_unit.trim()
                  ? siData.pricing_unit.trim()
                  : 'pcs',
                lineCost: Number.isFinite(snapshotLineCost) && snapshotLineCost >= 0
                  ? snapshotLineCost
                  : (Number.isFinite(snapshotHpp) ? snapshotHpp * Number(siData.quantity) : 0),
              }
            }),
          )
        } else if (existingTrx && Array.isArray(existingTrx.items) && existingTrx.items.length > 0) {
          mappedItems = existingTrx.items
        } else {
          mappedItems = [
            {
              id: `item-${syncId}`,
              name: note ? `Penjualan (${note})` : 'Transaksi Penjualan',
              price: Number(total_amount ?? subtotal ?? 0),
              qty: 1,
              hppSnapshot: 0,
              costSnapshot: 0,
              unit: 'pcs',
              kind: 'product',
              pricingUnit: 'pcs',
              lineCost: 0,
            },
          ]
        }

        const itemCount = mappedItems.reduce((acc, it) => acc + (Number(it.qty) || 0), 0)

        const remotePaidAt = typeof paid_at === 'string' && paid_at.trim() ? paid_at : null
        const remoteCashReceived = Number(cash_received)
        const remoteChangeAmount = Number(change_amount)
        const remoteGrossProfit = Number(gross_profit)

        // The pulled payment/lifecycle fields are authoritative here: this
        // branch only runs when no pending local mutation conflicts, so an
        // unpaid -> paid settlement from another device must converge —
        // including explicit nulls (e.g. a reopened order clearing paidAt).
        // The customer snapshot is likewise authoritative history: the live
        // master record keeps its own name while the receipt keeps the name
        // at sale time.
        const remoteCustomerSnapshot = (customer_snapshot && typeof customer_snapshot === 'object' && customer_snapshot.name)
          ? {
              id: resolvedCustomerId ?? customer_snapshot.id ?? null,
              name: typeof customer_snapshot.name === 'string' ? customer_snapshot.name : '',
              phone: customer_snapshot.phone != null ? `${customer_snapshot.phone}` : '',
              email: customer_snapshot.email != null ? `${customer_snapshot.email}` : '',
            }
          : (customerSnapshot || (existingTrx?.customerSnapshot ? existingTrx.customerSnapshot : null))
        const remoteBusinessSnapshot = business_snapshot && typeof business_snapshot === 'object'
          ? {
              name: typeof business_snapshot.name === 'string' ? business_snapshot.name : '',
              outlet: typeof business_snapshot.outlet === 'string' ? business_snapshot.outlet : '',
              phone: business_snapshot.phone != null ? `${business_snapshot.phone}` : '',
            }
          : null

        const remotePriceTierSyncId =
          typeof data.price_tier_sync_id === 'string' && data.price_tier_sync_id.trim()
            ? data.price_tier_sync_id.trim().toLowerCase()
            : null
        const remotePriceTierName =
          typeof data.price_tier_name === 'string' && data.price_tier_name.trim()
            ? data.price_tier_name.trim()
            : null

        if (existingTrx) {
          existingTrx.invoiceNumber = transaction_number
          existingTrx.priceTierSyncId = remotePriceTierSyncId
          existingTrx.price_tier_sync_id = remotePriceTierSyncId
          existingTrx.priceTierName = remotePriceTierName
          existingTrx.price_tier_name = remotePriceTierName
          existingTrx.status = status
          existingTrx.subtotal = Number(subtotal)
          existingTrx.discount = Number(discount_amount || 0)
          existingTrx.promoSyncId = data.promo_sync_id || null
          existingTrx.tax = Number(tax_amount)
          existingTrx.total = Number(total_amount)
          existingTrx.createdAt = sold_at
          existingTrx.items = mappedItems
          existingTrx.itemCount = itemCount
          existingTrx.customer = (customerName && customerName !== 'Walk-in Customer')
            ? customerName
            : (existingTrx.customer || 'Walk-in Customer')
          existingTrx.customerId = resolvedCustomerId
          existingTrx.customerSnapshot = remoteCustomerSnapshot
          existingTrx.businessSnapshot = remoteBusinessSnapshot
          existingTrx.paymentMethod = typeof payment_method === 'string' && payment_method.trim()
            ? payment_method.trim()
            : null
          existingTrx.paymentStatus = payment_status === 'paid' || payment_status === 'unpaid'
            ? payment_status
            : null
          existingTrx.paidAt = remotePaidAt
          existingTrx.cashReceived = Number.isInteger(remoteCashReceived) && remoteCashReceived >= 0
            ? remoteCashReceived
            : null
          existingTrx.changeAmount = Number.isInteger(remoteChangeAmount) && remoteChangeAmount >= 0
            ? remoteChangeAmount
            : null
          existingTrx.grossProfit = Number.isFinite(remoteGrossProfit) ? remoteGrossProfit : 0
          existingTrx.orderStatus = typeof order_status === 'string' ? order_status : null
          existingTrx.estimatedCompletedAt = typeof estimated_completed_at === 'string' && estimated_completed_at.trim()
            ? estimated_completed_at
            : null
          existingTrx.note = typeof note === 'string' ? note : ''
          existingTrx.synced = true
          existingTrx.isSynced = true
        } else {
          const newTrx = {
            id: syncId,
            invoiceNumber: transaction_number,
            priceTierSyncId: remotePriceTierSyncId,
            price_tier_sync_id: remotePriceTierSyncId,
            priceTierName: remotePriceTierName,
            price_tier_name: remotePriceTierName,
            customer: customerName,
            customerId: resolvedCustomerId,
            customerSnapshot: remoteCustomerSnapshot,
            businessSnapshot: remoteBusinessSnapshot,
            status,
            orderStatus: typeof order_status === 'string' ? order_status : null,
            paymentStatus: payment_status === 'paid' || payment_status === 'unpaid' ? payment_status : null,
            items: mappedItems,
            itemCount,
            subtotal: Number(subtotal),
            discount: Number(discount_amount || 0),
            promoSyncId: data.promo_sync_id || null,
            tax: Number(tax_amount),
            total: Number(total_amount),
            grossProfit: Number.isFinite(remoteGrossProfit) ? remoteGrossProfit : 0,
            paymentMethod: typeof payment_method === 'string' && payment_method.trim() ? payment_method.trim() : null,
            paidAt: remotePaidAt,
            cashReceived: Number.isInteger(remoteCashReceived) && remoteCashReceived >= 0 ? remoteCashReceived : null,
            changeAmount: Number.isInteger(remoteChangeAmount) && remoteChangeAmount >= 0 ? remoteChangeAmount : null,
            estimatedCompletedAt: typeof estimated_completed_at === 'string' && estimated_completed_at.trim()
              ? estimated_completed_at
              : null,
            note: typeof note === 'string' ? note : '',
            createdAt: sold_at,
            synced: true,
            isSynced: true,
          }
          nextTransactions.push(newTrx)
          nextTransactionsById.set(syncId, newTrx)
          pushPlannedBind({
            type: 'bind',
            entityType: 'transaction',
            key: syncId,
            syncId,
          })
        }

        appliedCount++
        serverVersionsToSave[`sales:${syncId}`] = {
          syncVersion,
          syncSequence: sync_sequence,
        }

        for (const siRecord of saleItemRecords) {
          appliedCount++
          serverVersionsToSave[`sale_items:${siRecord.data.sync_id.toLowerCase()}`] = {
            syncVersion: siRecord.data.sync_version,
            syncSequence: siRecord.sync_sequence,
          }
        }
      }
      // sale_items processed together with sales above or as standalone below
    }

    // Process standalone sale_items
    for (const record of standaloneSaleItems) {
      const { sync_sequence, data } = record
      const siSyncId = data.sync_id.toLowerCase()
      const saleSyncId = data.sale_sync_id?.toLowerCase()

      let existingTrx = saleSyncId ? nextTransactionsById.get(saleSyncId) : undefined
      if (!existingTrx) {
        const localKey = await activeRegistry.findLocalKeyBySyncId('transaction', saleSyncId)
        if (localKey) {
          const candidate = nextTransactionsById.get(String(localKey).toLowerCase())
          if (candidate && String(candidate.id) === String(localKey)) {
            existingTrx = candidate
          }
        }
      }

      if (!existingTrx) {
        return {
          ok: false,
          code: 'REMOTE_SALE_ITEM_UNRESOLVED',
          message: `Standalone sale item ${siSyncId} references unknown sale ${saleSyncId}.`,
          error: {
            code: 'REMOTE_SALE_ITEM_UNRESOLVED',
            message: `Standalone sale item ${siSyncId} references unknown sale ${saleSyncId}.`,
          },
        }
      }

      let localProdKey = null
      if (activeRegistry && data.product_sync_id) {
        localProdKey = await activeRegistry.findLocalKeyBySyncId(
          'product',
          data.product_sync_id,
        )
      }
      if (!localProdKey && data.product_sync_id) {
        const plannedProdBind = plannedBindByEntitySyncId.get(
          `product:${String(data.product_sync_id).toLowerCase()}`,
        )
        if (plannedProdBind) {
          localProdKey = plannedProdBind.key
        }
      }
      const resolvedProductId = localProdKey ?? data.product_sync_id ?? `item-${data.sync_id}`
      const productSyncIdLower = data.product_sync_id
        ? String(data.product_sync_id).toLowerCase()
        : null

      const itemIdx = existingTrx.items.findIndex(
        (it) =>
          String(it.id).toLowerCase() === String(resolvedProductId).toLowerCase() ||
          (productSyncIdLower !== null && String(it.id).toLowerCase() === productSyncIdLower),
      )
      const standaloneHpp = Number(data.cost_snapshot)
      const standaloneLineCost = Number(data.line_cost)
      const newItem = {
        id: resolvedProductId,
        name: data.product_name,
        price: Number(data.unit_price),
        qty: Number(data.quantity),
        hppSnapshot: Number.isFinite(standaloneHpp) && standaloneHpp >= 0 ? standaloneHpp : 0,
        costSnapshot: Number.isFinite(standaloneHpp) && standaloneHpp >= 0 ? standaloneHpp : 0,
        unit: typeof data.unit === 'string' && data.unit.trim() ? data.unit.trim() : 'pcs',
        kind: data.kind === 'service' ? 'service' : 'product',
        pricingUnit: typeof data.pricing_unit === 'string' && data.pricing_unit.trim()
          ? data.pricing_unit.trim()
          : 'pcs',
        lineCost: Number.isFinite(standaloneLineCost) && standaloneLineCost >= 0
          ? standaloneLineCost
          : (Number.isFinite(standaloneHpp) ? standaloneHpp * Number(data.quantity) : 0),
      }

      if (itemIdx !== -1) {
        existingTrx.items[itemIdx] = newItem
      } else {
        existingTrx.items.push(newItem)
      }

      existingTrx.itemCount = existingTrx.items.reduce(
        (acc, it) => acc + (Number(it.qty) || 0),
        0,
      )

      appliedCount++
      serverVersionsToSave[`sale_items:${siSyncId}`] = {
        syncVersion: data.sync_version,
        syncSequence: sync_sequence,
      }
    }

    // ── 9.5. Final pre-commit conflict re-check right before domain $patch ────
    const preCommitConflict = await checkForPendingConflicts(allRecords)
    if (preCommitConflict) {
      return preCommitConflict
    }

    if (isInitialCloudPull) {
      if (scheduler && typeof scheduler.flush === 'function') {
        try {
          await scheduler.flush()
        } catch (err) {
          return {
            ok: false,
            code: 'CLOUD_INITIALIZATION_PERSISTENCE_PENDING',
            message: 'Local persistence has not finished. Complete recovery before loading Cloud data.',
            error: {
              code: 'CLOUD_INITIALIZATION_PERSISTENCE_PENDING',
              message: err instanceof Error ? err.message : String(err),
            },
          }
        }
      }

      const workspace = await inspectCloudFirstWorkspace({
        adapter,
        scheduler,
        context: guardContext,
      })
      if (!workspace.ok || !workspace.safeToInitialize) {
        return {
          ok: false,
          code: !workspace.ok
            ? 'CLOUD_INITIALIZATION_SAFETY_CHECK_FAILED'
            : 'CLOUD_INITIALIZATION_WORKSPACE_NOT_EMPTY',
          message: !workspace.ok
            ? 'Local workspace safety check failed. Complete recovery before loading Cloud data.'
            : 'Cloud data can only be loaded into a new empty workspace. Existing local data remains unchanged.',
          error: {
            code: !workspace.ok
              ? (workspace.code || 'CLOUD_INITIALIZATION_SAFETY_CHECK_FAILED')
              : 'CLOUD_INITIALIZATION_WORKSPACE_NOT_EMPTY',
            reasons: workspace.reasons ?? [],
          },
        }
      }

      let freshTrx = []
      if (adapter && typeof adapter.loadTransactions === 'function') {
        freshTrx = await adapter.loadTransactions()
      }
      const allTransactionIds = new Set(baselineTransactionIds)
      if (Array.isArray(freshTrx)) {
        for (const tx of freshTrx) {
          if (tx && tx.id) allTransactionIds.add(String(tx.id))
        }
      }

      let freshCash = []
      if (adapter && typeof adapter.loadCashState === 'function') {
        const cashState = await adapter.loadCashState()
        freshCash = cashState?.entries ?? []
      }
      const allCashEntryIds = new Set(baselineCashEntryIds)
      if (Array.isArray(freshCash)) {
        for (const c of freshCash) {
          if (c && c.id) allCashEntryIds.add(String(c.id))
        }
      }

      const hasLocalTrxPreCommit = allTransactionIds.size > 0
      const hasLocalCashPreCommit = allCashEntryIds.size > 0

      let freshQueue = []
      if (activeQueueService && typeof activeQueueService.listPending === 'function') {
        freshQueue = await activeQueueService.listPending()
      } else if (adapter && typeof adapter.listSyncQueueItems === 'function') {
        freshQueue = await adapter.listSyncQueueItems()
      }
      const freshOperationalQueue = filterOperationalQueueItems(freshQueue, {
        hasLocalTransactions: hasLocalTrxPreCommit,
        hasLocalCash: hasLocalCashPreCommit,
      })
      if (freshOperationalQueue.length > 0) {
        return {
          ok: false,
          code: 'CLOUD_INITIALIZATION_WORKSPACE_NOT_EMPTY',
          message: 'Local operations were created during Cloud initialization. Initial pull cannot merge local changes.',
          error: {
            code: 'CLOUD_INITIALIZATION_WORKSPACE_NOT_EMPTY',
            reasons: ['sync_queue'],
          },
        }
      }

      let activeShift = baselineShift
      if (adapter && typeof adapter.loadShiftState === 'function') {
        const shiftState = await adapter.loadShiftState()
        if (
          shiftState &&
          typeof shiftState === 'object' &&
          !shouldIgnoreAutoOpenShift(shiftState, {
            hasLocalTransactions: hasLocalTrxPreCommit,
            hasLocalCash: hasLocalCashPreCommit,
          }) &&
          (shiftState.id || shiftState.openedAt || shiftState.isOpen === true || shiftState.status === 'open')
        ) {
          activeShift = shiftState
        }
      }
      if (
        !activeShift &&
        shiftStore &&
        !shouldIgnoreAutoOpenShift(shiftStore, {
          hasLocalTransactions: hasLocalTrxPreCommit,
          hasLocalCash: hasLocalCashPreCommit,
        }) &&
        (shiftStore.id || shiftStore.openedAt || shiftStore.isOpen === true || shiftStore.status === 'open')
      ) {
        activeShift = {
          id: shiftStore.id,
          shiftNumber: shiftStore.shiftNumber,
          openedAt: shiftStore.openedAt,
          isOpen: shiftStore.isOpen,
          status: shiftStore.status,
          isCloudAutoShift: shiftStore.isCloudAutoShift,
        }
      } else if (
        !activeShift &&
        stores?.shiftStore &&
        !shouldIgnoreAutoOpenShift(stores.shiftStore, {
          hasLocalTransactions: hasLocalTrxPreCommit,
          hasLocalCash: hasLocalCashPreCommit,
        }) &&
        (stores.shiftStore.id || stores.shiftStore.openedAt || stores.shiftStore.isOpen === true || stores.shiftStore.status === 'open')
      ) {
        activeShift = {
          id: stores.shiftStore.id,
          shiftNumber: stores.shiftStore.shiftNumber,
          openedAt: stores.shiftStore.openedAt,
          isOpen: stores.shiftStore.isOpen,
          status: stores.shiftStore.status,
          isCloudAutoShift: stores.shiftStore.isCloudAutoShift,
        }
      }

      const currentIdentityMap = adapter && typeof adapter.loadSyncIdentityMap === 'function'
        ? await adapter.loadSyncIdentityMap()
        : null
      const currentServerVersions = adapter && typeof adapter.loadSyncServerVersions === 'function'
        ? await adapter.loadSyncServerVersions()
        : null

      const provenanceCheck = await verifyProvenance({
        baselineTransactionIds: allTransactionIds,
        baselineCashEntryIds: allCashEntryIds,
        baselineShift: activeShift,
        allRecords,
        serverVersionsToSave,
        identityMap: currentIdentityMap,
        serverVersions: currentServerVersions,
        activeRegistry,
      })

      if (!provenanceCheck.ok) {
        return {
          ok: false,
          code: 'CLOUD_INITIALIZATION_WORKSPACE_NOT_EMPTY',
          message: `Unverified local ${provenanceCheck.reason} detected during Cloud initialization. Initial pull cannot merge local changes.`,
          error: {
            code: 'CLOUD_INITIALIZATION_WORKSPACE_NOT_EMPTY',
            reasons: [provenanceCheck.reason],
          },
        }
      }
    }

    // ── 10. Apply mutations safely to Pinia stores via $patch ─────────────────
    // Remote apply always patches plain staged state: no user mutation action
    // is invoked, so pulled rows never create new outbox entries.
    if (productStore) {
      productStore.$patch({
        categories: nextCategories,
        products: nextProducts,
        stockMovements: nextStockMovements,
      })
    }
    if (customerStore) {
      customerStore.$patch({
        customers: nextCustomers,
      })
    }
    if (expenseStore) {
      expenseStore.$patch({
        expenses: nextExpenses,
      })
    }
    if (cashStore) {
      cashStore.$patch({
        entries: nextCashEntries,
      })
    }
    if (shiftStore && nextShift && nextShift.id) {
      shiftStore.setShiftSnapshot(nextShift)
    }
    if (transactionStore) {
      transactionStore.$patch({
        items: nextTransactions,
      })
    }
    if (promoStore) {
      promoStore.$patch({
        promos: nextPromos,
      })
    }
    if (variantStore) {
      variantStore.$patch({
        groups: nextVariantGroups,
      })
    }
    if (tableStore) {
      tableStore.$patch({
        tables: nextDiningTables,
      })
    }
    if (priceTierStore) {
      priceTierStore.$patch({
        tiers: nextPriceTiers,
      })
    }

    // ── 11. Flush persistence scheduler (persists Pinia state to SQLite) ───────
    if (typeof options.onProgress === 'function') {
      options.onProgress(90, 'Menyimpan data ke penyimpanan perangkat...')
    }
    if (scheduler && typeof scheduler.flush === 'function') {
      await scheduler.flush()
    } else if (adapter && typeof adapter.saveProducts === 'function') {
      // Direct adapter fallback for tests without reactive watchers
      await adapter.saveProducts(nextProducts, nextCategories)
      if (typeof adapter.saveCustomers === 'function') {
        await adapter.saveCustomers(nextCustomers)
      }
      if (typeof adapter.saveExpenses === 'function') {
        await adapter.saveExpenses(nextExpenses)
      }
      if (typeof adapter.saveTransactions === 'function') {
        await adapter.saveTransactions(nextTransactions)
      }
      if (typeof adapter.savePromos === 'function') {
        await adapter.savePromos(nextPromos)
      }
      if (typeof adapter.saveVariantGroups === 'function') {
        await adapter.saveVariantGroups(nextVariantGroups)
      }
      if (typeof adapter.saveDiningTables === 'function') {
        await adapter.saveDiningTables(nextDiningTables)
      }
      if (typeof adapter.savePriceTiers === 'function') {
        await adapter.savePriceTiers(nextPriceTiers)
      }
    }

    if (typeof options.onProgress === 'function') {
      options.onProgress(95, 'Data berhasil disimpan ke perangkat...')
    }

    // ── 12. Execute planned identity registry operations ───────────────────────
    if (typeof options.onProgress === 'function') {
      options.onProgress(96, 'Menyelesaikan sinkronisasi data...')
    }
    if (activeRegistry) {
      if (typeof activeRegistry.bindMany === 'function') {
        await activeRegistry.bindMany(plannedRegistryBinds)
      } else {
        for (const plan of plannedRegistryBinds) {
          if (plan.type === 'bind') {
            await activeRegistry.bindSyncId(plan.entityType, plan.key, plan.syncId)
          } else if (plan.type === 'rebind') {
            await activeRegistry.rebindSyncId(
              plan.entityType,
              plan.oldKey,
              plan.newKey,
              plan.syncId,
            )
          }
        }
      }
    }

    // ── 13. Persist server versions metadata ───────────────────────────────────
    if (adapter && typeof adapter.saveSyncServerVersions === 'function') {
      try {
        await adapter.saveSyncServerVersions(serverVersionsToSave)
      } catch (err) {
        return {
          ok: false,
          code: 'SYNC_SERVER_VERSIONS_PERSIST_FAILED',
          message: 'Failed to persist sync server versions metadata.',
          error: {
            code: 'SYNC_SERVER_VERSIONS_PERSIST_FAILED',
            message: err instanceof Error ? err.message : String(err),
          },
        }
      }
    }

    // ── 14. Advance cursor (BEFORE marking binding as completed!) ──────────────
    if (adapter && typeof adapter.saveSyncPullState === 'function') {
      try {
        await adapter.saveSyncPullState({
          version: 1,
          cursor: cursorAfter,
          serverSequence: finalServerSequence,
          updatedAt: new Date().toISOString(),
        })
      } catch (err) {
        return {
          ok: false,
          code: 'SYNC_PULL_CURSOR_PERSIST_FAILED',
          message: 'Server changes applied but failed to persist pull cursor.',
          error: {
            code: 'SYNC_PULL_CURSOR_PERSIST_FAILED',
            message: err instanceof Error ? err.message : String(err),
          },
        }
      }
    }

    // ── 15. Persist initialization journal completion & pull context binding as completed ──
    if (
      isInitialCloudPull &&
      adapter &&
      typeof adapter.saveCloudInitializationJournal === 'function'
    ) {
      try {
        await adapter.saveCloudInitializationJournal({
          version: 1,
          phase: 'completed',
          businessId: selectedBusiness.id,
          outletId: selectedOutlet.id,
          deviceIdentifier,
          registeredDeviceId,
          completedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        })
      } catch (err) {
        return {
          ok: false,
          code: 'CLOUD_INITIALIZATION_JOURNAL_PERSIST_FAILED',
          message: 'Failed to persist completed Cloud initialization journal.',
          error: {
            code: 'CLOUD_INITIALIZATION_JOURNAL_PERSIST_FAILED',
            message: err instanceof Error ? err.message : String(err),
          },
        }
      }
    }

    if (adapter && typeof adapter.saveSyncPullBinding === 'function') {
      try {
        await adapter.saveSyncPullBinding({
          businessId: selectedBusiness.id,
          outletId: selectedOutlet.id,
          deviceIdentifier,
          registeredDeviceId,
          boundAt: existingPullBinding?.boundAt || new Date().toISOString(),
          mode: isInitialCloudPull ? 'cloud_first_read' : (existingPullBinding?.mode ?? undefined),
          status: 'completed',
        })
      } catch (err) {
        return {
          ok: false,
          code: 'SYNC_PULL_BINDING_PERSIST_FAILED',
          message: 'Failed to persist completed sync pull binding.',
          error: {
            code: 'SYNC_PULL_BINDING_PERSIST_FAILED',
            message: err instanceof Error ? err.message : String(err),
          },
        }
      }
    }

      return {
        ok: true,
        fetched: allRecords.length,
        applied: appliedCount,
        ignored: ignoredCount,
        warnings,
        cursorBefore,
        cursorAfter,
        serverSequence: finalServerSequence,
        pages: pagesCount,
        error: null,
      }
    } finally {
      if (options.initialCloudRead === true) {
        isInitialPulling = false
      }
    }
  }

  return {
    pullNow,
    queueService: activeQueueService,
    registry: activeRegistry,
  }
}
