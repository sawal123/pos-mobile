<script setup>
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useRoute, useRouter } from 'vue-router'

import ProductScannerSheet from '@/components/scanner/ProductScannerSheet.vue'
import ProductQrModal from '@/components/products/ProductQrModal.vue'
import VariantCloudLockModal from '@/components/products/VariantCloudLockModal.vue'
import HppCloudLockModal from '@/components/products/HppCloudLockModal.vue'
import VariantManagerModal from '@/components/products/VariantManagerModal.vue'
import IngredientManagerModal from '@/components/products/IngredientManagerModal.vue'
import { useRetailProductCodes } from '@/composables/useRetailProductCodes'
import { generateProductCode } from '@/services/products/productCodeService'
import { useCloudSessionStore } from '@/stores/cloudSessionStore'
import { useSubscriptionStore } from '@/stores/subscriptionStore'
import { useVariantStore } from '@/stores/variantStore'
import { useIngredientStore } from '@/stores/ingredientStore'
import { useUnitStore } from '@/stores/unitStore'
import { formatCurrency } from '@/utils/formatters'

import AppIcon from '@/components/base/AppIcon.vue'
import BaseButton from '@/components/base/BaseButton.vue'
import BaseInput from '@/components/base/BaseInput.vue'
import { useBusinessStore } from '@/stores/businessStore'
import { useNotificationStore } from '@/stores/notificationStore'
import { useProductStore } from '@/stores/productStore'

const businessStore = useBusinessStore()
const notificationStore = useNotificationStore()
const productStore = useProductStore()
const route = useRoute()
const router = useRouter()
const cloudStore = useCloudSessionStore()
const subscriptionStore = useSubscriptionStore()
const variantStore = useVariantStore()
const ingredientStore = useIngredientStore()
const { isRetail, canManageCodes, scanContext } = useRetailProductCodes()
const showScanner = ref(false)
const showQr = ref(false)
const showVariantModal = ref(false)
const showHppModal = ref(false)
const showVariantManagerModal = ref(false)
const showIngredientManagerModal = ref(false)
const savedProduct = computed(() =>
  isEditMode.value ? productStore.getProductById(route.params.id) : null,
)

const isCashier = computed(
  () =>
    cloudStore.role === 'cashier' ||
    cloudStore.isCashierContext === true ||
    cloudStore.pushPolicy?.pushMode === 'cashier_safe',
)

const hasCloudAccess = computed(
  () =>
    subscriptionStore.isPremium === true ||
    subscriptionStore.hasCloudAccess === true ||
    cloudStore.isOperationalCloudAccess === true,
)

const assignedVariantGroups = computed(() =>
  savedProduct.value ? variantStore.getProductVariantGroups(savedProduct.value) : [],
)

function goToUpgradeCloud() {
  if (isCashier.value) return
  router.push({ name: cloudStore.isLinked ? 'my-subscription' : 'subscription' })
}

const { categories } = storeToRefs(productStore)

const form = reactive({
  name: '',
  category: '',
  sku: '',
  barcode: '',
  cost: 0,
  price: 0,
  promoPrice: '',
  stock: 0,
  unit: 'pcs',
  minStock: 0,
  pricingUnit: 'kg',
  minQuantity: '',
  estimatedDuration: '',
  imageData: '',
  isActive: true,
  variantGroupIds: [],
  recipe: [],
})

const allVariantGroups = computed(() => variantStore.activeGroups || [])

function isVariantGroupSelected(group) {
  const targetId = String(group.id || group.syncId).toLowerCase()
  return (form.variantGroupIds || []).some(
    (id) => String(id).toLowerCase() === targetId,
  )
}

function toggleVariantGroup(group) {
  const targetId = group.id || group.syncId
  const exists = isVariantGroupSelected(group)
  if (exists) {
    form.variantGroupIds = form.variantGroupIds.filter(
      (id) => String(id).toLowerCase() !== String(targetId).toLowerCase(),
    )
  } else {
    if (!Array.isArray(form.variantGroupIds)) {
      form.variantGroupIds = []
    }
    form.variantGroupIds.push(targetId)
  }
}

const availableIngredients = computed(() => ingredientStore.activeIngredients || [])

function addRecipeItem() {
  const first = availableIngredients.value[0]
  if (!Array.isArray(form.recipe)) {
    form.recipe = []
  }
  form.recipe.push({
    ingredientId: first?.id || '',
    quantity: 1,
    unit: first?.unit || 'gram',
    costPerUnit: Number(first?.costPerUnit || 0),
  })
}

function removeRecipeItem(idx) {
  form.recipe.splice(idx, 1)
}

function onRecipeIngredientChange(item) {
  const ing = ingredientStore.getIngredientById(item.ingredientId)
  if (ing) {
    item.unit = ing.unit
    item.costPerUnit = Number(ing.costPerUnit || 0)
  }
}

function getRecipeLineCost(item) {
  const ing = ingredientStore.getIngredientById(item.ingredientId)
  const cost = Number(ing?.costPerUnit ?? item.costPerUnit ?? 0)
  const qty = Number(item.quantity ?? 0)
  return Math.round(cost * qty)
}

const totalRecipeCost = computed(() => {
  return (form.recipe || []).reduce((sum, item) => sum + getRecipeLineCost(item), 0)
})

function applyRecipeHpp() {
  form.cost = totalRecipeCost.value
  notificationStore.showNotification?.({
    type: 'success',
    title: 'HPP Diterapkan',
    message: `HPP modal berhasil diset ke ${formatCurrency(form.cost)} berdasarkan resep.`,
  })
}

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

const errors = ref({})
const formError = ref('')
const imageError = ref('')

const unitStore = useUnitStore()
const isCustomUnit = ref(false)
const customUnitInput = ref('')
const quickUnits = ['pcs', 'ml', 'gr', 'gram', 'botol', 'kg', 'liter', 'cup', 'box', 'porsi']

const promoDiscountPercent = computed(() => {
  const price = Number(form.price)
  const promo = Number(form.promoPrice)
  if (Number.isFinite(price) && Number.isFinite(promo) && price > 0 && promo > 0 && promo < price) {
    return Math.round(((price - promo) / price) * 100)
  }
  return 0
})

