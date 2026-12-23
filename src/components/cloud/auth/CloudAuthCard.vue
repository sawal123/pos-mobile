<script setup>
import { ref, watch } from 'vue'

import CloudLoginForm from './CloudLoginForm.vue'
import CloudCashierCodeForm from './CloudCashierCodeForm.vue'
import CloudRegisterForm from './CloudRegisterForm.vue'
import CloudForgotPasswordForm from './CloudForgotPasswordForm.vue'
import CloudResetPasswordForm from './CloudResetPasswordForm.vue'

const props = defineProps({
  modelValue: {
    type: String,
    default: 'login',
    validator: (val) => ['login', 'register', 'forgot', 'reset'].includes(val),
  },
  loading: {
    type: Boolean,
    default: false,
  },
  errorMessage: {
    type: String,
    default: '',
  },
  successMessage: {
    type: String,
    default: '',
  },
  disabled: {
    type: Boolean,
    default: false,
  },
  initialEmail: {
    type: String,
    default: '',
  },
  initialName: {
    type: String,
    default: '',
  },
  initialBusinessName: {
    type: String,
    default: '',
  },
  initialLoginRole: {
    type: String,
    default: 'owner',
    validator: (val) => ['owner', 'cashier'].includes(val),
  },
})

const emit = defineEmits([
  'update:modelValue',
  'tab-change',
  'login-role-change',
  'login-submit',
  'cashier-code-submit',
  'register-submit',
  'forgot-submit',
  'reset-submit',
  'google-click',
  'forgot-password',
  'go-to-reset',
  'back-to-login',
  'back-to-forgot',
  'offline',
])

const currentTab = ref(props.modelValue)
const loginRole = ref(props.initialLoginRole)

watch(
  () => props.modelValue,
  (val) => {
    currentTab.value = val
  },
)

watch(
  () => props.initialLoginRole,
  (val) => {
    if (val === 'owner' || val === 'cashier') {
      loginRole.value = val
    }
  },
)

function setTab(tab) {
  currentTab.value = tab
  emit('update:modelValue', tab)
  emit('tab-change', tab)
}

function setLoginRole(role) {
  loginRole.value = role
  if (role === 'cashier' && currentTab.value !== 'login') {
    setTab('login')
  }
  emit('login-role-change', role)
}

function handleLoginSubmit(payload) {
  emit('login-submit', payload)
}

function handleCashierCodeSubmit(payload) {
  emit('cashier-code-submit', payload)
}

function handleRegisterSubmit(payload) {
  emit('register-submit', payload)
}

function handleForgotSubmit(payload) {
  emit('forgot-submit', payload)
}

function handleResetSubmit(payload) {
  emit('reset-submit', payload)
}

function handleGoogleClick() {
  emit('google-click')
}

function handleForgotPassword(payload) {
  setTab('forgot')
  emit('forgot-password', payload)
}

function handleGoToReset() {
  setTab('reset')
  emit('go-to-reset')
}

function handleBackToLogin() {
  setTab('login')
  emit('back-to-login')
}

function handleBackToForgot() {
  setTab('forgot')
  emit('back-to-forgot')
}

function handleOffline() {
  emit('offline')
}
</script>

