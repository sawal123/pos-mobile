<script setup>
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'

import ProductQrModal from '@/components/products/ProductQrModal.vue'
import VariantCloudLockModal from '@/components/products/VariantCloudLockModal.vue'
import HppCloudLockModal from '@/components/products/HppCloudLockModal.vue'
import VariantManagerModal from '@/components/products/VariantManagerModal.vue'
import IngredientManagerModal from '@/components/products/IngredientManagerModal.vue'
import { useRetailProductCodes } from '@/composables/useRetailProductCodes'

import AppIcon from '@/components/base/AppIcon.vue'
import BaseButton from '@/components/base/BaseButton.vue'
import BaseModal from '@/components/base/BaseModal.vue'
import { useBusinessStore } from '@/stores/businessStore'
import { useProductStore } from '@/stores/productStore'
import { useCloudSessionStore } from '@/stores/cloudSessionStore'
import { useSubscriptionStore } from '@/stores/subscriptionStore'
import { useSyncPullStore } from '@/stores/syncPullStore'
import { useSyncPushStore } from '@/stores/syncPushStore'
import { isPaidTransaction, useTransactionStore } from '@/stores/transactionStore'
import { useVariantStore } from '@/stores/variantStore'
import { formatCurrency } from '@/utils/formatters'

const businessStore = useBusinessStore()
const productStore = useProductStore()
const cloudStore = useCloudSessionStore()
const subscriptionStore = useSubscriptionStore()
const syncPullStore = useSyncPullStore()
const syncPushStore = useSyncPushStore()
const transactionStore = useTransactionStore()
const variantStore = useVariantStore()
const router = useRouter()
const { isRetail, canManageCodes } = useRetailProductCodes()
const qrProduct = ref(null)
const showVariantModal = ref(false)
const showHppModal = ref(false)
const showVariantManagerModal = ref(false)
const showIngredientManagerModal = ref(false)

function handleOpenVariants() {
  if (hasCloudAccess.value) {
    showVariantManagerModal.value = true
  } else {
    showVariantModal.value = true
  }
}

function handleOpenHpp() {
  if (hasCloudAccess.value) {
    showIngredientManagerModal.value = true
  } else {
    showHppModal.value = true
  }
}

function handleOpenProductQr(product) {
  if (!product) return
  if (!product.barcode && canManageCodes.value) {
    productStore.ensureProductBarcode(product.id)
  }
  qrProduct.value = productStore.getProductById(product.id) || product
}

const hasCloudAccess = computed(
  () =>
    subscriptionStore.isPremium === true ||
    subscriptionStore.hasCloudAccess === true ||
    cloudStore.isOperationalCloudAccess === true,
)

function getProductVariantCount(product) {
  return variantStore.getProductVariantGroups(product).length
}

const soldCountByProductKey = computed(() => {
  const byId = new Map()
  const byName = new Map()
  const items = Array.isArray(transactionStore.items) ? transactionStore.items : []

  for (const trx of items) {
    if (!isPaidTransaction(trx) || trx.status === 'void' || trx.voidedAt) continue
    if (!Array.isArray(trx.items)) continue

    for (const item of trx.items) {
      const qty = Number(item.qty ?? item.quantity ?? 0)
      if (!Number.isFinite(qty) || qty <= 0) continue

      const rawId = item.productId ?? item.product_id ?? item.serviceId ?? item.id
      const cleanId =
        typeof rawId === 'string' && rawId.includes('::')
          ? rawId.split('::')[0]
          : rawId
      const syncId = item.syncId ?? item.sync_id

      if (cleanId !== undefined && cleanId !== null && String(cleanId).trim() !== '') {
        const key = String(cleanId).toLowerCase()
        byId.set(key, (byId.get(key) || 0) + qty)
      }
      if (
        syncId !== undefined &&
        syncId !== null &&
        String(syncId).trim() !== '' &&
        String(syncId).toLowerCase() !== String(cleanId ?? '').toLowerCase()
      ) {
        const sKey = String(syncId).toLowerCase()
        byId.set(sKey, (byId.get(sKey) || 0) + qty)
      }

      const itemName = String(item.name ?? item.serviceName ?? '').trim().toLowerCase()
      if (itemName) {
        byName.set(itemName, (byName.get(itemName) || 0) + qty)
      }
    }
  }

  return { byId, byName }
})

