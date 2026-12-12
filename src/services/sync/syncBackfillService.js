import { SYNC_ENTITY_TYPES } from './syncConstants'
import { useBusinessStore } from '@/stores/businessStore'
import { useTransactionStore } from '@/stores/transactionStore'
import { useCloudSessionStore } from '@/stores/cloudSessionStore'
import { useProductStore } from '@/stores/productStore'
import { useCustomerStore } from '@/stores/customerStore'
import { useExpenseStore } from '@/stores/expenseStore'

function safeGetStore(useStoreFn, pinia) {
  try {
    return useStoreFn(pinia || undefined)
  } catch {
    return null
  }
}

/**
 * Backfill any local categories, products, customers, and expenses created offline
 * into the durable sync queue so an empty Cloud account receives the complete catalog.
 *
 * @param {object} options
 * @param {import('pinia').Pinia} [options.pinia]
 * @param {object} options.queueService
 * @param {object} [options.adapter]
 * @returns {Promise<{categoriesCount: number, productsCount: number, customersCount: number, expensesCount: number, total: number}>}
 */
export async function backfillUnsyncedCatalog({ pinia, queueService, adapter = null } = {}) {
  if (!queueService || typeof queueService.enqueueUpsert !== 'function') {
    return { categoriesCount: 0, productsCount: 0, customersCount: 0, expensesCount: 0, total: 0 }
  }

  const businessStore = safeGetStore(useBusinessStore, pinia)
  const cloudStore = safeGetStore(useCloudSessionStore, pinia)
  const productStore = safeGetStore(useProductStore, pinia)
  const customerStore = safeGetStore(useCustomerStore, pinia)
  const expenseStore = safeGetStore(useExpenseStore, pinia)

  let storedBusiness = null
  if (adapter && typeof adapter.loadBusiness === 'function') {
    try {
      storedBusiness = await adapter.loadBusiness()
    } catch {
      // ignore
    }
  }

  let cloudContext = null
  if (adapter && typeof adapter.loadCloudContext === 'function') {
    try {
      cloudContext = await adapter.loadCloudContext()
    } catch {
      // ignore
    }
  }

  let workspaceRegistry = null
  if (adapter && typeof adapter.loadWorkspaceRegistry === 'function') {
    try {
      workspaceRegistry = await adapter.loadWorkspaceRegistry()
    } catch {
      // ignore
    }
  }

  const activeWsId = workspaceRegistry?.activeWorkspaceId
  const isCloudWs = typeof activeWsId === 'string' && activeWsId.startsWith('cloud:')

  const isCloud =
    isCloudWs ||
    Boolean(cloudContext?.businessId || cloudContext?.user) ||
    businessStore?.mode === 'cloud' ||
    storedBusiness?.mode === 'cloud' ||
    (cloudStore?.isLinked && cloudStore?.hasCloudAccess) ||
    cloudStore?.cloudAccess === true
  if (!isCloud) {
    return { categoriesCount: 0, productsCount: 0, customersCount: 0, expensesCount: 0, total: 0 }
  }

  let serverVersions = {}
  try {
    if (adapter && typeof adapter.loadSyncServerVersions === 'function') {
      serverVersions = (await adapter.loadSyncServerVersions()) || {}
    }
  } catch {
    serverVersions = {}
  }

  let identityMap = {}
  try {
    if (adapter && typeof adapter.loadSyncIdentityMap === 'function') {
      identityMap = (await adapter.loadSyncIdentityMap()) || {}
    }
  } catch {
    identityMap = {}
  }

  let existingQueue = []
  try {
    if (typeof queueService.listPending === 'function') {
      existingQueue = await queueService.listPending()
    } else if (typeof queueService.listSyncQueueItems === 'function') {
      existingQueue = await queueService.listSyncQueueItems()
    }
  } catch {
    existingQueue = []
  }

  const queuedCategories = new Set(
    existingQueue
      .filter((item) => item.entityType === SYNC_ENTITY_TYPES.CATEGORY)
      .map((item) => String(item.entityId).trim().toLowerCase()),
  )
  const queuedProducts = new Set(
    existingQueue
      .filter((item) => item.entityType === SYNC_ENTITY_TYPES.PRODUCT)
      .map((item) => String(item.entityId)),
  )
  const queuedCustomers = new Set(
    existingQueue
      .filter((item) => item.entityType === SYNC_ENTITY_TYPES.CUSTOMER)
      .map((item) => String(item.entityId)),
  )
  const queuedExpenses = new Set(
    existingQueue
      .filter((item) => item.entityType === SYNC_ENTITY_TYPES.EXPENSE)
      .map((item) => String(item.entityId)),
  )

  let allProducts = Array.isArray(productStore?.products) ? [...productStore.products] : []
  let allCategories = Array.isArray(productStore?.categories) ? [...productStore.categories] : []
  let allCustomers = Array.isArray(customerStore?.customers) ? [...customerStore.customers] : []
  let allExpenses = Array.isArray(expenseStore?.expenses) ? [...expenseStore.expenses] : []

  if (adapter) {
    if (typeof adapter.loadProducts === 'function') {
      try {
        const stored = await adapter.loadProducts()
        if (stored?.products && Array.isArray(stored.products)) {
          const seenP = new Set(allProducts.map((p) => String(p.id)))
          for (const p of stored.products) {
            if (p?.id && !seenP.has(String(p.id))) {
              allProducts.push(p)
              seenP.add(String(p.id))
            }
          }
        }
        if (stored?.categories && Array.isArray(stored.categories)) {
          const seenC = new Set(allCategories.map((c) => String(c).trim().toLowerCase()))
          for (const c of stored.categories) {
            if (c && !seenC.has(String(c).trim().toLowerCase())) {
              allCategories.push(c)
              seenC.add(String(c).trim().toLowerCase())
            }
          }
        }
      } catch {
        // ignore
      }
    }
    if (typeof adapter.loadCustomers === 'function') {
      try {
        const storedCust = await adapter.loadCustomers()
        if (Array.isArray(storedCust)) {
          const seenCust = new Set(allCustomers.map((c) => String(c.id)))
          for (const c of storedCust) {
            if (c?.id && !seenCust.has(String(c.id))) {
              allCustomers.push(c)
              seenCust.add(String(c.id))
            }
          }
        }
      } catch {
        // ignore
      }
    }
    if (typeof adapter.loadExpenses === 'function') {
      try {
        const storedExp = await adapter.loadExpenses()
        if (Array.isArray(storedExp)) {
          const seenExp = new Set(allExpenses.map((e) => String(e.id)))
          for (const e of storedExp) {
            if (e?.id && !seenExp.has(String(e.id))) {
              allExpenses.push(e)
              seenExp.add(String(e.id))
            }
          }
        }
      } catch {
        // ignore
      }
    }
  }

  // Also collect categories from products that might not be in the categories array
  for (const prod of allProducts) {
    if (prod?.category && typeof prod.category === 'string') {
      const catTrim = prod.category.trim()
      if (catTrim && !allCategories.some((c) => String(c).trim().toLowerCase() === catTrim.toLowerCase())) {
        allCategories.push(catTrim)
      }
    }
  }

  // 1. Enqueue categories first
  let categoriesCount = 0
  for (const cat of allCategories) {
    if (!cat || typeof cat !== 'string') continue
    const norm = cat.trim()
    const lower = norm.toLowerCase()
    if (lower === 'semua' || lower === 'tanpa kategori') continue
    if (queuedCategories.has(lower)) continue

    const mappedSyncId = identityMap[`category:${lower}`] || identityMap[`category:${norm}`]
    if (mappedSyncId) {
      const lowerSync = String(mappedSyncId).toLowerCase()
      if (serverVersions[`categories:${lowerSync}`] || serverVersions[`categories:${mappedSyncId}`]) {
        continue
      }
    }

    try {
      await queueService.enqueueUpsert(SYNC_ENTITY_TYPES.CATEGORY, norm, { name: norm })
      queuedCategories.add(lower)
      categoriesCount++
    } catch (err) {
      console.warn(`Failed to backfill category ${norm}:`, err)
    }
  }

  // 2. Enqueue products second
  let productsCount = 0
  for (const prod of allProducts) {
    if (!prod?.id) continue
    const idStr = String(prod.id)
    if (queuedProducts.has(idStr)) continue

    const mappedSyncId = identityMap[`product:${idStr}`]
    if (mappedSyncId) {
      const lowerSync = String(mappedSyncId).toLowerCase()
      if (serverVersions[`products:${lowerSync}`] || serverVersions[`products:${mappedSyncId}`]) {
        continue
      }
    }

    try {
      await queueService.enqueueUpsert(SYNC_ENTITY_TYPES.PRODUCT, prod.id, prod)
      queuedProducts.add(idStr)
      productsCount++
    } catch (err) {
      console.warn(`Failed to backfill product ${prod.id}:`, err)
    }
  }

  // 3. Enqueue customers
  let customersCount = 0
  for (const cust of allCustomers) {
    if (!cust?.id) continue
    const idStr = String(cust.id)
    if (idStr === 'cust-walkin' || cust.name === 'Walk-in Customer') continue
    if (queuedCustomers.has(idStr)) continue

    const mappedSyncId = identityMap[`customer:${idStr}`]
    if (mappedSyncId) {
      const lowerSync = String(mappedSyncId).toLowerCase()
      if (serverVersions[`customers:${lowerSync}`] || serverVersions[`customers:${mappedSyncId}`]) {
        continue
      }
    }

    try {
      await queueService.enqueueUpsert(SYNC_ENTITY_TYPES.CUSTOMER, cust.id, cust)
      queuedCustomers.add(idStr)
      customersCount++
    } catch (err) {
      console.warn(`Failed to backfill customer ${cust.id}:`, err)
    }
  }

  // 4. Enqueue expenses
  let expensesCount = 0
  for (const exp of allExpenses) {
    if (!exp?.id) continue
    const idStr = String(exp.id)
    if (queuedExpenses.has(idStr)) continue

    const mappedSyncId = identityMap[`expense:${idStr}`]
    if (mappedSyncId) {
      const lowerSync = String(mappedSyncId).toLowerCase()
      if (serverVersions[`expenses:${lowerSync}`] || serverVersions[`expenses:${mappedSyncId}`]) {
        continue
      }
    }

    try {
      await queueService.enqueueUpsert(SYNC_ENTITY_TYPES.EXPENSE, exp.id, exp)
      queuedExpenses.add(idStr)
      expensesCount++
    } catch (err) {
      console.warn(`Failed to backfill expense ${exp.id}:`, err)
    }
  }

  const total = categoriesCount + productsCount + customersCount + expensesCount
  return { categoriesCount, productsCount, customersCount, expensesCount, total }
}

