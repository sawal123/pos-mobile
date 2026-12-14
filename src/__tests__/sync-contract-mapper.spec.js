/**
 * P11 — Sync Contract Mapper & Sync Identity Registry Test Suite
 *
 * Covers:
 * 1. Sync Identity Registry (durability, UUID handling, stability across restart, isolation)
 * 2. Category Mapping (normal, rename, reserved 'Semua', delete blocking)
 * 3. Product Mapping (fields, SKU construction, category link, stock omission warning, status)
 * 4. Customer Mapping (fields, email validation, nullables)
 * 5. Expense Mapping (fields, title->description, date normalization, category warning)
 * 6. Transaction Mapping (Sale + Sale Items expansion, atomic failure, snapshot warnings)
 * 7. Legacy Transaction Safety (non-array items, incomplete snapshots fail-closed)
 * 8. Business & Delete Operations Blocking (fail-closed, explicit error codes)
 * 9. Mixed Batch Processing (deterministic ordering, partial batch resilience)
 * 10. Strict Isolation & Boundary Checks (no network calls, P7 backup isolation, cloud logout safety)
 */

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { createMemoryAdapter } from '../services/database/memoryAdapter'
import {
  createSyncIdentityRegistry,
  buildProductSyncSku,
  isUuid,
} from '../services/sync/syncIdentityRegistry'
import { mapOutboxEntries, createContractMapper } from '../services/sync/contractMapper'
import { SYNC_ENTITY_TYPES, SYNC_OPERATIONS } from '../services/sync/syncConstants'
import { createBackupPayload, validateBackupPayload } from '../services/backupService'

