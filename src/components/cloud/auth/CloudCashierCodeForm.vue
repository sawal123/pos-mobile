<script setup>
import { ref, computed } from 'vue'

import BaseButton from '@/components/base/BaseButton.vue'
import AppIcon from '@/components/base/AppIcon.vue'
import { defaultDeviceName } from '@/services/cloud/devicePairingService'

const CODE_LENGTH = 6

const props = defineProps({
  loading: {
    type: Boolean,
    default: false,
  },
  errorMessage: {
    type: String,
    default: '',
  },
  disabled: {
    type: Boolean,
    default: false,
  },
})

const emit = defineEmits(['submit', 'switch-to-owner'])

const code = ref('')
const deviceName = ref(defaultDeviceName())

function normalizeCode(raw) {
  return String(raw ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, CODE_LENGTH)
}

function handleCodeInput(event) {
  code.value = normalizeCode(event.target.value)
}

const isFormValid = computed(() => code.value.length === CODE_LENGTH)

function handleSubmit() {
  if (!isFormValid.value || props.loading || props.disabled) {
    return
  }

  emit('submit', {
    code: code.value,
    deviceName: deviceName.value.trim() || defaultDeviceName(),
  })
}
</script>

<template>
  <div class="space-y-5" data-testid="cloud-cashier-code-form">
    <!-- Header -->
    <div class="space-y-1.5 text-center">
      <div class="mx-auto mb-3 flex size-12 items-center justify-center rounded-2xl bg-amber-500/10 text-amber-600 shadow-soft">
        <AppIcon name="shield" class="size-6" />
      </div>
      <h2 class="text-xl font-bold tracking-tight text-ink-primary sm:text-2xl">
        Masuk sebagai Kasir
      </h2>
      <p class="text-xs leading-relaxed text-ink-secondary sm:text-sm">
        Masukkan kode login 6 karakter dari Owner tanpa perlu email atau password.
      </p>
    </div>

    <!-- Error Alert Banner -->
    <div
      v-if="errorMessage"
      id="cashier-code-error"
      role="alert"
      data-testid="cashier-code-error-banner"
      class="flex items-start gap-3 rounded-2xl border border-danger/20 bg-danger/5 p-3.5 text-xs text-danger shadow-soft"
    >
      <div class="mt-0.5 shrink-0">
        <AppIcon name="lock" class="size-4" />
      </div>
      <div class="min-w-0 flex-1 leading-relaxed font-medium">
        {{ errorMessage }}
      </div>
    </div>

    <!-- Form -->
    <form class="space-y-4" @submit.prevent="handleSubmit">
      <!-- Code Field -->
      <div class="space-y-1.5">
        <label
          for="cashier-login-code"
          class="block text-xs font-semibold uppercase tracking-wider text-ink-secondary"
        >
          Kode Login Kasir (6 Karakter)
        </label>
        <input
          id="cashier-login-code"
          :value="code"
          data-testid="cashier-code-input"
          type="text"
          autocomplete="one-time-code"
          autocapitalize="characters"
          spellcheck="false"
          :maxlength="CODE_LENGTH"
          placeholder="XXXXXX"
          :disabled="loading || disabled"
          class="h-14 w-full rounded-2xl border border-zinc-200 bg-white px-4 text-center font-mono text-2xl font-bold tracking-[0.45em] uppercase text-ink-primary outline-none transition placeholder:tracking-[0.35em] placeholder:text-zinc-300 focus:border-primary focus:ring-4 focus:ring-primary/10 disabled:cursor-not-allowed disabled:bg-zinc-50 disabled:opacity-75"
          @input="handleCodeInput"
        />
        <p class="text-[11px] text-ink-secondary">
          Minta kode dari Owner di <strong>Dashboard → Pengguna &amp; Kasir → Kode Login</strong>.
        </p>
      </div>

      <!-- Optional Device Name -->
      <div class="space-y-1.5">
        <label
          for="cashier-device-name"
          class="block text-xs font-semibold uppercase tracking-wider text-ink-secondary"
        >
          Nama Perangkat (Opsional)
        </label>
        <input
          id="cashier-device-name"
          v-model="deviceName"
          data-testid="cashier-device-name-input"
          type="text"
          maxlength="120"
          placeholder="mis. Kasir Depan"
          :disabled="loading || disabled"
          class="h-11 w-full rounded-2xl border border-zinc-200 bg-white px-4 text-sm text-ink-primary outline-none transition placeholder:text-zinc-400 focus:border-primary focus:ring-4 focus:ring-primary/10 disabled:cursor-not-allowed disabled:bg-zinc-50 disabled:opacity-75"
        />
      </div>

      <!-- Submit Button -->
      <BaseButton
        id="cashier-code-login-btn"
        data-testid="cashier-code-submit-button"
        type="submit"
        variant="primary"
        block
        :disabled="!isFormValid || loading || disabled"
      >
        <span v-if="loading" class="inline-flex items-center gap-2">
          <svg class="size-4 animate-spin" viewBox="0 0 24 24" fill="none">
            <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4" />
            <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
          </svg>
          <span>Memverifikasi Kode...</span>
        </span>
        <span v-else>Masuk sebagai Kasir</span>
      </BaseButton>
    </form>

    <!-- Info Box -->
    <div class="rounded-2xl border border-amber-200/70 bg-amber-50/70 p-3 text-[11px] leading-relaxed text-amber-900">
      Perangkat ini akan otomatis terhubung ke cabang toko yang ditentukan oleh Owner setelah kode diverifikasi.
    </div>

    <!-- Switch to Owner -->
    <div class="pt-1 text-center">
      <button
        type="button"
        data-testid="switch-to-owner-login"
        class="text-xs font-semibold text-primary underline-offset-2 hover:underline cursor-pointer"
        @click="emit('switch-to-owner')"
      >
        Masuk sebagai Owner dengan Email &amp; Password
      </button>
    </div>
  </div>
</template>
