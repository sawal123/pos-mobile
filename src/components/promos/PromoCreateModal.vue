<script setup>
import { computed, ref, watch } from 'vue'
import BaseButton from '@/components/base/BaseButton.vue'
import PinConfirmationModal from '@/components/auth/PinConfirmationModal.vue'
import { usePromoStore } from '@/stores/promoStore'
import { useProductStore } from '@/stores/productStore'
import { useCustomerStore } from '@/stores/customerStore'
import { formatCurrency } from '@/utils/formatters'

const props = defineProps({
  open: {
    type: Boolean,
    default: false,
  },
  promo: {
    type: Object,
    default: null,
  },
})

const emit = defineEmits(['close', 'saved'])

const promoStore = usePromoStore()
const productStore = useProductStore()
const customerStore = useCustomerStore()

const isEditing = computed(() => Boolean(props.promo))

const name = ref('')
const code = ref('')
const discountType = ref('fixed') // 'fixed' | 'percent'
const discountValue = ref('')
const minPurchase = ref('')
const maxDiscount = ref('')
const usageLimitTotal = ref('')
const scope = ref('all') // 'all' | 'product' | 'category' | 'customer'
const selectedCategory = ref('')
const selectedCustomer = ref('')
const selectedProductIds = ref([])
const productSearchQuery = ref('')
const startsAt = ref('')
const endsAt = ref('')
const isActive = ref(true)

const errorMessage = ref('')
const showPinModal = ref(false)

function resetForm() {
  name.value = ''
  code.value = ''
  discountType.value = 'fixed'
  discountValue.value = ''
  minPurchase.value = ''
  maxDiscount.value = ''
  usageLimitTotal.value = ''
  scope.value = 'all'
  selectedCategory.value = ''
  selectedCustomer.value = ''
  selectedProductIds.value = []
  productSearchQuery.value = ''
  startsAt.value = ''
  endsAt.value = ''
  isActive.value = true
  errorMessage.value = ''
  showPinModal.value = false
}

function populateForm() {
  if (props.promo) {
    name.value = props.promo.name || ''
    code.value = props.promo.code || ''
    discountType.value = props.promo.discountType || props.promo.discount_type || 'fixed'
    const rawDiscountVal = Number(props.promo.discountValue ?? props.promo.discount_value ?? 0)
    if (discountType.value === 'percent' && rawDiscountVal > 100) {
      discountValue.value = String(Math.min(100, Math.max(1, Math.round(rawDiscountVal / 100))))
    } else {
      discountValue.value =
        props.promo.discountValue !== undefined && props.promo.discountValue !== null
          ? String(props.promo.discountValue)
          : props.promo.discount_value !== undefined && props.promo.discount_value !== null
            ? String(props.promo.discount_value)
            : ''
    }
    minPurchase.value =
      props.promo.minPurchase || props.promo.min_purchase
        ? String(props.promo.minPurchase ?? props.promo.min_purchase)
        : ''
    maxDiscount.value =
      props.promo.maxDiscount || props.promo.max_discount
        ? String(props.promo.maxDiscount ?? props.promo.max_discount)
        : ''

    const limit = props.promo.usageLimitTotal ?? props.promo.usage_limit_total
    usageLimitTotal.value = limit !== null && limit !== undefined && limit !== '' ? String(limit) : ''

    const promoScope = props.promo.scope || 'all'
    scope.value = promoScope === 'item' ? 'product' : promoScope

    const targets = Array.isArray(props.promo.targets) ? props.promo.targets : []

    if (scope.value === 'product') {
      selectedProductIds.value = targets
        .filter(
          (t) =>
            (t.target_type ?? t.targetType) === 'product' ||
            (t.target_type ?? t.targetType) === 'item',
        )
        .map((t) =>
          String(t.target_sync_id ?? t.targetSyncId ?? t.target_id ?? t.targetId ?? t.value ?? ''),
        )
        .filter(Boolean)
    } else {
      selectedProductIds.value = []
    }

    if (scope.value === 'category') {
      const catTarget = targets.find((t) => (t.target_type ?? t.targetType) === 'category')
      selectedCategory.value = catTarget
        ? String(catTarget.target_sync_id ?? catTarget.targetSyncId ?? catTarget.value ?? catTarget.name ?? '')
        : ''
    } else {
      selectedCategory.value = ''
    }

    if (scope.value === 'customer') {
      const custTarget = targets.find((t) => (t.target_type ?? t.targetType) === 'customer')
      selectedCustomer.value = custTarget
        ? String(custTarget.target_sync_id ?? custTarget.targetSyncId ?? custTarget.value ?? '')
        : ''
    } else {
      selectedCustomer.value = ''
    }

    startsAt.value = props.promo.startsAt
      ? String(props.promo.startsAt).split('T')[0]
      : props.promo.starts_at
        ? String(props.promo.starts_at).split('T')[0]
        : ''
    endsAt.value = props.promo.endsAt
      ? String(props.promo.endsAt).split('T')[0]
      : props.promo.ends_at
        ? String(props.promo.ends_at).split('T')[0]
        : ''
    isActive.value = props.promo.status === 'active'
    productSearchQuery.value = ''
    errorMessage.value = ''
    showPinModal.value = false
  } else {
    resetForm()
  }
}

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) {
      populateForm()
    }
  },
  { immediate: true },
)