describe('P11: Sync Identity Registry', () => {
  let adapter

  beforeEach(async () => {
    adapter = createMemoryAdapter()
    await adapter.initialize()
  })

  it('uses native UUID local ID directly without creating new map entry', async () => {
    const registry = createSyncIdentityRegistry({ adapter })
    const validUuid = '123e4567-e89b-12d3-a456-426614174000'

    const syncId = await registry.resolveSyncId('product', validUuid)
    expect(syncId).toBe(validUuid.toLowerCase())

    const map = registry.getMap()
    expect(Object.keys(map)).toHaveLength(0)
  })

  it('generates a stable UUID for non-UUID local IDs and persists it', async () => {
    const registry = createSyncIdentityRegistry({ adapter })

    const syncId1 = await registry.resolveSyncId('category', 'Minuman Dingin')
    expect(isUuid(syncId1)).toBe(true)

    const syncId2 = await registry.resolveSyncId('category', 'Minuman Dingin')
    expect(syncId1).toBe(syncId2)

    const persisted = await adapter.loadSyncIdentityMap()
    expect(persisted['category:Minuman Dingin']).toBe(syncId1)
  })

  it('restores previous identity mappings across simulated app restart', async () => {
    const registry1 = createSyncIdentityRegistry({ adapter })
    const prodSyncId = await registry1.resolveSyncId('product', 'legacy-sku-001')
    const catSyncId = await registry1.resolveSyncId('category', 'Makanan')

    // Simulate restart with new registry instance referencing same adapter
    const registry2 = createSyncIdentityRegistry({ adapter })
    const restoredProdSyncId = await registry2.resolveSyncId('product', 'legacy-sku-001')
    const restoredCatSyncId = await registry2.resolveSyncId('category', 'Makanan')

    expect(restoredProdSyncId).toBe(prodSyncId)
    expect(restoredCatSyncId).toBe(catSyncId)
  })

  it('prevents collision when different entity types use the same local key', async () => {
    const registry = createSyncIdentityRegistry({ adapter })

    const catSyncId = await registry.resolveSyncId('category', '101')
    const prodSyncId = await registry.resolveSyncId('product', '101')
    const custSyncId = await registry.resolveSyncId('customer', '101')

    expect(isUuid(catSyncId)).toBe(true)
    expect(isUuid(prodSyncId)).toBe(true)
    expect(isUuid(custSyncId)).toBe(true)

    expect(catSyncId).not.toBe(prodSyncId)
    expect(prodSyncId).not.toBe(custSyncId)
    expect(catSyncId).not.toBe(custSyncId)
  })

  it('buildProductSyncSku generates deterministic, non-empty SKU from syncId', () => {
    const uuid = '550e8400-e29b-41d4-a716-446655440000'
    const sku = buildProductSyncSku(uuid)
    expect(sku).toBe(`MOBILE-${uuid}`)
    expect(buildProductSyncSku('')).toBe('')
    expect(buildProductSyncSku(null)).toBe('')
  })

  it('survives cloud session logout and clearCloudContext without losing identity map', async () => {
    const registry = createSyncIdentityRegistry({ adapter })
    const syncId = await registry.resolveSyncId('category', 'Snack')

    await adapter.clearCloudContext()

    const identityMap = await adapter.loadSyncIdentityMap()
    expect(identityMap['category:Snack']).toBe(syncId)
  })

  it('persists through scheduler using canonical P9 signature runSerialized(task, label)', async () => {
    const calls = []
    const scheduler = {
      async runSerialized(task, label) {
        calls.push({ type: typeof task, label })
        return task()
      },
    }

    const registry = createSyncIdentityRegistry({ adapter, scheduler })
    const syncId = await registry.resolveSyncId('category', 'Kopi Susu')

    expect(calls).toHaveLength(1)
    expect(calls[0].type).toBe('function')
    expect(calls[0].label).toBe('sync_identity_map_write')

    const persisted = await adapter.loadSyncIdentityMap()
    expect(persisted['category:Kopi Susu']).toBe(syncId)
  })

  it('fails closed when loadSyncIdentityMap throws: does not generate UUID and does not persist', async () => {
    // 1. Initial successful save of category:Minuman -> UUID-A
    const initialRegistry = createSyncIdentityRegistry({ adapter })
    const initialSyncId = await initialRegistry.resolveSyncId('category', 'Minuman')
    expect(isUuid(initialSyncId)).toBe(true)

    // 2. Mock loadSyncIdentityMap to throw (simulating storage read error on app restart)
    const readError = new Error('SQLite disk read error')
    vi.spyOn(adapter, 'loadSyncIdentityMap').mockRejectedValue(readError)
    const saveSpy = vi.spyOn(adapter, 'saveSyncIdentityMap')

    // 3. New registry instance simulating restart
    const brokenRegistry = createSyncIdentityRegistry({ adapter })

    // 4. resolveSyncId must reject/throw
    await expect(brokenRegistry.resolveSyncId('category', 'Minuman')).rejects.toThrow(
      'SQLite disk read error',
    )

    // 5. saveSyncIdentityMap must never be called (no new UUID generated or persisted)
    expect(saveSpy).not.toHaveBeenCalled()
  })

  it('rolls back in-memory map entry when saveSyncIdentityMap fails and retries successfully', async () => {
    // 1. Create durable registry
    const registry = createSyncIdentityRegistry({ adapter })

    // 2. Mock saveSyncIdentityMap to fail once
    const writeError = new Error('Disk write failed')
    const saveSpy = vi.spyOn(adapter, 'saveSyncIdentityMap').mockRejectedValueOnce(writeError)

    // 3. Attempt to resolve sync ID
    await expect(registry.resolveSyncId('product', 'legacy-product-1')).rejects.toThrow(
      'Disk write failed',
    )

    // 4. Assert failed UUID is rolled back and not considered resolved
    expect(registry.peekSyncId('product', 'legacy-product-1')).toBeNull()

    // 5. Retry with working save
    saveSpy.mockRestore()
    const resolvedSyncId = await registry.resolveSyncId('product', 'legacy-product-1')

    // 6. Assert valid UUID and saved to adapter
    expect(isUuid(resolvedSyncId)).toBe(true)
    expect(registry.peekSyncId('product', 'legacy-product-1')).toBe(resolvedSyncId)

    const persisted = await adapter.loadSyncIdentityMap()
    expect(persisted['product:legacy-product-1']).toBe(resolvedSyncId)

    // 7. Simulated restart with new registry referencing same adapter
    const newRegistry = createSyncIdentityRegistry({ adapter })
    const reloadedSyncId = await newRegistry.resolveSyncId('product', 'legacy-product-1')
    expect(reloadedSyncId).toBe(resolvedSyncId)
  })

  it('rolls back in-memory map entry when scheduler.runSerialized fails', async () => {
    let shouldFail = true
    const scheduler = {
      async runSerialized(task, label) {
        if (shouldFail) {
          throw new Error('Scheduler serialized task queue error')
        }
        return task()
      },
    }

    const registry = createSyncIdentityRegistry({ adapter, scheduler })

    await expect(registry.resolveSyncId('product', 'legacy-prod-sched')).rejects.toThrow(
      'Scheduler serialized task queue error',
    )

    expect(registry.peekSyncId('product', 'legacy-prod-sched')).toBeNull()

    // Retry after scheduler recovers
    shouldFail = false
    const resolvedSyncId = await registry.resolveSyncId('product', 'legacy-prod-sched')
    expect(isUuid(resolvedSyncId)).toBe(true)
    expect(registry.peekSyncId('product', 'legacy-prod-sched')).toBe(resolvedSyncId)

    const persisted = await adapter.loadSyncIdentityMap()
    expect(persisted['product:legacy-prod-sched']).toBe(resolvedSyncId)
  })
})

