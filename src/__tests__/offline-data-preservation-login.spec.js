import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

import { _resetTokenStore } from '@/services/cloud/tokenRepository'
import { createMemoryAdapter } from '@/services/database/memoryAdapter'
import {
  switchOperationalWorkspace,
  mergeWorkspaceSnapshotIntoActive,
  cloudWorkspaceId,
} from '@/services/cloud/businessWorkspaceService'
import { useBusinessStore } from '@/stores/businessStore'
import { useCloudSessionStore } from '@/stores/cloudSessionStore'

vi.mock('@/services/cloud/apiClient', () => ({ apiRequest: vi.fn() }))

function createStubScheduler() {
  return {
    flush: async () => {},
    rehydrate: async () => {},
    runSerialized: (task) => task(),
  }
}

const LOCAL_WORKSPACE_ID = 'local:default'
const CAFE_CLOUD = {
  id: 101,
  name: 'Kopi Sejahtera',
  business_type: 'Cafe / UMKM',
  business_type_status: 'valid',
  role: 'owner',
  cloud_access: true,
  subscription: { plan: 'premium' },
  outlets: [{ id: 1, name: 'Outlet Pusat', status: 'active' }],
}

describe('Offline data preservation during Cloud account link / login', () => {
  let pinia
  let adapter
  let scheduler
  let cloudStore
  let businessStore

  beforeEach(async () => {
    _resetTokenStore()
    pinia = createPinia()
    setActivePinia(pinia)
    adapter = createMemoryAdapter()
    await adapter.initialize()
    scheduler = createStubScheduler()
    cloudStore = useCloudSessionStore(pinia)
    cloudStore.setPersistenceAdapter(adapter, scheduler)
    businessStore = useBusinessStore(pinia)
  })

  it('migrates offline products and transactions to cloud workspace when migrateFromSource is true', async () => {
    // 1. User sets up local business, products, and offline transactions in Free mode
    const localBiz = {
      name: 'Warung Kopi',
      type: 'Cafe / UMKM',
      mode: 'free',
      outlet: 'Utama',
    }
    const localProducts = [
      { id: 'prod-1', name: 'Es Kopi Susu', category: 'Minuman', price: 15000, stock: 20, isActive: true },
      { id: 'prod-2', name: 'Roti Bakar', category: 'Makanan', price: 12000, stock: 15, isActive: true },
    ]
    const localCategories = ['Minuman', 'Makanan']
    const localTransactions = [
      {
        id: 'trx-offline-1',
        invoiceNumber: 'INV-001',
        items: [{ id: 'prod-1', name: 'Es Kopi Susu', price: 15000, quantity: 2, total: 30000 }],
        subtotal: 30000,
        tax: 0,
        discount: 0,
        total: 30000,
        paymentMethod: 'cash',
        amountPaid: 50000,
        change: 20000,
        createdAt: '2026-11-26T10:00:00.000Z',
      },
    ]

    await adapter.saveBusiness(localBiz)
    await adapter.saveProducts(localProducts, localCategories)
    await adapter.saveTransactions(localTransactions)

    // 2. Switch to Cloud workspace with migrateFromSource = true
    const targetWsId = cloudWorkspaceId(CAFE_CLOUD.id, 1)
    const switchResult = await switchOperationalWorkspace({
      adapter,
      scheduler,
      targetWorkspaceId: targetWsId,
      currentActiveId: LOCAL_WORKSPACE_ID,
      migrateFromSource: true,
      hooks: {
        onTargetMaterialised: async () => {
          await adapter.saveBusiness({
            id: CAFE_CLOUD.id,
            name: CAFE_CLOUD.name,
            type: 'Cafe / UMKM',
            outlet: 'Outlet Pusat',
            mode: 'cloud',
          })
          businessStore.setBusiness({
            id: CAFE_CLOUD.id,
            name: CAFE_CLOUD.name,
            type: 'Cafe / UMKM',
            outlet: 'Outlet Pusat',
            mode: 'cloud',
          })
        },
      },
    })

    expect(switchResult.ok).toBe(true)

    // 3. Verify target workspace now has the products and transactions
    const activeProducts = await adapter.loadProducts()
    expect(activeProducts.products.length).toBe(2)
    expect(activeProducts.products.map((p) => p.name)).toEqual(['Es Kopi Susu', 'Roti Bakar'])
    expect(activeProducts.categories).toEqual(expect.arrayContaining(['Minuman', 'Makanan']))

    const activeTransactions = await adapter.loadTransactions()
    expect(activeTransactions.length).toBe(1)
    expect(activeTransactions[0].id).toBe('trx-offline-1')

    // 4. Verify unsynced transactions are enqueued into sync queue
    const syncQueue = await adapter.listSyncQueueItems({ limit: 10 })
    expect(syncQueue.length).toBe(1)
    expect(syncQueue[0].payload.id).toBe('trx-offline-1')
    expect(syncQueue[0].entityType).toBe('transaction')
  })

  it('allows restoring offline data into an already-switched empty Cloud workspace', async () => {
    // 1. Initial local data
    const localProducts = [
      { id: 'prod-10', name: 'Nasi Goreng', category: 'Makanan', price: 20000, stock: 10, isActive: true },
    ]
    const localCategories = ['Makanan']
    const localTransactions = [
      {
        id: 'trx-offline-10',
        invoiceNumber: 'INV-010',
        items: [{ id: 'prod-10', name: 'Nasi Goreng', price: 20000, quantity: 1, total: 20000 }],
        subtotal: 20000,
        total: 20000,
        createdAt: '2026-11-26T10:00:00.000Z',
      },
    ]

    await adapter.saveBusiness({ name: 'Lokal Warung', type: 'Makanan', mode: 'free' })
    await adapter.saveProducts(localProducts, localCategories)
    await adapter.saveTransactions(localTransactions)

    // 2. User switched to Cloud WITHOUT migration (e.g. earlier bug behavior)
    const targetWsId = cloudWorkspaceId(CAFE_CLOUD.id, 1)
    await switchOperationalWorkspace({
      adapter,
      scheduler,
      targetWorkspaceId: targetWsId,
      currentActiveId: LOCAL_WORKSPACE_ID,
      migrateFromSource: false,
      hooks: {
        onTargetMaterialised: async () => {
          await adapter.saveBusiness({
            id: CAFE_CLOUD.id,
            name: CAFE_CLOUD.name,
            type: 'Cafe / UMKM',
            outlet: 'Outlet Pusat',
            mode: 'cloud',
          })
          businessStore.setBusiness({
            id: CAFE_CLOUD.id,
            name: CAFE_CLOUD.name,
            type: 'Cafe / UMKM',
            outlet: 'Outlet Pusat',
            mode: 'cloud',
          })
        },
      },
    })

    // Active workspace is currently empty
    const currentProducts = await adapter.loadProducts()
    expect(currentProducts.products.length).toBe(0)
    const currentTransactions = await adapter.loadTransactions()
    expect(currentTransactions.length).toBe(0)

    // 3. User clicks "Pulihkan Data Offline ke Akun Cloud Ini"
    const restoreResult = await mergeWorkspaceSnapshotIntoActive({
      adapter,
      scheduler,
      sourceWorkspaceId: LOCAL_WORKSPACE_ID,
    })

    expect(restoreResult.ok).toBe(true)
    expect(restoreResult.merged.products).toBe(1)
    expect(restoreResult.merged.transactions).toBe(1)

    // 4. Products and transactions are restored into active Cloud workspace
    const restoredProducts = await adapter.loadProducts()
    expect(restoredProducts.products.length).toBe(1)
    expect(restoredProducts.products[0].name).toBe('Nasi Goreng')

    const restoredTransactions = await adapter.loadTransactions()
    expect(restoredTransactions.length).toBe(1)
    expect(restoredTransactions[0].id).toBe('trx-offline-10')

    // 5. Transaction is queued for sync to Cloud
    const queue = await adapter.listSyncQueueItems({ limit: 50 })
    expect(queue.some((q) => q.payload.id === 'trx-offline-10')).toBe(true)
  })

  it('cloudSessionStore.restoreOfflineDataIntoCloud performs restore successfully', async () => {
    // 1. Populate local workspace
    await adapter.saveBusiness({ name: 'Offline Shop', mode: 'free' })
    await adapter.saveProducts(
      [{ id: 'prod-abc', name: 'Kopi Filter', category: 'Minuman', price: 10000, stock: 5, isActive: true }],
      ['Minuman'],
    )
    await adapter.saveTransactions([
      { id: 'trx-abc', invoiceNumber: 'INV-ABC', total: 10000, createdAt: '2026-11-26T11:00:00.000Z' },
    ])

    // Switch to cloud workspace
    const targetWsId = cloudWorkspaceId(CAFE_CLOUD.id, 1)
    await switchOperationalWorkspace({
      adapter,
      scheduler,
      targetWorkspaceId: targetWsId,
      currentActiveId: LOCAL_WORKSPACE_ID,
      migrateFromSource: false,
      hooks: {
        onTargetMaterialised: async () => {
          await adapter.saveBusiness({
            id: CAFE_CLOUD.id,
            name: CAFE_CLOUD.name,
            type: 'Cafe / UMKM',
            outlet: 'Outlet Pusat',
            mode: 'cloud',
          })
          businessStore.setBusiness({
            id: CAFE_CLOUD.id,
            name: CAFE_CLOUD.name,
            type: 'Cafe / UMKM',
            outlet: 'Outlet Pusat',
            mode: 'cloud',
          })
        },
      },
    })

    // Active workspace is empty
    expect((await adapter.loadProducts()).products.length).toBe(0)

    // Call store action
    const res = await cloudStore.restoreOfflineDataIntoCloud({ sourceWorkspaceId: LOCAL_WORKSPACE_ID })
    expect(res.ok).toBe(true)
    expect(res.merged.products).toBe(1)
    expect(res.merged.transactions).toBe(1)

    // Active workspace has restored data
    const prods = await adapter.loadProducts()
    expect(prods.products.length).toBe(1)
    expect(prods.products[0].name).toBe('Kopi Filter')
  })
})