function selectQuickUnit(val) {
  form.unit = val
  isCustomUnit.value = false
  unitStore.addUnit(val)
}

function onUnitSelectChange(val) {
  if (val === '__custom__') {
    isCustomUnit.value = true
    customUnitInput.value = ''
  } else {
    isCustomUnit.value = false
    form.unit = val
  }
}

function onCustomUnitInput(val) {
  customUnitInput.value = val
  form.unit = val.trim().toLowerCase()
  if (val.trim()) {
    unitStore.addUnit(val.trim().toLowerCase())
  }
}

onMounted(() => {
  if (cloudStore.selectedBusiness?.id) {
    void unitStore.fetchRemoteUnits(cloudStore.selectedBusiness.id)
  }
  if (cloudStore.selectedBusiness?.units) {
    unitStore.mergeUnits(cloudStore.selectedBusiness.units)
  }
})

const isEditMode = computed(() => Boolean(route.params.id))
const isLaundry = computed(() => businessStore.normalizedType === 'Laundry')
const itemKind = computed(() => (isLaundry.value ? 'service' : 'product'))
const pageTitle = computed(() => {
  if (isLaundry.value) return isEditMode.value ? 'Edit Layanan' : 'Tambah Layanan'
  return isEditMode.value ? 'Edit Produk' : 'Tambah Produk'
})

function resetForm() {
  form.name = ''
  form.category = categories.value[0] ?? ''
  form.sku = ''
  form.barcode = ''
  form.cost = 0
  form.price = 0
  form.promoPrice = ''
  form.stock = 0
  form.unit = isLaundry.value ? 'kg' : 'pcs'
  form.minStock = 0
  form.pricingUnit = 'kg'
  form.minQuantity = ''
  form.estimatedDuration = ''
  form.imageData = ''
  form.isActive = true
  form.variantGroupIds = []
  form.recipe = []
  errors.value = {}
  formError.value = ''
  imageError.value = ''
}

function loadProduct() {
  resetForm()

  if (!isEditMode.value) {
    return
  }

  const product = productStore.getProductById(route.params.id)

  if (!product) {
    router.replace({ name: 'products' })
    return
  }

  form.name = product.name
  form.category = product.category
  form.sku = product.sku ?? ''
  form.barcode = product.barcode ?? ''
  form.cost = product.cost ?? 0
  form.price = product.price
  form.promoPrice = (product.promoPrice !== null && product.promoPrice !== undefined && product.promoPrice !== '') ? product.promoPrice : ''
  form.stock = product.stock
  form.unit = product.unit ?? 'pcs'
  if (form.unit) {
    unitStore.addUnit(form.unit)
  }
  form.minStock = product.minStock ?? 0
  form.pricingUnit = product.pricingUnit ?? 'kg'
  form.minQuantity = product.minQuantity || ''
  form.estimatedDuration = product.estimatedDuration ?? ''
  form.imageData = product.imageData ?? ''
  form.isActive = product.isActive
  form.variantGroupIds = [...(product.variantGroupIds || product.variant_group_ids || [])]
  const loadedRecipe = ingredientStore.getRecipe(product.id)
  form.recipe = (loadedRecipe || []).map((r) => ({
    ingredientId: r.ingredientId,
    quantity: r.quantity,
    unit: r.unit,
    costPerUnit: r.costPerUnit,
  }))
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(new Error('Gagal membaca gambar.'))
    reader.readAsDataURL(file)
  })
}

function loadImage(dataUrl) {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('Gambar tidak dapat diproses.'))
    image.src = dataUrl
  })
}