describe('P11: Category Mapping', () => {
  let adapter
  let registry

  beforeEach(async () => {
    adapter = createMemoryAdapter()
    await adapter.initialize()
    registry = createSyncIdentityRegistry({ adapter })
  })

  it('maps valid category upsert to Laravel v1 format', async () => {
    const entries = [
      {
        id: 'q-cat-1',
        entityType: SYNC_ENTITY_TYPES.CATEGORY,
        entityId: 'Minuman',
        operation: SYNC_OPERATIONS.UPSERT,
        payload: { name: 'Minuman' },
      },
    ]

    const result = await mapOutboxEntries(entries, { registry })

    expect(result.changes.categories).toHaveLength(1)
    expect(result.changes.categories[0]).toMatchObject({
      name: 'Minuman',
    })
    expect(isUuid(result.changes.categories[0].sync_id)).toBe(true)
    expect(result.mappedQueueIds).toEqual(['q-cat-1'])
    expect(result.blocked).toHaveLength(0)
  })

  it('strictly ignores reserved category "Semua"', async () => {
    const entries = [
      {
        id: 'q-cat-reserved',
        entityType: SYNC_ENTITY_TYPES.CATEGORY,
        entityId: 'Semua',
        operation: SYNC_OPERATIONS.UPSERT,
        payload: { name: 'Semua' },
      },
    ]

    const result = await mapOutboxEntries(entries, { registry })

    expect(result.changes.categories).toHaveLength(0)
    expect(result.mappedQueueIds).toHaveLength(0)
    expect(result.blocked).toHaveLength(0)
  })

  it('maps category delete to a non-destructive tombstone deletion', async () => {
    const entries = [
      {
        id: 'q-cat-del',
        entityType: SYNC_ENTITY_TYPES.CATEGORY,
        entityId: 'Old Category',
        operation: SYNC_OPERATIONS.DELETE,
        payload: { name: 'Old Category' },
      },
    ]

    const result = await mapOutboxEntries(entries, { registry })

    expect(result.changes.categories).toHaveLength(0)
    expect(result.changes.deletions).toHaveLength(1)
    expect(result.changes.deletions[0].entity).toBe('categories')
    expect(isUuid(result.changes.deletions[0].sync_id)).toBe(true)
    expect(result.mappedQueueIds).toEqual(['q-cat-del'])
    expect(result.blocked).toHaveLength(0)
  })

  it('still rejects delete for immutable transaction history', async () => {
    const entries = [
      {
        id: 'q-trx-del',
        entityType: SYNC_ENTITY_TYPES.TRANSACTION,
        entityId: 'trx-1',
        operation: SYNC_OPERATIONS.DELETE,
        payload: { id: 'trx-1' },
      },
    ]

    const result = await mapOutboxEntries(entries, { registry })

    expect(result.changes.deletions).toHaveLength(0)
    expect(result.mappedQueueIds).toHaveLength(0)
    expect(result.blocked).toHaveLength(1)
    expect(result.blocked[0]).toMatchObject({
      queueId: 'q-trx-del',
      code: 'DELETE_NOT_SUPPORTED_BY_SERVER_V1',
    })
  })
})

describe('P11: Product Mapping', () => {
  let adapter
  let registry

  beforeEach(async () => {
    adapter = createMemoryAdapter()
    await adapter.initialize()
    registry = createSyncIdentityRegistry({ adapter })
  })

  it('maps valid product with category link, active status, and deterministic SKU', async () => {
    const entries = [
      {
        id: 'q-prod-1',
        entityType: SYNC_ENTITY_TYPES.PRODUCT,
        entityId: 'prod-uuid-111',
        operation: SYNC_OPERATIONS.UPSERT,
        payload: {
          id: 'prod-uuid-111',
          name: 'Kopi Susu Gula Aren',
          category: 'Kopi',
          price: 18000,
          stock: 25,
          isActive: true,
        },
      },
    ]

    const result = await mapOutboxEntries(entries, { registry })

    expect(result.changes.products).toHaveLength(1)
    const p = result.changes.products[0]

    expect(p.name).toBe('Kopi Susu Gula Aren')
    expect(p.price).toBe(18000)
    expect(p.status).toBe('active')
    expect(p).not.toHaveProperty('barcode')
    expect(p.sku).toBe(`MOBILE-${p.sync_id}`)
    expect(isUuid(p.sync_id)).toBe(true)
    expect(isUuid(p.category_sync_id)).toBe(true)
    expect(p.kind).toBe('product')
    expect(p.stock).toBe(25)

    expect(result.warnings).toHaveLength(0)
    expect(result.mappedQueueIds).toEqual(['q-prod-1'])
  })

  it('maps inactive product with inactive status and null category if category is Semua or missing', async () => {
    const entries = [
      {
        id: 'q-prod-2',
        entityType: SYNC_ENTITY_TYPES.PRODUCT,
        entityId: 'p2',
        operation: SYNC_OPERATIONS.UPSERT,
        payload: {
          id: 'p2',
          name: 'Teh Hangat',
          category: 'Semua',
          price: 5000,
          isActive: false,
        },
      },
    ]

    const result = await mapOutboxEntries(entries, { registry })
    expect(result.changes.products[0].status).toBe('inactive')
    expect(result.changes.products[0].category_sync_id).toBeNull()
  })

  it('blocks product with invalid price or missing name', async () => {
    const entries = [
      {
        id: 'q-p-bad1',
        entityType: SYNC_ENTITY_TYPES.PRODUCT,
        entityId: 'p-bad1',
        operation: SYNC_OPERATIONS.UPSERT,
        payload: { name: '', price: 10000, isActive: true },
      },
      {
        id: 'q-p-bad2',
        entityType: SYNC_ENTITY_TYPES.PRODUCT,
        entityId: 'p-bad2',
        operation: SYNC_OPERATIONS.UPSERT,
        payload: { name: 'Valid Name', price: -500, isActive: true },
      },
    ]

    const result = await mapOutboxEntries(entries, { registry })
    expect(result.changes.products).toHaveLength(0)
    expect(result.blocked).toHaveLength(2)
    expect(result.blocked[0].code).toBe('INVALID_PRODUCT_NAME')
    expect(result.blocked[1].code).toBe('INVALID_PRODUCT_PRICE')
  })
})

