import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { mount } from '@vue/test-utils'

import CartCustomerInput from '@/components/pos/CartCustomerInput.vue'
import ActiveOrdersSheet from '@/components/pos/ActiveOrdersSheet.vue'
import TransactionCard from '@/components/transaction/TransactionCard.vue'
import TransactionDetailView from '@/views/transactions/TransactionDetailView.vue'
import PaymentView from '@/views/payment/PaymentView.vue'
import { useCartStore } from '@/stores/cartStore'
import { useCustomerStore } from '@/stores/customerStore'
import { useTransactionStore } from '@/stores/transactionStore'
import { resolveTransactionCustomer } from '@/utils/customerDisplay'

function createTestRouter(initialRoute = '/') {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: '<div />' } },
      { path: '/pos', component: { template: '<div />' } },
      { path: '/payment', component: PaymentView },
      { path: '/transactions', component: { template: '<div />' } },
      { path: '/transactions/:id', component: TransactionDetailView },
    ],
  })
  router.push(initialRoute)
  return router
}

describe('customer name and phone display on orders and transactions', () => {
  let pinia
  const wrappers = []

  beforeEach(() => {
    localStorage.clear()
    pinia = createPinia()
    setActivePinia(pinia)
    useCustomerStore().$patch({
      customers: [
        { id: 'c1', name: 'Budi Santoso', phone: '081234567890', email: '' },
        { id: 'c2', name: 'Sari Dewi', phone: '+62 81355555555', email: '' },
      ],
    })
  })

  afterEach(() => {
    wrappers.splice(0).forEach((w) => w.unmount())
  })

  it('resolveTransactionCustomer resolves member name and phone even when only phone was stored as customer', () => {
    const customerStore = useCustomerStore()
    const resolved = resolveTransactionCustomer(
      { id: 'tx-1', customer: '081234567890' },
      customerStore,
    )
    expect(resolved).toEqual({
      name: 'Budi Santoso',
      phone: '081234567890',
      displayPhone: '081234567890',
      isMember: true,
    })

    const unknownPhoneOnly = resolveTransactionCustomer(
      { id: 'tx-2', customer: '089999999999', customerSnapshot: { name: '089999999999', phone: '089999999999' } },
      customerStore,
    )
    expect(unknownPhoneOnly.name).toBe('089999999999')
    expect(unknownPhoneOnly.displayPhone).toBe('')
  })

  it('opens customer picker modal on tap, searches by phone, attaches member, and fills input with member name', async () => {
    const wrapper = mount(CartCustomerInput, {
      props: { inputId: 'test-cart-phone' },
      global: { plugins: [pinia] },
      attachTo: document.body,
    })
    wrappers.push(wrapper)

    await wrapper.get('[data-testid="cart-customer-phone"]').trigger('click')
    const searchInput = document.body.querySelector('[data-testid="customer-modal-search"]')
    expect(searchInput).not.toBeNull()

    searchInput.value = '08123456'
    searchInput.dispatchEvent(new Event('input'))
    await wrapper.vm.$nextTick()

    const optionBtn = document.body.querySelector('[data-testid="customer-modal-option"]')
    expect(optionBtn).not.toBeNull()
    expect(optionBtn.textContent).toContain('Budi Santoso')
    expect(optionBtn.textContent).toContain('081234567890')

    optionBtn.click()
    await wrapper.vm.$nextTick()

    expect(wrapper.get('[data-testid="cart-customer-phone"]').element.value).toBe('Budi Santoso')
    expect(wrapper.get('[data-testid="cart-customer-match"]').text()).toBe('Budi Santoso')
    expect(wrapper.get('[data-testid="cart-customer-match-phone"]').text()).toBe('081234567890')
    expect(useCartStore().selectedCustomer?.id).toBe('c1')
    expect(document.body.querySelector('[data-testid="customer-picker-modal"]')).toBeNull()
  })

  it('shows member name and phone in PaymentView when member phone is entered in cart', async () => {
    const cartStore = useCartStore()
    cartStore.addItem({ id: 'p1', name: 'Kopi Susu', price: 18000, stock: 10 })
    cartStore.setCustomerPhone('081234567890')

    const router = createTestRouter('/payment')
    await router.isReady()
    const wrapper = mount(PaymentView, { global: { plugins: [pinia, router] } })
    wrappers.push(wrapper)

    expect(wrapper.get('[data-testid="selected-customer-label"]').text()).toBe('Budi Santoso')
    expect(wrapper.get('[data-testid="selected-customer-phone"]').text()).toContain('081234567890')
    expect(wrapper.get('[data-testid="summary-customer-phone"]').text()).toBe('081234567890')
  })

  it('shows both customer name and phone in ActiveOrdersSheet', async () => {
    const transactionStore = useTransactionStore()
    transactionStore.$patch({
      items: [
        {
          id: 'ord-1',
          invoiceNumber: 'INV-001',
          customer: '081234567890',
          orderStatus: 'Proses',
          paymentStatus: 'unpaid',
          status: 'unpaid',
          total: 25000,
          items: [{ id: 'p1', name: 'Kopi', qty: 1, price: 25000 }],
          createdAt: new Date().toISOString(),
        },
      ],
    })

    const router = createTestRouter('/pos')
    await router.isReady()
    const wrapper = mount(ActiveOrdersSheet, {
      props: { open: true },
      global: { plugins: [pinia, router] },
    })
    wrappers.push(wrapper)

    expect(wrapper.get('[data-testid="active-order-customer-name"]').text()).toBe('Budi Santoso')
    expect(wrapper.get('[data-testid="active-order-customer-phone"]').text()).toContain('081234567890')
  })

  it('shows both customer name and phone in TransactionCard and TransactionDetailView', async () => {
    const tx = {
      id: 'tx-100',
      invoiceNumber: 'INV-100',
      customer: 'Budi Santoso',
      customerId: 'c1',
      customerSnapshot: { id: 'c1', name: 'Budi Santoso', phone: '081234567890', email: '' },
      paymentStatus: 'paid',
      status: 'paid',
      orderStatus: 'Proses',
      total: 18000,
      items: [{ id: 'p1', name: 'Kopi Susu', qty: 1, price: 18000 }],
      createdAt: new Date().toISOString(),
    }

    const router = createTestRouter('/transactions/tx-100')
    await router.isReady()

    const card = mount(TransactionCard, {
      props: { transaction: tx },
      global: { plugins: [pinia, router] },
    })
    wrappers.push(card)

    expect(card.get('[data-testid="transaction-customer-name"]').text()).toBe('Budi Santoso')
    expect(card.get('[data-testid="transaction-customer-phone"]').text()).toBe('081234567890')

    useTransactionStore().$patch({ items: [tx] })
    const detail = mount(TransactionDetailView, {
      global: { plugins: [pinia, router] },
    })
    wrappers.push(detail)

    expect(detail.get('[data-testid="transaction-detail-customer-name"]').text()).toBe('Budi Santoso')
    expect(detail.get('[data-testid="transaction-detail-customer-phone"]').text()).toBe('081234567890')
  })

  it('supports normalized phone search in customerStore.searchCustomers', () => {
    const customerStore = useCustomerStore()
    const matches = customerStore.searchCustomers('08135555')
    expect(matches).toHaveLength(1)
    expect(matches[0].name).toBe('Sari Dewi')
  })
})
