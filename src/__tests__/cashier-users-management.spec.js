import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'

import {
  fetchBusinessMembers,
  generateCashierLoginCode,
  inviteBusinessMember,
  removeBusinessMember,
  updateBusinessMemberRole,
} from '@/services/cloud/businessMembersService'
import CashierUsersView from '@/views/settings/CashierUsersView.vue'
import { useCloudSessionStore } from '@/stores/cloudSessionStore'

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: vi.fn() }),
}))

vi.mock('@/services/cloud/businessMembersService', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    fetchBusinessMembers: vi.fn(),
    generateCashierLoginCode: vi.fn(),
    inviteBusinessMember: vi.fn(),
    updateBusinessMemberRole: vi.fn(),
    removeBusinessMember: vi.fn(),
  }
})

describe('Owner Cashier Users Management & Login Code', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('service normalizes 404 endpoint-not-available errors clearly', async () => {
    const actual = await vi.importActual('@/services/cloud/businessMembersService')
    const res = await actual.fetchBusinessMembers({
      businessId: 1,
      token: 'tok',
      request: async () => ({
        ok: false,
        status: 404,
        data: null,
        error: { status: 404, code: 'HTTP_404', message: 'Not Found' },
      }),
    })
    expect(res.ok).toBe(false)
    expect(res.error.code).toBe('ENDPOINT_NOT_AVAILABLE')
  })

  it('blocks non-owner (cashier) role on CashierUsersView', () => {
    const cloudStore = useCloudSessionStore()
    cloudStore.$patch({
      role: 'cashier',
      selectedBusiness: { id: 1, name: 'Temuan Space' },
    })

    const wrapper = mount(CashierUsersView, {
      global: { stubs: { Teleport: true } },
    })
    expect(wrapper.find('[data-testid="owner-only-guard"]').exists()).toBe(true)
    expect(fetchBusinessMembers).not.toHaveBeenCalled()
  })

  it('loads members for Owner and generates 6-character Cashier Login Code in modal', async () => {
    const cloudStore = useCloudSessionStore()
    cloudStore.$patch({
      role: 'owner',
      selectedBusiness: { id: 1, name: 'Temuan Space' },
    })

    fetchBusinessMembers.mockResolvedValue({
      ok: true,
      members: [
        {
          id: 12,
          name: 'Kasir Laksana',
          email: 'laksana@temuan.com',
          role: 'cashier',
          outletId: 2,
          outletName: 'Temuan Space Laksana',
          emailVerified: true,
        },
        {
          id: 1,
          name: 'Temuan Space Owner',
          email: 'temuanspace@gmail.com',
          role: 'owner',
          outletId: null,
          outletName: null,
          emailVerified: true,
        },
      ],
      invitations: [],
      outlets: [{ id: 2, name: 'Temuan Space Laksana', isPrimary: true }],
      error: null,
    })

    generateCashierLoginCode.mockResolvedValue({
      ok: true,
      data: {
        code: 'K7M9P2',
        userId: 12,
        userName: 'Kasir Laksana',
        outletId: 2,
        outletName: 'Temuan Space Laksana',
        expiresAt: '2027-01-02T15:30:00+07:00',
        ttlMinutes: 30,
      },
      error: null,
    })

    const wrapper = mount(CashierUsersView, {
      global: { stubs: { Teleport: true } },
    })
    await flushPromises()

    expect(wrapper.findAll('[data-testid="cashier-member-card"]')).toHaveLength(2)
    // Owner row should not have Kode Login button; cashier row should
    expect(wrapper.find('[data-testid="btn-login-code-1"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="btn-login-code-12"]').exists()).toBe(true)

    // Click Kode Login on Kasir Laksana
    await wrapper.find('[data-testid="btn-login-code-12"]').trigger('click')
    await flushPromises()

    expect(generateCashierLoginCode).toHaveBeenCalledWith({
      businessId: 1,
      userId: 12,
      outletId: '2',
    })
    expect(wrapper.find('[data-testid="generated-login-code-value"]').text()).toBe('K7M9P2')
  })

  it('supports inviting a new cashier and removing a member', async () => {
    const cloudStore = useCloudSessionStore()
    cloudStore.$patch({
      role: 'owner',
      selectedBusiness: { id: 1, name: 'Temuan Space' },
    })

    fetchBusinessMembers.mockResolvedValue({
      ok: true,
      members: [
        {
          id: 12,
          name: 'Kasir Laksana',
          email: 'laksana@temuan.com',
          role: 'cashier',
          outletId: 2,
          outletName: 'Temuan Space Laksana',
          emailVerified: true,
        },
      ],
      invitations: [],
      outlets: [{ id: 2, name: 'Temuan Space Laksana', isPrimary: true }],
      error: null,
    })

    inviteBusinessMember.mockResolvedValue({ ok: true, data: { id: 9 }, error: null })
    removeBusinessMember.mockResolvedValue({ ok: true, error: null })
    updateBusinessMemberRole.mockResolvedValue({ ok: true, error: null })

    const wrapper = mount(CashierUsersView, {
      global: { stubs: { Teleport: true } },
    })
    await flushPromises()

    // Invite cashier
    await wrapper.find('[data-testid="btn-open-invite-modal"]').trigger('click')
    await wrapper.find('[data-testid="invite-email-input"] input').setValue('kasirbaru@temuan.com')
    await wrapper.find('[data-testid="invite-member-form"]').trigger('submit')
    await flushPromises()

    expect(inviteBusinessMember).toHaveBeenCalledWith({
      businessId: 1,
      email: 'kasirbaru@temuan.com',
      role: 'cashier',
      outletId: '2',
    })

    // Remove member
    await wrapper.find('[data-testid="btn-remove-member-12"]').trigger('click')
    await wrapper.find('[data-testid="btn-confirm-remove-member"]').trigger('click')
    await flushPromises()

    expect(removeBusinessMember).toHaveBeenCalledWith({
      businessId: 1,
      userId: 12,
    })
  })
})