describe('P11: Customer Mapping', () => {
  let adapter
  let registry

  beforeEach(async () => {
    adapter = createMemoryAdapter()
    await adapter.initialize()
    registry = createSyncIdentityRegistry({ adapter })
  })

  it('maps valid customer with phone and email, omitting internal fields', async () => {
    const entries = [
      {
        id: 'q-cust-1',
        entityType: SYNC_ENTITY_TYPES.CUSTOMER,
        entityId: 'c1',
        operation: SYNC_OPERATIONS.UPSERT,
        payload: {
          id: 'c1',
          name: 'Budi Santoso',
          phone: '08123456789',
          email: 'budi@example.com',
        },
      },
    ]

    const result = await mapOutboxEntries(entries, { registry })
    expect(result.changes.customers).toHaveLength(1)
    expect(result.changes.customers[0]).toMatchObject({
      name: 'Budi Santoso',
      phone: '08123456789',
      email: 'budi@example.com',
      address: null,
      notes: null,
    })
    expect(isUuid(result.changes.customers[0].sync_id)).toBe(true)
    expect(result.mappedQueueIds).toEqual(['q-cust-1'])
  })

  it('blocks customer with invalid email format', async () => {
    const entries = [
      {
        id: 'q-cust-bad',
        entityType: SYNC_ENTITY_TYPES.CUSTOMER,
        entityId: 'c2',
        operation: SYNC_OPERATIONS.UPSERT,
        payload: {
          id: 'c2',
          name: 'Invalid Email User',
          phone: '',
          email: 'not-an-email',
        },
      },
    ]

    const result = await mapOutboxEntries(entries, { registry })
    expect(result.changes.customers).toHaveLength(0)
    expect(result.blocked).toHaveLength(1)
    expect(result.blocked[0].code).toBe('INVALID_CUSTOMER_EMAIL')
  })
})

describe('P11: Expense Mapping', () => {
  let adapter
  let registry

  beforeEach(async () => {
    adapter = createMemoryAdapter()
    await adapter.initialize()
    registry = createSyncIdentityRegistry({ adapter })
  })

  it('maps expense title to description, normalizes date, and round-trips category', async () => {
    const entries = [
      {
        id: 'q-exp-1',
        entityType: SYNC_ENTITY_TYPES.EXPENSE,
        entityId: 'exp-1',
        operation: SYNC_OPERATIONS.UPSERT,
        payload: {
          id: 'exp-1',
          title: 'Beli Sabun Cuci',
          category: 'Operasional',
          amount: 25000,
          note: 'Struk terlampir',
          createdAt: '2026-08-24T10:00:00.000Z',
        },
      },
    ]

    const result = await mapOutboxEntries(entries, { registry })
    expect(result.changes.expenses).toHaveLength(1)
    expect(result.changes.expenses[0]).toMatchObject({
      description: 'Beli Sabun Cuci',
      amount: 25000,
      notes: 'Struk terlampir',
      shift_sync_id: null,
      occurred_at: '2026-08-24T10:00:00.000Z',
    })
    expect(result.changes.expenses[0].category).toBe('Operasional')
    expect(result.warnings).toHaveLength(0)
    expect(result.mappedQueueIds).toEqual(['q-exp-1'])
  })

  it('allows expense with amount = 0 (non-negative integer contract)', async () => {
    const entries = [
      {
        id: 'q-exp-zero',
        entityType: SYNC_ENTITY_TYPES.EXPENSE,
        entityId: 'exp-zero',
        operation: SYNC_OPERATIONS.UPSERT,
        payload: {
          id: 'exp-zero',
          title: 'Sample Free Promotion',
          amount: 0,
          createdAt: '2026-08-24T10:00:00.000Z',
        },
      },
    ]

    const result = await mapOutboxEntries(entries, { registry })
    expect(result.changes.expenses).toHaveLength(1)
    expect(result.changes.expenses[0].amount).toBe(0)
    expect(result.blocked).toHaveLength(0)
    expect(result.mappedQueueIds).toEqual(['q-exp-zero'])
  })

  it('blocks expense with negative or non-integer amount', async () => {
    const entries = [
      {
        id: 'q-exp-neg',
        entityType: SYNC_ENTITY_TYPES.EXPENSE,
        entityId: 'exp-neg',
        operation: SYNC_OPERATIONS.UPSERT,
        payload: {
          id: 'exp-neg',
          title: 'Test Negative',
          amount: -500,
          createdAt: '2026-08-24T10:00:00.000Z',
        },
      },
      {
        id: 'q-exp-float',
        entityType: SYNC_ENTITY_TYPES.EXPENSE,
        entityId: 'exp-float',
        operation: SYNC_OPERATIONS.UPSERT,
        payload: {
          id: 'exp-float',
          title: 'Test Float',
          amount: 12.5,
          createdAt: '2026-08-24T10:00:00.000Z',
        },
      },
    ]

    const result = await mapOutboxEntries(entries, { registry })
    expect(result.changes.expenses).toHaveLength(0)
    expect(result.blocked).toHaveLength(2)
    expect(result.blocked[0].code).toBe('INVALID_EXPENSE_AMOUNT')
    expect(result.blocked[1].code).toBe('INVALID_EXPENSE_AMOUNT')
  })
})

