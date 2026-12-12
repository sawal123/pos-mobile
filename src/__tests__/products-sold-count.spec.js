import { describe, it, expect, beforeEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { mount } from '@vue/test-utils'
import { createRouter, createMemoryHistory } from 'vue-router'

import ProductsView from '@/views/products/ProductsView.vue'
import { useBusinessStore } from '@/stores/businessStore'
import { useProductStore } from '@/stores/productStore'
import { useTransactionStore } from '@/stores/transactionStore'

describe('ProductsView - Sold Count per Menu', () => {
  let pinia
  let router

  beforeEach(async () => {
    pinia = createPinia()
    setActivePinia(pinia)

    const businessStore = useBusinessStore()
    businessStore.setBusiness({
      name: 'Era Store',
      type: 'Cafe',
      owner: 'Owner',
      phone: '08123456789',
      outlet: 'Utama',
      mode: 'free',
    })

    router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', component: { template: '<div />' } },
        { path: '/home', component: { template: '<div />' } },
        { path: '/products', component: ProductsView },
      ],
    })
    await router.push('/products')
    await router.isReady()
  })

  it('displays total sold quantity from paid non-void transactions for each product', () => {
    const productStore = useProductStore()
    const transactionStore = useTransactionStore()

    productStore.products = [
      { id: 'prod-1', name: 'Es Kopi Susu', category: 'Minuman', price: 22000, isActive: true },
      { id: 'prod-2', name: 'Americano', category: 'Minuman', price: 18000, isActive: true },
    ]

    transactionStore.items = [
      {
        id: 'trx-1',
        status: 'paid',
        paymentStatus: 'paid',
        items: [
          { productId: 'prod-1', name: 'Es Kopi Susu', qty: 3, price: 22000 },
          { productId: 'prod-1::large', name: 'Es Kopi Susu', qty: 2, price: 25000 },
        ],
      },
      {
        id: 'trx-void',
        status: 'void',
        paymentStatus: 'void',
        items: [{ productId: 'prod-1', name: 'Es Kopi Susu', qty: 10, price: 22000 }],
      },
      {
        id: 'trx-unpaid',
        status: 'pending',
        paymentStatus: 'unpaid',
        items: [{ productId: 'prod-2', name: 'Americano', qty: 4, price: 18000 }],
      },
    ]

    const wrapper = mount(ProductsView, {
      global: {
        plugins: [pinia, router],
        stubs: { teleport: true },
      },
    })

    expect(wrapper.find('[data-testid="product-sold-prod-1"]').text()).toContain('Terjual: 5')
    expect(wrapper.find('[data-testid="product-sold-prod-2"]').text()).toContain('Terjual: 0')
  })
})
