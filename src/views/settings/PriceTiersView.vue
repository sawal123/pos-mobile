<script setup>
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'

import AppIcon from '@/components/base/AppIcon.vue'
import BaseBadge from '@/components/base/BaseBadge.vue'
import BaseButton from '@/components/base/BaseButton.vue'
import BaseCard from '@/components/base/BaseCard.vue'
import BaseInput from '@/components/base/BaseInput.vue'
import BaseModal from '@/components/base/BaseModal.vue'
import { useCloudSessionStore } from '@/stores/cloudSessionStore'
import { usePriceTierStore } from '@/stores/priceTierStore'
import {
  createPriceTier,
  deletePriceTier,
  fetchPriceTiers,
  togglePriceTier,
  updatePriceTier,
} from '@/services/cloud/priceTierApiService'
import { calculateMarkupPrice } from '@/utils/priceTierPricing'
import { formatCurrency } from '@/utils/formatters'

const DEFAULT_PRESETS = [
  { name: 'GrabFood', code: 'grabfood', markup_type: 'percent', markup_value: 20, rounding_unit: 500 },
  { name: 'GoFood', code: 'gofood', markup_type: 'percent', markup_value: 20, rounding_unit: 500 },
  { name: 'ShopeeFood', code: 'shopeefood', markup_type: 'percent', markup_value: 20, rounding_unit: 500 },
  { name: 'Grosir', code: 'grosir', markup_type: 'percent', markup_value: -10, rounding_unit: 500 },
]

const PERCENT_QUICK_VALUES = [10, 20, 25, 30]
const FIXED_QUICK_VALUES = [2000, 3000, 5000, 10000]
const ROUNDING_OPTIONS = [
  { value: 0, label: 'Tanpa' },
  { value: 100, label: 'Rp 100' },
  { value: 500, label: 'Rp 500' },
  { value: 1000, label: 'Rp 1.000' },
]

const router = useRouter()
const cloudStore = useCloudSessionStore()
const priceTierStore = usePriceTierStore()

const loading = ref(false)
const errorMessage = ref('')
const feedbackMessage = ref('')
const feedbackType = ref('success')
const remotePresets = ref([])

const showFormModal = ref(false)
const showAdvanced = ref(false)
const editingTier = ref(null)
const formSaving = ref(false)
const formError = ref('')
const form = ref({
  name: '',
  code: '',
  markupType: 'percent',
  markupValue: 20,
  roundingUnit: 500,
  sortOrder: 1,
})

const deleteTarget = ref(null)
const deleting = ref(false)
const togglingId = ref(null)

const businessId = computed(() => cloudStore.selectedBusiness?.id ?? null)
const isOwner = computed(() => String(cloudStore.role ?? '').toLowerCase() === 'owner')
const tiers = computed(() =>
  (priceTierStore.tiers || [])
    .filter((t) => t.status !== 'deleted')
    .slice()
    .sort((a, b) => (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0)),
)

const displayPresets = computed(() => {
  return remotePresets.value.length > 0 ? remotePresets.value : DEFAULT_PRESETS
})

const quickValues = computed(() =>
  form.value.markupType === 'fixed' ? FIXED_QUICK_VALUES : PERCENT_QUICK_VALUES,
)

const previewBasePrice = 20000
const previewComputedPrice = computed(() =>
  calculateMarkupPrice(previewBasePrice, {
    markupType: form.value.markupType,
    markupValue: Number(form.value.markupValue) || 0,
    roundingUnit: Number(form.value.roundingUnit) || 0,
  }),
)

function showFeedback(message, type = 'success') {
  feedbackMessage.value = message
  feedbackType.value = type
  setTimeout(() => {
    if (feedbackMessage.value === message) feedbackMessage.value = ''
  }, 4000)
}

function formatMarkupSummary(tier) {
  const val = Number(tier.markupValue ?? 0)
  const sign = val >= 0 ? '+' : ''
  let base = 'Harga Master'
  if (tier.markupType === 'percent') base = `${sign}${val}%`
  else if (tier.markupType === 'fixed') base = `${val >= 0 ? '+' : '-'}${formatCurrency(Math.abs(val))}`

  const round = Number(tier.roundingUnit ?? 0)
  return round > 0 ? `${base} • Bulat ${formatCurrency(round)}` : base
}