describe('P11: Transaction Mapping (Sale + Sale Items)', () => {
  let adapter
  let registry

  beforeEach(async () => {
    adapter = createMemoryAdapter()
    await adapter.initialize()
    registry = createSyncIdentityRegistry({ adapter })
  })

  it('expands modern transaction snapshot into 1 sale and N sale_items with matching SKUs', async () => {
    const entries = [
      {
        id: 'q-trx-1',
        entityType: SYNC_ENTITY_TYPES.TRANSACTION,
        entityId: 'trx-100',
        operation: SYNC_OPERATIONS.UPSERT,
        payload: {
          id: 'trx-100',
          invoiceNumber: 'INV-2026-001',
          customerId: 'cust-1',
          status: 'paid',
          subtotal: 35000,
          tax: 3500,
          total: 38500,
          paymentMethod: 'cash',
          cashReceived: 50000,
          changeAmount: 11500,
          createdAt: '2026-08-24T14:30:00.000Z',
          items: [
            { id: 'p1', name: 'Nasi Goreng', price: 20000, qty: 1 },
            { id: 'p2', name: 'Es Teh Manis', price: 7500, qty: 2 },
          ],
        },
      },
    ]

    const result = await mapOutboxEntries(entries, { registry })

    expect(result.changes.sales).toHaveLength(1)
    expect(result.changes.sale_items).toHaveLength(2)

    const sale = result.changes.sales[0]
    expect(sale.transaction_number).toBe('INV-2026-001')
    expect(sale.status).toBe('paid')
    expect(sale.subtotal).toBe(35000)
    expect(sale.discount_amount).toBe(0)
    expect(sale.tax_amount).toBe(3500)
    expect(sale.total_amount).toBe(38500)
    expect(sale.shift_sync_id).toBeNull()
    expect(isUuid(sale.sync_id)).toBe(true)
    expect(isUuid(sale.customer_sync_id)).toBe(true)

    const [item1, item2] = result.changes.sale_items
    expect(item1.sale_sync_id).toBe(sale.sync_id)
    expect(item1.product_name).toBe('Nasi Goreng')
    expect(item1.unit_price).toBe(20000)
    expect(item1.quantity).toBe(1)
    expect(item1.line_total).toBe(20000)
    expect(item1.product_sku).toBe(buildProductSyncSku(item1.product_sync_id))

    expect(item2.sale_sync_id).toBe(sale.sync_id)
    expect(item2.product_name).toBe('Es Teh Manis')
    expect(item2.unit_price).toBe(7500)
    expect(item2.quantity).toBe(2)
    expect(item2.line_total).toBe(15000)

    // Payment snapshot fields are now part of the sale change payload
    expect(sale.payment_method).toBe('cash')
    expect(sale.payment_status).toBe('paid')
    expect(sale.cash_received).toBe(50000)
    expect(sale.change_amount).toBe(11500)
    expect(sale.promo_sync_id).toBeUndefined()
    expect(result.warnings).toHaveLength(0)

    expect(result.mappedQueueIds).toEqual(['q-trx-1'])
  })

  it('maps valid UUID promoSyncId and omits non-UUID promoSyncId', async () => {
    const validPromoUuid = 'a0000000-0000-4000-8000-000000000001'
    const entries = [
      {
        id: 'q-trx-valid-promo',
        entityType: SYNC_ENTITY_TYPES.TRANSACTION,
        entityId: 'trx-promo-valid',
        operation: SYNC_OPERATIONS.UPSERT,
        payload: {
          id: 'trx-promo-valid',
          invoiceNumber: 'INV-PROMO-1',
          subtotal: 10000,
          discount: 2000,
          total: 8000,
          promoSyncId: validPromoUuid,
          createdAt: '2026-08-24T14:30:00.000Z',
          items: [{ id: 'p1', name: 'Valid Item', price: 10000, qty: 1 }],
        },
      },
      {
        id: 'q-trx-invalid-promo',
        entityType: SYNC_ENTITY_TYPES.TRANSACTION,
        entityId: 'trx-promo-invalid',
        operation: SYNC_OPERATIONS.UPSERT,
        payload: {
          id: 'trx-promo-invalid',
          invoiceNumber: 'INV-PROMO-2',
          subtotal: 10000,
          total: 10000,
          promoSyncId: 'local-promo-1730700000-abc',
          createdAt: '2026-08-24T14:31:00.000Z',
          items: [{ id: 'p1', name: 'Valid Item', price: 10000, qty: 1 }],
        },
      },
    ]

    const result = await mapOutboxEntries(entries, { registry })
    expect(result.changes.sales).toHaveLength(2)
    expect(result.changes.sales[0].promo_sync_id).toBe(validPromoUuid)
    expect(result.changes.sales[1].promo_sync_id).toBeUndefined()
    expect(result.mappedQueueIds).toEqual(['q-trx-valid-promo', 'q-trx-invalid-promo'])
  })

  it('fails atomically when a single sale item is invalid, producing no partial sales', async () => {
    const entries = [
      {
        id: 'q-trx-bad-item',
        entityType: SYNC_ENTITY_TYPES.TRANSACTION,
        entityId: 'trx-bad',
        operation: SYNC_OPERATIONS.UPSERT,
        payload: {
          id: 'trx-bad',
          invoiceNumber: 'INV-BAD',
          subtotal: 20000,
          total: 20000,
          createdAt: '2026-08-24T14:30:00.000Z',
          items: [
            { id: 'p1', name: 'Valid Item', price: 10000, qty: 1 },
            { id: 'p2', name: '', price: 10000, qty: 1 }, // INVALID NAME
          ],
        },
      },
    ]

    const result = await mapOutboxEntries(entries, { registry })

    expect(result.changes.sales).toHaveLength(0)
    expect(result.changes.sale_items).toHaveLength(0)
    expect(result.mappedQueueIds).toHaveLength(0)
    expect(result.blocked).toHaveLength(1)
    expect(result.blocked[0].code).toBe('INVALID_TRANSACTION_ITEM')
  })

  it('safely blocks legacy transactions with non-array items count (e.g. items: 3)', async () => {
    const entries = [
      {
        id: 'q-legacy-trx',
        entityType: SYNC_ENTITY_TYPES.TRANSACTION,
        entityId: 'TRX-1001',
        operation: SYNC_OPERATIONS.UPSERT,
        payload: {
          id: 'TRX-1001',
          items: 3, // Number instead of array
          total: 69000,
          createdAt: '2026-08-20T10:00:00.000Z',
        },
      },
    ]

    const result = await mapOutboxEntries(entries, { registry })

    expect(result.changes.sales).toHaveLength(0)
    expect(result.changes.sale_items).toHaveLength(0)
    expect(result.blocked).toHaveLength(1)
    expect(result.blocked[0].code).toBe('LEGACY_TRANSACTION_UNMAPPABLE')
    expect(result.mappedQueueIds).toHaveLength(0)
  })

  it('preserves valid transaction status such as refunded and defaults missing status to completed', async () => {
    const entries = [
      {
        id: 'q-trx-refunded',
        entityType: SYNC_ENTITY_TYPES.TRANSACTION,
        entityId: 'trx-ref',
        operation: SYNC_OPERATIONS.UPSERT,
        payload: {
          id: 'trx-ref',
          invoiceNumber: 'INV-REF',
          status: 'refunded',
          subtotal: 10000,
          total: 10000,
          createdAt: '2026-08-24T14:30:00.000Z',
          items: [{ id: 'p1', name: 'Item', price: 10000, qty: 1 }],
        },
      },
      {
        id: 'q-trx-nostatus',
        entityType: SYNC_ENTITY_TYPES.TRANSACTION,
        entityId: 'trx-no',
        operation: SYNC_OPERATIONS.UPSERT,
        payload: {
          id: 'trx-no',
          invoiceNumber: 'INV-NO',
          subtotal: 10000,
          total: 10000,
          createdAt: '2026-08-24T14:30:00.000Z',
          items: [{ id: 'p1', name: 'Item', price: 10000, qty: 1 }],
        },
      },
    ]

    const result = await mapOutboxEntries(entries, { registry })

    expect(result.changes.sales).toHaveLength(2)
    expect(result.changes.sales[0].status).toBe('refunded')
    expect(result.changes.sales[1].status).toBe('completed')
  })
})