watch(
  () => props.promo,
  () => {
    if (props.open) {
      populateForm()
    }
  },
  { deep: true },
)

const categories = computed(() => productStore.categories || [])
const customers = computed(() => customerStore.customers || [])
const products = computed(() => productStore.products || [])

const filteredProducts = computed(() => {
  const query = productSearchQuery.value.trim().toLowerCase()
  if (!query) return products.value
  return products.value.filter((p) => {
    const matchName = String(p.name || '').toLowerCase().includes(query)
    const matchCat = String(p.category || '').toLowerCase().includes(query)
    return matchName || matchCat
  })
})

function toggleProductSelection(product) {
  const idStr = String(product.syncId || product.id)
  const legacyIdStr = String(product.id)
  const index = selectedProductIds.value.findIndex(
    (id) => String(id) === idStr || String(id) === legacyIdStr,
  )
  if (index > -1) {
    selectedProductIds.value.splice(index, 1)
  } else {
    selectedProductIds.value.push(idStr)
  }
}

function isProductSelected(product) {
  const idStr = String(product.syncId || product.id)
  const legacyIdStr = String(product.id)
  return selectedProductIds.value.some((id) => String(id) === idStr || String(id) === legacyIdStr)
}

function selectAllFilteredProducts() {
  const idsToAdd = filteredProducts.value.map((p) => String(p.syncId || p.id))
  const newSet = new Set([...selectedProductIds.value, ...idsToAdd])
  selectedProductIds.value = Array.from(newSet)
}

function clearSelectedProducts() {
  selectedProductIds.value = []
}

function handleCodeInput(event) {
  code.value = String(event.target.value || '').toUpperCase().replace(/[^A-Z0-9_-]/g, '')
}

function validateAndProceed() {
  errorMessage.value = ''

  if (!name.value.trim()) {
    errorMessage.value = 'Nama promo wajib diisi.'
    return
  }

  const discVal = Number(discountValue.value)
  if (discountType.value === 'percent') {
    if (!discountValue.value || isNaN(discVal) || discVal < 1 || discVal > 100) {
      errorMessage.value = 'Diskon persentase harus antara 1% sampai 100%.'
      return
    }
  } else if (!discountValue.value || isNaN(discVal) || discVal <= 0) {
    errorMessage.value = 'Nilai diskon harus lebih besar dari 0.'
    return
  }

  if (usageLimitTotal.value !== '' && Number(usageLimitTotal.value) < 1) {
    errorMessage.value = 'Batas kuota penggunaan minimal 1.'
    return
  }

  if (scope.value === 'product' && selectedProductIds.value.length === 0) {
    errorMessage.value = 'Pilih minimal satu menu untuk promo ini.'
    return
  }

  if (scope.value === 'category' && !selectedCategory.value) {
    errorMessage.value = 'Pilih kategori produk untuk promo ini.'
    return
  }

  if (startsAt.value && endsAt.value && new Date(endsAt.value) < new Date(startsAt.value)) {
    errorMessage.value = 'Tanggal selesai tidak boleh sebelum tanggal mulai.'
    return
  }

  // Open Cashier PIN Confirmation modal
  showPinModal.value = true
}

