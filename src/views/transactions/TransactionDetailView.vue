<script setup>
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import BaseBadge from '@/components/base/BaseBadge.vue'
import BaseButton from '@/components/base/BaseButton.vue'
import BaseInput from '@/components/base/BaseInput.vue'
import { useBusinessStore } from '@/stores/businessStore'
import { useCashStore } from '@/stores/cashStore'
import { useCloudSessionStore } from '@/stores/cloudSessionStore'
import { useCustomerStore } from '@/stores/customerStore'
import { usePaymentMethodStore } from '@/stores/paymentMethodStore'
import { useProductStore } from '@/stores/productStore'
import { useSyncPushStore } from '@/stores/syncPushStore'
import { useTransactionStore } from '@/stores/transactionStore'
import { resolveTransactionCustomer } from '@/utils/customerDisplay'
import { canMergeOrAddOrder } from '@/utils/orderMerge'
import { formatCurrency, formatDateTime } from '@/utils/formatters'

const route = useRoute()
const router = useRouter()
const businessStore = useBusinessStore()
const cashStore = useCashStore()
const cloudStore = useCloudSessionStore()
const customerStore = useCustomerStore()
const paymentMethodStore = usePaymentMethodStore()
const productStore = useProductStore()
const transactionStore = useTransactionStore()
const syncPushStore = useSyncPushStore()

const selectedOutletId = computed(() => cloudStore.selectedOutlet?.id)
const availablePaymentMethods = computed(() => {
  const methods = paymentMethodStore.getMethodsForOutlet(selectedOutletId.value)
  if (methods && methods.length > 0) {
    return methods.map((m) => ({
      id: m.code || m.id,
      label: m.name || m.label || (m.code || m.id).toUpperCase(),
    }))
  }
  return [
    { id: 'cash', label: 'Tunai' },
    { id: 'qris', label: 'QRIS' },
    { id: 'transfer', label: 'Transfer Bank' },
    { id: 'card', label: 'Kartu Debit' },
  ]
})

function paymentMethodIconType(method) {
  const key = `${method?.id || ''} ${method?.label || ''}`.toLowerCase()
  if (key.includes('cash') || key.includes('tunai')) return 'cash'
  if (key.includes('qris') || key.includes('qr')) return 'qris'
  if (key.includes('transfer') || key.includes('bank')) return 'bank'
  if (key.includes('card') || key.includes('kartu') || key.includes('debit') || key.includes('credit') || key.includes('kredit')) {
    return 'card'
  }
  return 'wallet'
}

const copied = ref(false)
const feedbackToast = ref('')
const showSettlementModal = ref(false)
const settlementMethod = ref('cash')
const settlementCashReceived = ref('')
const settlementError = ref('')

function showToast(msg) {
  feedbackToast.value = msg
  setTimeout(() => {
    feedbackToast.value = ''
  }, 2500)
}

const isLaundry = computed(() => {
  return businessStore.normalizedType === 'Laundry' || businessStore.type === 'Laundry'
})

const transaction = computed(() =>
  transactionStore.items.find((item) => String(item.id) === String(route.params.id)),
)

const laundryStatuses = ['Masuk', 'Diproses', 'Siap Diambil', 'Selesai']

const resolvedCustomer = computed(() =>
  resolveTransactionCustomer(transaction.value, customerStore),
)

const displayCustomerName = computed(() => resolvedCustomer.value.name)
const displayCustomerPhone = computed(() => resolvedCustomer.value.displayPhone)
const channelName = computed(() => {
  const raw = transaction.value?.priceTierName ?? transaction.value?.price_tier_name
  return typeof raw === 'string' && raw.trim() ? raw.trim() : null
})

const displayInvoiceNumber = computed(() => {
  if (!transaction.value) return ''
  return transaction.value.invoiceNumber || transaction.value.orderNumber || transaction.value.id
})

const isRawUuid = computed(() => {
  if (!transaction.value?.id) return false
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    transaction.value.id,
  )
})

const itemList = computed(() => {
  if (!transaction.value) return []
  if (Array.isArray(transaction.value.items)) {
    return transaction.value.items.map((it) => {
      const name = it.name || it.serviceName || 'Item'
      const qty = Number(it.qty ?? it.quantity) || 1
      const price = Number(it.price ?? it.unitPrice) || 0
      const subtotal = it.subtotal != null ? Number(it.subtotal) : price * qty
      const unit = it.unit || it.pricingUnit || 'pcs'
      const variantSummary = it.variant_summary || it.variantSummary || ''
      return {
        ...it,
        name,
        qty,
        price,
        subtotal,
        unit,
        variant_summary: variantSummary,
        variantSummary,
      }
    })
  }
  return []
})

const totalItemCount = computed(() => {
  if (!transaction.value) return 0
  if (typeof transaction.value.itemCount === 'number') return transaction.value.itemCount
  if (itemList.value.length > 0) {
    return itemList.value.reduce((acc, it) => acc + it.qty, 0)
  }
  if (typeof transaction.value.items === 'number') return transaction.value.items
  return 0
})

const paymentMethodLabel = computed(() => {
  if (!transaction.value?.paymentMethod) return '-'
  return paymentMethodStore.getMethodName(transaction.value.paymentMethod)
})

const taxLabel = computed(() => {
  const rate = transaction.value?.taxRate
  return typeof rate === 'number' && Number.isFinite(rate) && rate > 0
    ? `Pajak (${rate}%)`
    : 'Pajak'
})

const showCashSummary = computed(() => {
  return (
    paymentMethodStore.isCashMethod(transaction.value?.paymentMethod) &&
    transaction.value?.cashReceived != null &&
    transaction.value?.changeAmount != null
  )
})

const paymentBadge = computed(() => {
  const pStatus = `${transaction.value?.paymentStatus ?? transaction.value?.payment_status ?? transaction.value?.status ?? ''}`.toLowerCase()
  if (pStatus === 'unpaid' || pStatus === 'pending' || pStatus === 'tempo' || pStatus === 'belum lunas') {
    return { label: 'Belum Lunas', variant: 'warning' }
  }
  if (pStatus === 'refund' || pStatus === 'refunded') {
    return { label: 'Refund', variant: 'purple' }
  }
  if (pStatus === 'paid' || pStatus === 'lunas' || pStatus === 'completed') {
    return { label: 'Lunas', variant: 'success' }
  }
  return { label: transaction.value?.paymentStatus || transaction.value?.status || 'Lunas', variant: 'success' }
})

const optimisticOrderStatus = ref(null)
const isUpdatingStatus = ref(null)

const orderBadge = computed(() => {
  if (optimisticOrderStatus.value) {
    if (optimisticOrderStatus.value === 'Batal') return { label: 'Batal', variant: 'danger' }
    if (optimisticOrderStatus.value === 'Siap') return { label: 'Siap', variant: 'success' }
    return { label: 'Proses', variant: 'info' }
  }
  const os = transaction.value?.orderStatus ?? transaction.value?.order_status
  if (!os) {
    if (transaction.value?.status === 'completed') {
      return { label: 'Selesai', variant: 'success' }
    }
    return null
  }
  const s = String(os).toLowerCase()
  if (s === 'batal' || s === 'cancelled' || s === 'void') {
    return { label: 'Batal', variant: 'danger' }
  }
  if (s === 'proses' || s === 'diproses' || s === 'processing' || s === 'masuk') {
    return { label: 'Proses', variant: 'info' }
  }
  if (s === 'siap' || s === 'siap diambil' || s === 'ready') {
    return { label: 'Siap', variant: 'success' }
  }
  if (s === 'selesai' || s === 'completed') {
    return { label: 'Selesai', variant: 'success' }
  }
  return { label: os, variant: 'info' }
})