describe('P11: Business Entity & Delete Operation Blocking', () => {
  let adapter
  let registry

  beforeEach(async () => {
    adapter = createMemoryAdapter()
    await adapter.initialize()
    registry = createSyncIdentityRegistry({ adapter })
  })

  it('blocks business outbox entry with UNSUPPORTED_SERVER_ENTITY_BUSINESS without silent drop', async () => {
    const entries = [
      {
        id: 'q-biz-1',
        entityType: SYNC_ENTITY_TYPES.BUSINESS,
        entityId: '1',
        operation: SYNC_OPERATIONS.UPSERT,
        payload: { name: 'Toko Baru', phone: '0811' },
      },
    ]

    const result = await mapOutboxEntries(entries, { registry })

    expect(result.changes.categories).toHaveLength(0)
    expect(result.changes.products).toHaveLength(0)
    expect(result.blocked).toHaveLength(1)
    expect(result.blocked[0]).toMatchObject({
      queueId: 'q-biz-1',
      code: 'UNSUPPORTED_SERVER_ENTITY_BUSINESS',
    })
    expect(result.mappedQueueIds).toHaveLength(0)
  })

  it('tombstones master deletes and still rejects immutable history deletes', async () => {
    const entries = [
      { id: 'd-1', entityType: SYNC_ENTITY_TYPES.PRODUCT, entityId: 'p1', operation: SYNC_OPERATIONS.DELETE },
      { id: 'd-2', entityType: SYNC_ENTITY_TYPES.CUSTOMER, entityId: 'c1', operation: SYNC_OPERATIONS.DELETE },
      { id: 'd-3', entityType: SYNC_ENTITY_TYPES.EXPENSE, entityId: 'e1', operation: SYNC_OPERATIONS.DELETE },
      { id: 'd-4', entityType: SYNC_ENTITY_TYPES.TRANSACTION, entityId: 't1', operation: SYNC_OPERATIONS.DELETE },
    ]

    const result = await mapOutboxEntries(entries, { registry })

    expect(result.changes.deletions).toHaveLength(3)
    expect(result.mappedQueueIds).toEqual(['d-1', 'd-2', 'd-3'])
    expect(result.blocked).toHaveLength(1)
    expect(result.blocked[0]).toMatchObject({
      queueId: 'd-4',
      code: 'DELETE_NOT_SUPPORTED_BY_SERVER_V1',
    })
  })

  it('fails closed on unsupported foreign operations besides upsert and delete', async () => {
    const entries = [
      {
        id: 'q-op-patch',
        entityType: SYNC_ENTITY_TYPES.PRODUCT,
        entityId: 'p1',
        operation: 'patch',
        payload: { id: 'p1', name: 'Patched Product', price: 1000 },
      },
      {
        id: 'q-op-custom',
        entityType: SYNC_ENTITY_TYPES.CATEGORY,
        entityId: 'c1',
        operation: 'archive',
        payload: { name: 'Archived Category' },
      },
    ]

    const result = await mapOutboxEntries(entries, { registry })

    expect(result.changes.products).toHaveLength(0)
    expect(result.changes.categories).toHaveLength(0)
    expect(result.blocked).toHaveLength(2)
    expect(result.blocked[0].code).toBe('UNSUPPORTED_SYNC_OPERATION')
    expect(result.blocked[1].code).toBe('UNSUPPORTED_SYNC_OPERATION')
    expect(result.mappedQueueIds).toHaveLength(0)
  })
})

