import { DB_VERSION, RESERVED_CATEGORY } from './schema'
import { applyMigrations } from './migrations'

function cloneValue(value) {
  if (typeof globalThis.structuredClone === 'function') {
    try {
      return globalThis.structuredClone(value)
    } catch {
      // Fall through to the JSON clone below: Pinia transaction objects may
      // carry uncloneable reactive internals in some runtimes.
    }
  }

  return JSON.parse(JSON.stringify(value))
}

export function createMemoryAdapter({ storageKey = null } = {}) {
  const defaultState = {
    initialized: false,
    schemaVersion: 0,
    business: null,
    taxSettings: null,
    products: [],
    categories: [],
    stockMovements: [],
    customers: [],
    expenses: [],
    transactions: [],
    promos: [],
    variantGroups: [],
    diningTables: [],
    paymentMethods: [],
    priceTiers: [],
    cashierState: null,
    shiftState: null,
    cashState: null,
    printerState: null,
    receiptSettings: null,
    syncQueue: [],
    deviceIdentifier: null,
    cloudContext: null,
    pendingSubscriptionPayment: null,
    syncIdentityMap: null,
    syncPushBinding: null,
    syncPushInflight: null,
    syncPullBinding: null,
    syncPullState: null,
    syncServerVersions: null,
    syncConflicts: null,
    localOperationJournal: null,
    restoreJournal: null,
    workspaceRegistry: null,
    workspaceSnapshots: {},
    workspaceSwitchJournal: null,
    cloudInitializationJournal: null,
  }

  let persisted = null
  if (storageKey && typeof window !== 'undefined' && window.localStorage) {
    try {
      const raw = window.localStorage.getItem(storageKey)
      if (raw) {
        const parsed = JSON.parse(raw)
        if (parsed && typeof parsed === 'object') {
          persisted = parsed
        }
      }
    } catch {
      // Ignore corrupted web preview storage
    }
  }

  const state = persisted ? { ...defaultState, ...persisted } : defaultState

  let persistTimer = null
  function flushPersistState() {
    if (!storageKey || typeof window === 'undefined' || !window.localStorage) return
    if (persistTimer !== null) {
      clearTimeout(persistTimer)
      persistTimer = null
    }
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(state))
    } catch {
      // Ignore storage quota errors in web preview
    }
  }

  function persistState() {
    if (!storageKey || typeof window === 'undefined' || !window.localStorage) return
    if (persistTimer !== null) return
    persistTimer = setTimeout(flushPersistState, 50)
  }

  if (storageKey && typeof window !== 'undefined') {
    window.addEventListener('beforeunload', flushPersistState)
    window.addEventListener('pagehide', flushPersistState)
  }

  const adapter = {
    name: 'memory',
    async initialize() {
      await applyMigrations(
        {
          getVersion: () => state.schemaVersion,
          setVersion: (version) => {
            state.schemaVersion = version
          },
          execute: async () => {},
        },
        DB_VERSION,
      )
    },
    async getSchemaVersion() {
      return state.schemaVersion
    },
    async setSchemaVersion(version) {
      state.schemaVersion = version
    },
    async isInitialized() {
      return state.initialized
    },
    async markInitialized() {
      state.initialized = true
    },
    async loadBusiness() {
      return cloneValue(state.business)
    },
    async saveBusiness(data) {
      state.business = cloneValue(data)
    },
    async loadTaxState() {
      return cloneValue(state.taxSettings)
    },
    async saveTaxState(data) {
      state.taxSettings = cloneValue(data)
    },
    async loadProducts() {
      return {
        products: cloneValue(state.products).map((product) => ({ ...product, barcode: product.barcode ?? '' })),
        categories: cloneValue(state.categories),
        stockMovements: cloneValue(state.stockMovements),
      }
    },
    async saveProducts(products, categories, stockMovements) {
      state.products = cloneValue(products).map((product) => ({ ...product, barcode: product.barcode ?? '' }))
      state.categories = cloneValue(
        categories.filter((category) => String(category) !== RESERVED_CATEGORY),
      )
      if (stockMovements !== undefined) {
        state.stockMovements = cloneValue(stockMovements)
      }
    },
    async loadCustomers() {
      return cloneValue(state.customers)
    },
    async saveCustomers(customers) {
      state.customers = cloneValue(customers)
    },
    async loadExpenses() {
      return cloneValue(state.expenses)
    },
    async saveExpenses(expenses) {
      state.expenses = cloneValue(expenses)
    },
    async loadTransactions() {
      return cloneValue(state.transactions)
    },
    async saveTransactions(transactions) {
      state.transactions = cloneValue(transactions)
    },
    async loadPromos() {
      return cloneValue(state.promos)
    },
    async savePromos(promos) {
      state.promos = cloneValue(promos)
    },
    async loadVariantGroups() {
      return cloneValue(state.variantGroups)
    },
    async saveVariantGroups(groups) {
      state.variantGroups = cloneValue(groups)
    },
    async loadDiningTables() {
      return cloneValue(state.diningTables || [])
    },
    async saveDiningTables(tables) {
      state.diningTables = cloneValue(tables || [])
    },
    async loadPaymentMethods() {
      return cloneValue(state.paymentMethods || [])
    },
    async savePaymentMethods(methods) {
      state.paymentMethods = cloneValue(methods || [])
    },
    async loadPriceTiers() {
      return cloneValue(state.priceTiers || [])
    },
    async savePriceTiers(tiers) {
      state.priceTiers = cloneValue(tiers || [])
    },
    async loadIngredients() {
      return cloneValue(state.ingredients || { ingredients: [], recipes: {}, movements: [] })
    },
    async saveIngredients(data) {
      state.ingredients = cloneValue(data || { ingredients: [], recipes: {}, movements: [] })
    },
    async loadCashierState() {
      return cloneValue(state.cashierState)
    },
    async saveCashierState(value) {
      state.cashierState = cloneValue(value)
    },
    async loadCashState() {
      return cloneValue(state.cashState)
    },
    async saveCashState(value) {
      state.cashState = cloneValue(value)
    },
    async loadShiftState() {
      return cloneValue(state.shiftState)
    },
    async saveShiftState(value) {
      state.shiftState = cloneValue(value)
    },
    async loadPrinterState() {
      return cloneValue(state.printerState)
    },
    async loadReceiptSettings() {
      return cloneValue(state.receiptSettings)
    },
    async saveReceiptSettings(value) {
      state.receiptSettings = cloneValue(value)
    },
    async savePrinterState(value) {
      state.printerState = cloneValue(value)
    },
    async upsertSyncQueueItem(entry) {
      const index = state.syncQueue.findIndex(
        (item) => item.entityType === entry.entityType && item.entityId === entry.entityId,
      )

      if (index === -1) {
        state.syncQueue.push(cloneValue(entry))
        return
      }

      const existing = state.syncQueue[index]

      state.syncQueue[index] = {
        ...existing,
        operation: entry.operation,
        payload:
          entry.payload === null || entry.payload === undefined ? null : cloneValue(entry.payload),
        updatedAt: entry.updatedAt,
        attemptCount: 0,
        lastError: null,
      }
    },
    async listSyncQueueItems({ limit = 100 } = {}) {
      return cloneValue(
        state.syncQueue
          .slice()
          .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0))
          .slice(0, Number(limit)),
      )
    },
    async countSyncQueueItems() {
      return state.syncQueue.length
    },
    async markSyncQueueItemFailed(id, error) {
      const item = state.syncQueue.find((entry) => entry.id === id)

      if (!item) {
        return
      }

      item.attemptCount += 1
      item.lastError = error
    },
    async deleteSyncQueueItem(id) {
      state.syncQueue = state.syncQueue.filter((entry) => entry.id !== id)
    },
    async deleteSyncQueueItemIfUnchanged(snapshot) {
      if (!snapshot || !snapshot.id) return { changes: 0 }
      const index = state.syncQueue.findIndex((item) => {
        if (item.id !== snapshot.id) return false
        if (item.updatedAt !== snapshot.updatedAt) return false
        if (item.operation !== snapshot.operation) return false
        const itemPayload =
          item.payload === null || item.payload === undefined ? null : JSON.stringify(item.payload)
        const snapPayload =
          snapshot.payload === null || snapshot.payload === undefined
            ? null
            : JSON.stringify(snapshot.payload)
        return itemPayload === snapPayload
      })

      if (index === -1) {
        return { changes: 0 }
      }

      state.syncQueue.splice(index, 1)
      return { changes: 1 }
    },
    async markSyncQueueItemFailedIfUnchanged(snapshot, error) {
      if (!snapshot || !snapshot.id) return { changes: 0 }
      const item = state.syncQueue.find((entry) => {
        if (entry.id !== snapshot.id) return false
        if (entry.updatedAt !== snapshot.updatedAt) return false
        if (entry.operation !== snapshot.operation) return false
        const itemPayload =
          entry.payload === null || entry.payload === undefined
            ? null
            : JSON.stringify(entry.payload)
        const snapPayload =
          snapshot.payload === null || snapshot.payload === undefined
            ? null
            : JSON.stringify(snapshot.payload)
        return itemPayload === snapPayload
      })

      if (!item) {
        return { changes: 0 }
      }

      item.attemptCount += 1
      item.lastError = error instanceof Error ? error.message : String(error ?? '')
      return { changes: 1 }
    },
    // P10: device identifier (stable, non-sensitive, survives logout)
    async loadDeviceIdentifier() {
      return state.deviceIdentifier ? String(state.deviceIdentifier) : null
    },
    async saveDeviceIdentifier(id) {
      state.deviceIdentifier = id == null ? null : String(id)
    },
    // P10: non-sensitive cloud session context
    async loadCloudContext() {
      return state.cloudContext ? cloneValue(state.cloudContext) : null
    },
    async saveCloudContext(ctx) {
      state.cloudContext = cloneValue(ctx)
    },
    async clearCloudContext() {
      state.cloudContext = null
    },
    // Workspace isolation: registry of local/Cloud workspaces + their snapshots.
    async loadWorkspaceRegistry() {
      return state.workspaceRegistry ? cloneValue(state.workspaceRegistry) : null
    },
    async saveWorkspaceRegistry(registry) {
      state.workspaceRegistry = cloneValue(registry)
    },
    async loadWorkspaceSnapshot(workspaceId) {
      const snapshot = state.workspaceSnapshots[String(workspaceId)]
      return snapshot ? cloneValue(snapshot) : null
    },
    async saveWorkspaceSnapshot(workspaceId, snapshot) {
      state.workspaceSnapshots[String(workspaceId)] = cloneValue(snapshot)
    },
    async deleteWorkspaceSnapshot(workspaceId) {
      delete state.workspaceSnapshots[String(workspaceId)]
    },
    async replaceSyncQueueItems(entries) {
      state.syncQueue = Array.isArray(entries) ? cloneValue(entries) : []
    },
    // Durable workspace-switch journal (crash-safe switching).
    async loadWorkspaceSwitchJournal() {
      return state.workspaceSwitchJournal ? cloneValue(state.workspaceSwitchJournal) : null
    },
    async saveWorkspaceSwitchJournal(journal) {
      state.workspaceSwitchJournal = cloneValue(journal)
    },
    async clearWorkspaceSwitchJournal() {
      state.workspaceSwitchJournal = null
    },
    // Cloud-first initialization journal (crash-safe recovery)
    async loadCloudInitializationJournal() {
      return state.cloudInitializationJournal ? cloneValue(state.cloudInitializationJournal) : null
    },
    async saveCloudInitializationJournal(journal) {
      state.cloudInitializationJournal = cloneValue(journal)
    },
    async clearCloudInitializationJournal() {
      state.cloudInitializationJournal = null
    },
    // PREM-M04: non-sensitive pending subscription payment (recovery only).
    async loadPendingSubscriptionPayment() {
      return state.pendingSubscriptionPayment ? cloneValue(state.pendingSubscriptionPayment) : null
    },
    async savePendingSubscriptionPayment(payment) {
      state.pendingSubscriptionPayment = cloneValue(payment)
    },
    async clearPendingSubscriptionPayment() {
      state.pendingSubscriptionPayment = null
    },
    // P11: sync identity map (stable, durable, non-sensitive, survives logout)
    async loadSyncIdentityMap() {
      return state.syncIdentityMap ? cloneValue(state.syncIdentityMap) : null
    },
    async saveSyncIdentityMap(map) {
      state.syncIdentityMap = cloneValue(map)
    },
    // P12: sync push business binding (stable, durable, survives logout)
    async loadSyncPushBinding() {
      return state.syncPushBinding ? cloneValue(state.syncPushBinding) : null
    },
    async saveSyncPushBinding(binding) {
      state.syncPushBinding = cloneValue(binding)
    },
    // P12: sync push in-flight request envelope (durable, survives restart)
    async loadSyncPushInflight() {
      return state.syncPushInflight ? cloneValue(state.syncPushInflight) : null
    },
    async saveSyncPushInflight(envelope) {
      state.syncPushInflight = cloneValue(envelope)
    },
    async clearSyncPushInflight() {
      state.syncPushInflight = null
    },
    // P38: durable local operation journal (crash-recovery record)
    async loadLocalOperationJournal() {
      return state.localOperationJournal ? cloneValue(state.localOperationJournal) : null
    },
    async saveLocalOperationJournal(journal) {
      state.localOperationJournal = cloneValue(journal)
    },
    async clearLocalOperationJournal() {
      state.localOperationJournal = null
    },
    // PREM-M06B2: durable restore safety journal, independent from P38.
    async loadRestoreJournal() {
      return state.restoreJournal ? cloneValue(state.restoreJournal) : null
    },
    async saveRestoreJournal(journal) {
      state.restoreJournal = cloneValue(journal)
    },
    async clearRestoreJournal() {
      state.restoreJournal = null
    },
    async applyRestoreSnapshotAtomic({ snapshot, hooks = null }) {
      const previous = cloneValue(state)

      try {
        state.business = cloneValue(snapshot.business)
        state.taxSettings = cloneValue(snapshot.taxSettings)
        state.receiptSettings = cloneValue(snapshot.receiptSettings ?? null)
        state.products = cloneValue(snapshot.products)
        state.categories = cloneValue(
          snapshot.categories.filter((category) => String(category) !== RESERVED_CATEGORY),
        )
        state.stockMovements = cloneValue(snapshot.stockMovements)
        state.cashState = cloneValue(snapshot.cash)
        state.customers = cloneValue(snapshot.customers)
        state.expenses = cloneValue(snapshot.expenses)
        state.transactions = cloneValue(snapshot.transactions)
        await hooks?.afterDomainApply?.()

        if (snapshot.syncMetadata) {
          state.syncIdentityMap = cloneValue(snapshot.syncMetadata.identityMap)
          await hooks?.afterIdentityMapApply?.()
          state.syncServerVersions = cloneValue(snapshot.syncMetadata.serverVersions)
          await hooks?.afterServerVersionsApply?.()
        }

        return { ok: true }
      } catch (error) {
        Object.assign(state, previous)
        throw error
      }
    },
    // P13: sync pull context binding (durable, survives restart & logout)
    async loadSyncPullBinding() {
      return state.syncPullBinding ? cloneValue(state.syncPullBinding) : null
    },
    async saveSyncPullBinding(binding) {
      state.syncPullBinding = cloneValue(binding)
    },
    // P13: sync pull state/cursor (durable, survives restart & logout)
    async loadSyncPullState() {
      return state.syncPullState ? cloneValue(state.syncPullState) : null
    },
    async saveSyncPullState(pullState) {
      state.syncPullState = cloneValue(pullState)
    },
    // P13: sync server versions metadata (durable, survives restart & logout)
    async loadSyncServerVersions() {
      return state.syncServerVersions ? cloneValue(state.syncServerVersions) : null
    },
    async saveSyncServerVersions(versions) {
      state.syncServerVersions = cloneValue(versions)
    },
    async upsertSyncQueueItems(entries) {
      if (!Array.isArray(entries) || entries.length === 0) {
        return
      }
      const nextQueue = cloneValue(state.syncQueue)
      for (const entry of entries) {
        const index = nextQueue.findIndex(
          (item) => item.entityType === entry.entityType && item.entityId === entry.entityId,
        )

        if (index === -1) {
          nextQueue.push(cloneValue(entry))
        } else {
          const existing = nextQueue[index]
          nextQueue[index] = {
            ...existing,
            operation: entry.operation,
            payload:
              entry.payload === null || entry.payload === undefined
                ? null
                : cloneValue(entry.payload),
            updatedAt: entry.updatedAt,
            attemptCount: 0,
            lastError: null,
          }
        }
      }
      state.syncQueue = nextQueue
    },
    // P14: sync bootstrap state (durable, survives restart & logout)
    async loadSyncBootstrapState() {
      return state.syncBootstrapState ? cloneValue(state.syncBootstrapState) : null
    },
    async saveSyncBootstrapState(bootstrapState) {
      state.syncBootstrapState = cloneValue(bootstrapState)
    },
    // P15: sync conflicts (durable, survives restart & logout)
    async loadSyncConflicts() {
      return state.syncConflicts ? cloneValue(state.syncConflicts) : null
    },
    async saveSyncConflicts(conflictsState) {
      state.syncConflicts = cloneValue(conflictsState)
    },
    async clearSyncConflicts() {
      state.syncConflicts = null
    },
    // P19: sync activity log (durable local audit trail, max 100 entries, survives logout)
    async loadSyncActivityLog() {
      return state.syncActivityLog ? cloneValue(state.syncActivityLog) : null
    },
    async saveSyncActivityLog(logState) {
      state.syncActivityLog = cloneValue(logState)
    },
    async clearSyncActivityLog() {
      state.syncActivityLog = null
    },
    // P20: sync auto settings (local device, context bound, default off)
    async loadSyncAutoSettings() {
      return state.syncAutoSettings ? cloneValue(state.syncAutoSettings) : null
    },
    async saveSyncAutoSettings(settings) {
      state.syncAutoSettings = cloneValue(settings)
    },
    async clearSyncAutoSettings() {
      state.syncAutoSettings = null
    },
    async persistSyncConflictsAndClearInflightAtomic({ expectedRequestId, conflictsState }) {
      if (!state.syncPushInflight) {
        return {
          ok: false,
          code: 'SYNC_CONFLICT_INFLIGHT_MISSING',
          message: 'In-flight sync push envelope is missing.',
        }
      }

      if (String(state.syncPushInflight.requestId) !== String(expectedRequestId)) {
        return {
          ok: false,
          code: 'SYNC_CONFLICT_INFLIGHT_MISMATCH',
          message: `In-flight requestId mismatch: expected ${expectedRequestId}, found ${state.syncPushInflight.requestId}`,
        }
      }

      state.syncConflicts = cloneValue(conflictsState)
      state.syncPushInflight = null

      return {
        ok: true,
        code: 'SYNC_CONFLICT_PERSISTED',
      }
    },
    async resolveSyncConflictUseServerAtomic({ queueSnapshot, conflictsState }) {
      if (!queueSnapshot || !queueSnapshot.id) {
        return {
          ok: false,
          code: 'SYNC_CONFLICT_QUEUE_MISSING',
          message: 'Queue snapshot is required for atomic useServer resolution.',
        }
      }

      const nextQueue = cloneValue(state.syncQueue)
      const nextConflicts = cloneValue(conflictsState)

      const index = nextQueue.findIndex((item) => item.id === queueSnapshot.id)
      if (index === -1) {
        return {
          ok: false,
          code: 'SYNC_CONFLICT_QUEUE_MISSING',
          message: 'Queue item is missing from sync_queue.',
        }
      }

      const existing = nextQueue[index]
      const snapPayloadStr =
        queueSnapshot.payload === null || queueSnapshot.payload === undefined
          ? null
          : JSON.stringify(queueSnapshot.payload)
      const itemPayloadStr =
        existing.payload === null || existing.payload === undefined
          ? null
          : JSON.stringify(existing.payload)

      const isUnchanged =
        String(existing.updatedAt) === String(queueSnapshot.updatedAt) &&
        String(existing.operation) === String(queueSnapshot.operation) &&
        itemPayloadStr === snapPayloadStr

      if (!isUnchanged) {
        return {
          ok: false,
          code: 'SYNC_CONFLICT_LOCAL_CHANGED',
          message: 'Local queue item has changed since conflict was recorded.',
        }
      }

      nextQueue.splice(index, 1)

      state.syncQueue = nextQueue
      state.syncConflicts = nextConflicts

      return {
        ok: true,
        code: 'SYNC_CONFLICT_RESOLVED',
      }
    },
    async close() {},
  }

  if (!storageKey) {
    return adapter
  }

  const READ_ONLY_PREFIXES = ['get', 'load', 'is', 'list', 'find', 'count', 'has', 'close']
  return new Proxy(adapter, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver)
      if (typeof value !== 'function' || typeof prop !== 'string') {
        return value
      }
      const isReadOnly = READ_ONLY_PREFIXES.some((prefix) => prop.startsWith(prefix))
      if (isReadOnly) {
        return value
      }
      return (...args) => {
        const result = value.apply(target, args)
        if (result && typeof result.then === 'function') {
          return result.then((resolved) => {
            persistState()
            return resolved
          })
        }
        persistState()
        return result
      }
    },
  })
}