const currentOrderStatus = computed(() => {
  if (optimisticOrderStatus.value) return optimisticOrderStatus.value
  const os = transaction.value?.orderStatus
  if (os === 'Batal' || os === 'cancelled') return 'Batal'
  if (os === 'Siap' || os === 'ready' || os === 'Selesai' || os === 'completed') return 'Siap'
  return 'Proses'
})

const isUnpaidTransaction = computed(() => paymentBadge.value.label === 'Belum Lunas')

const canEditItems = computed(() => canMergeOrAddOrder(transaction.value))

// === MODAL EDIT MENU / ITEM PESANAN ===
const showEditItemsModal = ref(false)
const editableItems = ref([])
const showAddProductPicker = ref(false)
const productSearchQuery = ref('')
const editItemsError = ref('')

const availableProducts = computed(() => {
  const query = productSearchQuery.value.trim().toLowerCase()
  return (productStore.products || [])
    .filter((p) => p.active !== false)
    .filter((p) => {
      if (!query) return true
      return (
        (p.name && p.name.toLowerCase().includes(query)) ||
        (p.category && p.category.toLowerCase().includes(query))
      )
    })
})

function openEditItemsModal() {
  if (!transaction.value) return
  editableItems.value = (transaction.value.items || []).map((it) => {
    const rawProdId = it.productId ?? it.product_id ?? it.serviceId ?? it.id
    const cleanProdId =
      typeof rawProdId === 'string' && rawProdId.includes('::')
        ? rawProdId.split('::')[0]
        : rawProdId
    const qty = Number(it.qty ?? it.quantity) || 1
    const price = Number(it.price ?? it.unitPrice) || 0
    const variantSummary = it.variant_summary || it.variantSummary || ''
    const variantsSnapshot = it.variants_snapshot || it.variantsSnapshot || it.selectedOptions || []
    return {
      ...it,
      id: it.id || cleanProdId,
      productId: cleanProdId,
      name: it.name || it.serviceName || 'Item',
      qty,
      price,
      subtotal: it.subtotal != null ? Number(it.subtotal) : price * qty,
      unit: it.unit || it.pricingUnit || 'pcs',
      variant_summary: variantSummary,
      variantSummary,
      variants_snapshot: variantsSnapshot,
      variantsSnapshot,
      selectedOptions: variantsSnapshot,
    }
  })
  productSearchQuery.value = ''
  showAddProductPicker.value = false
  editItemsError.value = ''
  showEditItemsModal.value = true
}

function incrementEditItem(index) {
  const it = editableItems.value[index]
  if (!it) return
  it.qty += 1
  it.subtotal = it.qty * it.price
}

function decrementEditItem(index) {
  const it = editableItems.value[index]
  if (!it) return
  if (it.qty > 1) {
    it.qty -= 1
    it.subtotal = it.qty * it.price
  } else {
    removeEditItem(index)
  }
}

function removeEditItem(index) {
  editableItems.value.splice(index, 1)
}

function addProductToEdit(product) {
  const existing = editableItems.value.find(
    (it) => String(it.productId ?? it.id) === String(product.id),
  )
  if (existing) {
    existing.qty += 1
    existing.subtotal = existing.qty * existing.price
  } else {
    const price = Number(product.price ?? product.unitPrice) || 0
    editableItems.value.push({
      id: product.id,
      productId: product.id,
      name: product.name,
      price,
      qty: 1,
      subtotal: price,
      unit: product.unit || product.pricingUnit || 'pcs',
    })
  }
  showAddProductPicker.value = false
  productSearchQuery.value = ''
}

const editItemsSubtotal = computed(() => {
  return editableItems.value.reduce(
    (sum, it) => sum + (Number(it.subtotal) || Number(it.price || 0) * Number(it.qty || 1)),
    0,
  )
})

const editItemsDiscount = computed(() => {
  if (!transaction.value) return 0
  const sub = editItemsSubtotal.value
  let disc = Number(transaction.value.discount || 0)
  if (transaction.value.appliedPromo) {
    const promo = transaction.value.appliedPromo
    const dtype = String(promo.discount_type ?? promo.discountType ?? promo.type ?? '').toLowerCase()
    if (dtype === 'percent' || dtype === 'percentage') {
      const rawRate = Number(promo.discount_value ?? promo.discountValue ?? promo.value ?? 0)
      const basisPoints = rawRate > 100 ? rawRate : Math.round(rawRate * 100)
      disc = Math.floor((sub * basisPoints) / 10000)
      const maxDisc = Number(promo.max_discount ?? promo.maxDiscount ?? 0)
      if (maxDisc > 0) disc = Math.min(disc, maxDisc)
    }
  }
  return Math.min(disc, sub)
})

const editItemsTax = computed(() => {
  if (!transaction.value) return 0
  const taxable = editItemsSubtotal.value - editItemsDiscount.value
  if (transaction.value.taxRate && Number(transaction.value.taxRate) > 0) {
    return Math.round((taxable * Number(transaction.value.taxRate)) / 100)
  }
  if (
    transaction.value.taxEnabled &&
    Number(transaction.value.tax) > 0 &&
    Number(transaction.value.subtotal) > 0
  ) {
    const effRate = Number(transaction.value.tax) / Number(transaction.value.subtotal)
    return Math.round(taxable * effRate)
  }
  return 0
})

const editItemsTotal = computed(() => {
  return Math.max(0, editItemsSubtotal.value - editItemsDiscount.value + editItemsTax.value)
})

function saveEditedItems() {
  if (!transaction.value) return
  editItemsError.value = ''
  if (editableItems.value.length === 0) {
    editItemsError.value = 'Pesanan harus memiliki minimal 1 item menu.'
    return
  }

  const res = transactionStore.updateTransactionItems({
    transactionId: transaction.value.id,
    items: editableItems.value,
    productStore,
    cashStore,
    discount: editItemsDiscount.value,
    tax: editItemsTax.value,
    total: editItemsTotal.value,
  })

  if (res.success) {
    showEditItemsModal.value = false
    void syncPushStore.pushIfOnline()
    showToast('✓ Menu pesanan berhasil diperbarui!')
  } else {
    editItemsError.value = res.error || 'Gagal menyimpan perubahan menu.'
  }
}

// === MODAL EDIT STATUS & METODE PEMBAYARAN ===
const showEditPaymentModal = ref(false)
const editOrderStatus = ref('Proses')
const editPaymentStatus = ref('paid')
const editPaymentMethod = ref('cash')
const editCashReceived = ref('')
const editPaymentError = ref('')