describe('P11: Mixed Batch Processing & Ordering', () => {
  let adapter
  let registry

  beforeEach(async () => {
    adapter = createMemoryAdapter()
    await adapter.initialize()
    registry = createSyncIdentityRegistry({ adapter })
  })

  it('maps valid items and isolates blocked items without crashing the batch', async () => {
    const entries = [
      {
        id: 'q-1',
        entityType: SYNC_ENTITY_TYPES.CATEGORY,
        entityId: 'Kategori 1',
        operation: SYNC_OPERATIONS.UPSERT,
        payload: { name: 'Kategori 1' },
      },
      {
        id: 'q-2',
        entityType: SYNC_ENTITY_TYPES.BUSINESS,
        entityId: '1',
        operation: SYNC_OPERATIONS.UPSERT,
        payload: { name: 'Business' },
      },
      {
        id: 'q-3',
        entityType: SYNC_ENTITY_TYPES.PRODUCT,
        entityId: 'p-valid',
        operation: SYNC_OPERATIONS.UPSERT,
        payload: { id: 'p-valid', name: 'Product A', price: 1000, isActive: true },
      },
      {
        id: 'q-4',
        entityType: SYNC_ENTITY_TYPES.PRODUCT,
        entityId: 'p-del',
        operation: SYNC_OPERATIONS.DELETE,
      },
      {
        id: 'q-5',
        entityType: SYNC_ENTITY_TYPES.CUSTOMER,
        entityId: 'c-valid',
        operation: SYNC_OPERATIONS.UPSERT,
        payload: { id: 'c-valid', name: 'Customer A' },
      },
    ]

    const mapper = createContractMapper({ registry })
    const result = await mapper.mapOutboxEntries(entries)

    expect(result.changes.categories).toHaveLength(1)
    expect(result.changes.products).toHaveLength(1)
    expect(result.changes.customers).toHaveLength(1)
    expect(result.changes.deletions).toHaveLength(1)

    expect(result.mappedQueueIds).toEqual(['q-1', 'q-3', 'q-4', 'q-5'])
    expect(result.blocked).toHaveLength(1)
    expect(result.blocked[0].queueId).toBe('q-2')
  })
})

describe('P11: Mapper Durability & Fail-Closed Factory Guards', () => {
  let adapter

  beforeEach(async () => {
    adapter = createMemoryAdapter()
    await adapter.initialize()
  })

  it('throws when mapOutboxEntries is invoked without durable registry or adapter', async () => {
    const entries = [
      {
        id: 'q-1',
        entityType: SYNC_ENTITY_TYPES.PRODUCT,
        entityId: 'p1',
        operation: SYNC_OPERATIONS.UPSERT,
        payload: { id: 'p1', name: 'Product', price: 1000 },
      },
    ]

    await expect(mapOutboxEntries(entries)).rejects.toThrow(
      'mapOutboxEntries requires a durable registry or database adapter.',
    )
  })

  it('throws when createContractMapper is invoked without durable registry or adapter', () => {
    expect(() => createContractMapper()).toThrow(
      'createContractMapper requires a durable registry or database adapter.',
    )
  })

  it('throws when mapOutboxEntries is given an ephemeral registry without adapter', async () => {
    const ephemeralRegistry = createSyncIdentityRegistry()
    const entries = [
      {
        id: 'q-1',
        entityType: SYNC_ENTITY_TYPES.PRODUCT,
        entityId: 'p1',
        operation: SYNC_OPERATIONS.UPSERT,
        payload: { id: 'p1', name: 'Product', price: 1000 },
      },
    ]

    await expect(mapOutboxEntries(entries, { registry: ephemeralRegistry })).rejects.toThrow(
      'mapOutboxEntries requires a durable registry or database adapter.',
    )
  })

  it('throws when createContractMapper is given an ephemeral registry without adapter', () => {
    const ephemeralRegistry = createSyncIdentityRegistry()
    expect(() => createContractMapper({ registry: ephemeralRegistry })).toThrow(
      'createContractMapper requires a durable registry or database adapter.',
    )
  })

  it('creates durable mapper directly when given persistence adapter and scheduler', async () => {
    const scheduler = {
      runSerialized: vi.fn(async (task) => task()),
    }

    const mapper = createContractMapper({ adapter, scheduler })
    expect(mapper.registry).toBeDefined()

    const entries = [
      {
        id: 'q-durable-1',
        entityType: SYNC_ENTITY_TYPES.CATEGORY,
        entityId: 'Durable Category',
        operation: SYNC_OPERATIONS.UPSERT,
        payload: { name: 'Durable Category' },
      },
    ]

    const result = await mapper.mapOutboxEntries(entries)
    expect(result.changes.categories).toHaveLength(1)
    expect(scheduler.runSerialized).toHaveBeenCalledWith(
      expect.any(Function),
      'sync_identity_map_write',
    )
  })
})

