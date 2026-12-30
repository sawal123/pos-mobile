<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import BaseButton from '@/components/base/BaseButton.vue'
import ReceiptContent from '@/components/receipt/ReceiptContent.vue'
import {
  MAX_ADDRESS_LENGTH,
  MAX_FOOTER_LENGTH,
  normalizeReceiptSettings,
  prepareReceiptLogo,
  receiptLogoDataUrl,
} from '@/services/printer/receiptSettings'
import { useBusinessStore } from '@/stores/businessStore'
import { useReceiptStore } from '@/stores/receiptStore'
import { useCloudSessionStore } from '@/stores/cloudSessionStore'
import { apiRequest } from '@/services/cloud/apiClient'

const store = useReceiptStore()
const business = useBusinessStore()
const cloudStore = useCloudSessionStore()
const draft = ref(normalizeReceiptSettings(store.$state))
const processing = ref(false)
const error = ref('')
const feedback = ref('')
const showPreview = ref(false)
const logoInputRef = ref(null)
const logoUrl = computed(() => receiptLogoDataUrl(draft.value.logo))

function triggerLogoPicker() {
  if (processing.value) return
  logoInputRef.value?.click()
}
let logoVersion = 0
onBeforeUnmount(() => {
  logoVersion += 1
})
watch(
  draft,
  () => {
    feedback.value = ''
  },
  { deep: true, flush: 'sync' },
)
watch(
  () => store.$state,
  (settings) => {
    draft.value = normalizeReceiptSettings(settings)
  },
  { deep: true, flush: 'sync' },
)
const preview = {
  id: 'CONTOH',
  invoiceNumber: 'CONTOH',
  customer: 'Pelanggan',
  createdAt: new Date().toISOString(),
  status: 'paid',
  paymentMethod: 'cash',
  items: [{ name: 'Contoh Produk', qty: 1, price: 10000 }],
  subtotal: 10000,
  total: 10000,
}

async function selectLogo(event) {
  const input = event.target
  const file = input.files?.[0]
  if (!file) return
  const version = ++logoVersion
  processing.value = true
  error.value = ''
  feedback.value = ''
  try {
    const logo = await prepareReceiptLogo(file)
    if (version === logoVersion) draft.value.logo = logo
  } catch (failure) {
    if (version === logoVersion) error.value = failure.message || 'Logo tidak dapat diproses.'
  } finally {
    if (version === logoVersion) processing.value = false
    input.value = ''
  }
}

async function save() {
  if (processing.value) return
  store.saveSettings(draft.value)
  draft.value = normalizeReceiptSettings(store.$state)
  error.value = ''
  feedback.value = 'Pengaturan struk berhasil disimpan.'

  if (cloudStore.isLinked && cloudStore.selectedBusiness?.id) {
    try {
      await apiRequest(`/api/mobile/businesses/${cloudStore.selectedBusiness.id}/receipt-settings`, {
        method: 'PATCH',
        body: {
          logo: draft.value.logo,
          address: draft.value.address,
          footer: draft.value.footer,
        },
      })
      feedback.value = 'Pengaturan struk berhasil disimpan dan disinkronkan ke Cloud database.'
    } catch {
      feedback.value = 'Pengaturan struk disimpan di penyimpanan lokal (sementara).'
    }
  } else {
    feedback.value = 'Pengaturan struk berhasil disimpan di penyimpanan lokal perangkat.'
  }
}
</script>

