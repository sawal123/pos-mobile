import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'

import CloudAuthCard from '@/components/cloud/auth/CloudAuthCard.vue'
import { describeCashierCodeLoginError } from '@/services/cloud/cloudLoginErrors'

describe('Cashier code login UI & errors', () => {
  it('switches between Owner and Kasir (Kode) login modes and submits normalized 6-char code', async () => {
    const wrapper = mount(CloudAuthCard, {
      props: {
        modelValue: 'login',
      },
    })

    // Default is Owner login form.
    expect(wrapper.find('[data-testid="cloud-login-form"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="cloud-cashier-code-form"]').exists()).toBe(false)

    // Switch to Kasir (Kode).
    await wrapper.find('[data-testid="login-role-cashier"]').trigger('click')
    expect(wrapper.find('[data-testid="cloud-cashier-code-form"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="cloud-login-form"]').exists()).toBe(false)

    const codeInput = wrapper.find('[data-testid="cashier-code-input"]')
    await codeInput.setValue('ab-34 cd99')
    expect(codeInput.element.value).toBe('AB34CD')

    const deviceInput = wrapper.find('[data-testid="cashier-device-name-input"]')
    await deviceInput.setValue('HP Kasir 1')

    await wrapper.find('form').trigger('submit.prevent')

    const emitted = wrapper.emitted('cashier-code-submit')
    expect(emitted).toBeTruthy()
    expect(emitted[0][0]).toEqual({
      code: 'AB34CD',
      deviceName: 'HP Kasir 1',
    })
  })

  it('starts directly in Kasir mode when initialLoginRole is cashier', () => {
    const wrapper = mount(CloudAuthCard, {
      props: {
        modelValue: 'login',
        initialLoginRole: 'cashier',
      },
    })

    expect(wrapper.find('[data-testid="cloud-cashier-code-form"]').exists()).toBe(true)
  })

  it('describes cashier code error codes in Indonesian', () => {
    expect(describeCashierCodeLoginError({ status: 422, code: 'CASHIER_CODE_INVALID' }).message).toContain(
      'Kode login kasir salah',
    )
    expect(describeCashierCodeLoginError({ status: 409, code: 'CASHIER_CODE_ALREADY_USED' }).message).toContain(
      'sudah pernah digunakan',
    )
    expect(describeCashierCodeLoginError({ status: 410, code: 'CASHIER_CODE_EXPIRED' }).message).toContain(
      'kedaluwarsa',
    )
    expect(describeCashierCodeLoginError({ status: 0, code: 'NETWORK_ERROR' }).message).toContain(
      'Koneksi internet',
    )
  })
})
