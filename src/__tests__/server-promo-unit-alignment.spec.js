import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { mount } from '@vue/test-utils'

import { evaluatePromoDiscount, isPromoActive, usePromoStore } from '@/stores/promoStore'
import { mapOutboxEntries } from '@/services/sync/contractMapper'
import { SYNC_ENTITY_TYPES, SYNC_OPERATIONS } from '@/services/sync/syncConstants'
import { createSyncIdentityRegistry } from '@/services/sync/syncIdentityRegistry'
import { createMemoryAdapter } from '@/services/database/memoryAdapter'
import CartItem from '@/components/pos/CartItem.vue'
import { buildReceiptText } from '@/services/printer/escposReceiptBuilder'

describe('server alignment: promo ends_at, multi-promo, percent floor, 1% push, and product unit', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
  })

  it('1. treats ends_at at 00:00:00 or YYYY-MM-DD as valid until 23:59:59 on the last day', () => {
    const promoDateOnly = { status: 'active', starts_at: '2026-12-10', ends_at: '2026-12-14' }
    expect(isPromoActive(promoDateOnly, new Date(2026, 11, 14, 15, 30, 0))).toBe(true)
    expect(isPromoActive(promoDateOnly, new Date(2026, 11, 14, 23, 59, 59))).toBe(true)
    expect(isPromoActive(promoDateOnly, new Date(2026, 11, 15, 0, 0, 1))).toBe(false)

    const promoUtcMidnight = { status: 'active', ends_at: '2026-12-14T00:00:00Z' }
    expect(isPromoActive(promoUtcMidnight, new Date('2026-12-14T18:00:00Z'))).toBe(true)
    expect(isPromoActive(promoUtcMidnight, new Date('2026-12-14T23:59:59Z'))).toBe(true)
    expect(isPromoActive(promoUtcMidnight, new Date('2026-12-15T00:00:00Z'))).toBe(false)

    const promoSpaceMidnight = { status: 'active', ends_at: '2026-12-14 00:00:00' }
    expect(isPromoActive(promoSpaceMidnight, new Date('2026-12-14T22:00:00'))).toBe(true)
  })

  it('2. getBestPromoForCart picks the highest-discount promo when multiple promos are active simultaneously', () => {
    const promoStore = usePromoStore()
    promoStore.setPromos([
      {
        id: 'p-all',
        name: 'Member 10%',
        status: 'active',
        scope: 'customer',
        discountType: 'percent',
        discountValue: 1000, // 10%
      },
      {
        id: 'p-flash',
        name: 'Flash Sale Kopi 5000',
        status: 'active',
        scope: 'product',
        discountType: 'fixed',
        discountValue: 5000,
        targets: [{ target_type: 'product', target_sync_id: 'prod-1' }],
      },
    ])

    const cartItems = [{ id: 'prod-1', productId: 'prod-1', name: 'Kopi', price: 20000, qty: 1 }]
    const member = { id: 'c1', name: 'Budi', phone: '081234567890' }

    // Without member: only flash sale applies (5000)
    expect(promoStore.getBestPromoForCart(cartItems, null)?.id).toBe('p-flash')
    // With member: flash sale (5000) > member 10% (2000)
    expect(promoStore.getBestPromoForCart(cartItems, member)?.id).toBe('p-flash')

    // Large order: member 10% (10000) > flash sale (5000)
    const bigCart = [{ id: 'prod-1', productId: 'prod-1', name: 'Kopi', price: 100000, qty: 1 }]
    expect(promoStore.getBestPromoForCart(bigCart, member)?.id).toBe('p-all')
  })

  it('3a. floors percent discount using floor(eligibleAmount * basisPoints / 10000)', () => {
    // 12333 * 1500 / 10000 = 1849.95 -> must floor to 1849 (not Math.round 1850)
    const promoBp = { discount_type: 'percent', discount_value: 1500, scope: 'all' }
    const promoPct = { discountType: 'percent', discountValue: 15, scope: 'all' }
    const items = [{ id: 'p1', price: 12333, qty: 1 }]

    expect(evaluatePromoDiscount(promoBp, items)).toBe(1849)
    expect(evaluatePromoDiscount(promoPct, items)).toBe(1849)
  })

  it('3b. maps 1% promo push as 1 (never 100) and 20% as 2000', async () => {
    const adapter = createMemoryAdapter()
    const registry = createSyncIdentityRegistry({ adapter })
    const entries = [
      {
        id: 'q-1pct',
        entityType: SYNC_ENTITY_TYPES.PROMO,
        entityId: '11111111-2222-4333-8444-555555555551',
        operation: SYNC_OPERATIONS.UPSERT,
        payload: {
          id: '11111111-2222-4333-8444-555555555551',
          name: 'Diskon 1%',
          discountType: 'percent',
          discountValue: 1,
          scope: 'all',
          status: 'active',
        },
      },
      {
        id: 'q-20pct',
        entityType: SYNC_ENTITY_TYPES.PROMO,
        entityId: '11111111-2222-4333-8444-555555555552',
        operation: SYNC_OPERATIONS.UPSERT,
        payload: {
          id: '11111111-2222-4333-8444-555555555552',
          name: 'Diskon 20%',
          discountType: 'percent',
          discountValue: 20,
          scope: 'all',
          status: 'active',
        },
      },
    ]

    const result = await mapOutboxEntries(entries, { registry })
    expect(result.changes.promos[0].discount_value).toBe(1)
    expect(result.changes.promos[1].discount_value).toBe(2000)
  })

  it('5. displays updated retail product unit (e.g. Bks) in CartItem and ESC/POS receipt even when pricingUnit is pcs', () => {
    const item = {
      id: 'p-roti',
      name: 'Roti Bakar',
      kind: 'product',
      price: 15000,
      qty: 2,
      unit: 'Bks',
      pricingUnit: 'pcs',
    }

    const wrapper = mount(CartItem, { props: { item } })
    expect(wrapper.text()).toContain('/ Bks')
    wrapper.unmount()

    const receiptText = buildReceiptText({
      business: { name: 'Toko', outlet: 'Utama' },
      transaction: {
        invoiceNumber: 'INV-UNIT-1',
        total: 30000,
        subtotal: 30000,
        paymentMethod: 'cash',
        items: [item],
      },
      paperSize: '58mm',
    })
    expect(receiptText).toContain('2 Bks')
  })
})
