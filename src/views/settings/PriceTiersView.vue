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

const router = useRouter()
const cloudStore = useCloudSessionStore()
const priceTierStore = usePriceTierStore()

const loading = ref(false)
const errorMessage = ref('')
const feedbackMessage = ref('')
const feedbackType = ref('success')
const presets = ref([])

const showFormModal = ref(false)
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
    presets.value = res.presets
  } finally {
    loading.value = false
  }
}

function openCreateModal(preset = null) {
  editingTier.value = null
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
  formError.value = ''
  form.value = {
    name: tier.name || '',
    code: tier.code || '',
    markupType: tier.markupType || 'none',
    markupValue: Number(tier.markupValue ?? 0),
    roundingUnit: Number(tier.roundingUnit ?? 0),
    sortOrder: Number(tier.sortOrder ?? 0),
  }
  showFormModal.value = true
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
    <!-- Mobile-First Header -->
    <header class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div class="flex items-center gap-3 min-w-0">
        <button
          type="button"
          aria-label="Kembali ke Pengaturan"
          class="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-zinc-200 bg-white text-ink-primary shadow-2xs transition hover:bg-zinc-50 active:scale-95 cursor-pointer dark:border-slate-700 dark:bg-slate-800 dark:text-zinc-200"
          @click="router.push({ name: 'settings' })"
        >
          <AppIcon name="chevron-left" class="h-5 w-5" />
        </button>
        <div class="min-w-0 flex-1">
          <h1 class="truncate text-xl font-black text-ink-primary">Tingkatan Harga</h1>
          <p class="truncate text-xs text-ink-secondary">
            Atur channel harga (GrabFood, GoFood, ShopeeFood, Grosir)
          </p>
        </div>
      </div>

      <div v-if="isOwner" class="flex items-center gap-2 shrink-0">
        <BaseButton
          variant="secondary"
          size="sm"
          class="min-h-10 cursor-pointer"
          :disabled="loading"
          @click="loadTiers"
        >
          Muat Ulang
        </BaseButton>
        <BaseButton
          variant="primary"
          size="sm"
          class="min-h-10 cursor-pointer"
          data-testid="btn-add-price-tier"
          @click="openCreateModal()"
        >
          + Tambah
        </BaseButton>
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

      <!-- Quick Presets -->
      <BaseCard v-if="presets.length > 0" class="p-4 space-y-2.5">
        <p class="text-xs font-bold text-ink-secondary">Template Cepat</p>
        <div class="flex items-center gap-2 overflow-x-auto no-scrollbar">
          <button
            v-for="preset in presets"
            :key="preset.code || preset.name"
            type="button"
            class="min-h-9 shrink-0 rounded-xl border border-indigo-200 bg-indigo-50/70 px-3 py-1.5 text-xs font-semibold text-primary hover:bg-indigo-100/70 active:scale-95 transition cursor-pointer dark:border-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-300"
            @click="openCreateModal(preset)"
          >
            + {{ preset.name }}
          </button>
        </div>
      </BaseCard>

      <!-- Loading -->
      <BaseCard v-if="loading" class="p-8 text-center space-y-2">
        <p class="text-sm font-semibold text-ink-primary">Memuat tingkatan harga...</p>
        <p class="text-xs text-ink-secondary">Mengambil data dari server Cloud.</p>
      </BaseCard>

      <!-- Error -->
      <BaseCard v-else-if="errorMessage" class="p-6 text-center space-y-3 border-danger/30">
        <p class="text-sm font-bold text-danger">Gagal Memuat Data</p>
        <p class="text-xs text-ink-secondary">{{ errorMessage }}</p>
        <BaseButton variant="secondary" size="sm" class="min-h-10 cursor-pointer" @click="loadTiers">
          Coba Lagi
        </BaseButton>
      </BaseCard>

      <!-- Empty -->
      <BaseCard v-else-if="tiers.length === 0" data-testid="price-tiers-empty" class="p-8 text-center space-y-3">
        <p class="text-sm font-bold text-ink-primary">Belum ada tingkatan harga</p>
        <p class="text-xs text-ink-secondary">
          Tambahkan channel seperti GrabFood, GoFood, atau Grosir untuk membedakan harga jual di kasir.
        </p>
        <BaseButton variant="primary" size="sm" class="min-h-10 cursor-pointer" @click="openCreateModal()">
          + Tambah Tingkatan Harga
        </BaseButton>
      </BaseCard>

      <!-- Tier List -->
      <div v-else class="grid grid-cols-1 md:grid-cols-2 gap-3" data-testid="price-tiers-list">
        <BaseCard
          v-for="tier in tiers"
          :key="tier.syncId"
          data-testid="price-tier-card"
          class="p-4 flex flex-col justify-between gap-3"
        >
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-1.5">
                <h2 class="text-base font-bold text-ink-primary truncate">{{ tier.name }}</h2>
                <BaseBadge :variant="tier.isActive ? 'success' : 'neutral'">
                  {{ tier.isActive ? 'Aktif' : 'Nonaktif' }}
                </BaseBadge>
              </div>
              <p class="mt-1 text-xs font-medium text-primary">
                {{ formatMarkupSummary(tier) }}
              </p>
              <p v-if="tier.code" class="mt-0.5 font-mono text-[11px] text-ink-secondary">
                Kode: {{ tier.code }}
              </p>
            </div>
          </div>

          <div class="flex items-center gap-2 border-t border-zinc-100 pt-3 dark:border-slate-800">
            <BaseButton
              variant="secondary"
              size="sm"
              class="min-h-9 flex-1 cursor-pointer"
              :disabled="togglingId === tier.syncId"
              :data-testid="`btn-toggle-tier-${tier.syncId}`"
              @click="handleToggle(tier)"
            >
              {{ tier.isActive ? 'Nonaktifkan' : 'Aktifkan' }}
            </BaseButton>
            <BaseButton
              variant="secondary"
              size="sm"
              class="min-h-9 cursor-pointer"
              :data-testid="`btn-edit-tier-${tier.syncId}`"
              @click="openEditModal(tier)"
            >
              Edit
            </BaseButton>
            <BaseButton
              variant="danger"
              size="sm"
              class="min-h-9 cursor-pointer"
              :data-testid="`btn-delete-tier-${tier.syncId}`"
              @click="deleteTarget = tier"
            >
              Hapus
            </BaseButton>
          </div>
        </BaseCard>
      </div>
    </template>

    <!-- Create / Edit Modal -->
    <BaseModal
      :open="showFormModal"
      :title="editingTier ? 'Ubah Tingkatan Harga' : 'Tambah Tingkatan Harga'"
      @close="showFormModal = false"
    >
      <form class="space-y-3.5" data-testid="price-tier-form" @submit.prevent="submitForm">
        <BaseInput
          v-model="form.name"
          label="Nama Channel / Tingkatan"
          placeholder="Contoh: GrabFood, GoFood, Grosir"
          required
          data-testid="tier-name-input"
        />

        <BaseInput
          v-model="form.code"
          label="Kode (Opsional)"
          placeholder="grabfood"
        />

        <div class="grid grid-cols-2 gap-2.5">
          <div class="space-y-1">
            <label for="tier-markup-type" class="block text-xs font-semibold text-ink-secondary">
              Tipe Markup
            </label>
            <select
              id="tier-markup-type"
              v-model="form.markupType"
              class="w-full min-h-11 rounded-xl border border-zinc-200 bg-white px-3 text-sm text-ink-primary dark:border-slate-700 dark:bg-slate-900"
            >
              <option value="percent">Persen (%)</option>
              <option value="fixed">Nominal (Rp)</option>
              <option value="none">Tanpa Markup</option>
            </select>
          </div>

          <BaseInput
            v-if="form.markupType !== 'none'"
            v-model.number="form.markupValue"
            type="number"
            step="any"
            :label="form.markupType === 'percent' ? 'Nilai (%)' : 'Nilai (Rp)'"
            placeholder="20"
            data-testid="tier-markup-value-input"
          />
        </div>

        <div class="grid grid-cols-2 gap-2.5">
          <div class="space-y-1">
            <label for="tier-rounding-unit" class="block text-xs font-semibold text-ink-secondary">
              Pembulatan
            </label>
            <select
              id="tier-rounding-unit"
              v-model.number="form.roundingUnit"
              class="w-full min-h-11 rounded-xl border border-zinc-200 bg-white px-3 text-sm text-ink-primary dark:border-slate-700 dark:bg-slate-900"
            >
              <option :value="0">Tidak dibulatkan</option>
              <option :value="100">Rp 100</option>
              <option :value="500">Rp 500</option>
              <option :value="1000">Rp 1.000</option>
            </select>
          </div>

          <BaseInput
            v-model.number="form.sortOrder"
            type="number"
            label="Urutan Tampil"
            placeholder="1"
          />
        </div>

        <!-- Live Preview -->
        <div class="rounded-2xl bg-indigo-50/60 p-3 text-xs text-ink-secondary dark:bg-slate-800/70">
          Simulasi harga dasar <strong class="text-ink-primary">{{ formatCurrency(previewBasePrice) }}</strong>
          &rarr; <strong class="text-primary">{{ formatCurrency(previewComputedPrice) }}</strong>
        </div>

        <p v-if="formError" class="text-xs font-medium text-danger">{{ formError }}</p>

        <div class="flex items-center justify-end gap-2 pt-1">
          <BaseButton type="button" variant="secondary" class="min-h-10 cursor-pointer" @click="showFormModal = false">
            Batal
          </BaseButton>
          <BaseButton
            type="submit"
            variant="primary"
            class="min-h-10 cursor-pointer"
            :disabled="formSaving"
            data-testid="btn-submit-price-tier"
          >
            {{ formSaving ? 'Menyimpan...' : 'Simpan' }}
          </BaseButton>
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