function getProductSoldCount(product) {
  if (!product) return 0
  const { byId, byName } = soldCountByProductKey.value
  const idKey =
    product.id !== undefined && product.id !== null ? String(product.id).toLowerCase() : ''
  const syncKey =
    product.syncId !== undefined && product.syncId !== null
      ? String(product.syncId).toLowerCase()
      : product.sync_id !== undefined && product.sync_id !== null
        ? String(product.sync_id).toLowerCase()
        : ''

  if (idKey && byId.has(idKey)) return byId.get(idKey)
  if (syncKey && byId.has(syncKey)) return byId.get(syncKey)

  const nameKey = String(product.name || '').trim().toLowerCase()
  if (nameKey && byName.has(nameKey)) return byName.get(nameKey)

  return 0
}

const isCashier = computed(
  () =>
    cloudStore.role === 'cashier' ||
    cloudStore.isCashierContext === true ||
    cloudStore.pushPolicy?.pushMode === 'cashier_safe',
)

const isLaundry = computed(() => businessStore.normalizedType === 'Laundry')
const products = computed(() => productStore.products)
const categories = computed(() => productStore.categories || [])

// Filter strictly sellable items for the Menu view (persediaan/supplies separated to Stock)
const isSellableProduct = (p) => {
  const sellable = p.isSellable !== undefined ? p.isSellable : p.is_sellable
  return sellable === undefined || sellable === true || sellable === 1 || sellable === '1'
}

const sellableProducts = computed(() => {
  return products.value.filter(isSellableProduct)
})

// Search and filters
const searchQuery = ref('')
const selectedCategory = ref('Semua')
const selectedStatus = ref('all') // 'all' | 'active' | 'inactive'

// Delete modal state
const productToDelete = ref(null)
const brokenImageIds = ref({})

function hasProductImage(product) {
  return Boolean(product?.imageData && !brokenImageIds.value[product.id])
}

function markImageBroken(productId) {
  brokenImageIds.value = {
    ...brokenImageIds.value,
    [productId]: true,
  }
}

onMounted(async () => {
  if (cloudStore.isLinked && cloudStore.isOperationalCloudAccess) {
    await syncPullStore.ensureCatalogLoaded()
  }
})

// Metrics (focused on sellable menu items)
const totalProductsCount = computed(() => sellableProducts.value.length)
const activeProductsCount = computed(() => sellableProducts.value.filter((p) => p.isActive).length)
const totalCategoriesCount = computed(() => categories.value.length)

// Filtered products list (Sellable Menu items only)
const filteredProducts = computed(() => {
  let list = sellableProducts.value

  // Filter by category
  if (selectedCategory.value !== 'Semua') {
    list = list.filter(
      (p) => (p.category || '').toLowerCase() === selectedCategory.value.toLowerCase(),
    )
  }

  // Filter by active status
  if (selectedStatus.value === 'active') {
    list = list.filter((p) => p.isActive)
  } else if (selectedStatus.value === 'inactive') {
    list = list.filter((p) => !p.isActive)
  }

  // Filter by search query (name, category, or sku)
  const q = searchQuery.value.trim().toLowerCase()
  if (q) {
    list = list.filter((p) => {
      const name = (p.name || '').toLowerCase()
      const cat = (p.category || '').toLowerCase()
      const sku = (p.sku || '').toLowerCase()
      const barcode = (p.barcode || '').toLowerCase()
      return name.includes(q) || cat.includes(q) || sku.includes(q) || barcode.includes(q)
    })
  }

  return list
})

function handleToggle(product) {
  if (isCashier.value) return
  productStore.toggleProductActive(product.id)
  void syncPushStore.pushIfOnline()
}

function promptDelete(product) {
  if (isCashier.value) return
  productToDelete.value = product
}

function confirmDelete() {
  if (isCashier.value) return
  if (productToDelete.value) {
    productStore.deleteProduct(productToDelete.value.id)
    productToDelete.value = null
    void syncPushStore.pushIfOnline()
  }
}

function cancelDelete() {
  productToDelete.value = null
}

function goToCreate() {
  if (isCashier.value) return
  router.push({ name: 'product-create' })
}

function goToEdit(product) {
  if (isCashier.value) return
  router.push({ name: 'product-edit', params: { id: product.id } })
}

function goToCategories() {
  router.push({ name: 'categories' })
}