function openEditPaymentModal() {
  if (!transaction.value) return
  editOrderStatus.value = currentOrderStatus.value
  const ps = String(
    transaction.value.paymentStatus || transaction.value.status || 'paid',
  ).toLowerCase()
  if (ps === 'unpaid' || ps === 'pending' || ps === 'tempo' || ps === 'belum lunas') {
    editPaymentStatus.value = 'unpaid'
  } else if (ps === 'refund' || ps === 'refunded') {
    editPaymentStatus.value = 'refund'
  } else {
    editPaymentStatus.value = 'paid'
  }

  const pm = String(transaction.value.paymentMethod || 'cash').toLowerCase()
  editPaymentMethod.value = pm === 'unpaid' ? 'cash' : pm
  editCashReceived.value = String(transaction.value.cashReceived ?? transaction.value.total ?? '')
  editPaymentError.value = ''
  showEditPaymentModal.value = true
}

const isEditPaymentCash = computed(() => {
  return paymentMethodStore.isCashMethod(editPaymentMethod.value)
})

const editCalculatedChange = computed(() => {
  if (!isEditPaymentCash.value || !transaction.value) return 0
  const received = Number(editCashReceived.value) || 0
  return Math.max(0, received - Number(transaction.value.total || 0))
})

function saveEditedPayment() {
  if (!transaction.value) return
  editPaymentError.value = ''

  const isCash = isEditPaymentCash.value
  const isPaid = editPaymentStatus.value === 'paid'
  const total = Number(transaction.value.total) || 0

  if (isPaid && isCash) {
    const rec = Number(editCashReceived.value)
    if (Number.isNaN(rec) || rec < total) {
      editPaymentError.value = 'Nominal uang diterima kurang dari total pembayaran.'
      return
    }
  }

  const res = transactionStore.updateTransactionPayment({
    transactionId: transaction.value.id,
    orderStatus: editOrderStatus.value,
    paymentStatus: editPaymentStatus.value,
    paymentMethod: editPaymentMethod.value,
    cashReceived: isCash ? Number(editCashReceived.value) : 0,
    changeAmount: isCash ? editCalculatedChange.value : 0,
    cashStore,
    productStore,
  })

  if (res.success) {
    showEditPaymentModal.value = false
    void syncPushStore.pushIfOnline()
    showToast('✓ Status & pembayaran berhasil diperbarui!')
  } else {
    editPaymentError.value = res.error || 'Gagal mengubah pembayaran.'
  }
}

onMounted(() => {
  if (route.query.edit === 'items' && canEditItems.value) {
    openEditItemsModal()
  } else if (route.query.edit === 'payment') {
    openEditPaymentModal()
  }
})

async function handleUpdateOrderStatus(status) {
  if (!transaction.value) return
  if (isUpdatingStatus.value || currentOrderStatus.value === status) return

  // Eager / optimistic update immediately on touch
  optimisticOrderStatus.value = status
  isUpdatingStatus.value = status

  try {
    transactionStore.updateOrderStatus(transaction.value.id, status)
    showToast(`✓ Status pesanan diubah ke ${status}`)
    const pushPromise = syncPushStore.pushIfOnline?.()
    await Promise.all([
      new Promise((resolve) => setTimeout(resolve, 600)),
      Promise.resolve(pushPromise).catch(() => null),
    ])
  } catch (err) {
    console.error('Failed to update order status:', err)
  } finally {
    isUpdatingStatus.value = null
    optimisticOrderStatus.value = null
  }
}

function openSettlement() {
  settlementMethod.value = 'cash'
  settlementCashReceived.value = String(transaction.value?.total ?? '')
  settlementError.value = ''
  showSettlementModal.value = true
}

function confirmSettlement() {
  if (!transaction.value) return
  settlementError.value = ''
  const total = Number(transaction.value.total) || 0
  const isCash = paymentMethodStore.isCashMethod(settlementMethod.value)
  const cashRec = isCash ? Number(settlementCashReceived.value) : 0
  if (isCash && (Number.isNaN(cashRec) || cashRec < total)) {
    settlementError.value = 'Nominal uang diterima kurang dari total tagihan.'
    return
  }
  const change = isCash ? Math.max(0, cashRec - total) : 0
  const result = transactionStore.settleTransactionPayment({
    transactionId: transaction.value.id,
    paymentMethod: settlementMethod.value,
    cashReceived: cashRec,
    changeAmount: change,
  })
  if (result.success) {
    showSettlementModal.value = false
    void syncPushStore.pushIfOnline()
  } else {
    settlementError.value = result.error || 'Pelunasan gagal disimpan.'
  }
}

function statusVariant(status) {
  if (status === 'paid' || status === 'completed') return 'success'
  if (status === 'refunded') return 'purple'
  if (status === 'unpaid' || status === 'pending') return 'warning'
  return 'neutral'
}

function statusLabel(status) {
  if (status === 'paid') return 'Lunas'
  if (status === 'completed') return 'Selesai'
  if (status === 'refunded') return 'Refund'
  if (status === 'unpaid' || status === 'pending') return 'Belum Lunas'
  return status || '-'
}

async function copyInvoiceNumber() {
  if (!displayInvoiceNumber.value) return
  try {
    if (navigator?.clipboard?.writeText) {
      await navigator.clipboard.writeText(displayInvoiceNumber.value)
    }
    copied.value = true
    setTimeout(() => {
      copied.value = false
    }, 2000)
  } catch {
    // clipboard fallback
  }
}
</script>