/**
 * Ensures any local transaction created while offline or before Cloud mode was
 * activated is backfilled into the durable sync queue so no sale is lost.
 *
 * @param {object} options
 * @param {import('pinia').Pinia} options.pinia
 * @param {object} options.queueService
 * @returns {Promise<number>} Count of newly enqueued transactions.
 */
export async function backfillUnsyncedTransactions({ pinia, queueService, adapter = null } = {}) {
  if (!queueService || typeof queueService.enqueueUpsert !== 'function') {
    return 0
  }

  const businessStore = safeGetStore(useBusinessStore, pinia)
  const cloudStore = safeGetStore(useCloudSessionStore, pinia)
  const transactionStore = safeGetStore(useTransactionStore, pinia)

  let storedBusiness = null
  if (adapter && typeof adapter.loadBusiness === 'function') {
    try {
      storedBusiness = await adapter.loadBusiness()
    } catch {
      // ignore
    }
  }

  let cloudContext = null
  if (adapter && typeof adapter.loadCloudContext === 'function') {
    try {
      cloudContext = await adapter.loadCloudContext()
    } catch {
      // ignore
    }
  }

  let workspaceRegistry = null
  if (adapter && typeof adapter.loadWorkspaceRegistry === 'function') {
    try {
      workspaceRegistry = await adapter.loadWorkspaceRegistry()
    } catch {
      // ignore
    }
  }

  const activeWsId = workspaceRegistry?.activeWorkspaceId
  const isCloudWs = typeof activeWsId === 'string' && activeWsId.startsWith('cloud:')

  // Only backfill if the device is connected to Cloud or in cloud mode
  const isCloud =
    isCloudWs ||
    Boolean(cloudContext?.businessId || cloudContext?.user) ||
    businessStore?.mode === 'cloud' ||
    storedBusiness?.mode === 'cloud' ||
    (cloudStore?.isLinked && cloudStore?.hasCloudAccess) ||
    cloudStore?.cloudAccess === true
  if (!isCloud) {
    return 0
  }

  if (businessStore && businessStore.mode !== 'cloud') {
    businessStore.mode = 'cloud'
  }

  let serverVersions = {}
  try {
    if (adapter && typeof adapter.loadSyncServerVersions === 'function') {
      serverVersions = (await adapter.loadSyncServerVersions()) || {}
    }
  } catch {
    serverVersions = {}
  }

  let identityMap = {}
  try {
    if (adapter && typeof adapter.loadSyncIdentityMap === 'function') {
      identityMap = (await adapter.loadSyncIdentityMap()) || {}
    }
  } catch {
    identityMap = {}
  }

  let existingQueue = []
  try {
    if (typeof queueService.listPending === 'function') {
      existingQueue = await queueService.listPending()
    } else if (typeof queueService.listSyncQueueItems === 'function') {
      existingQueue = await queueService.listSyncQueueItems()
    }
  } catch {
    existingQueue = []
  }

  const queuedTrxIds = new Set(
    existingQueue
      .filter((item) => item.entityType === SYNC_ENTITY_TYPES.TRANSACTION)
      .map((item) => String(item.entityId)),
  )

  let allItems = Array.isArray(transactionStore?.items) && transactionStore.items.length > 0
    ? [...transactionStore.items]
    : []

  if (adapter && typeof adapter.loadTransactions === 'function') {
    try {
      const dbItems = await adapter.loadTransactions()
      if (Array.isArray(dbItems) && dbItems.length > 0) {
        const seen = new Set(allItems.map((t) => String(t.id)))
        for (const dbItem of dbItems) {
          if (dbItem?.id && !seen.has(String(dbItem.id))) {
            allItems.push(dbItem)
            seen.add(String(dbItem.id))
          }
        }
      }
    } catch {
      // non-blocking fallback
    }
  }

  let count = 0
  for (const trx of allItems) {
    if (!trx?.id) continue
    const idStr = String(trx.id)
    // Skip static sample mockup data if any
    if (idStr === 'TRX-1001' || idStr === 'TRX-1002') continue

    // Remote synced sales must never be backfilled into outbox
    if (trx.synced === true || trx.isSynced === true) continue
    if (serverVersions[`sales:${idStr.toLowerCase()}`] || serverVersions[`sales:${idStr}`]) continue

    const mappedSyncId = identityMap[`transaction:${idStr}`] || identityMap[`sale:${idStr}`]
    if (mappedSyncId) {
      const lowerMapped = String(mappedSyncId).toLowerCase()
      if (serverVersions[`sales:${lowerMapped}`] || serverVersions[`sales:${mappedSyncId}`]) {
        continue
      }
    }

    if (!queuedTrxIds.has(idStr)) {
      try {
        await queueService.enqueueUpsert(SYNC_ENTITY_TYPES.TRANSACTION, trx.id, trx)
        queuedTrxIds.add(idStr)
        count++
      } catch (err) {
        console.error(`Failed to backfill transaction ${trx.id}`, err)
      }
    }
  }

  return count
}

/**
 * Combined backfill of all offline data: catalog (categories, products, customers, expenses)
 * followed by transactions into sync_queue.
 */
export async function backfillUnsyncedOfflineData(options = {}) {
  const catalogResult = await backfillUnsyncedCatalog(options)
  const trxCount = await backfillUnsyncedTransactions(options)
  return {
    ...catalogResult,
    transactionsCount: trxCount,
    total: (catalogResult?.total || 0) + (trxCount || 0),
  }
}
