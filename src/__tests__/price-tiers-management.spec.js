import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'

import PriceTiersView from '@/views/settings/PriceTiersView.vue'
import { useCloudSessionStore } from '@/stores/cloudSessionStore'
import { usePriceTierStore } from '@/stores/priceTierStore'
import {
  createPriceTier,
  deletePriceTier,
  fetchPriceTiers,
  togglePriceTier,
  updatePriceTier,
} from '@/services/cloud/priceTierApiService'

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: vi.fn() }),
}))

vi.mock('@/services/cloud/priceTierApiService', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    fetchPriceTiers: vi.fn(),
    createPriceTier: vi.fn(),
    updatePriceTier: vi.fn(),
    togglePriceTier: vi.fn(),
    deletePriceTier: vi.fn(),
  }
})

const GRAB_UUID = '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d'

describe('Price Tiers REST Management UI (Owner-Only)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('blocks non-owner role on PriceTiersView', () => {
    const cloudStore = useCloudSessionStore()
    cloudStore.$patch({
      role: 'cashier',
      selectedBusiness: { id: 1, name: 'Temuan Space' },
    })

    const wrapper = mount(PriceTiersView, { global: { stubs: { Teleport: true } } })
    expect(wrapper.find('[data-testid="price-tiers-owner-guard"]').exists()).toBe(true)
    expect(fetchPriceTiers).not.toHaveBeenCalled()
  })

  it('loads tiers, creates a new tier, toggles status, and deletes tier via REST API', async () => {
    const cloudStore = useCloudSessionStore()
    const priceTierStore = usePriceTierStore()
    cloudStore.$patch({
      role: 'owner',
      selectedBusiness: { id: 1, name: 'Temuan Space' },
    })

    fetchPriceTiers.mockResolvedValue({
      ok: true,
      tiers: [
        {
          id: GRAB_UUID,
          serverId: 1,
          syncId: GRAB_UUID,
          name: 'GrabFood',
          code: 'grabfood',
          markupType: 'percent',
          markupValue: 20,
          roundingUnit: 500,
          isActive: true,
          sortOrder: 1,
          status: 'active',
        },
      ],
      presets: [{ name: 'GoFood', code: 'gofood', markup_type: 'percent', markup_value: 20, rounding_unit: 500 }],
      error: null,
    })

    createPriceTier.mockResolvedValue({
      ok: true,
      tier: {
        id: '7e9a1c3d-5f2b-4a8c-8d1e-0a2b3c4d5e6f',
        serverId: 2,
        syncId: '7e9a1c3d-5f2b-4a8c-8d1e-0a2b3c4d5e6f',
        name: 'GoFood',
        code: 'gofood',
        markupType: 'percent',
        markupValue: 20,
        roundingUnit: 500,
        isActive: true,
        sortOrder: 2,
        status: 'active',
      },
      error: null,
    })

    togglePriceTier.mockResolvedValue({
      ok: true,
      tier: {
        id: GRAB_UUID,
        serverId: 1,
        syncId: GRAB_UUID,
        name: 'GrabFood',
        code: 'grabfood',
        markupType: 'percent',
        markupValue: 20,
        roundingUnit: 500,
        isActive: false,
        sortOrder: 1,
        status: 'active',
      },
      error: null,
    })

    deletePriceTier.mockResolvedValue({ ok: true, error: null })
    updatePriceTier.mockResolvedValue({ ok: true, tier: null, error: null })

    const wrapper = mount(PriceTiersView, { global: { stubs: { Teleport: true } } })
    await flushPromises()

    expect(wrapper.findAll('[data-testid="price-tier-card"]')).toHaveLength(1)

    // Create GoFood
    await wrapper.find('[data-testid="btn-add-price-tier"]').trigger('click')
    await wrapper.find('[data-testid="tier-name-input"] input').setValue('GoFood')
    await wrapper.find('[data-testid="price-tier-form"]').trigger('submit')
    await flushPromises()

    expect(createPriceTier).toHaveBeenCalledTimes(1)
    expect(priceTierStore.tiers).toHaveLength(2)

    // Toggle GrabFood
    await wrapper.find(`[data-testid="btn-toggle-tier-${GRAB_UUID}"]`).trigger('click')
    await flushPromises()
    expect(togglePriceTier).toHaveBeenCalledWith({ businessId: 1, priceTierId: 1 })
    expect(priceTierStore.getTierBySyncId(GRAB_UUID).isActive).toBe(false)

    // Delete GrabFood
    await wrapper.find(`[data-testid="btn-delete-tier-${GRAB_UUID}"]`).trigger('click')
    await wrapper.find('[data-testid="btn-confirm-delete-tier"]').trigger('click')
    await flushPromises()
    expect(deletePriceTier).toHaveBeenCalledWith({ businessId: 1, priceTierId: 1 })
    expect(priceTierStore.getTierBySyncId(GRAB_UUID)).toBeNull()
  })
})