async function loadTiers() {
  if (!businessId.value) {
    errorMessage.value = 'Bisnis Cloud aktif tidak ditemukan.'
    return
  }

  loading.value = true
  errorMessage.value = ''
  try {
    const res = await fetchPriceTiers({ businessId: businessId.value })
    if (!res.ok) {
      errorMessage.value = res.error?.message || 'Gagal memuat tingkatan harga.'
      return
    }
    priceTierStore.setTiers(res.tiers)
    remotePresets.value = res.presets
  } finally {
    loading.value = false
  }
}

function openCreateModal(preset = null) {
  editingTier.value = null
  showAdvanced.value = false
  formError.value = ''
  form.value = {
    name: preset?.name ?? '',
    code: preset?.code ?? '',
    markupType: preset?.markup_type ?? preset?.markupType ?? 'percent',
    markupValue: Number(preset?.markup_value ?? preset?.markupValue ?? 20),
    roundingUnit: Number(preset?.rounding_unit ?? preset?.roundingUnit ?? 500),
    sortOrder: tiers.value.length + 1,
  }
  showFormModal.value = true
}

function openEditModal(tier) {
  editingTier.value = tier
  showAdvanced.value = false
  formError.value = ''
  form.value = {
    name: tier.name || '',
    code: tier.code || '',
    markupType: tier.markupType === 'fixed' ? 'fixed' : 'percent',
    markupValue: Number(tier.markupValue ?? 0),
    roundingUnit: Number(tier.roundingUnit ?? 0),
    sortOrder: Number(tier.sortOrder ?? 0),
  }
  showFormModal.value = true
}

function selectMarkupType(type) {
  if (form.value.markupType === type) return
  form.value.markupType = type
  if (type === 'fixed' && Math.abs(Number(form.value.markupValue) || 0) <= 100) {
    form.value.markupValue = 3000
  } else if (type === 'percent' && Math.abs(Number(form.value.markupValue) || 0) > 100) {
    form.value.markupValue = 20
  }
}

async function submitForm() {
  formError.value = ''
  if (!form.value.name.trim()) {
    formError.value = 'Nama tingkatan harga wajib diisi.'
    return
  }

  formSaving.value = true
  try {
    if (editingTier.value) {
      const targetId = editingTier.value.serverId ?? editingTier.value.syncId
      const res = await updatePriceTier({
        businessId: businessId.value,
        priceTierId: targetId,
        payload: form.value,
      })
      if (!res.ok) {
        formError.value = res.error?.message || 'Gagal menyimpan perubahan.'
        return
      }
      if (res.tier) priceTierStore.upsertTier(res.tier)
      showFormModal.value = false
      showFeedback('Tingkatan harga diperbarui.')
    } else {
      const res = await createPriceTier({
        businessId: businessId.value,
        payload: form.value,
      })
      if (!res.ok) {
        formError.value = res.error?.message || 'Gagal menambah tingkatan harga.'
        return
      }
      if (res.tier) priceTierStore.upsertTier(res.tier)
      showFormModal.value = false
      showFeedback('Tingkatan harga ditambahkan.')
    }
  } finally {
    formSaving.value = false
  }
}

async function handleToggle(tier) {
  const targetId = tier.serverId ?? tier.syncId
  togglingId.value = tier.syncId
  try {
    const res = await togglePriceTier({
      businessId: businessId.value,
      priceTierId: targetId,
    })
    if (!res.ok) {
      showFeedback(res.error?.message || 'Gagal mengubah status.', 'error')
      return
    }
    if (res.tier) priceTierStore.upsertTier(res.tier)
    showFeedback(res.tier?.isActive ? `${tier.name} diaktifkan.` : `${tier.name} dinonaktifkan.`)
  } finally {
    togglingId.value = null
  }
}

async function confirmDelete() {
  if (!deleteTarget.value) return
  deleting.value = true
  try {
    const targetId = deleteTarget.value.serverId ?? deleteTarget.value.syncId
    const res = await deletePriceTier({
      businessId: businessId.value,
      priceTierId: targetId,
    })
    if (!res.ok) {
      showFeedback(res.error?.message || 'Gagal menghapus tingkatan harga.', 'error')
      return
    }
    priceTierStore.removeTier(deleteTarget.value.syncId)
    const deletedName = deleteTarget.value.name
    deleteTarget.value = null
    showFeedback(`${deletedName} dihapus.`)
  } finally {
    deleting.value = false
  }
}

onMounted(() => {
  if (isOwner.value && businessId.value) {
    void loadTiers()
  }
})
</script>