<template>
  <div
    class="w-full max-w-md mx-auto rounded-3xl border border-zinc-200/80 bg-white p-6 shadow-card transition-all sm:p-8"
    data-testid="cloud-auth-card"
  >
    <!-- Segmented Tab Switcher -->
    <div
      v-if="currentTab === 'login' || currentTab === 'register'"
      class="mb-6 grid grid-cols-2 rounded-2xl bg-zinc-100/80 p-1.5"
      role="tablist"
      aria-label="Mode Autentikasi"
    >
      <button
        id="cloud-tab-login"
        type="button"
        role="tab"
        :aria-selected="currentTab === 'login'"
        data-testid="auth-tab-login"
        :class="[
          'h-10 rounded-xl text-xs font-bold transition-all sm:text-sm',
          currentTab === 'login'
            ? 'bg-white text-ink-primary shadow-soft'
            : 'text-ink-secondary hover:text-ink-primary',
        ]"
        @click="setTab('login')"
      >
        Masuk
      </button>
      <button
        id="cloud-tab-register"
        type="button"
        role="tab"
        :aria-selected="currentTab === 'register'"
        data-testid="auth-tab-register"
        :class="[
          'h-10 rounded-xl text-xs font-bold transition-all sm:text-sm',
          currentTab === 'register'
            ? 'bg-white text-ink-primary shadow-soft'
            : 'text-ink-secondary hover:text-ink-primary',
        ]"
        @click="setTab('register')"
      >
        Daftar
      </button>
    </div>

    <!-- Role Switcher (Owner vs Kasir) on Login tab -->
    <div
      v-if="currentTab === 'login'"
      class="mb-4 grid grid-cols-2 gap-1.5 rounded-2xl border border-zinc-200/80 bg-zinc-50 p-1"
      role="tablist"
      aria-label="Pilih Peran Login"
      data-testid="login-role-switcher"
    >
      <button
        id="login-role-owner-btn"
        type="button"
        role="tab"
        :aria-selected="loginRole === 'owner'"
        data-testid="login-role-owner"
        :class="[
          'h-9 rounded-xl text-xs font-bold transition-all cursor-pointer',
          loginRole === 'owner'
            ? 'bg-primary text-white shadow-xs'
            : 'text-ink-secondary hover:text-ink-primary',
        ]"
        @click="setLoginRole('owner')"
      >
        Owner
      </button>
      <button
        id="login-role-cashier-btn"
        type="button"
        role="tab"
        :aria-selected="loginRole === 'cashier'"
        data-testid="login-role-cashier"
        :class="[
          'h-9 rounded-xl text-xs font-bold transition-all cursor-pointer',
          loginRole === 'cashier'
            ? 'bg-amber-500 text-white shadow-xs'
            : 'text-ink-secondary hover:text-ink-primary',
        ]"
        @click="setLoginRole('cashier')"
      >
        Kasir (Kode)
      </button>
    </div>

    <!-- Tab Contents -->
    <div class="transition-opacity duration-200">
      <CloudCashierCodeForm
        v-if="currentTab === 'login' && loginRole === 'cashier'"
        :loading="loading"
        :error-message="errorMessage"
        :disabled="disabled"
        @submit="handleCashierCodeSubmit"
        @switch-to-owner="setLoginRole('owner')"
      />

      <CloudLoginForm
        v-else-if="currentTab === 'login'"
        :loading="loading"
        :error-message="errorMessage"
        :disabled="disabled"
        :initial-email="initialEmail"
        @submit="handleLoginSubmit"
        @switch-tab="setTab"
        @google-click="handleGoogleClick"
        @forgot-password="handleForgotPassword"
      />

      <CloudRegisterForm
        v-else-if="currentTab === 'register'"
        :loading="loading"
        :error-message="errorMessage"
        :disabled="disabled"
        :initial-email="initialEmail"
        :initial-name="initialName"
        :initial-business-name="initialBusinessName"
        @submit="handleRegisterSubmit"
        @switch-tab="setTab"
        @google-click="handleGoogleClick"
      />

      <CloudForgotPasswordForm
        v-else-if="currentTab === 'forgot'"
        :loading="loading"
        :error-message="errorMessage"
        :success-message="successMessage"
        :disabled="disabled"
        :initial-email="initialEmail"
        @submit="handleForgotSubmit"
        @go-to-reset="handleGoToReset"
        @back-to-login="handleBackToLogin"
        @offline="handleOffline"
      />

      <CloudResetPasswordForm
        v-else-if="currentTab === 'reset'"
        :loading="loading"
        :error-message="errorMessage"
        :success-message="successMessage"
        :disabled="disabled"
        :initial-email="initialEmail"
        @submit="handleResetSubmit"
        @back-to-forgot="handleBackToForgot"
        @back-to-login="handleBackToLogin"
      />
    </div>
  </div>
</template>
