import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { mount } from '@vue/test-utils'

import { DB_VERSION, MIGRATIONS } from '@/services/database/schema'
import { createMemoryAdapter } from '@/services/database/memoryAdapter'
import { calculateMarkupPrice, resolveProductPrice } from '@/utils/priceTierPricing'
import { usePriceTierStore } from '@/stores/priceTierStore'
import { useProductStore } from '@/stores/productStore'
import { useCartStore } from '@/stores/cartStore'
import { useTransactionStore } from '@/stores/transactionStore'
import { createSyncIdentityRegistry } from '@/services/sync/syncIdentityRegistry'
import { mapOutboxEntries } from '@/services/sync/contractMapper'
import { createSyncPullService } from '@/services/sync/syncPullService'
import {
  classifyOutboxEntryForPolicy,
  resolveSyncPushPolicy,
  OUTBOX_ACTION_ALLOW,
  OUTBOX_ACTION_RESTRICT,
} from '@/services/sync/syncCapabilityPolicy'
import { SYNC_ENTITY_TYPES, SYNC_OPERATIONS } from '@/services/sync/syncConstants'
import ProductCard from '@/components/pos/ProductCard.vue'
import TransactionCard from '@/components/transaction/TransactionCard.vue'
import ReceiptContent from '@/components/receipt/ReceiptContent.vue'
import { buildReceiptText } from '@/services/printer/escposReceiptBuilder'

const GRABFOOD_ID = '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d'
const GOFOOD_ID = '7e9a1c3d-5f2b-4a8c-8d1e-0a2b3c4d5e6f'
const PRODUCT_ID = '4c2f9c2a-8b9f-4e1a-9a3f-1b7d2c3e4f5a'