<template>
  <div class="w-full space-y-4 pb-28">
    <!-- Clean Header (Rounded Square Back Button per UI rule) -->
    <header class="flex items-center justify-between gap-3">
      <div class="flex items-center gap-3 min-w-0">
        <button
          type="button"
          aria-label="Kembali ke Pengaturan"
          class="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-zinc-200/90 bg-white text-ink-primary shadow-2xs transition hover:bg-zinc-50 active:scale-95 cursor-pointer dark:border-slate-700 dark:bg-slate-800 dark:text-zinc-200"
          @click="router.push({ name: 'settings' })"
        >
          <AppIcon name="chevron-left" class="h-5 w-5" />
        </button>
        <div class="min-w-0 flex-1">
          <h1 class="truncate text-xl font-bold tracking-tight text-ink-primary">Tingkatan Harga</h1>
          <p class="line-clamp-2 text-xs text-ink-secondary">
            Atur channel harga jual seperti GrabFood, GoFood, ShopeeFood, atau Grosir.
          </p>
        </div>
      </div>

      <div v-if="isOwner" class="flex items-center gap-2 shrink-0">
        <button
          type="button"
          aria-label="Muat Ulang"
          title="Muat Ulang"
          :disabled="loading"
          class="flex h-10 w-10 items-center justify-center rounded-2xl border border-zinc-200/90 bg-white text-ink-primary shadow-2xs transition hover:bg-zinc-50 active:scale-95 disabled:opacity-50 cursor-pointer dark:border-slate-700 dark:bg-slate-800 dark:text-zinc-200"
          @click="loadTiers"
        >
          <svg
            class="h-4 w-4"
            :class="{ 'animate-spin': loading }"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            viewBox="0 0 24 24"
            aria-hidden="true"
          >
            <path stroke-linecap="round" stroke-linejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
          </svg>
        </button>
        <button
          type="button"
          data-testid="btn-add-price-tier"
          class="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-xs sm:text-sm font-bold text-white shadow-xs transition hover:bg-primary-light active:scale-95 cursor-pointer"
          @click="openCreateModal()"
        >
          <span>+ Tambah</span>
        </button>
      </div>
    </header>

    <!-- Non-owner guard -->
    <BaseCard v-if="!isOwner" data-testid="price-tiers-owner-guard" class="p-6 text-center space-y-2">
      <p class="text-base font-bold text-ink-primary">Akses Khusus Pemilik</p>
      <p class="text-sm text-ink-secondary">
        Pengelolaan Tingkatan Harga hanya tersedia untuk Pemilik (Owner) yang terhubung ke Cloud.
      </p>
    </BaseCard>

    <template v-else>
      <p
        v-if="feedbackMessage"
        role="status"
        data-testid="price-tiers-feedback"
        class="rounded-2xl px-4 py-3 text-sm font-medium"
        :class="
          feedbackType === 'error'
            ? 'bg-danger/10 text-danger'
            : 'bg-emerald-50 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-200 dark:border-emerald-800'
        "
      >
        {{ feedbackMessage }}
      </p>

      <!-- Template Cepat -->
      <BaseCard class="rounded-3xl p-4 sm:p-5 space-y-3">
        <div class="flex items-center justify-between gap-2">
          <h2 class="text-sm font-bold text-ink-primary">Template Cepat</h2>
          <span class="text-xs text-ink-secondary">Sekali ketuk untuk menambah</span>
        </div>
        <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <button
            v-for="preset in displayPresets"
            :key="preset.code || preset.name"
            type="button"
            class="flex min-h-11 items-center justify-center gap-1.5 rounded-2xl border border-indigo-200/80 bg-indigo-50/45 px-3 py-2 text-xs sm:text-sm font-semibold text-ink-primary transition hover:border-primary/50 hover:bg-indigo-50 active:scale-[0.98] cursor-pointer dark:border-indigo-800/70 dark:bg-indigo-950/35 dark:text-white"
            @click="openCreateModal(preset)"
          >
            <span class="font-bold text-primary">+</span>
            <span class="truncate">{{ preset.name }}</span>
          </button>
        </div>
      </BaseCard>

      <!-- Loading -->
      <BaseCard v-if="loading" class="rounded-3xl p-8 text-center space-y-2">
        <p class="text-sm font-semibold text-ink-primary">Memuat tingkatan harga...</p>
        <p class="text-xs text-ink-secondary">Mengambil data dari server Cloud.</p>
      </BaseCard>

      <!-- Error -->
      <BaseCard v-else-if="errorMessage" class="rounded-3xl p-6 text-center space-y-3 border-danger/30">
        <p class="text-sm font-bold text-danger">Gagal Memuat Data</p>
        <p class="text-xs text-ink-secondary">{{ errorMessage }}</p>
        <BaseButton variant="secondary" size="sm" class="min-h-10 cursor-pointer" @click="loadTiers">
          Coba Lagi
        </BaseButton>
      </BaseCard>

      <!-- Empty State -->
      <BaseCard
        v-else-if="tiers.length === 0"
        data-testid="price-tiers-empty"
        class="rounded-3xl px-6 py-10 sm:py-12 text-center space-y-3"
      >
        <div
          class="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-indigo-50 text-primary dark:bg-indigo-500/15 dark:text-indigo-300"
        >
          <svg class="h-5 w-5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true">
            <path stroke-linecap="round" stroke-linejoin="round" d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z" />
          </svg>
        </div>
        <div class="space-y-1">
          <p class="text-base font-bold text-ink-primary">Belum ada tingkatan harga</p>
          <p class="mx-auto max-w-sm text-xs leading-relaxed text-ink-secondary">
            Pilih template cepat di atas atau tambahkan channel baru untuk membedakan harga jual di kasir.
          </p>
        </div>
        <div class="pt-1">
          <button
            type="button"
            class="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full border border-primary/40 bg-indigo-50/50 px-6 py-2.5 text-sm font-bold text-primary transition hover:bg-indigo-100/70 active:scale-95 cursor-pointer dark:border-indigo-500/40 dark:bg-indigo-950/40 dark:text-indigo-300"
            @click="openCreateModal()"
          >
            <span>+ Tambah Tingkatan Harga</span>
          </button>
        </div>
      </BaseCard>

      <!-- Tier List -->
      <div v-else class="grid grid-cols-1 md:grid-cols-2 gap-3" data-testid="price-tiers-list">
        <BaseCard
          v-for="tier in tiers"
          :key="tier.syncId"
          data-testid="price-tier-card"
          class="rounded-3xl p-4 sm:p-5 flex flex-col justify-between gap-3.5"
        >
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-2">
                <h3 class="text-base font-bold text-ink-primary truncate">{{ tier.name }}</h3>
                <BaseBadge :variant="tier.isActive ? 'success' : 'neutral'">
                  {{ tier.isActive ? 'Aktif' : 'Nonaktif' }}
                </BaseBadge>
              </div>
              <p class="mt-1 text-xs font-semibold text-primary">
                {{ formatMarkupSummary(tier) }}
              </p>
              <p v-if="tier.code" class="mt-0.5 font-mono text-[11px] text-ink-secondary">
                Kode: {{ tier.code }}
              </p>
            </div>
          </div>

          <div class="flex items-center gap-2 border-t border-zinc-100 pt-3 dark:border-slate-800">
            <button
              type="button"
              :disabled="togglingId === tier.syncId"
              :data-testid="`btn-toggle-tier-${tier.syncId}`"
              class="min-h-10 flex-1 rounded-2xl border border-zinc-200/90 bg-white px-3 py-2 text-xs font-semibold text-ink-primary transition hover:bg-zinc-50 active:scale-[0.99] disabled:opacity-50 cursor-pointer dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              @click="handleToggle(tier)"
            >
              {{ tier.isActive ? 'Nonaktifkan' : 'Aktifkan' }}
            </button>
            <button
              type="button"
              :data-testid="`btn-edit-tier-${tier.syncId}`"
              class="min-h-10 rounded-2xl border border-zinc-200/90 bg-white px-3.5 py-2 text-xs font-semibold text-ink-primary transition hover:bg-zinc-50 active:scale-[0.99] cursor-pointer dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              @click="openEditModal(tier)"
            >
              Edit
            </button>
            <button
              type="button"
              :data-testid="`btn-delete-tier-${tier.syncId}`"
              class="min-h-10 rounded-2xl bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-600 transition hover:bg-rose-100 active:scale-[0.99] cursor-pointer dark:bg-rose-950/50 dark:text-rose-300"
              @click="deleteTarget = tier"
            >
              Hapus
            </button>
          </div>
        </BaseCard>
      </div>
    </template>

    <!-- Create / Edit Modal (Image 2 Design) -->
    <BaseModal
      :open="showFormModal"
      :title="editingTier ? 'Ubah Tingkatan Harga' : 'Tambah Tingkatan Harga'"
      @close="showFormModal = false"
    >
      <form class="space-y-4" data-testid="price-tier-form" @submit.prevent="submitForm">
        <p class="-mt-2 text-xs text-ink-secondary">
          Atur markup harga jual khusus untuk channel tertentu
        </p>

        <!-- Nama Channel -->
        <BaseInput
          v-model="form.name"
          label="Nama Channel / Tingkatan"
          placeholder="Contoh: GrabFood, GoFood, Grosir"
          required
          data-testid="tier-name-input"
        />

        <!-- Tipe Markup Segmented Control -->
        <div class="space-y-1.5">
          <span class="block text-xs font-bold text-ink-primary">Tipe Markup</span>
          <div class="grid grid-cols-2 gap-1.5 rounded-2xl bg-indigo-50/70 p-1.5 dark:bg-slate-800/80">
            <button
              type="button"
              class="flex min-h-10 items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs sm:text-sm font-bold transition cursor-pointer"
              :class="
                form.markupType === 'percent'
                  ? 'bg-white text-primary shadow-xs dark:bg-slate-900 dark:text-indigo-300'
                  : 'text-ink-secondary hover:text-ink-primary'
              "
              @click="selectMarkupType('percent')"
            >
              <span>%</span>
              <span>Persen (%)</span>
            </button>
            <button
              type="button"
              class="flex min-h-10 items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs sm:text-sm font-bold transition cursor-pointer"
              :class="
                form.markupType === 'fixed'
                  ? 'bg-white text-primary shadow-xs dark:bg-slate-900 dark:text-indigo-300'
                  : 'text-ink-secondary hover:text-ink-primary'
              "
              @click="selectMarkupType('fixed')"
            >
              <AppIcon name="cash" class="h-4 w-4" />
              <span>Nominal (Rp)</span>
            </button>
          </div>
        </div>

        <!-- Nilai Markup + Quick Pick Chips -->
        <div class="space-y-2">
          <div class="flex items-center justify-between gap-2">
            <label for="tier-markup-value" class="text-xs font-bold text-ink-primary">
              {{ form.markupType === 'fixed' ? 'Nilai Markup (Rp)' : 'Nilai Markup (%)' }}
            </label>
            <span class="text-[11px] text-ink-secondary">Pilih cepat atau ketik angka</span>
          </div>

          <div class="relative">
            <input
              id="tier-markup-value"
              v-model.number="form.markupValue"
              type="number"
              step="any"
              data-testid="tier-markup-value-input"
              class="min-h-12 w-full rounded-2xl border border-zinc-200 bg-white pl-4 pr-11 text-base font-bold text-ink-primary focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            />
            <span class="pointer-events-none absolute inset-y-0 right-4 flex items-center text-sm font-semibold text-ink-secondary">
              {{ form.markupType === 'fixed' ? 'Rp' : '%' }}
            </span>
          </div>

          <div class="grid grid-cols-4 gap-2">
            <button
              v-for="val in quickValues"
              :key="val"
              type="button"
              class="min-h-10 rounded-xl border px-2 py-2 text-xs font-bold transition cursor-pointer"
              :class="
                Number(form.markupValue) === val
                  ? 'border-primary bg-indigo-50/70 text-primary dark:border-indigo-400 dark:bg-indigo-950/40 dark:text-indigo-300'
                  : 'border-zinc-200 bg-white text-ink-primary hover:bg-zinc-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
              "
              @click="form.markupValue = val"
            >
              {{ form.markupType === 'fixed' ? `+${(val / 1000).toFixed(0)}rb` : `+${val}%` }}
            </button>
          </div>
        </div>

        <!-- Pembulatan Harga (2x2 Grid) -->
        <div class="space-y-2">
          <span class="block text-xs font-bold text-ink-primary">Pembulatan Harga</span>
          <div class="grid grid-cols-2 gap-2.5">
            <button
              v-for="opt in ROUNDING_OPTIONS"
              :key="opt.value"
              type="button"
              class="min-h-11 rounded-2xl border px-3 py-2 text-xs sm:text-sm font-semibold transition cursor-pointer"
              :class="
                Number(form.roundingUnit) === opt.value
                  ? 'border-primary bg-indigo-50/70 font-bold text-primary dark:border-indigo-400 dark:bg-indigo-950/40 dark:text-indigo-300'
                  : 'border-zinc-200 bg-white text-ink-primary hover:bg-zinc-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
              "
              @click="form.roundingUnit = opt.value"
            >
              {{ opt.label }}
            </button>
          </div>
        </div>

        <!-- Live Simulation Preview -->
        <div
          class="flex items-center justify-between gap-2 rounded-2xl border border-indigo-100 bg-indigo-50/55 px-4 py-3 text-xs dark:border-indigo-900/60 dark:bg-slate-800/70"
        >
          <span class="flex items-center gap-2 text-ink-secondary min-w-0">
            <AppIcon name="calculator" class="h-4 w-4 shrink-0 text-primary" />
            <span class="truncate">Simulasi harga dasar</span>
          </span>
          <span class="shrink-0 font-bold tabular-nums">
            <span class="text-ink-primary">{{ formatCurrency(previewBasePrice) }}</span>
            <span class="mx-1 text-ink-secondary">&rarr;</span>
            <span class="text-primary">{{ formatCurrency(previewComputedPrice) }}</span>
          </span>
        </div>

        <!-- Collapsible Advanced Options -->
        <div class="border-t border-zinc-100 pt-3 dark:border-slate-800">
          <button
            type="button"
            class="flex w-full items-center justify-between py-1 text-xs font-semibold text-ink-primary cursor-pointer"
            @click="showAdvanced = !showAdvanced"
          >
            <span>Opsi Lanjutan (Kode &amp; Urutan Tampil)</span>
            <svg
              class="h-4 w-4 text-ink-secondary transition-transform"
              :class="{ 'rotate-180': showAdvanced }"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path stroke-linecap="round" stroke-linejoin="round" d="M19 9l-7 7-7-7" />
            </svg>
          </button>

          <div v-if="showAdvanced" class="mt-3 grid grid-cols-2 gap-2.5">
            <BaseInput
              v-model="form.code"
              label="Kode (Opsional)"
              placeholder="grabfood"
            />
            <BaseInput
              v-model.number="form.sortOrder"
              type="number"
              label="Urutan Tampil"
              placeholder="1"
            />
          </div>
        </div>

        <p v-if="formError" class="text-xs font-medium text-danger">{{ formError }}</p>

        <!-- Footer Actions (2-column pills) -->
        <div class="grid grid-cols-2 gap-3 pt-2 border-t border-zinc-100 dark:border-slate-800">
          <button
            type="button"
            class="min-h-11 rounded-full border border-zinc-200 bg-white px-4 py-2.5 text-sm font-semibold text-ink-primary transition hover:bg-zinc-50 active:scale-[0.99] cursor-pointer dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            @click="showFormModal = false"
          >
            Batal
          </button>
          <button
            type="submit"
            :disabled="formSaving"
            data-testid="btn-submit-price-tier"
            class="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full bg-primary px-4 py-2.5 text-sm font-bold text-white shadow-xs transition hover:bg-primary-light active:scale-[0.99] disabled:opacity-50 cursor-pointer"
          >
            <svg class="h-4 w-4 shrink-0" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24" aria-hidden="true">
              <path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7" />
            </svg>
            <span>{{ formSaving ? 'Menyimpan...' : 'Simpan' }}</span>
          </button>
        </div>
      </form>
    </BaseModal>

    <!-- Delete Confirmation Modal -->
    <BaseModal
      :open="Boolean(deleteTarget)"
      title="Hapus Tingkatan Harga"
      @close="deleteTarget = null"
    >
      <div v-if="deleteTarget" class="space-y-4">
        <p class="text-sm text-ink-secondary">
          Hapus <strong class="text-ink-primary">{{ deleteTarget.name }}</strong>? Semua override harga produk pada channel ini juga akan dihapus.
        </p>
        <div class="flex items-center justify-end gap-2">
          <BaseButton variant="secondary" class="min-h-10 cursor-pointer" @click="deleteTarget = null">
            Batal
          </BaseButton>
          <BaseButton
            variant="danger"
            class="min-h-10 cursor-pointer"
            :disabled="deleting"
            data-testid="btn-confirm-delete-tier"
            @click="confirmDelete"
          >
            {{ deleting ? 'Menghapus...' : 'Hapus' }}
          </BaseButton>
        </div>
      </div>
    </BaseModal>
  </div>
</template>