describe('P11: Promo Mapping', () => {
  let adapter
  let registry

  beforeEach(async () => {
    adapter = createMemoryAdapter()
    await adapter.initialize()
    registry = createSyncIdentityRegistry({ adapter })
  })

  it('maps valid promo upsert with basis points for percentage discount and targets', async () => {
    const promoUuid = '11111111-2222-4333-8444-555555555555'
    const entries = [
      {
        id: 'q-promo-1',
        entityType: SYNC_ENTITY_TYPES.PROMO,
        entityId: promoUuid,
        operation: SYNC_OPERATIONS.UPSERT,
        payload: {
          id: promoUuid,
          syncId: promoUuid,
          name: 'Diskon Kopi 20%',
          code: 'KOPI20',
          discountType: 'percent',
          discountValue: 20,
          scope: 'product',
          minPurchase: 10000,
          maxDiscount: 5000,
          usageLimitTotal: 100,
          isStackable: false,
          status: 'active',
          targets: [{ target_type: 'product', target_sync_id: 'prod-uuid-1', name: 'Americano' }],
        },
      },
    ]

    const result = await mapOutboxEntries(entries, { registry })
    expect(result.changes.promos).toHaveLength(1)
    const mapped = result.changes.promos[0]
    expect(mapped.sync_id).toBe(promoUuid)
    expect(mapped.name).toBe('Diskon Kopi 20%')
    expect(mapped.code).toBe('KOPI20')
    expect(mapped.discount_type).toBe('percent')
    expect(mapped.discount_value).toBe(2000) // Basis points
    expect(mapped.scope).toBe('product')
    expect(mapped.min_purchase).toBe(10000)
    expect(mapped.max_discount).toBe(5000)
    expect(mapped.usage_limit_total).toBe(100)
    expect(mapped.status).toBe('active')
    expect(mapped.targets).toHaveLength(1)
    expect(result.mappedQueueIds).toEqual(['q-promo-1'])
  })

  it('maps promo delete to changes.deletions with entity promos', async () => {
    const promoUuid = '22222222-3333-4444-8555-666666666666'
    const entries = [
      {
        id: 'q-promo-del',
        entityType: SYNC_ENTITY_TYPES.PROMO,
        entityId: promoUuid,
        operation: SYNC_OPERATIONS.DELETE,
      },
    ]

    const result = await mapOutboxEntries(entries, { registry })
    expect(result.changes.deletions).toHaveLength(1)
    expect(result.changes.deletions[0]).toEqual({
      entity: 'promos',
      sync_id: promoUuid,
    })
    expect(result.mappedQueueIds).toEqual(['q-promo-del'])
  })
})

describe('P11: Strict Network & Storage Isolation', () => {
  it('does not invoke global fetch or make HTTP calls during contract mapping', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    const adapter = createMemoryAdapter()
    await adapter.initialize()

    const entries = [
      {
        id: 'q-iso',
        entityType: SYNC_ENTITY_TYPES.PRODUCT,
        entityId: 'p-iso',
        operation: SYNC_OPERATIONS.UPSERT,
        payload: { id: 'p-iso', name: 'Isolated Product', price: 5000, isActive: true },
      },
    ]

    await mapOutboxEntries(entries, { adapter })

    expect(fetchSpy).not.toHaveBeenCalled()
    fetchSpy.mockRestore()
  })

  it('P7 backup does not include sync_identity_map', async () => {
    const mockStores = {
      businessStore: { name: 'Toko A', type: 'F&B', owner: 'Owner', phone: '081', outlet: 'Pusat' },
      productStore: { products: [{ id: 'p1', name: 'Kopi', category: 'Minuman', price: 10000, stock: 5, isActive: true }], categories: ['Minuman'] },
      customerStore: { customers: [{ id: 'c1', name: 'Budi', phone: '081', email: 'b@b.com' }] },
      expenseStore: { expenses: [{ id: 'e1', title: 'Es Batu', category: 'Operasional', amount: 5000, note: '', createdAt: new Date().toISOString() }] },
      transactionStore: { items: [{ id: 't1', invoiceNumber: 'INV-1', customer: 'Walk-in Customer', customerId: null, customerSnapshot: null, businessSnapshot: null, status: 'paid', items: [], itemCount: 0, subtotal: 0, tax: 0, total: 0, paymentMethod: 'cash', cashReceived: null, changeAmount: null, createdAt: new Date().toISOString() }] },
    }

    const backup = createBackupPayload(mockStores)
    const validation = validateBackupPayload(backup)

    expect(validation.valid).toBe(true)
    expect(backup.data.sync_identity_map).toBeUndefined()
    expect(backup.data.syncIdentityMap).toBeUndefined()
  })
})