function handlePinConfirmed() {
  showPinModal.value = false

  let targets = []
  if (scope.value === 'category' && selectedCategory.value) {
    targets = [
      {
        target_type: 'category',
        target_sync_id: selectedCategory.value,
        value: selectedCategory.value,
      },
    ]
  } else if (scope.value === 'customer' && selectedCustomer.value) {
    targets = [
      {
        target_type: 'customer',
        target_sync_id: selectedCustomer.value,
        value: selectedCustomer.value,
      },
    ]
  } else if (scope.value === 'product') {
    targets = selectedProductIds.value.map((id) => {
      const prod = products.value.find(
        (p) => String(p.id) === String(id) || String(p.syncId) === String(id),
      )
      return {
        target_type: 'product',
        target_sync_id: String(prod?.syncId ?? prod?.id ?? id),
        target_id: String(prod?.id ?? id),
        name: prod?.name ?? '',
      }
    })
  }

  const promoPayload = {
    name: name.value.trim(),
    code: code.value.trim() ? code.value.trim() : null,
    discountType: discountType.value,
    discountValue: Number(discountValue.value),
    scope: scope.value,
    minPurchase: minPurchase.value ? Number(minPurchase.value) : 0,
    maxDiscount: maxDiscount.value ? Number(maxDiscount.value) : null,
    usageLimitTotal:
      usageLimitTotal.value !== '' && usageLimitTotal.value !== null
        ? Number(usageLimitTotal.value)
        : null,
    status: isActive.value ? 'active' : 'inactive',
    startsAt: startsAt.value ? new Date(`${startsAt.value}T00:00:00`).toISOString() : null,
    endsAt: endsAt.value ? new Date(`${endsAt.value}T23:59:59`).toISOString() : null,
    targets,
  }

  let savedPromo
  if (isEditing.value) {
    const promoId = props.promo.id || props.promo.syncId
    savedPromo = promoStore.updatePromo(promoId, promoPayload)
  } else {
    savedPromo = promoStore.createPromo(promoPayload)
  }

  emit('saved', savedPromo)
  emit('close')
}
</script>