function goToUnits() {
  router.push({ name: 'units' })
}

function resetFilters() {
  searchQuery.value = ''
  selectedCategory.value = 'Semua'
  selectedStatus.value = 'all'
}
</script>

<template>
  <div class="space-y-4 pb-28">
    <!-- Header Minimalist & Clean -->
    <header class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div class="flex items-center gap-3 min-w-0">
        <button
          type="button"
          data-testid="btn-back-to-home"
          class="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-zinc-200/80 bg-white text-ink-primary shadow-xs transition hover:bg-zinc-50 active:scale-95 cursor-pointer dark:border-slate-700/80 dark:bg-slate-800 dark:text-white"
          aria-label="Kembali ke Home"
          @click="router.push('/home')"
        >
          <AppIcon name="chevron-left" class="h-5 w-5" />
        </button>

        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-2">
            <span class="text-[11px] font-bold uppercase tracking-widest text-primary">
              {{ isLaundry ? 'Katalog Layanan' : 'Katalog Menu' }}
            </span>
            <span class="inline-flex h-1.5 w-1.5 rounded-full bg-primary" />
          </div>
          <h1 class="truncate text-xl font-black tracking-tight text-ink-primary sm:text-2xl dark:text-white">
            {{ isLaundry ? 'Daftar Layanan' : 'Menu & Produk Dijual' }}
          </h1>
        </div>
      </div>

      <!-- Action Tools (Varian, HPP & Bahan, Kategori, Satuan) -->
      <div class="flex items-center gap-1.5 overflow-x-auto no-scrollbar sm:overflow-visible sm:flex-wrap shrink-0">
        <!-- Varian Menu (Locked when not Cloud) -->
        <button
          v-if="!isLaundry"
          type="button"
          data-testid="products-variants-btn"
          class="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold shadow-xs transition active:scale-95 cursor-pointer"
          :class="
            hasCloudAccess
              ? 'border-zinc-200/90 bg-white text-ink-primary hover:bg-zinc-50 dark:border-slate-700 dark:bg-slate-800 dark:text-white'
              : 'border-amber-200/90 bg-amber-50/70 text-amber-800 hover:bg-amber-100/70 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-300'
          "
          @click="handleOpenVariants"
        >
          <AppIcon
            :name="hasCloudAccess ? 'variants' : 'lock'"
            class="h-3.5 w-3.5 shrink-0"
            :class="hasCloudAccess ? 'text-primary' : 'text-amber-600 dark:text-amber-400'"
          />
          <span>Varian</span>
          <span
            v-if="!hasCloudAccess"
            class="rounded-md bg-amber-200/80 px-1.5 py-0.2 text-[9px] font-extrabold uppercase tracking-wide text-amber-900 dark:bg-amber-900 dark:text-amber-200"
          >
            Cloud
          </span>
        </button>

        <!-- Hitung HPP & Persediaan Bahan (Locked when not Cloud) -->
        <button
          v-if="!isLaundry"
          type="button"
          data-testid="products-hpp-btn"
          class="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold shadow-xs transition active:scale-95 cursor-pointer"
          :class="
            hasCloudAccess
              ? 'border-zinc-200/90 bg-white text-ink-primary hover:bg-zinc-50 dark:border-slate-700 dark:bg-slate-800 dark:text-white'
              : 'border-amber-200/90 bg-amber-50/70 text-amber-800 hover:bg-amber-100/70 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-300'
          "
          @click="handleOpenHpp"
        >
          <AppIcon
            :name="hasCloudAccess ? 'calculator' : 'lock'"
            class="h-3.5 w-3.5 shrink-0"
            :class="hasCloudAccess ? 'text-primary' : 'text-amber-600 dark:text-amber-400'"
          />
          <span>HPP &amp; Bahan</span>
          <span
            v-if="!hasCloudAccess"
            class="rounded-md bg-amber-200/80 px-1.5 py-0.2 text-[9px] font-extrabold uppercase tracking-wide text-amber-900 dark:bg-amber-900 dark:text-amber-200"
          >
            Cloud
          </span>
        </button>

        <!-- Kelola Kategori Button -->
        <button
          type="button"
          class="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-zinc-200/90 bg-white px-3 text-xs font-semibold text-ink-primary shadow-xs transition hover:bg-zinc-50 active:scale-95 cursor-pointer dark:border-slate-700 dark:bg-slate-800 dark:text-white"
          @click="goToCategories"
        >
          <AppIcon name="categories" class="h-3.5 w-3.5 shrink-0 text-ink-secondary dark:text-slate-400" />
          <span>Kategori</span>
        </button>

        <!-- Kelola Satuan Button -->
        <button
          type="button"
          data-testid="go-to-units-button"
          class="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-zinc-200/90 bg-white px-3 text-xs font-semibold text-ink-primary shadow-xs transition hover:bg-zinc-50 active:scale-95 cursor-pointer dark:border-slate-700 dark:bg-slate-800 dark:text-white"
          @click="goToUnits"
        >
          <AppIcon name="package" class="h-3.5 w-3.5 shrink-0 text-ink-secondary dark:text-slate-400" />
          <span>Satuan</span>
        </button>
      </div>
    </header>

    <!-- Segmented Navigation: Pemisah Antara Menu Dijual dan Persediaan STOK -->
    <section class="grid grid-cols-2 p-1 bg-surface border border-zinc-200/80 rounded-2xl gap-1">
      <button
        type="button"
        class="flex items-center justify-center gap-2 py-2 px-3 rounded-xl text-xs font-bold transition shadow-xs bg-white text-primary"
      >
        <AppIcon name="products" class="h-4 w-4 text-primary" />
        <span>{{ isLaundry ? 'Layanan Dijual' : 'Menu Dijual' }}</span>
      </button>
      <button
        type="button"
        class="flex items-center justify-center gap-2 py-2 px-3 rounded-xl text-xs font-semibold text-ink-secondary hover:text-ink-primary hover:bg-white/50 transition"
        @click="router.push('/stock')"
      >
        <AppIcon name="stock" class="h-4 w-4 text-ink-secondary" />
        <span>Persediaan Stok</span>
      </button>
    </section>

    <!-- Compact Hero Metrics -->
    <section
      class="grid grid-cols-3 gap-2.5 rounded-3xl border border-zinc-200/80 bg-white p-3 shadow-soft sm:gap-4 sm:p-4"
    >
      <!-- Total Produk -->
      <div class="flex flex-col justify-between rounded-2xl bg-surface/80 p-3 sm:p-4">
        <div class="flex items-center justify-between">
          <span class="text-[11px] font-semibold uppercase tracking-wider text-ink-secondary"
            >Total</span
          >
          <span
            class="flex h-6 w-6 items-center justify-center rounded-lg bg-primary/10 text-primary"
          >
            <AppIcon name="products" class="h-3.5 w-3.5" />
          </span>
        </div>
        <p
          class="mt-1.5 text-xl font-black text-ink-primary sm:text-2xl"
          data-testid="total-products-count"
        >
          {{ totalProductsCount }}
        </p>
        <span class="text-[10px] text-ink-secondary mt-0.5">{{
          isLaundry ? 'Layanan' : 'Item'
        }}</span>
      </div>

      <!-- Produk Aktif -->
      <div class="flex flex-col justify-between rounded-2xl bg-surface/80 p-3 sm:p-4">
        <div class="flex items-center justify-between">
          <span class="text-[11px] font-semibold uppercase tracking-wider text-ink-secondary"
            >Aktif</span
          >
          <span
            class="flex h-6 w-6 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600"
          >
            <svg class="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="2.5"
                d="M5 13l4 4L19 7"
              />
            </svg>
          </span>
        </div>
        <p
          class="mt-1.5 text-xl font-black text-emerald-600 sm:text-2xl"
          data-testid="active-products-count"
        >
          {{ activeProductsCount }}
        </p>
        <span class="text-[10px] text-ink-secondary mt-0.5">Tampil di POS</span>
      </div>

      <!-- Total Kategori -->
      <div class="flex flex-col justify-between rounded-2xl bg-surface/80 p-3 sm:p-4">
        <div class="flex items-center justify-between">
          <span class="text-[11px] font-semibold uppercase tracking-wider text-ink-secondary"
            >Kategori</span
          >
          <span
            class="flex h-6 w-6 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600"
          >
            <AppIcon name="categories" class="h-3.5 w-3.5" />
          </span>
        </div>
        <p
          class="mt-1.5 text-xl font-black text-ink-primary sm:text-2xl"
          data-testid="total-categories-count"
        >
          {{ totalCategoriesCount }}
        </p>
        <span class="text-[10px] text-ink-secondary mt-0.5">Grup</span>
      </div>
    </section>

    <!-- Search & Filter Controls -->
    <section class="space-y-2.5">
      <!-- Search Input -->
      <div class="relative">
        <div
          class="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5 text-ink-secondary"
        >
          <svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2"
              d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
            />
          </svg>
        </div>
        <input
          v-model="searchQuery"
          type="text"
          autocomplete="off"
          :placeholder="`Cari nama ${isLaundry ? 'layanan' : 'produk'} atau SKU...`"
          class="w-full rounded-2xl border border-zinc-200/90 bg-white py-2.5 pl-10 pr-9 text-sm text-ink-primary placeholder:text-zinc-400 focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/10"
          @keydown.enter.prevent
        />
        <button
          v-if="searchQuery"
          type="button"
          class="absolute inset-y-0 right-0 flex items-center pr-3 text-zinc-400 hover:text-ink-primary"
          @click="searchQuery = ''"
        >
          <svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2"
              d="M6 18L18 6M6 6l12 12"
            />
          </svg>
        </button>
      </div>

      <!-- Filter Row: Category Chips & Status Toggle -->
      <div class="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar">
        <!-- Category: Semua -->
        <button
          type="button"
          class="shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold transition active:scale-95"
          :class="
            selectedCategory === 'Semua'
              ? 'bg-ink-primary text-white shadow-xs'
              : 'border border-zinc-200 bg-white text-ink-secondary hover:bg-zinc-50'
          "
          @click="selectedCategory = 'Semua'"
        >
          Semua
        </button>

        <!-- Category Chips -->
        <button
          v-for="cat in categories"
          :key="cat"
          type="button"
          class="shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold transition active:scale-95"
          :class="
            selectedCategory === cat
              ? 'bg-ink-primary text-white shadow-xs'
              : 'border border-zinc-200 bg-white text-ink-secondary hover:bg-zinc-50'
          "
          @click="selectedCategory = cat"
        >
          {{ cat }}
        </button>

        <span class="inline-block h-4 w-[1px] bg-zinc-200 shrink-0 mx-1" />

        <!-- Status Filter: All / Active / Inactive -->
        <button
          type="button"
          class="shrink-0 rounded-full px-3 py-1.5 text-xs font-medium transition active:scale-95"
          :class="
            selectedStatus === 'active'
              ? 'bg-emerald-100 text-emerald-800 font-semibold'
              : 'border border-zinc-200 bg-white text-ink-secondary hover:bg-zinc-50'
          "
          @click="selectedStatus = selectedStatus === 'active' ? 'all' : 'active'"
        >
          Aktif Saja
        </button>
        <button
          type="button"
          class="shrink-0 rounded-full px-3 py-1.5 text-xs font-medium transition active:scale-95"
          :class="
            selectedStatus === 'inactive'
              ? 'bg-zinc-200 text-zinc-800 font-semibold'
              : 'border border-zinc-200 bg-white text-ink-secondary hover:bg-zinc-50'
          "
          @click="selectedStatus = selectedStatus === 'inactive' ? 'all' : 'inactive'"
        >
          Nonaktif
        </button>
      </div>
    </section>

    <!-- Cloud Sync Loading State (only when no products are loaded yet) -->
    <div
      v-if="syncPullStore.loading && sellableProducts.length === 0"
      class="rounded-3xl border border-dashed border-primary/30 bg-primary/5 p-8 text-center text-sm"
    >
      <div
        class="inline-flex size-9 items-center justify-center rounded-full bg-primary/10 text-primary animate-spin mb-2"
      >
        <svg class="size-4" fill="none" viewBox="0 0 24 24">
          <circle
            class="opacity-25"
            cx="12"
            cy="12"
            r="10"
            stroke="currentColor"
            stroke-width="4"
          ></circle>
          <path
            class="opacity-75"
            fill="currentColor"
            d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
          ></path>
        </svg>
      </div>
      <p class="font-semibold text-ink-primary">Memuat katalog dari Cloud...</p>
      <p class="mt-1 text-xs text-ink-secondary">
        Mengambil daftar produk &amp; kategori terbaru...
      </p>
    </div>

    <!-- Product Card List -->
    <div v-else-if="filteredProducts.length > 0" class="space-y-2.5">
      <div
        v-for="product in filteredProducts"
        :key="product.id"
        class="group relative flex flex-col justify-between gap-3 rounded-2xl border border-zinc-200/80 bg-white p-3.5 shadow-xs transition hover:border-primary/40 hover:shadow-soft"
      >
        <!-- Top Row: Thumbnail, Name, Category, Price & Status -->
        <div class="flex items-start justify-between gap-3">
          <!-- Product Thumbnail -->
          <div
            class="relative h-14 w-14 sm:h-16 sm:w-16 shrink-0 overflow-hidden rounded-2xl border border-zinc-200/70 bg-gradient-to-br from-[#F5F6FF] via-[#EEF0FC] to-[#E5E8FA] dark:border-slate-700/70 dark:from-[#1F273E] dark:via-[#192034] dark:to-[#141A2B]"
            data-testid="product-list-thumbnail"
          >
            <img
              v-if="hasProductImage(product)"
              :src="product.imageData"
              :alt="product.name"
              width="64"
              height="64"
              loading="lazy"
              class="h-full w-full object-cover"
              data-testid="product-list-image"
              @error="markImageBroken(product.id)"
            />
            <div
              v-else
              class="flex h-full w-full items-center justify-center text-primary dark:text-indigo-300"
              data-testid="product-list-image-fallback"
            >
              <AppIcon :name="product.kind === 'service' ? 'shift' : 'products'" class="h-6 w-6" />
            </div>
          </div>

          <div class="min-w-0 flex-1">
            <!-- Product Name + Active Icon Indicator -->
            <div class="flex items-center gap-2">
              <span
                v-if="product.isActive"
                class="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-600 shadow-2xs"
                title="Menu aktif di POS"
              >
                <svg class="h-2.5 w-2.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    stroke-width="3"
                    d="M5 13l4 4L19 7"
                  />
                </svg>
              </span>
              <span
                v-else
                class="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-zinc-100 text-zinc-400"
                title="Menu nonaktif"
              >
                <svg class="h-2.5 w-2.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    stroke-width="3"
                    d="M6 18L18 6M6 6l12 12"
                  />
                </svg>
              </span>
              <h3 class="truncate text-base font-bold text-ink-primary">
                {{ product.name }}
              </h3>
            </div>

            <!-- Chips: Category, SKU, Unit -->
            <div class="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
              <span class="rounded-md bg-zinc-100 px-2 py-0.5 font-medium text-zinc-600">
                {{ product.category || 'Tanpa Kategori' }}
              </span>
              <span
                v-if="product.sku"
                class="max-w-full truncate rounded-md bg-zinc-100 px-2 py-0.5 font-mono text-[11px] text-zinc-500"
              >
                SKU: {{ product.sku }}
              </span>
              <span
                v-if="isRetail && product.barcode"
                class="rounded-md bg-indigo-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-primary"
              >
                Kode: {{ product.barcode }}
              </span>
              <span
                v-if="product.kind === 'service'"
                class="rounded-md bg-indigo-50 px-2 py-0.5 font-medium text-indigo-600"
              >
                {{ product.pricingUnit }}
              </span>
              <span
                v-if="getProductVariantCount(product) > 0"
                class="rounded-md bg-indigo-50 px-2 py-0.5 font-semibold text-indigo-600"
              >
                {{ getProductVariantCount(product) }} Varian
              </span>
              <span
                :data-testid="`product-sold-${product.id}`"
                class="rounded-md bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"
              >
                Terjual: {{ getProductSoldCount(product) }}
              </span>
            </div>
          </div>

          <!-- Price Highlight -->
          <div class="text-right shrink-0">
            <div v-if="product.promoPrice && product.promoPrice > 0 && product.promoPrice < product.price" class="flex flex-col items-end">
              <span class="rounded-md bg-rose-50 px-1.5 py-0.5 text-[10px] font-extrabold text-rose-600 border border-rose-200">
                -{{ Math.round(((product.price - product.promoPrice) / product.price) * 100) }}%
              </span>
              <p class="text-base font-black tracking-tight text-rose-600">
                {{ formatCurrency(product.promoPrice) }}
              </p>
              <p class="text-[11px] text-ink-secondary line-through">
                {{ formatCurrency(product.price) }}
              </p>
            </div>
            <p v-else class="text-base font-black tracking-tight text-primary">
              {{ formatCurrency(product.price) }}
            </p>
            <p v-if="product.cost" class="text-[11px] text-ink-secondary">
              HPP: {{ formatCurrency(product.cost) }}
            </p>
          </div>
        </div>

        <!-- Divider Line -->
        <div class="h-[1px] w-full bg-zinc-100" />

        <!-- Bottom Row: Pure Icon Actions (Status, Edit, Delete) -->
        <div class="flex items-center justify-between gap-2">
          <!-- Toggle Active Icon Button (No Text) -->
          <button
            type="button"
            data-testid="toggle-product-active"
            :disabled="isCashier"
            class="inline-flex h-8 w-8 items-center justify-center rounded-xl border transition"
            :class="[
              product.isActive
                ? 'border-emerald-200 bg-emerald-50 text-emerald-600 shadow-2xs'
                : 'border-zinc-200 bg-zinc-100 text-zinc-400',
              isCashier
                ? 'cursor-not-allowed opacity-60'
                : 'active:scale-95 cursor-pointer ' +
                  (product.isActive ? 'hover:bg-emerald-100' : 'hover:bg-zinc-200'),
            ]"
            :title="
              isCashier
                ? (product.isActive
                    ? 'Menu aktif (Kasir tidak dapat mengubah status menu)'
                    : 'Menu nonaktif (Kasir tidak dapat mengubah status menu)')
                : (product.isActive
                    ? 'Menu aktif di POS (Klik untuk nonaktifkan)'
                    : 'Menu nonaktif (Klik untuk aktifkan)')
            "
            :aria-label="product.isActive ? 'Menu aktif di POS' : 'Menu nonaktif'"
            @click="handleToggle(product)"
          >
            <!-- Icon when active: Checkmark inside circle -->
            <svg
              v-if="product.isActive"
              class="h-4 w-4 text-emerald-600"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="2.5"
                d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"
              />
            </svg>
            <!-- Icon when inactive: Slashed circle -->
            <svg
              v-else
              class="h-4 w-4 text-zinc-400"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="2"
                d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636"
              />
            </svg>
          </button>

          <!-- Edit & Delete Pure Icon Buttons -->
          <div class="flex items-center gap-1.5">
            <button
              v-if="isRetail && product.kind !== 'service' && product.isSellable !== false"
              type="button"
              :data-testid="`product-qr-${product.id}`"
              :aria-label="`QR Produk ${product.name}`"
              class="inline-flex h-8 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-semibold transition active:scale-95"
              :class="
                product.barcode
                  ? 'border-indigo-200 bg-indigo-50/80 text-primary hover:bg-indigo-100 dark:border-slate-700'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-800'
              "
              @click="handleOpenProductQr(product)"
            >
              <AppIcon name="qr" class="size-3.5" />
              <span>{{ product.barcode ? 'QR & Cetak' : '+ Buat Kode & QR' }}</span>
            </button>
            <!-- Edit Icon Button (Pure Icon, No Text) -->
            <button
              v-if="!isCashier"
              type="button"
              class="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-zinc-200/90 bg-white text-ink-primary shadow-2xs transition hover:bg-zinc-50 active:scale-95"
              title="Edit produk"
              aria-label="Edit produk"
              @click="goToEdit(product)"
            >
              <svg
                class="h-4 w-4 text-ink-secondary"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  stroke-width="2"
                  d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z"
                />
              </svg>
              <span class="sr-only">Edit</span>
            </button>

            <!-- Delete Icon Button -->
            <button
              v-if="!isCashier"
              type="button"
              class="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-red-100 bg-red-50 text-red-600 transition hover:bg-red-100 active:scale-95"
              title="Hapus produk"
              aria-label="Hapus produk"
              @click="promptDelete(product)"
            >
              <AppIcon name="trash" class="h-4 w-4" />
              <span class="sr-only">Hapus</span>
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- Empty Search Results -->
    <div
      v-else-if="products.length > 0"
      class="rounded-3xl border border-dashed border-zinc-200 bg-white p-8 text-center shadow-xs"
    >
      <div
        class="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-zinc-100 text-zinc-400 mb-3"
      >
        <svg class="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-width="2"
            d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
          />
        </svg>
      </div>
      <h3 class="text-sm font-bold text-ink-primary">Tidak Ada Produk yang Cocok</h3>
      <p class="mt-1 text-xs text-ink-secondary">
        Tidak ditemukan produk dengan kata kunci "{{ searchQuery }}" atau filter yang dipilih.
      </p>
      <div class="mt-4">
        <BaseButton size="sm" variant="secondary" @click="resetFilters"> Reset Filter </BaseButton>
      </div>
    </div>

    <!-- Empty Products State -->
    <div
      v-else
      class="rounded-3xl border border-dashed border-zinc-200 bg-white p-10 text-center shadow-xs"
    >
      <div
        class="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 text-primary mb-3"
      >
        <AppIcon name="products" class="h-7 w-7" />
      </div>
      <h3 class="text-base font-bold text-ink-primary">
        Belum Ada {{ isLaundry ? 'Layanan' : 'Produk' }}
      </h3>
      <p class="mt-1 text-xs text-ink-secondary max-w-xs mx-auto">
        Mulai tambahkan {{ isLaundry ? 'layanan laundry' : 'produk' }} baru untuk mulai melakukan
        transaksi penjualan di POS.
      </p>
      <div v-if="!isCashier" class="mt-5 flex justify-center gap-2">
        <button
          type="button"
          class="inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-primary text-white shadow-soft transition hover:bg-primary-light active:scale-95 cursor-pointer"
          title="Tambah produk"
          aria-label="Tambah produk"
          @click="goToCreate"
        >
          <svg class="h-5 w-5" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" d="M12 4v16m8-8H4" />
          </svg>
          <span class="sr-only">Tambah</span>
        </button>
      </div>
    </div>

    <!-- Modal Konfirmasi Hapus Produk -->
    <BaseModal :open="Boolean(productToDelete)" title="Hapus Produk" @close="cancelDelete">
      <div class="space-y-4">
        <div class="flex items-center gap-3 rounded-2xl bg-red-50 p-3.5 text-red-700">
          <div
            class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-red-100 text-red-600"
          >
            <AppIcon name="trash" class="h-5 w-5" />
          </div>
          <div class="text-xs">
            <p class="font-bold text-red-800">Tindakan ini tidak dapat dibatalkan</p>
            <p class="mt-0.5 text-red-600">
              Produk yang dihapus tidak akan muncul lagi di kasir POS.
            </p>
          </div>
        </div>

        <p class="text-sm text-ink-primary">
          Apakah Anda yakin ingin menghapus produk
          <strong class="font-bold text-ink-primary">"{{ productToDelete?.name }}"</strong>?
        </p>

        <div class="flex justify-end gap-2 pt-2">
          <BaseButton variant="ghost" size="sm" @click="cancelDelete"> Batal </BaseButton>
          <BaseButton variant="danger" size="sm" @click="confirmDelete"> Hapus </BaseButton>
        </div>
      </div>
    </BaseModal>
    <ProductQrModal
      :open="Boolean(qrProduct) && isRetail"
      :product="qrProduct"
      @close="qrProduct = null"
    />
    <VariantCloudLockModal :open="showVariantModal" @close="showVariantModal = false" />
    <HppCloudLockModal :open="showHppModal" @close="showHppModal = false" />
    <VariantManagerModal
      :open="showVariantManagerModal"
      @close="showVariantManagerModal = false"
    />
    <IngredientManagerModal
      :open="showIngredientManagerModal"
      @close="showIngredientManagerModal = false"
    />

    <!-- Floating Action Button (FAB) -->
    <button
      v-if="!isCashier"
      type="button"
      class="fixed right-5 bottom-[calc(env(safe-area-inset-bottom)+6.75rem)] md:bottom-8 z-30 flex h-14 w-14 items-center justify-center rounded-full bg-primary text-white shadow-[0_10px_25px_rgba(73,69,214,0.45)] transition hover:bg-primary-light active:scale-95 cursor-pointer"
      title="Tambah Produk"
      aria-label="Tambah Produk"
      @click="goToCreate"
    >
      <svg class="h-6 w-6" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24">
        <path stroke-linecap="round" stroke-linejoin="round" d="M12 4v16m8-8H4" />
      </svg>
      <span class="sr-only">Tambah</span>
    </button>
  </div>
</template>

<style scoped>
.no-scrollbar::-webkit-scrollbar {
  display: none;
}
.no-scrollbar {
  -ms-overflow-style: none;
  scrollbar-width: none;
}
</style>