async function resizeImageFile(file, maxDimension = 800) {
  const dataUrl = await readFileAsDataUrl(file)
  const image = await loadImage(dataUrl)
  const scale = Math.min(1, maxDimension / Math.max(image.width, image.height))
  const width = Math.max(1, Math.round(image.width * scale))
  const height = Math.max(1, Math.round(image.height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height

  const context = canvas.getContext('2d')

  if (!context) {
    return dataUrl
  }

  context.drawImage(image, 0, 0, width, height)

  return canvas.toDataURL('image/webp', 0.78)
}

async function handleImageChange(event) {
  imageError.value = ''
  const input = event.target
  const [file] = input.files ?? []

  if (!file) {
    return
  }

  if (!file.type.startsWith('image/')) {
    imageError.value = 'File harus berupa gambar.'
    input.value = ''
    return
  }

  try {
    form.imageData = await resizeImageFile(file)
  } catch {
    imageError.value = 'Gambar tidak dapat diproses.'
  } finally {
    input.value = ''
  }
}

function removeImage() {
  form.imageData = ''
  imageError.value = ''
}

function handleGenerateSku() {
  if (isRetail.value && !canManageCodes.value) return
  const chars = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'
  let suffix = ''
  for (let i = 0; i < 6; i++) {
    suffix += chars.charAt(Math.floor(Math.random() * chars.length))
  }
  const prefix = isLaundry.value ? 'SRV' : isRetail.value ? 'GRO' : 'SKU'
  form.sku = `${prefix}-${suffix}`
  if (errors.value?.sku) {
    delete errors.value.sku
  }
}

function handleGenerateBarcode() {
  if (!canManageCodes.value) return
  try {
    form.barcode = generateProductCode(productStore.products || [])
    if (errors.value?.barcode) {
      delete errors.value.barcode
    }
  } catch {
    const chars = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'
    let suffix = ''
    for (let i = 0; i < 8; i++) {
      suffix += chars.charAt(Math.floor(Math.random() * chars.length))
    }
    form.barcode = `NXP-${suffix}`
  }
}

async function handleSubmit() {
  formError.value = ''

  const payload = {
    kind: itemKind.value,
    name: form.name,
    category: form.category,
    sku: form.sku,
    ...(isRetail.value ? { barcode: form.barcode } : {}),
    cost: form.cost,
    price: form.price,
    promoPrice: (form.promoPrice !== '' && form.promoPrice !== null && form.promoPrice !== undefined) ? Number(form.promoPrice) : null,
    stock: form.stock,
    unit: form.unit,
    minStock: form.minStock,
    pricingUnit: form.pricingUnit,
    minQuantity: form.minQuantity,
    estimatedDuration: form.estimatedDuration,
    imageData: form.imageData,
    isActive: form.isActive,
    variantGroupIds: form.variantGroupIds || [],
  }

  const result = isEditMode.value
    ? productStore.updateProduct(route.params.id, payload)
    : productStore.createProduct(payload)

  if (!result.success) {
    errors.value = result.errors ?? {}
    formError.value = result.errors?.form || (!isRetail.value && result.errors?.barcode) || ''
    return
  }

  const targetId = isEditMode.value ? route.params.id : result.product?.id
  if (targetId && form.recipe) {
    ingredientStore.setProductRecipe(targetId, form.recipe)
  }

  errors.value = {}
  try {
    const scheduler = cloudStore.scheduler ?? cloudStore.getPersistenceScheduler?.()
    await scheduler?.flush?.()
  } catch {
    formError.value = 'Produk belum tersimpan pada perangkat. Coba lagi.'
    return
  }
  notificationStore.notifySuccessAndSync({
    title: isEditMode.value ? 'Produk Diperbarui' : 'Produk Ditambahkan',
    message: isEditMode.value
      ? `Data "${payload.name}" berhasil diperbarui.`
      : `Produk "${payload.name}" berhasil ditambahkan.`,
  })
  await router.push({ name: 'products' })
}

watch(
  () => [route.params?.id, categories.value.length],
  () => {
    loadProduct()
  },
  { immediate: true },
)
</script>

<template>
  <div class="space-y-4 pb-32">
    <!-- Header Minimalist -->
    <header class="flex items-center justify-between gap-3">
      <div class="flex items-center gap-3 min-w-0">
        <button
          type="button"
          class="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-zinc-200/80 bg-white text-ink-primary shadow-xs transition hover:bg-zinc-50 active:scale-95"
          aria-label="Kembali"
          @click="router.push({ name: 'products' })"
        >
          <AppIcon name="chevron-left" class="h-5 w-5" />
        </button>

        <div class="min-w-0">
          <div class="flex items-center gap-2">
            <span class="text-[11px] font-bold uppercase tracking-widest text-primary">
              {{ isLaundry ? 'Katalog Layanan' : 'Katalog & Menu' }}
            </span>
            <span class="inline-flex h-1.5 w-1.5 rounded-full bg-primary" />
          </div>
          <h1 class="truncate text-xl font-black tracking-tight text-ink-primary sm:text-2xl">
            {{ pageTitle }}
          </h1>
        </div>
      </div>

      <button
        type="button"
        class="rounded-xl border border-zinc-200 bg-white px-3 py-1.5 text-xs font-semibold text-ink-secondary shadow-xs transition hover:bg-zinc-50 active:scale-95"
        @click="router.push({ name: 'products' })"
      >
        Batal
      </button>
    </header>

    <!-- Error Alert Banner -->
    <div
      v-if="formError"
      class="flex items-center gap-3 rounded-2xl border border-red-200 bg-red-50 p-3.5 text-xs text-red-700 shadow-xs"
    >
      <svg
        class="h-4 w-4 shrink-0 text-red-600"
        fill="none"
        stroke="currentColor"
        viewBox="0 0 24 24"
      >
        <path
          stroke-linecap="round"
          stroke-linejoin="round"
          stroke-width="2"
          d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
        />
      </svg>
      <p class="font-medium">{{ formError }}</p>
    </div>

    <form class="space-y-4" @submit.prevent="handleSubmit">
      <!-- 1. Photo Card (Compact & Minimalist) -->
      <section class="rounded-3xl border border-zinc-200/80 bg-white p-4 shadow-soft">
        <div class="flex items-center gap-4">
          <!-- Thumbnail Container -->
          <div
            class="relative flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-zinc-200/80 bg-surface sm:h-22 sm:w-22"
          >
            <img
              v-if="form.imageData"
              :src="form.imageData"
              :alt="form.name || 'Preview gambar'"
              class="h-full w-full object-cover"
              data-testid="product-image-preview"
            />
            <div v-else class="flex flex-col items-center justify-center text-zinc-400">
              <svg class="h-6 w-6 stroke-1.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z"
                />
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  d="M15 13a3 3 0 11-6 0 3 3 0 016 0z"
                />
              </svg>
              <span class="mt-1 text-[10px] font-medium">Foto</span>
            </div>
          </div>

          <!-- Upload Actions & Details -->
          <div class="min-w-0 flex-1 space-y-1.5">
            <div>
              <p class="text-sm font-bold text-ink-primary">
                Foto {{ isLaundry ? 'Layanan' : 'Produk' }}
              </p>
              <p class="text-[11px] text-ink-secondary">Format JPG, PNG (otomatis diperkecil)</p>
            </div>

            <div class="flex flex-wrap items-center gap-2 pt-0.5">
              <label
                class="inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-zinc-200/90 bg-white px-3 text-xs font-semibold text-ink-primary shadow-2xs transition hover:bg-zinc-50 active:scale-95"
              >
                <svg
                  class="h-3.5 w-3.5 text-ink-secondary"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    stroke-width="2"
                    d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12"
                  />
                </svg>
                <span>{{ form.imageData ? 'Ganti Foto' : 'Pilih Foto' }}</span>
                <input
                  class="hidden"
                  type="file"
                  accept="image/*"
                  data-testid="product-image-input"
                  @change="handleImageChange"
                />
              </label>

              <button
                v-if="form.imageData"
                type="button"
                class="inline-flex h-8 items-center gap-1 rounded-xl px-2.5 text-xs font-semibold text-red-600 transition hover:bg-red-50 active:scale-95"
                @click="removeImage"
              >
                <AppIcon name="trash" class="h-3.5 w-3.5" />
                <span>Hapus<span class="sr-only"> Gambar</span></span>
              </button>
            </div>
            <p v-if="imageError" class="text-xs text-red-600">{{ imageError }}</p>
          </div>
        </div>
      </section>

      <!-- 2. Informasi Utama (Nama, Kategori, SKU) -->
      <section class="rounded-3xl border border-zinc-200/80 bg-white p-4 shadow-soft space-y-3.5">
        <h2 class="text-xs font-bold uppercase tracking-wider text-ink-secondary">
          Informasi Dasar
        </h2>

        <!-- Nama Produk -->
        <div class="space-y-1">
          <BaseInput
            :model-value="form.name"
            :label="isLaundry ? 'Nama Layanan' : 'Nama Produk'"
            :placeholder="isLaundry ? 'Contoh: Cuci Kering' : 'Contoh: Kopi Susu Aren'"
            @update:model-value="form.name = $event"
          />
          <p v-if="errors.name" class="text-xs text-red-600">{{ errors.name }}</p>
        </div>

        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <!-- Kategori Dropdown -->
          <label class="flex flex-col gap-1.5">
            <span class="text-xs font-semibold text-ink-secondary">Kategori</span>
            <div class="relative">
              <select
                v-model="form.category"
                class="h-11 w-full appearance-none rounded-2xl border border-zinc-200/90 bg-white pl-3.5 pr-8 text-sm font-medium text-ink-primary outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/10"
              >
                <option disabled value="">Pilih kategori</option>
                <option v-for="category in categories" :key="category" :value="category">
                  {{ category }}
                </option>
              </select>
              <div
                class="pointer-events-none absolute inset-y-0 right-0 flex items-center pr-3 text-ink-secondary"
              >
                <svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    stroke-width="2"
                    d="M19 9l-7 7-7-7"
                  />
                </svg>
              </div>
            </div>
            <p v-if="errors.category" class="text-xs text-red-600">{{ errors.category }}</p>
          </label>

          <!-- SKU / Barcode (Retail/FnB) -->
          <div v-if="!isLaundry" class="space-y-1">
            <div class="flex items-center justify-between">
              <span class="text-xs font-semibold text-ink-secondary">
                {{ isRetail ? 'SKU' : 'SKU / Barcode' }}
              </span>
              <button
                v-if="!isRetail || canManageCodes"
                type="button"
                data-testid="product-sku-generate"
                class="text-[11px] font-semibold text-primary hover:underline"
                @click="handleGenerateSku"
              >
                Generate SKU
              </button>
            </div>
            <BaseInput
              :model-value="form.sku"
              :disabled="isRetail && !canManageCodes"
              placeholder="Kode unik (opsional)"
              @update:model-value="form.sku = $event"
            />
            <p v-if="errors.sku" class="text-xs text-danger" role="alert">{{ errors.sku }}</p>
          </div>
          <div v-if="isRetail" class="space-y-2 sm:col-span-2">
            <div class="flex items-center justify-between">
              <label for="product-barcode" class="block text-sm font-medium text-ink-secondary">
                Barcode / Kode Scan
              </label>
              <button
                v-if="canManageCodes"
                type="button"
                data-testid="product-barcode-generate"
                class="inline-flex items-center gap-1 rounded-lg bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100 active:scale-95"
                @click="handleGenerateBarcode"
              >
                <AppIcon name="qr" class="size-3.5" />
                <span>Buat Kode Otomatis</span>
              </button>
            </div>
            <div class="flex items-center gap-2">
              <input
                id="product-barcode"
                v-model="form.barcode"
                data-testid="product-barcode-input"
                type="text"
                maxlength="255"
                :disabled="!canManageCodes"
                autocomplete="off"
                spellcheck="false"
                placeholder="Scan kamera atau buat kode otomatis..."
                class="h-12 min-w-0 flex-1 rounded-2xl border border-zinc-200 bg-card px-4 font-mono text-sm text-ink-primary outline-none focus:border-primary disabled:opacity-60 dark:border-slate-700"
              />
              <button
                type="button"
                data-testid="product-barcode-scan"
                aria-label="Scan barcode produk"
                :disabled="!canManageCodes"
                class="inline-flex h-12 shrink-0 items-center justify-center gap-1.5 rounded-2xl bg-primary/10 px-3.5 text-xs font-bold text-primary transition hover:bg-primary/20 disabled:opacity-50"
                @click="showScanner = true"
              >
                <AppIcon name="scan" class="size-4" />
                <span>Scan</span>
              </button>
            </div>
            <p v-if="errors.barcode" class="text-xs text-danger" role="alert">
              {{ errors.barcode }}
            </p>
            <p class="text-xs leading-relaxed text-ink-secondary">
              {{
                canManageCodes
                  ? 'Tap Scan untuk memindai dengan kamera/gambar, tap Buat Kode Otomatis, atau kosongkan untuk dibuat otomatis saat disimpan.'
                  : 'Kode Cloud dikelola oleh pengelola katalog.'
              }}
            </p>
            <p
              v-if="savedProduct?.barcode && form.barcode.trim() !== savedProduct.barcode"
              class="text-xs text-amber-600"
            >
              Mengganti kode akan membuat label QR lama tidak berlaku. Buat label baru setelah
              menyimpan.
            </p>
            <button
              v-if="savedProduct"
              type="button"
              data-testid="edit-product-qr"
              class="inline-flex min-h-10 items-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50/70 px-3.5 py-2 text-xs font-bold text-primary transition hover:bg-indigo-100"
              @click="showQr = true"
            >
              <AppIcon name="qr" class="size-4" /> Lihat / Cetak QR Produk Tersimpan
            </button>
          </div>
        </div>
      </section>

      <!-- 3. Finansial (Harga Jual & HPP) -->
      <section class="rounded-3xl border border-zinc-200/80 bg-white p-4 shadow-soft space-y-3.5">
        <h2 class="text-xs font-bold uppercase tracking-wider text-ink-secondary">Harga & Biaya</h2>

        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <!-- Harga Jual -->
          <div class="space-y-1">
            <BaseInput
              :model-value="form.price"
              :label="isLaundry ? 'Harga per Unit (Rp)' : 'Harga Jual (Rp)'"
              type="number"
              placeholder="0"
              @update:model-value="form.price = $event"
            />
            <p v-if="errors.price" class="text-xs text-red-600">{{ errors.price }}</p>
          </div>

          <!-- HPP Modal -->
          <div class="space-y-1">
            <div class="flex items-center justify-between">
              <label class="text-xs font-semibold text-ink-secondary">
                {{ isLaundry ? 'Estimasi HPP / Unit (Rp)' : 'HPP Modal (Rp)' }}
              </label>
              <button
                v-if="!isLaundry"
                type="button"
                data-testid="btn-hpp-recipe-helper"
                class="inline-flex items-center gap-1 text-[11px] font-semibold text-primary hover:underline"
                @click="showHppModal = true"
              >
                <AppIcon v-if="!hasCloudAccess" name="lock" class="h-3 w-3 text-amber-500" />
                <AppIcon v-else name="calculator" class="h-3 w-3 text-primary" />
                <span>{{ hasCloudAccess ? 'Hitung dari Resep' : 'Hitung dari Bahan (Cloud)' }}</span>
              </button>
            </div>
            <BaseInput
              :model-value="form.cost"
              type="number"
              placeholder="0"
              @update:model-value="form.cost = $event"
            />
            <p v-if="errors.cost" class="text-xs text-red-600">{{ errors.cost }}</p>
          </div>

          <!-- Harga Promo -->
          <div class="space-y-1 sm:col-span-2">
            <div class="flex items-center justify-between">
              <label class="text-xs font-semibold text-ink-primary">Harga Promo (Rp) <span class="font-normal text-ink-secondary">(Opsional)</span></label>
              <span v-if="promoDiscountPercent > 0" class="rounded-full bg-rose-50 px-2.5 py-0.5 text-[11px] font-extrabold text-rose-600 border border-rose-200 dark:bg-rose-950/60 dark:text-rose-400 dark:border-rose-900">
                Diskon -{{ promoDiscountPercent }}% (Hemat {{ formatCurrency(Number(form.price) - Number(form.promoPrice)) }})
              </span>
            </div>
            <BaseInput
              :model-value="form.promoPrice"
              type="number"
              placeholder="Contoh: 16000 (kosongkan jika tidak ada promo)"
              @update:model-value="form.promoPrice = $event"
            />
            <p v-if="errors.promoPrice" class="text-xs text-red-600">{{ errors.promoPrice }}</p>
            <p v-else class="text-[11px] text-ink-secondary">
              Jika diisi, card menu kasir akan menampilkan label diskon (misal: -{{ promoDiscountPercent || 20 }}%).
            </p>
          </div>
        </div>
      </section>

      <!-- 3b. Varian Menu (Locked with Upgrade to Cloud when not Cloud) -->
      <section
        v-if="!isLaundry"
        data-testid="product-form-variants-section"
        class="rounded-3xl border border-zinc-200/80 bg-white p-4 sm:p-5 shadow-soft space-y-4 dark:border-slate-700/70 dark:bg-[#171C2B]"
      >
        <div class="space-y-3">
          <div class="flex items-start gap-3">
            <span
              class="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-indigo-50 text-primary dark:bg-indigo-500/15 dark:text-indigo-300"
            >
              <AppIcon name="variants" class="h-5 w-5" />
            </span>
            <div class="min-w-0 flex-1">
              <h2 class="text-base font-bold leading-snug text-ink-primary">
                Varian Menu
              </h2>
              <p class="mt-0.5 text-xs leading-relaxed text-ink-secondary">
                Tambahkan pilihan seperti ukuran, rasa, atau level gula.
              </p>
            </div>
          </div>

          <div>
            <span
              v-if="!hasCloudAccess"
              class="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
            >
              <AppIcon name="lock" class="h-3.5 w-3.5" />
              <span>Paket Cloud</span>
            </span>
            <span
              v-else
              class="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-primary dark:bg-indigo-500/15 dark:text-indigo-300"
            >
              <AppIcon name="cloud" class="h-3.5 w-3.5" />
              <span>Cloud Aktif</span>
            </span>
          </div>
        </div>

        <!-- Locked State for Non-Cloud Users -->
        <div
          v-if="!hasCloudAccess"
          data-testid="product-form-variants-locked"
          class="space-y-3 rounded-2xl border border-amber-200/90 bg-amber-50/60 p-3.5"
        >
          <div class="flex items-start gap-3">
            <span
              class="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-amber-100 text-amber-600"
            >
              <AppIcon name="lock" class="h-5 w-5" />
            </span>
            <div class="min-w-0 space-y-1">
              <p class="text-sm font-bold text-ink-primary">Penambahan Varian Menu Terkunci</p>
              <p
                class="text-xs leading-relaxed text-ink-secondary"
                data-testid="product-form-variants-lock-text"
              >
                Fitur penambahan varian menu (ukuran cup, level gula, suhu, topping) hanya tersedia
                pada Paket Cloud. Silakan upgrade ke Paket Cloud untuk mengaktifkan fitur ini.
              </p>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2 pt-0.5">
            <button
              type="button"
              data-testid="btn-locked-add-variant"
              class="inline-flex h-9 items-center gap-1.5 rounded-xl border border-zinc-200 bg-white/80 px-3 text-xs font-semibold text-ink-secondary shadow-2xs transition hover:bg-white active:scale-95"
              @click="showVariantModal = true"
            >
              <AppIcon name="lock" class="h-3.5 w-3.5 text-amber-500" />
              <span>Tambah Varian Menu</span>
            </button>

            <BaseButton
              v-if="!isCashier"
              type="button"
              size="sm"
              data-testid="btn-upgrade-cloud-variant"
              class="h-9 text-xs font-bold"
              @click="goToUpgradeCloud"
            >
              <AppIcon name="cloud" class="h-3.5 w-3.5" />
              <span>Upgrade ke Paket Cloud</span>
            </BaseButton>
          </div>
        </div>

        <!-- Cloud Active State -->
        <div v-else class="space-y-3" data-testid="product-form-variants-cloud">
          <div
            v-if="allVariantGroups.length === 0"
            class="rounded-2xl bg-indigo-50/55 p-4 text-center space-y-3 dark:bg-indigo-950/25"
          >
            <p class="text-xs text-ink-secondary">Belum ada template varian untuk menu ini.</p>
            <div class="space-y-2.5">
              <button
                type="button"
                class="flex min-h-11 w-full items-center justify-center gap-2 rounded-2xl bg-primary px-4 py-2.5 text-sm font-bold text-white shadow-xs transition hover:bg-primary-light active:scale-[0.99] cursor-pointer"
                @click="showVariantManagerModal = true"
              >
                <span>+ Buat Template Varian</span>
              </button>
              <button
                type="button"
                data-testid="btn-manage-variants"
                class="flex min-h-11 w-full items-center justify-center gap-2 rounded-2xl border border-zinc-200 bg-white px-4 py-2.5 text-sm font-semibold text-ink-primary shadow-2xs transition hover:bg-zinc-50 active:scale-[0.99] cursor-pointer dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                @click="showVariantManagerModal = true"
              >
                <AppIcon name="settings" class="h-4 w-4 text-ink-secondary" />
                <span>Kelola Template</span>
              </button>
            </div>
          </div>

          <template v-else>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div
                v-for="group in allVariantGroups"
                :key="group.id || group.syncId"
                class="flex items-center justify-between p-3 rounded-2xl border transition cursor-pointer"
                :class="
                  isVariantGroupSelected(group)
                    ? 'border-primary bg-primary/5 text-primary dark:bg-primary/10 dark:border-primary/50'
                    : 'border-zinc-200/90 bg-white hover:bg-zinc-50 dark:border-slate-700 dark:bg-[#1B2133]'
                "
                @click="toggleVariantGroup(group)"
              >
                <div class="min-w-0 pr-2">
                  <p class="text-xs font-bold text-ink-primary">{{ group.name }}</p>
                  <p class="text-[10px] text-ink-secondary">
                    {{ (group.options || []).length }} opsi • {{ group.selectionType === 'single' ? 'Pilih 1' : 'Multi' }}
                  </p>
                </div>

                <input
                  type="checkbox"
                  :checked="isVariantGroupSelected(group)"
                  class="h-4 w-4 rounded border-zinc-300 text-primary focus:ring-primary pointer-events-none"
                />
              </div>
            </div>

            <button
              type="button"
              data-testid="btn-manage-variants"
              class="flex min-h-10 w-full items-center justify-center gap-2 rounded-2xl border border-zinc-200 bg-white px-4 py-2 text-xs font-semibold text-ink-primary shadow-2xs transition hover:bg-zinc-50 active:scale-[0.99] cursor-pointer dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              @click="showVariantManagerModal = true"
            >
              <AppIcon name="settings" class="h-4 w-4 text-ink-secondary" />
              <span>Kelola Template</span>
            </button>
          </template>
        </div>
      </section>

      <!-- 3c. Hitung HPP & Persediaan Bahan (Locked with Upgrade to Cloud when not Cloud) -->
      <section
        v-if="!isLaundry"
        data-testid="product-form-hpp-section"
        class="rounded-3xl border border-zinc-200/80 bg-white p-4 sm:p-5 shadow-soft space-y-4 dark:border-slate-700/70 dark:bg-[#171C2B]"
      >
        <div class="space-y-3">
          <div class="flex items-start gap-3">
            <span
              class="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-indigo-50 text-primary dark:bg-indigo-500/15 dark:text-indigo-300"
            >
              <AppIcon name="package" class="h-5 w-5" />
            </span>
            <div class="min-w-0 flex-1">
              <h2 class="text-base font-bold leading-snug text-ink-primary">
                Resep &amp; Hitung HPP
              </h2>
              <p class="mt-0.5 text-xs leading-relaxed text-ink-secondary">
                Hitung modal bahan baku otomatis untuk menu ini.
              </p>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <span
              v-if="!hasCloudAccess"
              class="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
            >
              <AppIcon name="lock" class="h-3.5 w-3.5" />
              <span>Paket Cloud</span>
            </span>
            <button
              v-else
              type="button"
              data-testid="btn-manage-ingredients"
              class="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-zinc-200 bg-surface px-3 py-1.5 text-xs font-semibold text-ink-primary shadow-2xs transition hover:bg-zinc-100 active:scale-95 cursor-pointer dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              @click="showIngredientManagerModal = true"
            >
              <AppIcon name="variants" class="h-3.5 w-3.5 text-ink-secondary" />
              <span>Kelola Stok</span>
            </button>
          </div>
        </div>

        <!-- Locked State for Non-Cloud Users -->
        <div
          v-if="!hasCloudAccess"
          data-testid="product-form-hpp-locked"
          class="space-y-3 rounded-2xl border border-amber-200/90 bg-amber-50/60 p-3.5"
        >
          <div class="flex items-start gap-3">
            <span
              class="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-amber-100 text-amber-600"
            >
              <AppIcon name="lock" class="h-5 w-5" />
            </span>
            <div class="min-w-0 space-y-1">
              <p class="text-sm font-bold text-ink-primary">Hitung HPP &amp; Persediaan Bahan Terkunci</p>
              <p
                class="text-xs leading-relaxed text-ink-secondary"
                data-testid="product-form-hpp-lock-text"
              >
                Fitur hitung HPP otomatis dari resep dan pemotongan persediaan bahan baku (kopi, susu, sirup, cup) hanya tersedia pada Paket Cloud. Silakan upgrade ke Paket Cloud untuk mengaktifkan fitur ini.
              </p>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-2 pt-0.5">
            <button
              type="button"
              data-testid="btn-locked-add-hpp"
              class="inline-flex h-9 items-center gap-1.5 rounded-xl border border-zinc-200 bg-white/80 px-3 text-xs font-semibold text-ink-secondary shadow-2xs transition hover:bg-white active:scale-95"
              @click="showHppModal = true"
            >
              <AppIcon name="lock" class="h-3.5 w-3.5 text-amber-500" />
              <span>Hitung HPP &amp; Resep Bahan</span>
            </button>

            <BaseButton
              v-if="!isCashier"
              type="button"
              size="sm"
              data-testid="btn-upgrade-cloud-hpp"
              class="h-9 text-xs font-bold"
              @click="goToUpgradeCloud"
            >
              <AppIcon name="cloud" class="h-3.5 w-3.5" />
              <span>Upgrade ke Paket Cloud</span>
            </BaseButton>
          </div>
        </div>

        <!-- Cloud Active State -->
        <div v-else class="space-y-3.5" data-testid="product-form-hpp-cloud">
          <!-- Recipe List -->
          <div
            v-if="form.recipe.length === 0"
            class="rounded-2xl bg-indigo-50/55 p-4 text-center space-y-3 dark:bg-indigo-950/25"
          >
            <p class="text-xs text-ink-secondary">Belum ada bahan baku pada resep menu ini.</p>
            <button
              type="button"
              data-testid="btn-add-first-recipe-item"
              class="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-2xl border border-primary bg-white px-4 py-2.5 text-sm font-bold text-primary transition hover:bg-primary/5 active:scale-[0.99] cursor-pointer dark:bg-slate-900"
              @click="addRecipeItem"
            >
              <span>+ Tambah Bahan Baku</span>
            </button>
          </div>

          <div v-else class="space-y-2.5">
            <div
              v-for="(item, idx) in form.recipe"
              :key="idx"
              class="flex items-center gap-2 rounded-2xl border border-zinc-200/80 bg-surface/50 p-2.5 dark:border-slate-700 dark:bg-slate-800/40"
            >
              <!-- Ingredient Selector -->
              <div class="flex-1 min-w-0">
                <select
                  v-model="item.ingredientId"
                  class="h-9 w-full appearance-none rounded-xl border border-zinc-200 bg-white px-2.5 text-xs font-medium text-ink-primary outline-none focus:border-primary dark:border-slate-700 dark:bg-slate-900"
                  @change="onRecipeIngredientChange(item)"
                >
                  <option disabled value="">Pilih Bahan Baku</option>
                  <option v-for="ing in availableIngredients" :key="ing.id" :value="ing.id">
                    {{ ing.name }} ({{ formatCurrency(ing.costPerUnit) }}/{{ ing.unit }})
                  </option>
                </select>
              </div>

              <!-- Quantity Input -->
              <div class="w-24 shrink-0 flex items-center gap-1">
                <input
                  v-model.number="item.quantity"
                  type="number"
                  step="any"
                  placeholder="Jml"
                  class="h-9 w-full rounded-xl border border-zinc-200 bg-white px-2 text-xs text-center font-bold text-ink-primary outline-none focus:border-primary dark:border-slate-700 dark:bg-slate-900"
                  title="Takaran / Jumlah bahan"
                />
                <span class="text-[11px] text-ink-secondary w-7 shrink-0">{{ item.unit || 'pcs' }}</span>
              </div>

              <!-- Line Cost -->
              <div class="w-20 text-right shrink-0">
                <p class="text-xs font-bold text-ink-primary">{{ formatCurrency(getRecipeLineCost(item)) }}</p>
              </div>

              <!-- Remove -->
              <button
                type="button"
                class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/50 cursor-pointer"
                title="Hapus bahan"
                @click="removeRecipeItem(idx)"
              >
                <AppIcon name="trash" class="h-3.5 w-3.5" />
              </button>
            </div>

            <button
              type="button"
              data-testid="btn-add-recipe-row"
              class="flex min-h-10 w-full items-center justify-center gap-1.5 rounded-2xl border border-primary bg-white px-4 py-2 text-xs font-bold text-primary transition hover:bg-primary/5 active:scale-[0.99] cursor-pointer dark:bg-slate-900"
              @click="addRecipeItem"
            >
              <span>+ Tambah Bahan Baku</span>
            </button>
          </div>

          <!-- Total HPP & Apply Button -->
          <div
            class="rounded-2xl border border-indigo-200/80 bg-indigo-50/55 p-4 space-y-3 dark:border-indigo-500/30 dark:bg-indigo-950/35"
          >
            <div class="space-y-0.5">
              <p class="text-xs font-bold text-ink-primary">Total HPP Resep</p>
              <p class="text-2xl font-bold text-primary tabular-nums" data-testid="total-recipe-cost">
                {{ formatCurrency(totalRecipeCost) }}
              </p>
              <p v-if="Number(form.price) > 0" class="text-xs text-ink-secondary">
                Estimasi Margin:
                {{ Math.max(0, Math.round(((Number(form.price) - totalRecipeCost) / Number(form.price)) * 100)) }}%
              </p>
            </div>
            <button
              type="button"
              data-testid="btn-apply-recipe-hpp"
              class="flex min-h-11 w-full items-center justify-center gap-2 rounded-2xl bg-primary px-4 py-2.5 text-sm font-bold text-white shadow-xs transition hover:bg-primary-light active:scale-[0.99] cursor-pointer"
              @click="applyRecipeHpp"
            >
              <svg class="h-4 w-4 shrink-0" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7" />
              </svg>
              <span>Gunakan Sebagai HPP</span>
            </button>
          </div>
        </div>
      </section>

      <!-- 4. Inventaris & Stok (Produk Ritel/FnB) -->
      <section
        v-if="!isLaundry"
        class="rounded-3xl border border-zinc-200/80 bg-white p-4 shadow-soft space-y-3.5"
      >
        <h2 class="text-xs font-bold uppercase tracking-wider text-ink-secondary">
          Inventaris & Stok
        </h2>

        <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <!-- Stok Awal -->
          <div class="space-y-1">
            <BaseInput
              :model-value="form.stock"
              label="Stok"
              type="number"
              placeholder="0"
              :disabled="isEditMode"
              :hint="isEditMode ? 'Gunakan menu Stok untuk sesuaikan' : ''"
              @update:model-value="form.stock = $event"
            />
            <p v-if="errors.stock" class="text-xs text-red-600">{{ errors.stock }}</p>
          </div>

          <!-- Satuan -->
          <div class="space-y-1.5">
            <div class="flex items-center justify-between">
              <label class="block text-sm font-medium text-ink-primary">Satuan</label>
              <button
                type="button"
                class="text-[11px] font-semibold text-primary hover:underline"
                @click="router.push({ name: 'units' })"
              >
                + Kelola Master
              </button>
            </div>
            <div class="relative">
              <select
                :value="isCustomUnit ? '__custom__' : form.unit"
                class="w-full appearance-none rounded-xl border border-zinc-200 bg-white py-2.5 pl-3.5 pr-10 text-sm text-ink-primary transition focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 dark:border-slate-700 dark:bg-card"
                @change="onUnitSelectChange($event.target.value)"
              >
                <option v-for="u in unitStore.sortedUnits" :key="u" :value="u">
                  {{ u }}
                </option>
                <option value="__custom__">+ Satuan Baru / Lainnya...</option>
              </select>
              <span class="pointer-events-none absolute inset-y-0 right-0 flex items-center pr-3 text-ink-secondary">
                <AppIcon name="chevron-down" class="size-4" />
              </span>
            </div>

            <!-- Custom unit input if selected -->
            <div v-if="isCustomUnit" class="mt-2">
              <BaseInput
                :model-value="customUnitInput"
                placeholder="Ketik nama satuan baru..."
                @update:model-value="onCustomUnitInput"
              />
            </div>

            <!-- Quick picks -->
            <div class="flex flex-wrap gap-1.5 pt-1">
              <button
                v-for="quick in quickUnits"
                :key="quick"
                type="button"
                class="rounded-lg px-2.5 py-1 text-xs font-medium transition cursor-pointer"
                :class="form.unit === quick ? 'bg-primary text-white shadow-xs' : 'border border-zinc-200 bg-zinc-50 text-ink-secondary hover:bg-zinc-100 dark:border-slate-700 dark:bg-slate-800'"
                @click="selectQuickUnit(quick)"
              >
                {{ quick }}
              </button>
            </div>
            <p v-if="errors.unit" class="text-xs text-red-600">{{ errors.unit }}</p>
          </div>

          <!-- Stok Minimum -->
          <div class="space-y-1">
            <BaseInput
              :model-value="form.minStock"
              label="Stok Minimum"
              type="number"
              placeholder="0"
              @update:model-value="form.minStock = $event"
            />
            <p v-if="errors.minStock" class="text-xs text-red-600">{{ errors.minStock }}</p>
          </div>
        </div>
      </section>

      <!-- 4b. Spesifikasi Layanan Laundry -->
      <section
        v-else
        class="rounded-3xl border border-zinc-200/80 bg-white p-4 shadow-soft space-y-3.5"
      >
        <h2 class="text-xs font-bold uppercase tracking-wider text-ink-secondary">
          Spesifikasi Layanan
        </h2>

        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <!-- Pricing Unit -->
          <label class="flex flex-col gap-1.5">
            <span class="text-xs font-semibold text-ink-secondary">Pricing Unit</span>
            <select
              v-model="form.pricingUnit"
              class="h-11 w-full rounded-2xl border border-zinc-200/90 bg-white px-3.5 text-sm font-medium text-ink-primary outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/10"
            >
              <option value="kg">kg (Kilogram)</option>
              <option value="pcs">pcs (Satuan)</option>
            </select>
            <p v-if="errors.pricingUnit" class="text-xs text-red-600">{{ errors.pricingUnit }}</p>
          </label>

          <!-- Min Quantity -->
          <div class="space-y-1">
            <BaseInput
              :model-value="form.minQuantity"
              label="Minimum Order"
              type="number"
              placeholder="Opsional (contoh: 3)"
              @update:model-value="form.minQuantity = $event"
            />
            <p v-if="errors.minQuantity" class="text-xs text-red-600">{{ errors.minQuantity }}</p>
          </div>

          <!-- Estimasi Durasi -->
          <div class="space-y-1 sm:col-span-2">
            <BaseInput
              :model-value="form.estimatedDuration"
              label="Estimasi Pengerjaan"
              placeholder="Contoh: 2 hari / 12 jam"
              @update:model-value="form.estimatedDuration = $event"
            />
          </div>
        </div>
      </section>

      <!-- 5. Tampilan Kasir (Interactive Switch) -->
      <section class="rounded-3xl border border-zinc-200/80 bg-white p-4 shadow-soft">
        <div class="flex items-center justify-between gap-3">
          <div class="min-w-0">
            <p class="text-sm font-bold text-ink-primary">Tampilkan di Kasir POS</p>
            <p class="text-xs text-ink-secondary">
              {{
                form.isActive
                  ? 'Menu aktif dan langsung muncul di daftar kasir'
                  : 'Menu dinonaktifkan dari kasir POS'
              }}
            </p>
          </div>

          <!-- Modern iOS-style toggle switch -->
          <button
            type="button"
            role="switch"
            :aria-checked="form.isActive"
            :disabled="isCashier"
            class="relative inline-flex h-7 w-12 shrink-0 rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none"
            :class="[
              form.isActive ? 'bg-primary' : 'bg-zinc-200',
              isCashier ? 'cursor-not-allowed opacity-60' : 'cursor-pointer',
            ]"
            @click="!isCashier && (form.isActive = !form.isActive)"
          >
            <span
              class="pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow-md ring-0 transition duration-200 ease-in-out"
              :class="form.isActive ? 'translate-x-5' : 'translate-x-0'"
            />
          </button>
        </div>
      </section>

      <!-- Submit Actions -->
      <div class="grid grid-cols-2 gap-2.5 pt-2">
        <BaseButton
          type="button"
          variant="secondary"
          class="h-11 text-sm font-semibold"
          @click="router.push({ name: 'products' })"
        >
          Batal
        </BaseButton>

        <BaseButton type="submit" class="h-11 text-sm font-bold shadow-soft"> Simpan </BaseButton>
      </div>
    </form>
    <ProductScannerSheet
      :open="showScanner && isRetail"
      :context-key="scanContext"
      title="Scan Barcode Produk"
      @close="showScanner = false"
      @scanned="form.barcode = $event"
    />
    <ProductQrModal :open="showQr && isRetail" :product="savedProduct" @close="showQr = false" />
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
  </div>
</template>