<template>
  <form class="space-y-5" data-testid="receipt-settings-panel" @submit.prevent="save">
    <!-- Top Header with Inline Sync Pill -->
    <div class="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
      <p class="text-xs text-ink-secondary">
        Atur logo, alamat, dan pesan footer struk belanja.
      </p>
      <span
        v-if="cloudStore.isLinked"
        class="inline-flex w-fit items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-[11px] font-semibold text-emerald-700 border border-emerald-200/70 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/50"
      >
        <span class="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
        <span>Tersinkron · Cloud</span>
      </span>
      <span
        v-else
        class="inline-flex w-fit items-center gap-1.5 rounded-full bg-zinc-100 px-3 py-1 text-[11px] font-semibold text-zinc-600 border border-zinc-200/80 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700"
      >
        <span class="h-1.5 w-1.5 rounded-full bg-amber-500" />
        <span>Tersimpan Lokal</span>
      </span>
    </div>

    <!-- Logo Struk (Opsional) -->
    <div class="space-y-2">
      <label for="receipt-logo" class="block text-sm font-semibold text-ink-primary dark:text-white">
        Logo Struk <span class="font-normal text-ink-secondary">(Opsional)</span>
      </label>

      <input
        id="receipt-logo"
        ref="logoInputRef"
        type="file"
        accept="image/png,image/jpeg,image/webp"
        :disabled="processing"
        aria-describedby="receipt-logo-help"
        class="sr-only"
        data-testid="receipt-logo-input"
        @change="selectLogo"
      />

      <div
        class="flex flex-col gap-3 rounded-2xl border border-dashed border-zinc-300/90 bg-surface/60 p-3.5 sm:flex-row sm:items-center sm:justify-between dark:border-slate-700 dark:bg-slate-800/40"
      >
        <div class="flex items-center gap-3.5 min-w-0">
          <div
            class="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-zinc-200/90 bg-white p-1.5 shadow-2xs dark:border-slate-700 dark:bg-slate-900"
          >
            <img
              v-if="logoUrl"
              :src="logoUrl"
              alt="Pratinjau logo struk hitam-putih"
              class="max-h-full max-w-full object-contain"
              data-testid="receipt-logo-preview"
            />
            <svg
              v-else
              class="h-5 w-5 text-zinc-400 dark:text-slate-500"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.8"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
              <circle cx="8.5" cy="8.5" r="1.5" />
              <polyline points="21 15 16 10 5 21" />
            </svg>
          </div>
          <div class="min-w-0">
            <p class="text-sm font-semibold text-ink-primary dark:text-white truncate">
              {{ processing ? 'Memproses logo...' : logoUrl ? 'Logo siap dicetak' : 'Belum ada logo dipilih' }}
            </p>
            <p id="receipt-logo-help" class="mt-0.5 text-xs text-ink-secondary">
              PNG, JPG, WebP · Maks. 2 MB (otomatis hitam-putih)
            </p>
          </div>
        </div>

        <div class="flex items-center gap-2 shrink-0">
          <button
            v-if="logoUrl"
            type="button"
            :disabled="processing"
            data-testid="remove-receipt-logo"
            class="inline-flex h-9 items-center justify-center rounded-xl px-3 text-xs font-semibold text-rose-600 transition hover:bg-rose-50 disabled:opacity-50 cursor-pointer dark:text-rose-400 dark:hover:bg-rose-950/40"
            @click="draft.logo = null"
          >
            Hapus
          </button>
          <button
            type="button"
            :disabled="processing"
            class="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-zinc-200/90 bg-white px-3.5 text-xs font-semibold text-primary shadow-2xs transition hover:bg-zinc-50 active:scale-[0.98] disabled:opacity-50 cursor-pointer dark:border-slate-700 dark:bg-slate-800 dark:text-indigo-400"
            @click="triggerLogoPicker"
          >
            <svg
              class="h-3.5 w-3.5 shrink-0"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2.2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="17 8 12 3 7 8" />
              <line x1="12" y1="3" x2="12" y2="15" />
            </svg>
            <span>{{ logoUrl ? 'Ganti Logo' : 'Pilih Logo' }}</span>
          </button>
        </div>
      </div>
    </div>

    <!-- Alamat Toko (Opsional) -->
    <div>
      <label for="receipt-address" class="mb-1.5 block text-sm font-semibold text-ink-primary dark:text-white">
        Alamat Toko <span class="font-normal text-ink-secondary">(Opsional)</span>
      </label>
      <textarea
        id="receipt-address"
        v-model="draft.address"
        rows="2"
        :maxlength="MAX_ADDRESS_LENGTH"
        class="w-full rounded-xl border border-zinc-200/90 bg-card px-3.5 py-2.5 text-sm text-ink-primary transition focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15 dark:border-slate-700 dark:text-white"
        placeholder="Contoh: Jl. Sudirman No. 12, Jakarta"
        data-testid="receipt-address-input"
      />
    </div>

    <!-- Catatan Footer (Opsional) -->
    <div>
      <label for="receipt-footer" class="mb-1.5 block text-sm font-semibold text-ink-primary dark:text-white">
        Catatan Footer <span class="font-normal text-ink-secondary">(Opsional)</span>
      </label>
      <textarea
        id="receipt-footer"
        v-model="draft.footer"
        rows="2"
        :maxlength="MAX_FOOTER_LENGTH"
        class="w-full rounded-xl border border-zinc-200/90 bg-card px-3.5 py-2.5 text-sm text-ink-primary transition focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15 dark:border-slate-700 dark:text-white"
        placeholder="Contoh: Terima kasih sudah berbelanja!"
        data-testid="receipt-footer-input"
      />
    </div>

    <p v-if="error" role="alert" class="text-xs font-medium text-rose-600" data-testid="receipt-settings-error">
      {{ error }}
    </p>

    <!-- Footer Action Bar -->
    <div
      class="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-200/80 pt-4 dark:border-slate-800"
    >
      <button
        type="button"
        :disabled="processing"
        class="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-zinc-200/90 bg-white px-4 text-sm font-semibold text-ink-primary shadow-2xs transition hover:bg-zinc-50 active:scale-[0.98] disabled:opacity-50 cursor-pointer dark:border-slate-700 dark:bg-slate-800 dark:text-white"
        @click="showPreview = !showPreview"
      >
        <svg
          class="h-4 w-4 shrink-0 text-ink-secondary"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
          <circle cx="12" cy="12" r="3" />
        </svg>
        <span>{{ showPreview ? 'Tutup Pratinjau' : 'Pratinjau Struk' }}</span>
      </button>

      <button
        type="submit"
        :disabled="processing"
        data-testid="save-receipt-settings"
        class="inline-flex h-10 items-center justify-center rounded-xl bg-primary px-5 text-sm font-semibold text-white shadow-xs transition hover:bg-primary-light active:scale-[0.98] disabled:opacity-50 cursor-pointer"
      >
        Simpan Pengaturan
      </button>
    </div>

    <p
      v-if="feedback"
      role="status"
      class="text-xs font-semibold text-emerald-700 dark:text-emerald-400"
      data-testid="receipt-settings-feedback"
    >
      {{ feedback }}
    </p>

    <ReceiptContent
      v-if="showPreview"
      :transaction="preview"
      :business="business"
      :receipt-settings="draft"
    />
  </form>
</template>