<template>
  <div>
    <!-- Main Promo Modal (Create / Edit) -->
    <div
      v-if="open"
      class="fixed inset-0 z-40 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs animate-in fade-in duration-200"
      @click.self="$emit('close')"
    >
      <div
        class="flex max-h-[90vh] w-full max-w-lg flex-col rounded-3xl border border-zinc-200/80 bg-card shadow-2xl transition-all duration-200 dark:border-slate-700/60 dark:bg-[#1B2133]"
      >
        <!-- Modal Header -->
        <div class="flex items-center justify-between border-b border-zinc-100 p-5 dark:border-slate-800">
          <div class="flex items-center gap-2.5">
            <div
              class="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/10 text-primary dark:bg-indigo-400/10 dark:text-indigo-400"
            >
              <svg
                class="h-5 w-5"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82Z" />
                <line x1="7" y1="7" x2="7.01" y2="7" />
              </svg>
            </div>
            <div>
              <h3 class="text-base font-bold text-ink-primary">
                {{ isEditing ? 'Edit Promo' : 'Buat Promo Baru' }}
              </h3>
              <p class="text-xs text-ink-secondary">
                {{ isEditing ? 'Perbarui aturan diskon atau menu berlaku' : 'Tambah diskon atau voucher belanja' }}
              </p>
            </div>
          </div>
          <button
            type="button"
            class="rounded-xl p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-600 dark:hover:bg-slate-800 dark:hover:text-zinc-200 cursor-pointer"
            @click="$emit('close')"
          >
            <svg
              class="h-5 w-5"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        <!-- Form Body (Scrollable) -->
        <div class="flex-1 space-y-4 overflow-y-auto p-5 text-sm">
          <!-- Error alert -->
          <div
            v-if="errorMessage"
            class="rounded-2xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-600 dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-400"
          >
            {{ errorMessage }}
          </div>

          <!-- Nama Promo -->
          <div>
            <label class="mb-1 block text-xs font-semibold text-ink-secondary">
              Nama Promo <span class="text-rose-500">*</span>
            </label>
            <input
              v-model="name"
              type="text"
              placeholder="Contoh: Diskon Kopi Senja, Happy Hour 20%"
              class="h-11 w-full rounded-2xl border border-zinc-200 bg-white px-3.5 text-sm text-ink-primary outline-none transition placeholder:text-zinc-400 focus:border-primary focus:ring-4 focus:ring-primary/10 dark:border-slate-700/70 dark:bg-[#121624] dark:placeholder:text-slate-500"
            />
          </div>

          <!-- Kode Promo (Opsional) -->
          <div>
            <label class="mb-1 block text-xs font-semibold text-ink-secondary">
              Kode Promo (Opsional)
            </label>
            <input
              :value="code"
              type="text"
              placeholder="Contoh: HEMAT10, SENJA20 (Opsional)"
              class="h-11 w-full font-mono uppercase rounded-2xl border border-zinc-200 bg-white px-3.5 text-sm text-ink-primary outline-none transition placeholder:text-zinc-400 focus:border-primary focus:ring-4 focus:ring-primary/10 dark:border-slate-700/70 dark:bg-[#121624] dark:placeholder:text-slate-500"
              @input="handleCodeInput"
            />
            <p class="mt-1 text-[11px] text-ink-secondary">
              Kosongkan jika promo otomatis berlaku tanpa kode voucher.
            </p>
          </div>

          <!-- Tipe Diskon & Nilai Diskon -->
          <div class="space-y-2">
            <label class="block text-xs font-semibold text-ink-secondary">
              Tipe Diskon <span class="text-rose-500">*</span>
            </label>
            <div class="grid grid-cols-2 gap-2">
              <button
                type="button"
                class="flex h-10 items-center justify-center gap-2 rounded-2xl border text-xs font-bold transition cursor-pointer"
                :class="[
                  discountType === 'fixed'
                    ? 'border-primary bg-primary/10 text-primary dark:border-indigo-400 dark:bg-indigo-500/20 dark:text-indigo-300'
                    : 'border-zinc-200 bg-surface text-ink-secondary hover:border-zinc-300 dark:border-slate-700/70 dark:bg-[#121624]',
                ]"
                @click="discountType = 'fixed'"
              >
                <span>Rp (Nominal)</span>
              </button>
              <button
                type="button"
                class="flex h-10 items-center justify-center gap-2 rounded-2xl border text-xs font-bold transition cursor-pointer"
                :class="[
                  discountType === 'percent'
                    ? 'border-primary bg-primary/10 text-primary dark:border-indigo-400 dark:bg-indigo-500/20 dark:text-indigo-300'
                    : 'border-zinc-200 bg-surface text-ink-secondary hover:border-zinc-300 dark:border-slate-700/70 dark:bg-[#121624]',
                ]"
                @click="
                  () => {
                    discountType = 'percent'
                    errorMessage = ''
                    if (Number(discountValue) > 100 || Number(discountValue) < 1) {
                      discountValue = ''
                    }
                  }
                "
              >
                <span>% (Persentase)</span>
              </button>
            </div>

            <!-- Input Nilai Diskon -->
            <div class="relative mt-2">
              <div
                class="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5 text-xs font-bold text-ink-secondary"
              >
                {{ discountType === 'fixed' ? 'Rp' : '%' }}
              </div>
              <input
                v-model="discountValue"
                type="number"
                :min="discountType === 'percent' ? 1 : 0"
                :max="discountType === 'percent' ? 100 : undefined"
                :step="discountType === 'percent' ? 1 : undefined"
                :placeholder="discountType === 'fixed' ? 'Contoh: 10000' : '1 - 100'"
                class="h-11 w-full rounded-2xl border border-zinc-200 bg-white pl-11 pr-3.5 text-sm font-semibold text-ink-primary outline-none transition placeholder:text-zinc-400 focus:border-primary focus:ring-4 focus:ring-primary/10 dark:border-slate-700/70 dark:bg-[#121624] dark:placeholder:text-slate-500"
              />
            </div>

            <!-- Range Slider 1-100% ketika tipe diskon persen -->
            <div v-if="discountType === 'percent'" class="mt-2 space-y-1.5">
              <div class="flex items-center justify-between text-[11px] text-ink-secondary">
                <span>Pilih rentang diskon</span>
                <span class="font-semibold text-primary">1% – 100%</span>
              </div>
              <input
                :value="Math.min(100, Math.max(1, Number(discountValue) || 1))"
                type="range"
                min="1"
                max="100"
                step="1"
                data-testid="promo-percent-range"
                class="h-2 w-full cursor-pointer appearance-none rounded-lg bg-zinc-200 accent-primary dark:bg-slate-700"
                @input="discountValue = $event.target.value"
              />
            </div>
          </div>

          <!-- Minimal Belanja & Maksimal Potongan -->
          <div class="grid grid-cols-2 gap-3">
            <div>
              <label class="mb-1 block text-xs font-semibold text-ink-secondary">
                Min. Belanja (Rp)
              </label>
              <input
                v-model="minPurchase"
                type="number"
                min="0"
                placeholder="0 (Tanpa syarat)"
                class="h-11 w-full rounded-2xl border border-zinc-200 bg-white px-3 text-sm text-ink-primary outline-none transition placeholder:text-zinc-400 focus:border-primary focus:ring-4 focus:ring-primary/10 dark:border-slate-700/70 dark:bg-[#121624] dark:placeholder:text-slate-500"
              />
            </div>

            <div v-if="discountType === 'percent'">
              <label class="mb-1 block text-xs font-semibold text-ink-secondary">
                Maks. Potongan (Rp)
              </label>
              <input
                v-model="maxDiscount"
                type="number"
                min="0"
                placeholder="Tak terbatas"
                class="h-11 w-full rounded-2xl border border-zinc-200 bg-white px-3 text-sm text-ink-primary outline-none transition placeholder:text-zinc-400 focus:border-primary focus:ring-4 focus:ring-primary/10 dark:border-slate-700/70 dark:bg-[#121624] dark:placeholder:text-slate-500"
              />
            </div>
          </div>

          <!-- Batas Maksimal Penggunaan Promo (Kuota) -->
          <div>
            <div class="flex items-center justify-between mb-1">
              <label class="text-xs font-semibold text-ink-secondary">
                Batas Maksimal Penggunaan (Kuota)
              </label>
              <span class="text-[11px] text-ink-secondary">Opsional</span>
            </div>
            <input
              v-model="usageLimitTotal"
              type="number"
              min="1"
              placeholder="Contoh: 50 (Kosongkan jika tanpa batas)"
              data-testid="input-promo-usage-limit"
              class="h-11 w-full rounded-2xl border border-zinc-200 bg-white px-3.5 text-sm text-ink-primary outline-none transition placeholder:text-zinc-400 focus:border-primary focus:ring-4 focus:ring-primary/10 dark:border-slate-700/70 dark:bg-[#121624] dark:placeholder:text-slate-500"
            />
            <p class="mt-1 text-[11px] text-ink-secondary">
              Promo otomatis tidak dapat digunakan setelah mencapai batas kuota ini.
            </p>
          </div>

          <!-- Cakupan Promo -->
          <div>
            <label class="mb-1 block text-xs font-semibold text-ink-secondary">
              Berlaku Untuk
            </label>
            <div class="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
              <button
                type="button"
                data-testid="scope-all"
                class="h-10 rounded-2xl border text-xs font-bold transition cursor-pointer"
                :class="[
                  scope === 'all'
                    ? 'border-primary bg-primary/10 text-primary dark:border-indigo-400 dark:bg-indigo-500/20 dark:text-indigo-300'
                    : 'border-zinc-200 bg-surface text-ink-secondary hover:border-zinc-300 dark:border-slate-700/70 dark:bg-[#121624]',
                ]"
                @click="scope = 'all'"
              >
                Semua Menu
              </button>
              <button
                type="button"
                data-testid="scope-product"
                class="h-10 rounded-2xl border text-xs font-bold transition cursor-pointer"
                :class="[
                  scope === 'product'
                    ? 'border-primary bg-primary/10 text-primary dark:border-indigo-400 dark:bg-indigo-500/20 dark:text-indigo-300'
                    : 'border-zinc-200 bg-surface text-ink-secondary hover:border-zinc-300 dark:border-slate-700/70 dark:bg-[#121624]',
                ]"
                @click="scope = 'product'"
              >
                Menu Tertentu
              </button>
              <button
                type="button"
                data-testid="scope-category"
                class="h-10 rounded-2xl border text-xs font-bold transition cursor-pointer"
                :class="[
                  scope === 'category'
                    ? 'border-primary bg-primary/10 text-primary dark:border-indigo-400 dark:bg-indigo-500/20 dark:text-indigo-300'
                    : 'border-zinc-200 bg-surface text-ink-secondary hover:border-zinc-300 dark:border-slate-700/70 dark:bg-[#121624]',
                ]"
                @click="scope = 'category'"
              >
                Kategori
              </button>
              <button
                type="button"
                data-testid="scope-customer"
                class="h-10 rounded-2xl border text-xs font-bold transition cursor-pointer"
                :class="[
                  scope === 'customer'
                    ? 'border-primary bg-primary/10 text-primary dark:border-indigo-400 dark:bg-indigo-500/20 dark:text-indigo-300'
                    : 'border-zinc-200 bg-surface text-ink-secondary hover:border-zinc-300 dark:border-slate-700/70 dark:bg-[#121624]',
                ]"
                @click="scope = 'customer'"
              >
                Pelanggan
              </button>
            </div>

            <!-- Pilih Menu jika scope product -->
            <div
              v-if="scope === 'product'"
              class="mt-2.5 space-y-2 rounded-2xl border border-zinc-200/90 bg-zinc-50/70 p-3 dark:border-slate-700/60 dark:bg-[#121624]"
            >
              <div class="flex items-center justify-between gap-2">
                <span class="text-xs font-bold text-ink-primary">
                  Daftar Menu ({{ selectedProductIds.length }} dipilih)
                </span>
                <div class="flex items-center gap-1.5 text-xs">
                  <button
                    type="button"
                    class="font-semibold text-primary hover:underline dark:text-indigo-400 cursor-pointer text-[11px]"
                    @click="selectAllFilteredProducts"
                  >
                    Pilih Semua
                  </button>
                  <span class="text-zinc-300 dark:text-slate-600">|</span>
                  <button
                    type="button"
                    class="font-semibold text-rose-500 hover:underline cursor-pointer text-[11px]"
                    @click="clearSelectedProducts"
                  >
                    Reset
                  </button>
                </div>
              </div>

              <!-- Product Search Bar -->
              <div class="relative">
                <input
                  v-model="productSearchQuery"
                  type="text"
                  placeholder="Cari menu atau kategori..."
                  class="h-9 w-full rounded-xl border border-zinc-200 bg-white px-3 text-xs text-ink-primary outline-none transition placeholder:text-zinc-400 focus:border-primary dark:border-slate-700/70 dark:bg-[#1B2133]"
                />
              </div>

              <!-- Product Checklist Scrollable Container -->
              <div class="max-h-48 overflow-y-auto space-y-1 pr-1 text-xs">
                <div
                  v-for="p in filteredProducts"
                  :key="p.id"
                  class="flex items-center justify-between rounded-xl p-2 transition cursor-pointer select-none"
                  :class="[
                    isProductSelected(p)
                      ? 'bg-primary/10 border border-primary/30 dark:bg-indigo-500/15 dark:border-indigo-500/30'
                      : 'bg-white border border-zinc-200/60 hover:bg-zinc-100 dark:bg-[#1B2133] dark:border-slate-800',
                  ]"
                  @click="toggleProductSelection(p)"
                >
                  <div class="flex items-center gap-2.5 min-w-0">
                    <input
                      type="checkbox"
                      class="h-4 w-4 rounded text-primary focus:ring-primary pointer-events-none cursor-pointer"
                      :checked="isProductSelected(p)"
                    />
                    <div class="min-w-0 truncate">
                      <p class="font-semibold text-ink-primary truncate">{{ p.name }}</p>
                      <p class="text-[10px] text-ink-secondary truncate">
                        {{ p.category }} &bull; {{ formatCurrency(p.price) }}
                      </p>
                    </div>
                  </div>
                </div>
                <p v-if="filteredProducts.length === 0" class="py-3 text-center text-[11px] text-ink-secondary">
                  Tidak ada menu yang sesuai pencarian.
                </p>
              </div>
            </div>

            <!-- Pilih Kategori jika scope category -->
            <div v-if="scope === 'category'" class="mt-2">
              <select
                v-model="selectedCategory"
                class="h-11 w-full rounded-2xl border border-zinc-200 bg-white px-3 text-sm text-ink-primary outline-none transition focus:border-primary focus:ring-4 focus:ring-primary/10 dark:border-slate-700/70 dark:bg-[#121624]"
              >
                <option value="" disabled>-- Pilih Kategori --</option>
                <option v-for="cat in categories" :key="cat" :value="cat">
                  {{ cat }}
                </option>
              </select>
            </div>

            <!-- Pilih Pelanggan jika scope customer -->
            <div v-if="scope === 'customer'" class="mt-2">
              <select
                v-model="selectedCustomer"
                class="h-11 w-full rounded-2xl border border-zinc-200 bg-white px-3 text-sm text-ink-primary outline-none transition focus:border-primary focus:ring-4 focus:ring-primary/10 dark:border-slate-700/70 dark:bg-[#121624]"
              >
                <option value="">-- Semua Pelanggan Terdaftar (Member) --</option>
                <option v-for="cust in customers" :key="cust.id" :value="cust.syncId || cust.id">
                  {{ cust.name }}{{ cust.phone ? ` (${cust.phone})` : '' }}
                </option>
              </select>
              <p class="mt-1 text-[11px] text-ink-secondary">
                Pilih pelanggan tertentu atau biarkan "Semua Pelanggan Terdaftar" untuk seluruh member.
              </p>
            </div>
          </div>

          <!-- Periode Promo (Tanggal Mulai & Selesai) -->
          <div class="grid grid-cols-2 gap-3">
            <div>
              <label class="mb-1 block text-xs font-semibold text-ink-secondary">
                Tanggal Mulai (Opsional)
              </label>
              <input
                v-model="startsAt"
                type="date"
                class="h-11 w-full rounded-2xl border border-zinc-200 bg-white px-3 text-xs text-ink-primary outline-none transition focus:border-primary focus:ring-4 focus:ring-primary/10 dark:border-slate-700/70 dark:bg-[#121624]"
              />
            </div>
            <div>
              <label class="mb-1 block text-xs font-semibold text-ink-secondary">
                Tanggal Berakhir (Opsional)
              </label>
              <input
                v-model="endsAt"
                type="date"
                class="h-11 w-full rounded-2xl border border-zinc-200 bg-white px-3 text-xs text-ink-primary outline-none transition focus:border-primary focus:ring-4 focus:ring-primary/10 dark:border-slate-700/70 dark:bg-[#121624]"
              />
            </div>
          </div>

          <!-- Status Aktif Langsung -->
          <label class="flex items-center gap-3 rounded-2xl border border-zinc-200/80 bg-surface p-3 cursor-pointer dark:border-slate-700/60 dark:bg-[#121624]">
            <input
              v-model="isActive"
              type="checkbox"
              class="h-4 w-4 rounded text-primary focus:ring-primary cursor-pointer"
            />
            <div class="flex-1">
              <p class="text-xs font-bold text-ink-primary">Aktifkan Sekarang</p>
              <p class="text-[11px] text-ink-secondary">Promo langsung dapat digunakan saat transaksi POS.</p>
            </div>
          </label>
        </div>

        <!-- Footer Actions -->
        <div class="flex items-center justify-between border-t border-zinc-100 p-4 dark:border-slate-800">
          <button
            type="button"
            class="rounded-xl px-4 py-2.5 text-xs font-semibold text-ink-secondary hover:bg-zinc-100 dark:hover:bg-slate-800 cursor-pointer"
            @click="$emit('close')"
          >
            Batal
          </button>
          <BaseButton
            variant="primary"
            class="gap-1.5"
            data-testid="submit-promo-btn"
            @click="validateAndProceed"
          >
            <svg
              class="h-4 w-4"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
              <path d="M7 11V7a5 5 0 0 1 10 0v4" />
            </svg>
            <span>Verifikasi PIN & Simpan</span>
          </BaseButton>
        </div>
      </div>
    </div>

    <!-- PIN Confirmation Step -->
    <PinConfirmationModal
      :open="showPinModal"
      title="Otorisasi PIN Kasir"
      :subtitle="isEditing ? 'Konfirmasi PIN kasir untuk memperbarui promo ini.' : 'Konfirmasi PIN kasir untuk membuat promo ini.'"
      @close="showPinModal = false"
      @confirmed="handlePinConfirmed"
    />
  </div>
</template>