<template>
  <div class="mx-auto max-w-xl space-y-4 pb-28">
    <!-- Floating Toast Notification -->
    <div
      v-if="feedbackToast"
      class="fixed top-16 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 rounded-2xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white shadow-xl transition-all"
    >
      <svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
        <polyline points="20 6 9 17 4 12" />
      </svg>
      <span>{{ feedbackToast }}</span>
    </div>

    <!-- Top Navigation Bar -->
    <div class="flex items-center justify-between gap-3">
      <button
        type="button"
        aria-label="Kembali"
        title="Kembali"
        class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-zinc-200 bg-white text-ink-primary shadow-2xs transition hover:bg-zinc-50 active:scale-95 cursor-pointer dark:border-slate-700 dark:bg-slate-800 dark:text-zinc-200"
        @click="router.push('/transactions')"
      >
        <span class="sr-only">Kembali</span>
        <svg class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true">
          <path stroke-linecap="round" stroke-linejoin="round" d="M15 19l-7-7 7-7" />
        </svg>
      </button>

      <BaseButton
        v-if="transaction"
        variant="secondary"
        size="sm"
        class="gap-2 shadow-xs"
        @click="router.push(`/transactions/${transaction.id}/receipt`)"
      >
        <svg
          class="h-4 w-4 text-zinc-500"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          viewBox="0 0 24 24"
        >
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
          />
        </svg>
        <span><span class="sr-only">Lihat </span>Struk</span>
      </BaseButton>
    </div>

    <!-- Main Minimalist Invoice Card -->
    <div v-if="transaction" class="space-y-4">
      <div class="rounded-3xl border border-zinc-200/80 bg-white p-5 shadow-soft md:p-6 space-y-5">
        <!-- Invoice & Status Header -->
        <div class="flex items-start justify-between gap-3 border-b border-zinc-100 pb-4">
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-1.5">
              <span class="font-mono text-xs font-semibold uppercase tracking-wider text-primary break-all">
                {{ displayInvoiceNumber }}
              </span>
              <BaseBadge
                v-if="channelName"
                variant="purple"
                data-testid="transaction-detail-channel-badge"
              >
                {{ channelName }}
              </BaseBadge>
              <button
                type="button"
                class="inline-flex items-center gap-1 rounded-md bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium text-zinc-500 hover:bg-zinc-200 transition"
                title="Salin No. Invoice"
                @click="copyInvoiceNumber"
              >
                <svg
                  v-if="!copied"
                  class="h-3 w-3"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  viewBox="0 0 24 24"
                >
                  <path
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"
                  />
                </svg>
                <span>{{ copied ? 'Disalin!' : 'Salin' }}</span>
              </button>
            </div>

            <!-- Customer Name & Phone -->
            <h2 class="mt-1.5 text-xl font-bold text-ink-primary truncate" data-testid="transaction-detail-customer-name">
              {{ displayCustomerName }}
            </h2>
            <p
              v-if="displayCustomerPhone"
              class="mt-0.5 font-mono text-xs font-medium text-ink-secondary truncate"
              data-testid="transaction-detail-customer-phone"
            >
              {{ displayCustomerPhone }}
            </p>

            <!-- Timestamp & ID reference -->
            <div class="mt-1 flex flex-wrap items-center gap-2 text-xs text-ink-secondary">
              <span>{{ formatDateTime(transaction.createdAt) }}</span>
              <span v-if="isRawUuid && transaction.invoiceNumber" class="text-zinc-300">•</span>
              <span
                v-if="isRawUuid && transaction.invoiceNumber"
                class="font-mono text-[11px] text-zinc-400"
              >
                ID: {{ transaction.id.slice(0, 8) }}...
              </span>
            </div>
          </div>

          <div class="flex items-center gap-1.5 flex-wrap justify-end">
            <BaseBadge
              v-if="orderBadge"
              :variant="orderBadge.variant"
              class="capitalize shrink-0"
              data-testid="detail-order-status-badge"
            >
              {{ orderBadge.label }}
            </BaseBadge>
            <BaseBadge
              :variant="paymentBadge.variant"
              class="capitalize shrink-0"
              data-testid="detail-payment-status-badge"
            >
              {{ paymentBadge.label }}
            </BaseBadge>
          </div>
        </div>

        <!-- Detail Item List (User Request) -->
        <div class="space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold uppercase tracking-wider text-ink-secondary">
            <div class="flex items-center gap-2">
              <span>Rincian Item</span>
              <span class="rounded-full bg-zinc-100 px-2 py-0.5 text-[11px] font-medium text-zinc-600 dark:bg-slate-800 dark:text-slate-300">
                {{ totalItemCount }} item
              </span>
            </div>
            <div class="flex flex-wrap items-center gap-1.5 shrink-0">
              <button
                v-if="canEditItems"
                type="button"
                class="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded-lg border border-sky-300 bg-sky-50 px-2.5 py-1 text-xs font-bold text-sky-700 hover:bg-sky-100 transition cursor-pointer dark:border-sky-800 dark:bg-sky-950/60 dark:text-sky-300"
                data-testid="btn-add-items-in-pos"
                title="Buka di kasir POS untuk tambah menu"
                @click="router.push({ path: '/pos', query: { add_to_order: transaction.id } })"
              >
                <svg class="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                  <path d="M12 5v14M5 12h14" />
                </svg>
                <span>Tambah di Kasir</span>
              </button>
              <button
                v-if="canEditItems"
                type="button"
                class="inline-flex shrink-0 whitespace-nowrap items-center gap-1 rounded-lg bg-primary/10 px-2.5 py-1 text-xs font-bold text-primary hover:bg-primary/20 transition cursor-pointer dark:bg-primary/20 dark:text-primary-light"
                data-testid="btn-open-edit-items"
                @click="openEditItemsModal"
              >
                <svg class="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7" />
                  <path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z" />
                </svg>
                <span>Edit Menu</span>
              </button>
            </div>
          </div>

          <!-- Items Breakdown -->
          <div v-if="itemList.length > 0" class="divide-y divide-zinc-100">
            <div
              v-for="(item, index) in itemList"
              :key="`${item.id || item.name}-${index}`"
              class="flex items-center justify-between py-2.5 first:pt-0 last:pb-0"
              data-testid="transaction-item-row"
            >
              <div class="min-w-0 pr-3">
                <p class="text-sm font-medium text-ink-primary truncate">{{ item.name }}</p>
                <p v-if="item.variant_summary || item.variantSummary" class="text-xs text-primary font-medium dark:text-indigo-400">
                  {{ item.variant_summary || item.variantSummary }}
                </p>
                <p class="text-xs text-ink-secondary mt-0.5">
                  {{ item.qty }} {{ item.unit && item.unit !== 'pcs' ? item.unit : '' }} ×
                  {{ formatCurrency(item.price) }}
                </p>
              </div>
              <div class="text-right text-sm font-semibold text-ink-primary shrink-0">
                {{ formatCurrency(item.subtotal) }}
              </div>
            </div>
          </div>

          <!-- Fallback when items is just a count or empty -->
          <div v-else class="rounded-2xl bg-zinc-50 p-3.5 text-xs text-ink-secondary text-center">
            {{ totalItemCount > 0 ? `${totalItemCount} item dalam pesanan ini` : 'Tidak ada rincian item' }}
          </div>
        </div>

        <!-- Payment Breakdown (Ringkasan Pembayaran) -->
        <div class="space-y-2 border-t border-zinc-100 pt-4 text-sm">
          <div class="flex items-center justify-between text-ink-secondary">
            <span>Subtotal</span>
            <span class="font-medium text-ink-primary">
              {{ formatCurrency(transaction.subtotal || transaction.total) }}
            </span>
          </div>

          <div
            v-if="Number(transaction.discount) > 0"
            class="flex items-center justify-between text-emerald-600"
          >
            <span>{{ transaction.appliedPromo?.name || transaction.discountLabel || 'Diskon' }}</span>
            <span class="font-semibold">-{{ formatCurrency(transaction.discount) }}</span>
          </div>

          <div
            v-if="Number(transaction.tax) > 0"
            class="flex items-center justify-between text-ink-secondary"
          >
            <span>{{ taxLabel }}</span>
            <span class="font-medium text-ink-primary">{{ formatCurrency(transaction.tax) }}</span>
          </div>

          <div class="flex items-center justify-between border-t border-zinc-200/80 pt-3 text-base">
            <span class="font-semibold text-ink-primary">Total Transaksi</span>
            <span class="text-xl font-bold text-primary">
              {{ formatCurrency(transaction.total) }}
            </span>
          </div>
        </div>

        <!-- Payment Method & Cash Info -->
        <div class="rounded-2xl bg-zinc-50 p-3.5 space-y-2 border border-zinc-100 text-xs">
          <div class="flex items-center justify-between">
            <span class="text-ink-secondary font-medium">Metode Pembayaran</span>
            <div class="flex items-center gap-2">
              <span
                class="font-semibold uppercase tracking-wide text-ink-primary bg-white px-2.5 py-1 rounded-lg border border-zinc-200/60 shadow-2xs"
              >
                {{ paymentMethodLabel }}
              </span>
              <button
                type="button"
                class="inline-flex items-center gap-1 rounded-lg bg-zinc-200/80 px-2.5 py-1 text-xs font-bold text-ink-primary hover:bg-zinc-300 transition cursor-pointer"
                data-testid="btn-open-edit-payment"
                @click="openEditPaymentModal"
              >
                <svg class="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7" />
                  <path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z" />
                </svg>
                <span>Ubah</span>
              </button>
            </div>
          </div>

          <template v-if="showCashSummary">
            <div class="flex items-center justify-between text-ink-secondary">
              <span>Uang Diterima</span>
              <span class="font-medium text-ink-primary">{{ formatCurrency(transaction.cashReceived) }}</span>
            </div>
            <div class="flex items-center justify-between text-ink-secondary">
              <span>Kembalian</span>
              <span class="font-medium text-ink-primary">{{ formatCurrency(transaction.changeAmount) }}</span>
            </div>
          </template>
        </div>

        <!-- Pelunasan Pembayaran (Jika Belum Lunas / Unpaid) -->
        <div
          v-if="isUnpaidTransaction"
          class="rounded-2xl border border-amber-200/80 bg-amber-50/60 p-4 space-y-3 dark:border-amber-500/30 dark:bg-amber-500/10"
          data-testid="unpaid-settlement-section"
        >
          <div class="flex items-center justify-between gap-3">
            <div>
              <p class="text-xs font-bold text-amber-900 dark:text-amber-200">Pesanan Belum Lunas (Tempo)</p>
              <p class="text-[11px] text-amber-800/80 dark:text-amber-300/80">Tagihan sebesar {{ formatCurrency(transaction.total) }}</p>
            </div>
            <BaseButton
              size="sm"
              variant="primary"
              data-testid="btn-open-settle-modal"
              @click="openSettlement"
            >
              Lunasi
            </BaseButton>
          </div>
        </div>

        <!-- Order Laundry Stepper/Status (HANYA jika bisnis bertipe Laundry) -->
        <div
          v-if="isLaundry && transaction.orderStatus"
          class="rounded-2xl border border-zinc-200/70 p-4 space-y-3"
          data-testid="laundry-order-status-section"
        >
          <p class="text-xs font-semibold uppercase tracking-wider text-ink-secondary">
            Status Order Laundry
          </p>
          <div class="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <BaseButton
              v-for="status in laundryStatuses"
              :key="status"
              size="sm"
              :variant="transaction.orderStatus === status ? 'primary' : 'secondary'"
              class="w-full text-xs"
              @click="transactionStore.updateOrderStatus(transaction.id, status); syncPushStore.pushIfOnline()"
            >
              {{ status }}
            </BaseButton>
          </div>
        </div>

        <!-- Status Order Pesanan (Untuk Retail / Cafe / UMKM) -->
        <div
          v-else-if="!isLaundry"
          class="rounded-2xl border border-zinc-200/70 p-4 space-y-3"
          data-testid="retail-order-status-section"
        >
          <div class="flex items-center justify-between">
            <p class="text-xs font-semibold uppercase tracking-wider text-ink-secondary">
              Status Pesanan
            </p>
            <BaseBadge :variant="orderBadge?.variant || 'info'">
              {{ orderBadge?.label || 'Proses' }}
            </BaseBadge>
          </div>
          <div class="grid grid-cols-3 gap-2">
            <button
              v-for="status in ['Proses', 'Siap', 'Batal']"
              :key="status"
              type="button"
              :disabled="Boolean(isUpdatingStatus)"
              :class="[
                'w-full h-10 px-3 text-xs font-semibold rounded-2xl inline-flex items-center justify-center gap-1.5 transition active:scale-95 cursor-pointer touch-manipulation select-none',
                currentOrderStatus === status
                  ? 'bg-primary text-white shadow-soft'
                  : 'bg-card text-ink-primary ring-1 ring-zinc-200 hover:bg-zinc-50 dark:ring-slate-700/70 dark:hover:bg-slate-800/70',
                isUpdatingStatus === status ? 'ring-2 ring-primary/40' : '',
                isUpdatingStatus && isUpdatingStatus !== status ? 'opacity-40 cursor-not-allowed' : '',
              ]"
              @click="handleUpdateOrderStatus(status)"
            >
              <svg
                v-if="isUpdatingStatus === status"
                class="h-3.5 w-3.5 shrink-0 animate-spin"
                :class="currentOrderStatus === status ? 'text-white' : 'text-primary'"
                viewBox="0 0 24 24"
                fill="none"
              >
                <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="3" />
                <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
              </svg>
              <template v-else>
                <svg v-if="status === 'Proses'" class="h-3.5 w-3.5 shrink-0 text-amber-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <circle cx="12" cy="12" r="10" />
                  <polyline points="12 6 12 12 16 14" />
                </svg>
                <svg v-else-if="status === 'Siap'" class="h-3.5 w-3.5 shrink-0 text-emerald-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                  <polyline points="20 6 9 17 4 12" />
                </svg>
                <svg v-else-if="status === 'Batal'" class="h-3.5 w-3.5 shrink-0 text-rose-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <circle cx="12" cy="12" r="10" />
                  <line x1="4.93" y1="4.93" x2="19.07" y2="19.07" />
                </svg>
              </template>
              <span>{{ isUpdatingStatus === status ? (status === 'Siap' ? 'Menandai Siap...' : `${status}...`) : status }}</span>
            </button>
          </div>
        </div>
      </div>

      <!-- Action Buttons at bottom -->
      <div :class="canEditItems ? 'grid grid-cols-1 sm:grid-cols-2 gap-2' : 'w-full'">
        <button
          v-if="canEditItems"
          type="button"
          data-testid="btn-bottom-add-in-pos"
          class="inline-flex h-12 items-center justify-center gap-2 rounded-2xl bg-sky-50 border border-sky-300 px-4 text-sm font-bold text-sky-700 hover:bg-sky-100 active:scale-95 transition cursor-pointer dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800"
          @click="router.push({ path: '/pos', query: { add_to_order: transaction.id } })"
        >
          <svg class="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
            <line x1="12" y1="5" x2="12" y2="19" />
            <line x1="5" y1="12" x2="19" y2="12" />
          </svg>
          <span>Tambah Pesanan di Kasir</span>
        </button>

        <BaseButton
          block
          variant="primary"
          class="gap-2 shadow-soft h-12"
          :class="canEditItems ? '' : 'w-full'"
          @click="router.push(`/transactions/${transaction.id}/receipt`)"
        >
          <svg class="h-5 w-5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z"
            />
          </svg>
          <span><span class="sr-only">Lihat </span>Struk</span>
        </BaseButton>
      </div>
    </div>

    <!-- Settlement Modal -->
    <div
      v-if="showSettlementModal && transaction"
      class="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] backdrop-blur-xs sm:items-center"
      data-testid="settlement-modal"
    >
      <div class="max-h-[90vh] w-full max-w-sm overflow-y-auto rounded-3xl bg-white p-5 shadow-2xl space-y-4">
        <div class="flex items-center justify-between border-b border-zinc-100 pb-3">
          <h3 class="text-base font-bold text-ink-primary">Pelunasan Pembayaran</h3>
          <button
            type="button"
            class="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-600"
            @click="showSettlementModal = false"
          >
            ✕
          </button>
        </div>

        <div class="space-y-1">
          <p class="text-xs text-ink-secondary">Total Tagihan:</p>
          <p class="text-xl font-bold text-primary">{{ formatCurrency(transaction.total) }}</p>
        </div>

        <div class="space-y-2">
          <label class="text-xs font-semibold text-ink-secondary">Pilih Metode Pelunasan</label>
          <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <button
              v-for="m in [
                { id: 'cash', label: 'Tunai' },
                { id: 'qris', label: 'QRIS' },
                { id: 'transfer', label: 'Transfer' },
                { id: 'card', label: 'Kartu' },
              ]"
              :key="m.id"
              type="button"
              class="rounded-xl border p-2.5 text-center text-xs font-bold transition"
              :class="settlementMethod === m.id ? 'border-primary bg-primary/10 text-primary' : 'border-zinc-200 text-zinc-600 hover:bg-zinc-50'"
              @click="settlementMethod = m.id"
            >
              {{ m.label }}
            </button>
          </div>
        </div>

        <div v-if="settlementMethod === 'cash'" class="space-y-2">
          <BaseInput
            v-model="settlementCashReceived"
            label="Uang Diterima"
            type="number"
            placeholder="Nominal uang tunai"
          />
          <div class="flex gap-2">
            <BaseButton
              size="sm"
              variant="secondary"
              class="w-full text-xs"
              @click="settlementCashReceived = String(transaction.total)"
            >
              Uang Pas
            </BaseButton>
          </div>
        </div>

        <p v-if="settlementError" class="text-xs font-medium text-danger">
          {{ settlementError }}
        </p>

        <div class="flex gap-2 pt-2">
          <BaseButton
            variant="secondary"
            size="md"
            class="flex-1"
            @click="showSettlementModal = false"
          >
            Batal
          </BaseButton>
          <BaseButton
            variant="primary"
            size="md"
            class="flex-1"
            data-testid="btn-confirm-settlement"
            @click="confirmSettlement"
          >
            Simpan Lunas
          </BaseButton>
        </div>
      </div>
    </div>

    <!-- Modal Edit Menu / Items Pesanan -->
    <div
      v-if="showEditItemsModal && transaction"
      class="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] backdrop-blur-xs sm:items-center"
      data-testid="edit-items-modal"
    >
      <div class="max-h-[90vh] w-full max-w-md flex flex-col overflow-hidden rounded-3xl bg-white shadow-2xl dark:bg-slate-900">
        <!-- Header -->
        <div class="flex items-center justify-between border-b border-zinc-100 p-4 dark:border-slate-800">
          <div>
            <h3 class="text-base font-bold text-ink-primary dark:text-white">Edit Menu Pesanan</h3>
            <p class="text-xs text-ink-secondary">Tambah atau kurangi menu saat pesanan proses</p>
          </div>
          <button
            type="button"
            class="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-600 dark:hover:bg-slate-800 cursor-pointer"
            @click="showEditItemsModal = false"
          >
            ✕
          </button>
        </div>

        <!-- Body (scrollable) -->
        <div class="flex-1 overflow-y-auto p-4 space-y-4">
          <!-- Item List -->
          <div class="space-y-2.5">
            <div
              v-for="(item, idx) in editableItems"
              :key="idx"
              class="flex items-center justify-between gap-2 rounded-2xl border border-zinc-200/80 bg-zinc-50/70 p-3 dark:border-slate-800 dark:bg-slate-800/50"
              data-testid="editable-item-row"
            >
              <div class="min-w-0 flex-1">
                <p class="text-sm font-semibold text-ink-primary truncate dark:text-white">{{ item.name }}</p>
                <p v-if="item.variant_summary || item.variantSummary" class="text-xs text-primary font-medium dark:text-indigo-400">
                  {{ item.variant_summary || item.variantSummary }}
                </p>
                <p class="text-xs text-ink-secondary">{{ formatCurrency(item.price) }} / {{ item.unit || 'pcs' }}</p>
                <p class="text-xs font-bold text-primary dark:text-indigo-400 mt-0.5">
                  Subtotal: {{ formatCurrency(item.qty * item.price) }}
                </p>
              </div>

              <!-- Quantity Controls -->
              <div class="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  class="flex h-8 w-8 items-center justify-center rounded-xl border shadow-2xs active:scale-95 transition cursor-pointer"
                  :class="
                    item.qty === 1
                      ? 'border-rose-200 bg-rose-50 text-rose-600 hover:bg-rose-100 hover:border-rose-300 dark:border-rose-900/60 dark:bg-rose-950/50 dark:text-rose-400'
                      : 'border-zinc-300 bg-white text-ink-primary hover:bg-zinc-100 dark:border-slate-700 dark:bg-slate-800 dark:text-white'
                  "
                  :title="item.qty === 1 ? 'Hapus Item' : 'Kurangi Jumlah'"
                  :data-testid="`btn-decrement-${idx}`"
                  @click="decrementEditItem(idx)"
                >
                  <svg v-if="item.qty > 1" class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24">
                    <line x1="5" y1="12" x2="19" y2="12" />
                  </svg>
                  <svg v-else class="h-4 w-4 text-rose-600 dark:text-rose-400" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24">
                    <path d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                  </svg>
                </button>

                <span class="w-7 text-center font-mono text-sm font-bold text-ink-primary dark:text-white" :data-testid="`qty-val-${idx}`">
                  {{ item.qty }}
                </span>

                <button
                  type="button"
                  class="flex h-8 w-8 items-center justify-center rounded-xl bg-primary text-white shadow-2xs hover:bg-primary-hover active:scale-95 transition cursor-pointer"
                  title="Tambah Jumlah"
                  :data-testid="`btn-increment-${idx}`"
                  @click="incrementEditItem(idx)"
                >
                  <svg class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24">
                    <line x1="12" y1="5" x2="12" y2="19" />
                    <line x1="5" y1="12" x2="19" y2="12" />
                  </svg>
                </button>
              </div>
            </div>

            <div v-if="editableItems.length === 0" class="rounded-2xl border border-dashed border-zinc-200 p-6 text-center text-xs text-ink-secondary dark:border-slate-700">
              Belum ada menu yang dipilih. Klik "Tambah Menu Lain" di bawah.
            </div>
          </div>

          <!-- Total Calculation Summary -->
          <div class="rounded-2xl bg-zinc-50 p-3 space-y-1.5 border border-zinc-100 text-xs dark:bg-slate-800/40 dark:border-slate-800">
            <div class="flex items-center justify-between text-ink-secondary">
              <span>Subtotal Baru</span>
              <span class="font-medium text-ink-primary dark:text-white">{{ formatCurrency(editItemsSubtotal) }}</span>
            </div>
            <div v-if="editItemsDiscount > 0" class="flex items-center justify-between text-emerald-600">
              <span>Diskon</span>
              <span class="font-semibold">-{{ formatCurrency(editItemsDiscount) }}</span>
            </div>
            <div v-if="editItemsTax > 0" class="flex items-center justify-between text-ink-secondary">
              <span>{{ taxLabel }}</span>
              <span class="font-medium text-ink-primary dark:text-white">{{ formatCurrency(editItemsTax) }}</span>
            </div>
            <div class="flex items-center justify-between border-t border-zinc-200/80 pt-2 text-sm font-bold text-ink-primary dark:text-white dark:border-slate-700">
              <span>Total Baru</span>
              <span class="text-base text-primary dark:text-indigo-400">{{ formatCurrency(editItemsTotal) }}</span>
            </div>
          </div>

          <p v-if="editItemsError" class="text-xs font-semibold text-rose-500">
            {{ editItemsError }}
          </p>
        </div>

        <!-- Footer -->
        <div class="flex gap-2 border-t border-zinc-100 p-4 dark:border-slate-800">
          <BaseButton
            variant="secondary"
            size="md"
            class="flex-1"
            @click="showEditItemsModal = false"
          >
            Batal
          </BaseButton>
          <BaseButton
            variant="primary"
            size="md"
            class="flex-1"
            data-testid="btn-save-edited-items"
            @click="saveEditedItems"
          >
            Simpan
          </BaseButton>
        </div>
      </div>
    </div>

    <!-- Modal Edit Status & Metode Pembayaran -->
    <div
      v-if="showEditPaymentModal && transaction"
      class="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] backdrop-blur-xs sm:items-center"
      data-testid="edit-payment-modal"
    >
      <div class="flex max-h-[92vh] w-full max-w-[440px] flex-col overflow-hidden rounded-3xl border border-zinc-200/80 bg-white shadow-2xl dark:border-slate-700/80 dark:bg-slate-900">
        <!-- Header -->
        <div class="flex items-start justify-between gap-3 border-b border-zinc-200/70 px-6 py-5 dark:border-slate-800">
          <div class="min-w-0">
            <h3 class="text-[19px] font-bold tracking-tight text-ink-primary dark:text-white">
              Edit Status & Pembayaran
            </h3>
            <p class="mt-1 truncate font-mono text-xs text-ink-secondary dark:text-slate-400">
              {{ displayInvoiceNumber }}
            </p>
          </div>
          <button
            type="button"
            aria-label="Tutup"
            class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-600 dark:hover:bg-slate-800 dark:hover:text-zinc-200 cursor-pointer"
            @click="showEditPaymentModal = false"
          >
            <svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M18 6L6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        <!-- Body -->
        <div class="flex-1 overflow-y-auto px-6 py-5 space-y-5">
          <!-- 1. Status Pesanan -->
          <div class="space-y-2">
            <label class="block text-[13px] font-semibold text-zinc-700 dark:text-slate-300">
              Status Pesanan
            </label>
            <div class="grid grid-cols-3 gap-1.5 rounded-2xl bg-[#F4F3FB] p-1.5 dark:bg-slate-800/80">
              <button
                v-for="s in ['Proses', 'Siap', 'Batal']"
                :key="s"
                type="button"
                class="flex items-center justify-center gap-1.5 rounded-xl px-2 py-2.5 text-[13px] font-semibold transition cursor-pointer"
                :class="
                  editOrderStatus === s
                    ? s === 'Proses'
                      ? 'bg-white text-sky-700 shadow-xs ring-1 ring-black/5 dark:bg-slate-900 dark:text-sky-400 dark:ring-white/10'
                      : s === 'Siap'
                        ? 'bg-white text-emerald-700 shadow-xs ring-1 ring-black/5 dark:bg-slate-900 dark:text-emerald-400 dark:ring-white/10'
                        : 'bg-white text-rose-600 shadow-xs ring-1 ring-black/5 dark:bg-slate-900 dark:text-rose-400 dark:ring-white/10'
                    : 'text-zinc-600 hover:text-zinc-900 dark:text-slate-400 dark:hover:text-slate-200'
                "
                :data-testid="`btn-select-order-status-${s.toLowerCase()}`"
                @click="editOrderStatus = s"
              >
                <span
                  v-if="editOrderStatus === s"
                  class="h-2 w-2 shrink-0 rounded-full"
                  :class="
                    s === 'Proses'
                      ? 'bg-sky-500'
                      : s === 'Siap'
                        ? 'bg-emerald-600'
                        : 'bg-rose-500'
                  "
                />
                <span>{{ s }}</span>
              </button>
            </div>
          </div>

          <!-- 2. Status Pembayaran -->
          <div class="space-y-2">
            <label class="block text-[13px] font-semibold text-zinc-700 dark:text-slate-300">
              Status Pembayaran
            </label>
            <div class="grid grid-cols-3 gap-1.5 rounded-2xl bg-[#F4F3FB] p-1.5 dark:bg-slate-800/80">
              <button
                v-for="ps in [
                  { id: 'paid', label: 'Lunas' },
                  { id: 'unpaid', label: 'Belum Lunas' },
                  { id: 'refund', label: 'Refund' },
                ]"
                :key="ps.id"
                type="button"
                class="flex items-center justify-center gap-1.5 rounded-xl px-2 py-2.5 text-[13px] font-semibold transition cursor-pointer"
                :class="
                  editPaymentStatus === ps.id
                    ? ps.id === 'paid'
                      ? 'bg-white text-emerald-700 shadow-xs ring-1 ring-black/5 dark:bg-slate-900 dark:text-emerald-400 dark:ring-white/10'
                      : ps.id === 'unpaid'
                        ? 'bg-white text-amber-700 shadow-xs ring-1 ring-black/5 dark:bg-slate-900 dark:text-amber-400 dark:ring-white/10'
                        : 'bg-white text-rose-600 shadow-xs ring-1 ring-black/5 dark:bg-slate-900 dark:text-rose-400 dark:ring-white/10'
                    : 'text-zinc-600 hover:text-zinc-900 dark:text-slate-400 dark:hover:text-slate-200'
                "
                :data-testid="`btn-select-payment-status-${ps.id}`"
                @click="editPaymentStatus = ps.id"
              >
                <span
                  v-if="editPaymentStatus === ps.id"
                  class="h-2 w-2 shrink-0 rounded-full"
                  :class="
                    ps.id === 'paid'
                      ? 'bg-emerald-600'
                      : ps.id === 'unpaid'
                        ? 'bg-amber-500'
                        : 'bg-rose-500'
                  "
                />
                <span class="truncate">{{ ps.label }}</span>
              </button>
            </div>
          </div>

          <!-- 3. Metode Pembayaran -->
          <div v-if="editPaymentStatus !== 'refund'" class="space-y-2">
            <label class="block text-[13px] font-semibold text-zinc-700 dark:text-slate-300">
              Metode Pembayaran
            </label>
            <div class="grid grid-cols-2 gap-2.5">
              <button
                v-for="m in availablePaymentMethods"
                :key="m.id"
                type="button"
                class="flex items-center gap-2.5 rounded-2xl border px-3.5 py-3 text-left text-[13px] font-semibold transition cursor-pointer"
                :class="
                  editPaymentMethod === m.id
                    ? 'border-primary bg-[#F5F4FF] text-primary shadow-2xs dark:border-indigo-500 dark:bg-indigo-500/15 dark:text-indigo-300'
                    : 'border-zinc-200/90 bg-white text-zinc-700 hover:border-zinc-300 hover:bg-zinc-50/70 dark:border-slate-700 dark:bg-slate-800/50 dark:text-slate-200 dark:hover:bg-slate-800'
                "
                :data-testid="`btn-select-payment-method-${m.id}`"
                @click="editPaymentMethod = m.id"
              >
                <!-- Cash / Banknote icon -->
                <svg
                  v-if="paymentMethodIconType(m) === 'cash'"
                  class="h-4.5 w-4.5 shrink-0"
                  :class="editPaymentMethod === m.id ? 'text-primary dark:text-indigo-300' : 'text-zinc-500 dark:text-slate-400'"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.8"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <rect x="2" y="6" width="20" height="12" rx="2" />
                  <circle cx="12" cy="12" r="2.5" />
                  <path d="M6 12h.01M18 12h.01" />
                </svg>
                <!-- QRIS icon -->
                <svg
                  v-else-if="paymentMethodIconType(m) === 'qris'"
                  class="h-4.5 w-4.5 shrink-0"
                  :class="editPaymentMethod === m.id ? 'text-primary dark:text-indigo-300' : 'text-zinc-500 dark:text-slate-400'"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.8"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <rect x="3" y="3" width="7" height="7" rx="1" />
                  <rect x="14" y="3" width="7" height="7" rx="1" />
                  <rect x="3" y="14" width="7" height="7" rx="1" />
                  <path d="M14 14h3v3h-3zM20 14v3h-1M14 20h3M20 20h.01" />
                </svg>
                <!-- Bank Transfer icon -->
                <svg
                  v-else-if="paymentMethodIconType(m) === 'bank'"
                  class="h-4.5 w-4.5 shrink-0"
                  :class="editPaymentMethod === m.id ? 'text-primary dark:text-indigo-300' : 'text-zinc-500 dark:text-slate-400'"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.8"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <path d="M3 10h18M5 10v8M10 10v8M14 10v8M19 10v8M2 20h20M12 3l9 5H3l9-5z" />
                </svg>
                <!-- Card / Debit icon -->
                <svg
                  v-else-if="paymentMethodIconType(m) === 'card'"
                  class="h-4.5 w-4.5 shrink-0"
                  :class="editPaymentMethod === m.id ? 'text-primary dark:text-indigo-300' : 'text-zinc-500 dark:text-slate-400'"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.8"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <rect x="2" y="5" width="20" height="14" rx="2" />
                  <path d="M2 10h20M6 15h4" />
                </svg>
                <!-- Fallback Wallet icon -->
                <svg
                  v-else
                  class="h-4.5 w-4.5 shrink-0"
                  :class="editPaymentMethod === m.id ? 'text-primary dark:text-indigo-300' : 'text-zinc-500 dark:text-slate-400'"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.8"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <path d="M20 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2z" />
                  <path d="M16 14h.01" />
                </svg>
                <span class="truncate">{{ m.label }}</span>
              </button>
            </div>
          </div>

          <!-- 4. Uang Diterima & Kembalian jika Tunai -->
          <div
            v-if="editPaymentStatus === 'paid' && isEditPaymentCash"
            class="space-y-3 rounded-2xl bg-[#F5F4FB] p-4 dark:bg-slate-800/70"
          >
            <div class="flex items-center justify-between gap-2">
              <span class="text-[13px] font-medium text-zinc-600 dark:text-slate-400">Total Tagihan</span>
              <span class="text-base font-bold tabular-nums text-primary dark:text-indigo-400">
                {{ formatCurrency(transaction.total) }}
              </span>
            </div>

            <div class="space-y-1.5">
              <label
                for="edit-cash-received-input"
                class="block text-xs font-semibold text-ink-primary dark:text-slate-200"
              >
                Uang Diterima
              </label>
              <div class="flex items-center gap-2 rounded-xl border border-zinc-200/90 bg-white px-3.5 py-2.5 focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/15 dark:border-slate-700 dark:bg-slate-900">
                <span class="text-sm font-semibold text-zinc-500 dark:text-slate-400">Rp</span>
                <input
                  id="edit-cash-received-input"
                  v-model="editCashReceived"
                  type="number"
                  inputmode="numeric"
                  placeholder="0"
                  class="w-full bg-transparent text-[15px] font-bold tabular-nums text-ink-primary outline-none placeholder:font-normal placeholder:text-zinc-400 dark:text-white"
                />
              </div>
            </div>

            <div class="grid grid-cols-3 gap-2">
              <button
                type="button"
                class="rounded-xl border border-zinc-200/90 bg-white py-2 text-xs font-semibold text-ink-primary shadow-2xs transition hover:border-primary/40 hover:text-primary active:scale-95 cursor-pointer dark:border-slate-700 dark:bg-slate-900 dark:text-zinc-200"
                @click="editCashReceived = String(transaction.total)"
              >
                Uang Pas
              </button>
              <button
                type="button"
                class="rounded-xl border border-zinc-200/90 bg-white py-2 text-xs font-semibold text-ink-primary shadow-2xs transition hover:border-primary/40 hover:text-primary active:scale-95 cursor-pointer dark:border-slate-700 dark:bg-slate-900 dark:text-zinc-200"
                @click="editCashReceived = '50000'"
              >
                Rp 50.000
              </button>
              <button
                type="button"
                class="rounded-xl border border-zinc-200/90 bg-white py-2 text-xs font-semibold text-ink-primary shadow-2xs transition hover:border-primary/40 hover:text-primary active:scale-95 cursor-pointer dark:border-slate-700 dark:bg-slate-900 dark:text-zinc-200"
                @click="editCashReceived = '100000'"
              >
                Rp 100.000
              </button>
            </div>

            <div class="flex items-center justify-between border-t border-zinc-200/70 pt-3 dark:border-slate-700/80">
              <span class="text-[13px] font-medium text-zinc-600 dark:text-slate-400">Kembalian</span>
              <span
                class="text-base font-bold tabular-nums"
                :class="editCalculatedChange < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'"
              >
                {{ formatCurrency(editCalculatedChange) }}
              </span>
            </div>
          </div>

          <p v-if="editPaymentError" class="text-xs font-semibold text-rose-500">
            {{ editPaymentError }}
          </p>
        </div>

        <!-- Footer -->
        <div class="flex items-center gap-3 border-t border-zinc-200/70 bg-white px-6 py-4 dark:border-slate-800 dark:bg-slate-900">
          <button
            type="button"
            class="h-11 shrink-0 rounded-xl border border-zinc-200/90 bg-[#F4F3FB] px-5 text-sm font-semibold text-ink-primary transition hover:bg-zinc-200/60 active:scale-95 cursor-pointer dark:border-slate-700 dark:bg-slate-800 dark:text-zinc-200 dark:hover:bg-slate-700"
            @click="showEditPaymentModal = false"
          >
            Batal
          </button>
          <button
            type="button"
            class="inline-flex h-11 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-primary px-5 text-sm font-bold text-white shadow-sm shadow-primary/25 transition hover:bg-primary-hover active:scale-95 cursor-pointer"
            data-testid="btn-save-edited-payment"
            @click="saveEditedPayment"
          >
            <svg class="h-4 w-4 shrink-0" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24" aria-hidden="true">
              <polyline points="20 6 9 17 4 12" />
            </svg>
            <span>Simpan Perubahan</span>
          </button>
        </div>
      </div>
    </div>

    <!-- Not Found State -->
    <div
      v-else-if="!transaction"
      class="rounded-3xl border border-zinc-200/70 bg-white p-8 text-center shadow-soft space-y-3"
    >
      <p class="text-sm text-ink-secondary">Transaksi tidak ditemukan.</p>
      <BaseButton variant="secondary" size="sm" @click="router.push('/transactions')">
        Kembali
      </BaseButton>
    </div>
  </div>
</template>