describe('Price Tiers / Sales Channels feature', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('schema v10 defines price_tiers, product_price_tiers, and sales columns', () => {
    expect(DB_VERSION).toBe(10)
    expect(MIGRATIONS[10]).toContain('CREATE TABLE IF NOT EXISTS price_tiers')
    expect(MIGRATIONS[10]).toContain('CREATE TABLE IF NOT EXISTS product_price_tiers')
    expect(MIGRATIONS[10]).toContain('ALTER TABLE sales ADD COLUMN price_tier_sync_id TEXT NULL')
    expect(MIGRATIONS[10]).toContain('ALTER TABLE sales ADD COLUMN price_tier_name TEXT NULL')
  })

  describe('Pricing Engine (calculateMarkupPrice & resolveProductPrice)', () => {
    it('calculates percent, fixed, none, negative markup, rounding, and non-negative floor', () => {
      expect(
        calculateMarkupPrice(20000, { markupType: 'percent', markupValue: 20, roundingUnit: 500 }),
      ).toBe(24000)

      expect(
        calculateMarkupPrice(18500, { markupType: 'percent', markupValue: 15, roundingUnit: 500 }),
      ).toBe(21500) // 21275 -> round to nearest 500 = 21500

      expect(
        calculateMarkupPrice(20000, { markupType: 'fixed', markupValue: 3500, roundingUnit: 1000 }),
      ).toBe(24000) // 23500 -> 24000

      expect(
        calculateMarkupPrice(20000, { markupType: 'none', markupValue: 50, roundingUnit: 0 }),
      ).toBe(20000)

      // Negative markup (discount for Grosir/Reseller)
      expect(
        calculateMarkupPrice(20000, { markupType: 'percent', markupValue: -10, roundingUnit: 100 }),
      ).toBe(18000)

      // Floor at 0
      expect(
        calculateMarkupPrice(5000, { markupType: 'fixed', markupValue: -10000, roundingUnit: 0 }),
      ).toBe(0)
    })

    it('applies promo_price on Outlet only and prioritizes override > tier_prices > offline markup on non-Outlet', () => {
      const product = {
        id: PRODUCT_ID,
        name: 'Es Kopi Susu',
        price: 20000,
        promoPrice: 17000,
        tierPrices: [
          { priceTierSyncId: GRABFOOD_ID, price: 26000, isOverride: true },
          { priceTierSyncId: GOFOOD_ID, price: 24000, isOverride: false },
        ],
      }

      // Outlet -> promo_price applies
      const outletPrice = resolveProductPrice(product, null)
      expect(outletPrice.effectivePrice).toBe(17000)
      expect(outletPrice.isPromoApplied).toBe(true)

      // GrabFood -> manual override 26000, promo ignored
      const grabPrice = resolveProductPrice(product, {
        syncId: GRABFOOD_ID,
        name: 'GrabFood',
        markupType: 'percent',
        markupValue: 20,
        roundingUnit: 500,
      })
      expect(grabPrice.effectivePrice).toBe(26000)
      expect(grabPrice.isPromoApplied).toBe(false)
      expect(grabPrice.isOverride).toBe(true)

      // Offline fallback for tier not yet in product.tierPrices
      const shopeePrice = resolveProductPrice(product, {
        syncId: '11111111-1111-4111-8111-111111111111',
        name: 'ShopeeFood',
        markupType: 'percent',
        markupValue: 25,
        roundingUnit: 500,
      })
      expect(shopeePrice.effectivePrice).toBe(25000)
      expect(shopeePrice.isPromoApplied).toBe(false)
      expect(shopeePrice.isOverride).toBe(false)
    })
  })

  describe('Cart Store recalculation & variants', () => {
    it('recalculates cart unit_price + variant price_adjustment when switching channels', () => {
      const priceTierStore = usePriceTierStore()
      const productStore = useProductStore()
      const cartStore = useCartStore()

      const grabTier = {
        syncId: GRABFOOD_ID,
        name: 'GrabFood',
        code: 'grabfood',
        markupType: 'percent',
        markupValue: 20,
        roundingUnit: 500,
        isActive: true,
        sortOrder: 1,
        status: 'active',
      }
      priceTierStore.setTiers([grabTier])

      const product = {
        id: PRODUCT_ID,
        name: 'Es Kopi Susu',
        category: 'Minuman',
        price: 20000,
        promoPrice: 17000,
        stock: 50,
        isActive: true,
        tierPrices: [{ priceTierSyncId: GRABFOOD_ID, price: 26000, isOverride: true }],
      }
      productStore.products = [product]

      const variantOptions = [{ id: 'opt-large', name: 'Large', priceAdjustment: 4000 }]

      // Add on Outlet: promoPrice (17000) + variant (4000) = 21000
      cartStore.addItem(product, variantOptions)
      expect(cartStore.items[0].price).toBe(21000)
      expect(cartStore.subtotal).toBe(21000)

      // Switch to GrabFood: tier override (26000) + variant (4000) = 30000
      cartStore.setPriceTier(grabTier, productStore.products)
      expect(cartStore.selectedPriceTierSyncId).toBe(GRABFOOD_ID)
      expect(cartStore.selectedPriceTierName).toBe('GrabFood')
      expect(cartStore.items[0].price).toBe(30000)
      expect(cartStore.subtotal).toBe(30000)

      // Switch back to Outlet: restores promoPrice (17000) + variant (4000) = 21000
      cartStore.setPriceTier(null, productStore.products)
      expect(cartStore.selectedPriceTierSyncId).toBeNull()
      expect(cartStore.selectedPriceTierName).toBeNull()
      expect(cartStore.items[0].price).toBe(21000)
    })
  })

  describe('Sync Pull, Push Contract Mapper & Cashier Capability Policy', () => {
    it('pulls price_tiers, product tier_prices, and sales price_tier metadata', async () => {
      const adapter = createMemoryAdapter()
      await adapter.initialize()
      await adapter.saveSyncPushBinding({
        businessId: 1,
        outletId: 1,
        deviceIdentifier: 'POS-ANDROID-01',
        registeredDeviceId: 10,
      })

      const productStore = useProductStore()
      const priceTierStore = usePriceTierStore()
      const transactionStore = useTransactionStore()
      transactionStore.items = []

      const pullService = createSyncPullService({
        adapter,
        stores: { productStore, priceTierStore, transactionStore },
        transport: async () => ({
          ok: true,
          data: {
            records: [
              {
                entity: 'price_tiers',
                sync_sequence: 142,
                data: {
                  sync_id: GRABFOOD_ID,
                  sync_version: 1,
                  name: 'GrabFood',
                  code: 'grabfood',
                  markup_type: 'percent',
                  markup_value: 20,
                  rounding_unit: 500,
                  is_active: true,
                  sort_order: 2,
                  status: 'active',
                },
              },
              {
                entity: 'price_tiers',
                sync_sequence: 143,
                data: {
                  sync_id: GOFOOD_ID,
                  sync_version: 1,
                  name: 'GoFood',
                  code: 'gofood',
                  markup_type: 'percent',
                  markup_value: 15,
                  rounding_unit: 500,
                  is_active: false,
                  sort_order: 1,
                  status: 'active',
                },
              },
              {
                entity: 'products',
                sync_sequence: 145,
                data: {
                  sync_id: PRODUCT_ID,
                  sync_version: 3,
                  name: 'Es Kopi Susu',
                  sku: 'EKS-001',
                  price: 20000,
                  promo_price: 17000,
                  status: 'active',
                  tier_prices: [
                    { price_tier_sync_id: GRABFOOD_ID, price: 26000, is_override: true },
                    { price_tier_sync_id: GOFOOD_ID, price: 24000, is_override: false },
                  ],
                },
              },
              {
                entity: 'sales',
                sync_sequence: 150,
                data: {
                  sync_id: 'a1b2c3d4-1111-4222-8333-444455556666',
                  sync_version: 1,
                  price_tier_sync_id: GRABFOOD_ID,
                  price_tier_name: 'GrabFood',
                  transaction_number: 'TRX-20270101-0001',
                  status: 'completed',
                  subtotal: 52000,
                  discount_amount: 0,
                  tax_amount: 0,
                  total_amount: 52000,
                  sold_at: '2027-01-01T08:00:00.000Z',
                },
              },
            ],
            next_cursor: 150,
            server_sequence: 150,
            has_more: false,
          },
        }),
      })

      const result = await pullService.pullNow({
        context: {
          token: 'test-token',
          user: { id: 1 },
          selectedBusiness: { id: 1 },
          selectedOutlet: { id: 1 },
          cloudAccess: true,
          deviceIdentifier: 'POS-ANDROID-01',
          registeredDeviceId: 10,
        },
      })

      expect(result.ok).toBe(true)
      expect(priceTierStore.tiers).toHaveLength(2)
      // Inactive tier is hidden from activeTiers
      expect(priceTierStore.activeTiers).toHaveLength(1)
      expect(priceTierStore.activeTiers[0].name).toBe('GrabFood')

      const pulledProduct = productStore.products.find((p) => p.id === PRODUCT_ID)
      expect(pulledProduct.tierPrices).toHaveLength(2)
      expect(pulledProduct.tierPrices[0].price).toBe(26000)
      expect(pulledProduct.tierPrices[0].isOverride).toBe(true)

      const pulledSale = transactionStore.items.find(
        (t) => t.id === 'a1b2c3d4-1111-4222-8333-444455556666',
      )
      expect(pulledSale.priceTierSyncId).toBe(GRABFOOD_ID)
      expect(pulledSale.priceTierName).toBe('GrabFood')
    })

    it('maps sales with price_tier_sync_id/name and enforces cashier_safe vs full policy', async () => {
      const adapter = createMemoryAdapter()
      await adapter.initialize()
      const registry = createSyncIdentityRegistry({ adapter })

      const mapped = await mapOutboxEntries(
        [
          {
            id: 'q-sale-grab',
            entityType: SYNC_ENTITY_TYPES.TRANSACTION,
            entityId: '11111111-2222-4333-8444-555555555555',
            operation: SYNC_OPERATIONS.UPSERT,
            payload: {
              id: '11111111-2222-4333-8444-555555555555',
              invoiceNumber: 'TRX-MOB-001',
              priceTierSyncId: GRABFOOD_ID,
              priceTierName: 'GrabFood',
              status: 'completed',
              paymentMethod: 'qris',
              paymentStatus: 'paid',
              subtotal: 52000,
              discount: 0,
              tax: 0,
              total: 52000,
              createdAt: '2027-01-01T08:00:00.000Z',
              items: [{ id: PRODUCT_ID, name: 'Es Kopi Susu', price: 26000, qty: 2 }],
            },
          },
          {
            id: 'q-sale-outlet',
            entityType: SYNC_ENTITY_TYPES.TRANSACTION,
            entityId: '22222222-2222-4333-8444-555555555555',
            operation: SYNC_OPERATIONS.UPSERT,
            payload: {
              id: '22222222-2222-4333-8444-555555555555',
              invoiceNumber: 'TRX-MOB-002',
              priceTierSyncId: null,
              priceTierName: null,
              status: 'completed',
              paymentMethod: 'cash',
              paymentStatus: 'paid',
              subtotal: 17000,
              discount: 0,
              tax: 0,
              total: 17000,
              createdAt: '2027-01-01T08:05:00.000Z',
              items: [{ id: PRODUCT_ID, name: 'Es Kopi Susu', price: 17000, qty: 1 }],
            },
          },
          {
            id: 'q-tier-upsert',
            entityType: SYNC_ENTITY_TYPES.PRICE_TIER,
            entityId: GRABFOOD_ID,
            operation: SYNC_OPERATIONS.UPSERT,
            payload: {
              syncId: GRABFOOD_ID,
              name: 'GrabFood',
              code: 'grabfood',
              markupType: 'percent',
              markupValue: 20,
              roundingUnit: 500,
              isActive: true,
              sortOrder: 1,
              status: 'active',
            },
          },
          {
            id: 'q-tier-delete',
            entityType: SYNC_ENTITY_TYPES.PRICE_TIER,
            entityId: GOFOOD_ID,
            operation: SYNC_OPERATIONS.DELETE,
            payload: null,
          },
        ],
        { registry },
      )

      expect(mapped.blocked).toHaveLength(0)
      expect(mapped.changes.sales).toHaveLength(2)
      expect(mapped.changes.sales[0].price_tier_sync_id).toBe(GRABFOOD_ID)
      expect(mapped.changes.sales[0].price_tier_name).toBe('GrabFood')
      expect(mapped.changes.sales[1].price_tier_sync_id).toBeNull()
      expect(mapped.changes.sales[1].price_tier_name).toBeNull()
      expect(mapped.changes.price_tiers).toHaveLength(1)
      expect(mapped.changes.price_tiers[0].name).toBe('GrabFood')
      expect(mapped.changes.deletions).toContainEqual(
        expect.objectContaining({ entity: 'price_tiers', sync_id: GOFOOD_ID }),
      )

      // Policy check: cashier_safe allows sales, blocks price_tiers upsert/delete
      const cashierPolicy = resolveSyncPushPolicy({ role: 'cashier' })
      expect(
        classifyOutboxEntryForPolicy(
          {
            entityType: SYNC_ENTITY_TYPES.TRANSACTION,
            operation: SYNC_OPERATIONS.UPSERT,
            payload: { priceTierSyncId: GRABFOOD_ID },
          },
          cashierPolicy,
        ).action,
      ).toBe(OUTBOX_ACTION_ALLOW)

      expect(
        classifyOutboxEntryForPolicy(
          {
            entityType: SYNC_ENTITY_TYPES.PRICE_TIER,
            operation: SYNC_OPERATIONS.UPSERT,
            payload: { name: 'GrabFood' },
          },
          cashierPolicy,
        ).action,
      ).toBe(OUTBOX_ACTION_RESTRICT)

      expect(
        classifyOutboxEntryForPolicy(
          {
            entityType: SYNC_ENTITY_TYPES.PRICE_TIER,
            operation: SYNC_OPERATIONS.DELETE,
            payload: null,
          },
          cashierPolicy,
        ).action,
      ).toBe(OUTBOX_ACTION_RESTRICT)
    })
  })

  describe('UI Components & Thermal Receipt', () => {
    it('ProductCard shows promo badge on Outlet and hides promo badge on non-Outlet tier', () => {
      const product = {
        id: PRODUCT_ID,
        name: 'Es Kopi Susu',
        category: 'Minuman',
        price: 20000,
        promoPrice: 17000,
        stock: 10,
        isActive: true,
        tierPrices: [{ priceTierSyncId: GRABFOOD_ID, price: 26000, isOverride: true }],
      }

      const outletWrapper = mount(ProductCard, {
        props: { product, activeTier: null },
      })
      expect(outletWrapper.find('[data-testid="promo-discount-badge"]').exists()).toBe(true)
      expect(outletWrapper.text()).toContain('17.000')

      const grabWrapper = mount(ProductCard, {
        props: {
          product,
          activeTier: { syncId: GRABFOOD_ID, name: 'GrabFood', markupType: 'percent', markupValue: 20 },
        },
      })
      expect(grabWrapper.find('[data-testid="promo-discount-badge"]').exists()).toBe(false)
      expect(grabWrapper.text()).toContain('26.000')
    })

    it('TransactionCard displays channel badge only for non-Outlet transactions', () => {
      const grabCard = mount(TransactionCard, {
        props: {
          transaction: {
            id: 'trx-1',
            invoiceNumber: 'INV-001',
            customer: 'Budi',
            total: 52000,
            paymentMethod: 'qris',
            paymentStatus: 'paid',
            priceTierSyncId: GRABFOOD_ID,
            priceTierName: 'GrabFood',
            createdAt: '2027-01-01T08:00:00.000Z',
          },
        },
      })
      expect(grabCard.find('[data-testid="transaction-channel-badge"]').text()).toBe('GrabFood')

      const outletCard = mount(TransactionCard, {
        props: {
          transaction: {
            id: 'trx-2',
            invoiceNumber: 'INV-002',
            customer: 'Siti',
            total: 17000,
            paymentMethod: 'cash',
            paymentStatus: 'paid',
            priceTierSyncId: null,
            priceTierName: null,
            createdAt: '2027-01-01T08:05:00.000Z',
          },
        },
      })
      expect(outletCard.find('[data-testid="transaction-channel-badge"]').exists()).toBe(false)
    })

    it('ReceiptContent and ESC/POS builder print Channel line only for non-Outlet transactions', () => {
      const grabTx = {
        id: 'trx-1',
        invoiceNumber: 'TRX-MOB-001',
        customer: 'Walk-in Customer',
        priceTierSyncId: GRABFOOD_ID,
        priceTierName: 'GrabFood',
        items: [{ name: 'Es Kopi Susu', qty: 2, price: 26000, subtotal: 52000 }],
        subtotal: 52000,
        tax: 0,
        total: 52000,
        paymentMethod: 'qris',
        paymentStatus: 'paid',
        createdAt: '2027-01-01T08:00:00.000Z',
      }

      const receiptWrapper = mount(ReceiptContent, {
        props: {
          transaction: grabTx,
          business: { name: 'Kopi Kita', outlet: 'Cabang Pusat', phone: '08123456' },
        },
      })
      expect(receiptWrapper.find('[data-testid="receipt-channel-name"]').text()).toContain('GrabFood')

      const thermalText = buildReceiptText({
        transaction: grabTx,
        business: { name: 'Kopi Kita', outlet: 'Cabang Pusat' },
        paperWidth: '58',
      })
      expect(thermalText).toContain('Channel: GrabFood')

      const outletThermalText = buildReceiptText({
        transaction: { ...grabTx, priceTierSyncId: null, priceTierName: null },
        business: { name: 'Kopi Kita', outlet: 'Cabang Pusat' },
        paperWidth: '58',
      })
      expect(outletThermalText).not.toContain('Channel:')
    })
  })
})
