<script setup>
import { computed, onMounted, onUnmounted } from 'vue'
import { RouterLink } from 'vue-router'

import TransactionCard from '@/components/transaction/TransactionCard.vue'
import { useBusinessStore } from '@/stores/businessStore'
import { useCloudSessionStore } from '@/stores/cloudSessionStore'
import { useCustomerStore } from '@/stores/customerStore'
import { useSyncPullStore } from '@/stores/syncPullStore'
import { useSyncStatusStore } from '@/stores/syncStatusStore'
import { useTransactionStore } from '@/stores/transactionStore'
import { resolveTransactionCustomer } from '@/utils/customerDisplay'
import { normalizeCustomerPhone } from '@/utils/customerPhone'
import { formatCurrency, toLocalDateString } from '@/utils/formatters'

const transactionStore = useTransactionStore()
const customerStore = useCustomerStore()
const businessStore = useBusinessStore()
const cloudStore = useCloudSessionStore()
const syncPullStore = useSyncPullStore()
const syncStatusStore = useSyncStatusStore()

const todayStr = toLocalDateString(new Date())

const yesterdayStr = (() => {
  const d = new Date()
  d.setDate(d.getDate() - 1)
  return toLocalDateString(d)
})()

// Persistent filter state stored in transactionStore so navigating to Detail & back keeps filters locked
const searchQuery = computed({
  get: () => transactionStore.uiFilters.searchQuery,
  set: (v) => {
    transactionStore.uiFilters.searchQuery = v
  },
})

// Filter tanggal: 'today', 'range', 'yesterday', 'last7', 'last30', 'custom', 'all'
const dateFilter = computed({
  get: () => transactionStore.uiFilters.dateFilter,
  set: (v) => {
    transactionStore.uiFilters.dateFilter = v
  },
})

// Filter metode pembayaran: 'all', 'cash', 'qris', 'transfer', 'card'
const paymentFilter = computed({
  get: () => transactionStore.uiFilters.paymentFilter,
  set: (v) => {
    transactionStore.uiFilters.paymentFilter = v
  },
})

// Filter urutan: 'newest' (Terbaru), 'oldest' (Terlama), 'highest' (Nominal Tertinggi), 'lowest' (Nominal Terendah)
const sortOrder = computed({
  get: () => transactionStore.uiFilters.sortOrder || 'newest',
  set: (v) => {
    transactionStore.uiFilters.sortOrder = v
  },
})

// State tanggal flicker / flipper navigator (YYYY-MM-DD)
const flickerDate = computed({
  get: () => transactionStore.uiFilters.flickerDate || todayStr,
  set: (v) => {
    transactionStore.uiFilters.flickerDate = v
  },
})

const rangeStart = computed({
  get: () => transactionStore.uiFilters.rangeStart || todayStr,
  set: (v) => {
    transactionStore.uiFilters.rangeStart = v
    if (v && transactionStore.uiFilters.rangeEnd && v > transactionStore.uiFilters.rangeEnd) {
      transactionStore.uiFilters.rangeEnd = v
    }
  },
})

const rangeEnd = computed({
  get: () => transactionStore.uiFilters.rangeEnd || todayStr,
  set: (v) => {
    transactionStore.uiFilters.rangeEnd = v
    if (v && transactionStore.uiFilters.rangeStart && v < transactionStore.uiFilters.rangeStart) {
      transactionStore.uiFilters.rangeStart = v
    }
  },
})

function parseLocalDate(dateStr) {
  if (typeof dateStr === 'string') {
    const parts = dateStr.split('-')
    if (parts.length === 3) {
      return new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]))
    }
  }
  return new Date()
}

const unpaidCount = computed(() => {
  const list = transactionStore.items || transactionStore.transactions || []
  return list.filter((t) => {
    const payStatus = String(t.paymentStatus || t.payment_status || t.status || '').toLowerCase()
    const payMethod = String(t.paymentMethod || t.payment_method || '').toLowerCase()
    return payStatus === 'unpaid' || payMethod === 'unpaid' || Boolean(t.pay_later || t.payLater)
  }).length
})

let refreshTimer = null

async function refreshData() {
  if (typeof transactionStore.loadTransactions === 'function' && (!transactionStore.items || transactionStore.items.length === 0)) {
    try {
      await transactionStore.loadTransactions()
    } catch {
      // non-blocking
    }
  }

  const isCloud = businessStore.mode === 'cloud' || (cloudStore.isLinked && cloudStore.hasCloudAccess)
  if (isCloud && syncStatusStore.online && !syncPullStore.loading) {
    try {
      await syncPullStore.pullNow()
    } catch {
      // non-blocking
    }
  }
}

onMounted(async () => {
  await refreshData()
  refreshTimer = setInterval(() => {
    refreshData()
  }, 15000)
})

onUnmounted(() => {
  if (refreshTimer) {
    clearInterval(refreshTimer)
    refreshTimer = null
  }
})

function getTxDateString(t) {
  const raw = t.createdAt || t.created_at || t.date || t.timestamp || t.paidAt || t.paid_at
  if (!raw) return ''
  try {
    return toLocalDateString(new Date(raw))
  } catch {
    return ''
  }
}

function getTxTimestamp(t) {
  const raw = t.createdAt || t.created_at || t.date || t.timestamp || t.paidAt || t.paid_at
  if (!raw) return 0
  const ts = new Date(raw).getTime()
  return Number.isNaN(ts) ? 0 : ts
}

function prevDay() {
  const base = parseLocalDate(flickerDate.value)
  base.setDate(base.getDate() - 1)
  flickerDate.value = toLocalDateString(base)
  dateFilter.value = 'custom'
}

function nextDay() {
  const base = parseLocalDate(flickerDate.value)
  base.setDate(base.getDate() + 1)
  flickerDate.value = toLocalDateString(base)
  dateFilter.value = 'custom'
}

function setDateFilter(filter) {
  dateFilter.value = filter
  if (filter === 'today') {
    flickerDate.value = todayStr
  } else if (filter === 'yesterday') {
    flickerDate.value = yesterdayStr
  } else if (filter === 'range') {
    if (!transactionStore.uiFilters.rangeStart) {
      transactionStore.uiFilters.rangeStart = flickerDate.value || todayStr
    }
    if (!transactionStore.uiFilters.rangeEnd) {
      transactionStore.uiFilters.rangeEnd = flickerDate.value || todayStr
    }
  }
}

function onCustomDateChange(e) {
  if (e.target.value) {
    flickerDate.value = e.target.value
    dateFilter.value = 'custom'
  }
}

function formatDateDisplay(dateStr, includeWeekday = true) {
  if (!dateStr) return '-'
  try {
    const d = dateStr.includes('-') && dateStr.length === 10 ? parseLocalDate(dateStr) : new Date(dateStr)
    const options = includeWeekday
      ? { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }
      : { day: 'numeric', month: 'short', year: 'numeric' }
    return new Intl.DateTimeFormat('id-ID', options).format(d)
  } catch {
    return dateStr
  }
}

const flickerDisplayLabel = computed(() => {
  if (dateFilter.value === 'all') return 'Semua Tanggal'
  if (dateFilter.value === 'last7') return '7 Hari Terakhir'
  if (dateFilter.value === 'last30') return '30 Hari Terakhir'
  if (dateFilter.value === 'range') {
    const start = rangeStart.value <= rangeEnd.value ? rangeStart.value : rangeEnd.value
    const end = rangeStart.value <= rangeEnd.value ? rangeEnd.value : rangeStart.value
    if (start === end) return formatDateDisplay(start, false)
    return `${formatDateDisplay(start, false)} - ${formatDateDisplay(end, false)}`
  }

  const activeDate = dateFilter.value === 'today'
    ? todayStr
    : (dateFilter.value === 'yesterday' ? yesterdayStr : flickerDate.value)

  if (activeDate === todayStr) {
    return `Hari Ini • ${formatDateDisplay(activeDate)}`
  }
  if (activeDate === yesterdayStr) {
    return `Kemarin • ${formatDateDisplay(activeDate)}`
  }
  return formatDateDisplay(activeDate)
})

const filteredTransactions = computed(() => {
  const list = transactionStore.items || transactionStore.transactions || []
  const now = Date.now()

  const result = list.filter((t) => {
    // 1. Date Filter
    const txDateStr = getTxDateString(t)
    const txTs = getTxTimestamp(t)

    if (dateFilter.value === 'today') {
      if (txDateStr !== todayStr) return false
    } else if (dateFilter.value === 'yesterday') {
      if (txDateStr !== yesterdayStr) return false
    } else if (dateFilter.value === 'last7') {
      const sevenDaysAgo = now - 7 * 24 * 60 * 60 * 1000
      if (txTs < sevenDaysAgo) return false
    } else if (dateFilter.value === 'last30') {
      const thirtyDaysAgo = now - 30 * 24 * 60 * 60 * 1000
      if (txTs < thirtyDaysAgo) return false
    } else if (dateFilter.value === 'custom') {
      if (txDateStr !== flickerDate.value) return false
    } else if (dateFilter.value === 'range') {
      if (!txDateStr) return false
      const start = rangeStart.value <= rangeEnd.value ? rangeStart.value : rangeEnd.value
      const end = rangeStart.value <= rangeEnd.value ? rangeEnd.value : rangeStart.value
      if (txDateStr < start || txDateStr > end) return false
    }
    // 'all' passes date filter

    // 2. Payment Method Filter
    if (paymentFilter.value !== 'all') {
      const payStatus = String(t.paymentStatus || t.payment_status || t.status || '').toLowerCase()
      const method = String(t.paymentMethod || t.payment_method || t.method || '').toLowerCase()
      const isUnpaid = payStatus === 'unpaid' || method === 'unpaid' || Boolean(t.pay_later || t.payLater)

      if (paymentFilter.value === 'unpaid') {
        if (!isUnpaid) return false
      } else if (paymentFilter.value === 'cash') {
        if (isUnpaid || (!method.includes('cash') && !method.includes('tunai'))) return false
      } else if (paymentFilter.value === 'qris') {
        if (isUnpaid || !method.includes('qris')) return false
      } else if (paymentFilter.value === 'transfer') {
        if (isUnpaid || (!method.includes('transfer') && !method.includes('bank') && !method.includes('bca') && !method.includes('mandiri') && !method.includes('bri') && !method.includes('bni'))) return false
      } else if (paymentFilter.value === 'card') {
        if (isUnpaid || (!method.includes('card') && !method.includes('kartu') && !method.includes('debit') && !method.includes('credit'))) return false
      }
    }

    // 3. Search Filter
    const q = searchQuery.value.trim().toLowerCase()
    if (q) {
      const inv = String(t.invoiceNumber || t.invoice_number || t.orderNumber || t.order_number || t.id || '').toLowerCase()
      const resolvedCust = resolveTransactionCustomer(t, customerStore, '')
      const customer = `${String(t.customer || t.customer_name || (typeof t.customer === 'object' ? t.customer?.name : '') || '')} ${resolvedCust.name}`.toLowerCase()
      const phone = String(resolvedCust.phone || '').toLowerCase()
      const normalizedQ = normalizeCustomerPhone(q)
      const normalizedPhone = normalizedQ ? normalizeCustomerPhone(resolvedCust.phone) : ''
      const phoneMatch =
        phone.includes(q) ||
        (Boolean(normalizedQ) && Boolean(normalizedPhone) && normalizedPhone.includes(normalizedQ))
      const itemMatch = Array.isArray(t.items)
        ? t.items.some((it) => String(it.name || it.product_name || it.serviceName || '').toLowerCase().includes(q))
        : false
      if (!inv.includes(q) && !customer.includes(q) && !phoneMatch && !itemMatch) {
        return false
      }
    }

    return true
  })

  // Sort based on sortOrder: default 'newest' (Data terbaru tampil paling atas)
  return result.sort((a, b) => {
    if (sortOrder.value === 'oldest') {
      return getTxTimestamp(a) - getTxTimestamp(b)
    }
    if (sortOrder.value === 'highest') {
      const totalA = Number(a.total ?? a.grandTotal ?? 0) || 0
      const totalB = Number(b.total ?? b.grandTotal ?? 0) || 0
      return totalB - totalA
    }
    if (sortOrder.value === 'lowest') {
      const totalA = Number(a.total ?? a.grandTotal ?? 0) || 0
      const totalB = Number(b.total ?? b.grandTotal ?? 0) || 0
      return totalA - totalB
    }
    // Default: 'newest' (Terbaru di paling atas)
    return getTxTimestamp(b) - getTxTimestamp(a)
  })
})

const totalRevenue = computed(() => {
  return filteredTransactions.value.reduce(
    (acc, t) => acc + (Number(t.total ?? t.grandTotal ?? t.grand_total) || 0),
    0
  )
})

function resolvePaymentSummaryKey(t) {
  const payStatus = String(t.paymentStatus || t.payment_status || t.status || '').toLowerCase()
  const method = String(t.paymentMethod || t.payment_method || t.method || '').toLowerCase()
  const isUnpaid = payStatus === 'unpaid' || method === 'unpaid' || Boolean(t.pay_later || t.payLater)

  if (isUnpaid) return 'unpaid'
  if (method.includes('cash') || method.includes('tunai')) return 'cash'
  if (method.includes('qris')) return 'qris'
  if (
    method.includes('transfer') ||
    method.includes('bank') ||
    method.includes('bca') ||
    method.includes('mandiri') ||
    method.includes('bri') ||
    method.includes('bni')
  ) {
    return 'transfer'
  }
  if (
    method.includes('card') ||
    method.includes('kartu') ||
    method.includes('debit') ||
    method.includes('credit')
  ) {
    return 'card'
  }
  return 'other'
}

const PAYMENT_SUMMARY_META = [
  {
    key: 'cash',
    label: 'Cash',
    filterKey: 'cash',
    iconBg: 'bg-emerald-500/12 text-emerald-600 dark:bg-emerald-500/20 dark:text-emerald-400',
    activeRing: 'border-emerald-500 ring-2 ring-emerald-500/20',
  },
  {
    key: 'qris',
    label: 'QRIS',
    filterKey: 'qris',
    iconBg: 'bg-primary/12 text-primary dark:bg-indigo-500/20 dark:text-indigo-300',
    activeRing: 'border-primary ring-2 ring-primary/20',
  },
  {
    key: 'transfer',
    label: 'Transfer',
    filterKey: 'transfer',
    iconBg: 'bg-sky-500/12 text-sky-600 dark:bg-sky-500/20 dark:text-sky-400',
    activeRing: 'border-sky-500 ring-2 ring-sky-500/20',
  },
  {
    key: 'card',
    label: 'Kartu / Debit',
    filterKey: 'card',
    iconBg: 'bg-violet-500/12 text-violet-600 dark:bg-violet-500/20 dark:text-violet-400',
    activeRing: 'border-violet-500 ring-2 ring-violet-500/20',
  },
  {
    key: 'other',
    label: 'Lainnya',
    filterKey: null,
    iconBg: 'bg-zinc-500/12 text-zinc-600 dark:bg-slate-700 dark:text-slate-300',
    activeRing: 'border-zinc-400 ring-2 ring-zinc-400/20',
  },
  {
    key: 'unpaid',
    label: 'Belum Lunas',
    filterKey: 'unpaid',
    iconBg: 'bg-amber-500/15 text-amber-600 dark:bg-amber-500/20 dark:text-amber-400',
    activeRing: 'border-amber-500 ring-2 ring-amber-500/20',
  },
]

const paymentMethodSummaries = computed(() => {
  const buckets = new Map()
  for (const tx of filteredTransactions.value) {
    const key = resolvePaymentSummaryKey(tx)
    const amount = Number(tx.total ?? tx.grandTotal ?? tx.grand_total) || 0
    const prev = buckets.get(key) || { count: 0, total: 0 }
    prev.count += 1
    prev.total += amount
    buckets.set(key, prev)
  }

  return PAYMENT_SUMMARY_META.filter((meta) => {
    const entry = buckets.get(meta.key)
    return Boolean(entry && entry.count > 0)
  }).map((meta) => {
    const entry = buckets.get(meta.key)
    return {
      ...meta,
      count: entry.count,
      total: entry.total,
    }
  })
})

function toggleSummaryPaymentFilter(card) {
  if (!card?.filterKey) return
  paymentFilter.value = paymentFilter.value === card.filterKey ? 'all' : card.filterKey
}

function resetAllFilters() {
  transactionStore.resetUiFilters()
}
</script>

<template>
  <div class="w-full min-w-0 space-y-4 pb-32">
    <!-- Header with Revenue & Count Summary -->
    <div class="flex items-center justify-between gap-3">
      <div>
        <p class="text-xs font-semibold uppercase tracking-wider text-primary">Penjualan</p>
        <h1 class="mt-0.5 text-2xl font-bold text-ink-primary">Riwayat Transaksi</h1>
      </div>
      <div class="flex flex-col items-end gap-1">
        <span class="rounded-full bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">
          {{ filteredTransactions.length }} Transaksi
        </span>
        <span v-if="filteredTransactions.length > 0" class="text-xs font-bold text-ink-primary">
          {{ formatCurrency(totalRevenue) }}
        </span>
      </div>
    </div>

    <!-- Payment Method Summary Cards (only rendered when count > 0) -->
    <div
      v-if="paymentMethodSummaries.length > 0"
      data-testid="payment-method-summary-cards"
      class="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4"
    >
      <button
        v-for="card in paymentMethodSummaries"
        :key="card.key"
        type="button"
        :data-testid="`summary-card-${card.key}`"
        class="flex flex-col justify-between gap-2 rounded-2xl border bg-white p-3 text-left shadow-xs transition active:scale-[0.98] dark:bg-[#171C2B]"
        :class="[
          card.filterKey ? 'cursor-pointer hover:border-primary/40' : 'cursor-default',
          card.filterKey && paymentFilter === card.filterKey
            ? card.activeRing
            : 'border-zinc-200/80 dark:border-slate-700/60',
        ]"
        @click="toggleSummaryPaymentFilter(card)"
      >
        <div class="flex items-center justify-between gap-2">
          <div class="flex min-w-0 items-center gap-2">
            <span
              class="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl"
              :class="card.iconBg"
              aria-hidden="true"
            >
              <!-- Cash -->
              <svg v-if="card.key === 'cash'" class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" d="M2.25 18.75a60.07 60.07 0 0115.797 2.101c.727.198 1.453-.342 1.453-1.096V18.75M3.75 4.5v.75A.75.75 0 013 6h-.75m0 0v-.375c0-.621.504-1.125 1.125-1.125H20.25M2.25 6v9m18-10.5v.75c0 .414.336.75.75.75h.75m-1.5-1.5h.375c.621 0 1.125.504 1.125 1.125v9.75c0 .621-.504 1.125-1.125 1.125h-.375m1.5-1.5H21a.75.75 0 00-.75.75v.75m0 0H3.75m0 0h-.375a1.125 1.125 0 01-1.125-1.125V15m1.5 1.5v-.75A.75.75 0 003 15h-.75M15 10.5a3 3 0 11-6 0 3 3 0 016 0zm3 0h.008v.008H18V10.5zm-12 0h.008v.008H6V10.5z" />
              </svg>
              <!-- QRIS -->
              <svg v-else-if="card.key === 'qris'" class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" d="M3.75 4.875c0-.621.504-1.125 1.125-1.125h4.5c.621 0 1.125.504 1.125 1.125v4.5c0 .621-.504 1.125-1.125 1.125h-4.5A1.125 1.125 0 013.75 9.375v-4.5zM3.75 14.625c0-.621.504-1.125 1.125-1.125h4.5c.621 0 1.125.504 1.125 1.125v4.5c0 .621-.504 1.125-1.125 1.125h-4.5a1.125 1.125 0 01-1.125-1.125v-4.5zM13.5 4.875c0-.621.504-1.125 1.125-1.125h4.5c.621 0 1.125.504 1.125 1.125v4.5c0 .621-.504 1.125-1.125 1.125h-4.5A1.125 1.125 0 0113.5 9.375v-4.5z" />
                <path stroke-linecap="round" stroke-linejoin="round" d="M13.5 14.25h1.5v1.5h-1.5v-1.5zm3.75 0h1.5v1.5h-1.5v-1.5zm-3.75 3.75h1.5v1.5h-1.5v-1.5zm3.75 0h1.5v1.5h-1.5v-1.5z" />
              </svg>
              <!-- Transfer -->
              <svg v-else-if="card.key === 'transfer'" class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" d="M7.5 21L3 16.5m0 0L7.5 12M3 16.5h13.5m0-13.5L21 7.5m0 0L16.5 12M21 7.5H7.5" />
              </svg>
              <!-- Card / Debit -->
              <svg v-else-if="card.key === 'card'" class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" d="M2.25 8.25h19.5M2.25 9h19.5m-16.5 5.25h6m-6 2.25h3m-3.75 3h15a2.25 2.25 0 002.25-2.25V6.75A2.25 2.25 0 0019.5 4.5h-15a2.25 2.25 0 00-2.25 2.25v10.5A2.25 2.25 0 004.5 19.5z" />
              </svg>
              <!-- Unpaid -->
              <svg v-else-if="card.key === 'unpaid'" class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              <!-- Other -->
              <svg v-else class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" d="M21 12a2.25 2.25 0 00-2.25-2.25H15a3 3 0 11-6 0H5.25A2.25 2.25 0 003 12m18 0v6a2.25 2.25 0 01-2.25 2.25H5.25A2.25 2.25 0 013 18v-6m18 0V9M3 12V9m18 0a2.25 2.25 0 00-2.25-2.25H5.25A2.25 2.25 0 003 9m18 0V6a2.25 2.25 0 00-2.25-2.25H5.25A2.25 2.25 0 003 6v3" />
              </svg>
            </span>
            <span class="truncate text-xs font-semibold text-ink-secondary dark:text-slate-300">
              {{ card.label }}
            </span>
          </div>
          <span class="shrink-0 rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] font-bold text-zinc-600 dark:bg-slate-800 dark:text-slate-300">
            {{ card.count }} trx
          </span>
        </div>
        <p class="truncate text-sm font-bold tabular-nums text-ink-primary dark:text-white sm:text-base">
          {{ formatCurrency(card.total) }}
        </p>
      </button>
    </div>

    <!-- Search Input -->
    <div class="relative">
      <div class="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5 text-zinc-400">
        <svg class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
        </svg>
      </div>
      <input
        v-model="searchQuery"
        type="search"
        placeholder="Cari invoice, pelanggan, atau produk..."
        class="h-11 w-full rounded-2xl border border-zinc-200/80 bg-white pl-10 pr-4 text-sm text-ink-primary shadow-xs placeholder:text-zinc-400 focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 dark:border-slate-700/60 dark:bg-[#171C2B] dark:text-white transition"
      />
    </div>

    <!-- Date Flicker / Navigator Bar -->
    <div class="flex items-center justify-between rounded-2xl border border-zinc-200/80 bg-white p-1.5 shadow-xs dark:border-slate-700/60 dark:bg-[#171C2B]">
      <button
        type="button"
        data-testid="date-flicker-prev"
        class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-zinc-600 hover:bg-zinc-100 hover:text-ink-primary active:scale-95 transition dark:text-zinc-300 dark:hover:bg-slate-800"
        title="Hari Sebelumnya"
        @click="prevDay"
      >
        <svg class="h-5 w-5" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" d="M15.75 19.5L8.25 12l7.5-7.5" />
        </svg>
      </button>

      <!-- Center Date Display with Interactive Native Date Picker Overlay -->
      <div class="relative flex flex-1 items-center justify-center gap-2 px-2 text-center">
        <svg class="h-4 w-4 text-primary shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" d="M6.75 3v2.25M17.25 3v2.25M3 18.75V7.5a2.25 2.25 0 012.25-2.25h13.5A2.25 2.25 0 0121 7.5v11.25m-18 0A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75m-18 0v-7.5A2.25 2.25 0 015.25 9h13.5A2.25 2.25 0 0121 11.25v7.5" />
        </svg>
        <span data-testid="date-flicker-label" class="text-xs sm:text-sm font-semibold text-ink-primary dark:text-white truncate">
          {{ flickerDisplayLabel }}
        </span>

        <!-- Native hidden date picker overlay covering center -->
        <input
          type="date"
          data-testid="date-flicker-input"
          class="absolute inset-0 cursor-pointer opacity-0"
          :value="flickerDate"
          title="Klik untuk memilih tanggal kustom"
          @change="onCustomDateChange"
        />
      </div>

      <button
        type="button"
        data-testid="date-flicker-next"
        class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-zinc-600 hover:bg-zinc-100 hover:text-ink-primary active:scale-95 transition dark:text-zinc-300 dark:hover:bg-slate-800"
        title="Hari Berikutnya"
        @click="nextDay"
      >
        <svg class="h-5 w-5" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" />
        </svg>
      </button>
    </div>

    <!-- Quick Date Presets Row -->
    <div class="space-y-1.5">
      <div class="flex items-center gap-1.5 overflow-x-auto pb-1 text-xs no-scrollbar">
        <button
          type="button"
          data-testid="filter-date-today"
          class="rounded-full px-3 py-1.5 font-medium whitespace-nowrap transition active:scale-95"
          :class="
            dateFilter === 'today'
              ? 'bg-ink-primary text-white shadow-xs dark:bg-white dark:text-ink-primary'
              : 'bg-white text-zinc-600 border border-zinc-200/70 hover:bg-zinc-50 dark:border-slate-700/60 dark:bg-[#171C2B] dark:text-zinc-300'
          "
          @click="setDateFilter('today')"
        >
          Hari Ini
        </button>
        <button
          type="button"
          data-testid="filter-date-range"
          class="rounded-full px-3 py-1.5 font-medium whitespace-nowrap transition active:scale-95"
          :class="
            dateFilter === 'range'
              ? 'bg-ink-primary text-white shadow-xs dark:bg-white dark:text-ink-primary'
              : 'bg-white text-zinc-600 border border-zinc-200/70 hover:bg-zinc-50 dark:border-slate-700/60 dark:bg-[#171C2B] dark:text-zinc-300'
          "
          @click="setDateFilter('range')"
        >
          Rentang Tanggal
        </button>
        <button
          type="button"
          data-testid="filter-date-yesterday"
          class="rounded-full px-3 py-1.5 font-medium whitespace-nowrap transition active:scale-95"
          :class="
            dateFilter === 'yesterday'
              ? 'bg-ink-primary text-white shadow-xs dark:bg-white dark:text-ink-primary'
              : 'bg-white text-zinc-600 border border-zinc-200/70 hover:bg-zinc-50 dark:border-slate-700/60 dark:bg-[#171C2B] dark:text-zinc-300'
          "
          @click="setDateFilter('yesterday')"
        >
          Kemarin
        </button>
        <button
          type="button"
          data-testid="filter-date-last7"
          class="rounded-full px-3 py-1.5 font-medium whitespace-nowrap transition active:scale-95"
          :class="
            dateFilter === 'last7'
              ? 'bg-ink-primary text-white shadow-xs dark:bg-white dark:text-ink-primary'
              : 'bg-white text-zinc-600 border border-zinc-200/70 hover:bg-zinc-50 dark:border-slate-700/60 dark:bg-[#171C2B] dark:text-zinc-300'
          "
          @click="setDateFilter('last7')"
        >
          7 Hari
        </button>
        <button
          type="button"
          data-testid="filter-date-last30"
          class="rounded-full px-3 py-1.5 font-medium whitespace-nowrap transition active:scale-95"
          :class="
            dateFilter === 'last30'
              ? 'bg-ink-primary text-white shadow-xs dark:bg-white dark:text-ink-primary'
              : 'bg-white text-zinc-600 border border-zinc-200/70 hover:bg-zinc-50 dark:border-slate-700/60 dark:bg-[#171C2B] dark:text-zinc-300'
          "
          @click="setDateFilter('last30')"
        >
          30 Hari
        </button>
        <button
          type="button"
          data-testid="filter-date-all"
          class="rounded-full px-3 py-1.5 font-medium whitespace-nowrap transition active:scale-95"
          :class="
            dateFilter === 'all'
              ? 'bg-ink-primary text-white shadow-xs dark:bg-white dark:text-ink-primary'
              : 'bg-white text-zinc-600 border border-zinc-200/70 hover:bg-zinc-50 dark:border-slate-700/60 dark:bg-[#171C2B] dark:text-zinc-300'
          "
          @click="setDateFilter('all')"
        >
          Semua Tanggal
        </button>
      </div>

      <!-- Date Range Picker Bar -->
      <div
        v-if="dateFilter === 'range'"
        data-testid="date-range-picker"
        class="grid grid-cols-2 gap-2 rounded-2xl border border-zinc-200/80 bg-white p-3 shadow-xs dark:border-slate-700/60 dark:bg-[#171C2B]"
      >
        <label class="space-y-1">
          <span class="block text-[10px] font-semibold uppercase tracking-wider text-ink-secondary">
            Dari Tanggal
          </span>
          <input
            v-model="rangeStart"
            type="date"
            data-testid="date-range-start"
            class="h-9 w-full rounded-xl border border-zinc-200 bg-surface px-2.5 text-xs font-medium text-ink-primary focus:border-primary focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
          />
        </label>
        <label class="space-y-1">
          <span class="block text-[10px] font-semibold uppercase tracking-wider text-ink-secondary">
            Sampai Tanggal
          </span>
          <input
            v-model="rangeEnd"
            type="date"
            data-testid="date-range-end"
            class="h-9 w-full rounded-xl border border-zinc-200 bg-surface px-2.5 text-xs font-medium text-ink-primary focus:border-primary focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
          />
        </label>
      </div>
    </div>

    <!-- Payment Method Filter Row -->
    <div class="space-y-1">
      <div class="flex items-center justify-between">
        <span class="text-[11px] font-semibold text-zinc-500 uppercase tracking-wider">Metode Bayar:</span>
      </div>
      <div class="flex items-center gap-1.5 overflow-x-auto pb-1 text-xs no-scrollbar">
        <button
          type="button"
          data-testid="filter-pay-all"
          class="rounded-xl px-3 py-1.5 font-medium whitespace-nowrap transition active:scale-95"
          :class="
            paymentFilter === 'all'
              ? 'bg-primary text-white shadow-xs'
              : 'bg-white text-zinc-600 border border-zinc-200/70 hover:bg-zinc-50 dark:border-slate-700/60 dark:bg-[#171C2B] dark:text-zinc-300'
          "
          @click="paymentFilter = 'all'"
        >
          Semua
        </button>
        <button
          type="button"
          data-testid="filter-pay-unpaid"
          class="relative flex items-center gap-1.5 rounded-xl px-3 py-1.5 font-medium whitespace-nowrap transition active:scale-95"
          :class="
            paymentFilter === 'unpaid'
              ? 'bg-amber-600 text-white shadow-xs'
              : 'bg-white text-zinc-600 border border-zinc-200/70 hover:bg-zinc-50 dark:border-slate-700/60 dark:bg-[#171C2B] dark:text-zinc-300'
          "
          @click="paymentFilter = 'unpaid'"
        >
          <span>Belum Lunas</span>
          <span
            v-if="unpaidCount > 0"
            class="rounded-full px-1.5 py-0.5 text-[10px] font-bold"
            :class="
              paymentFilter === 'unpaid'
                ? 'bg-white/20 text-white'
                : 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300'
            "
          >
            {{ unpaidCount }}
          </span>
        </button>
        <button
          type="button"
          data-testid="filter-pay-cash"
          class="rounded-xl px-3 py-1.5 font-medium whitespace-nowrap transition active:scale-95"
          :class="
            paymentFilter === 'cash'
              ? 'bg-primary text-white shadow-xs'
              : 'bg-white text-zinc-600 border border-zinc-200/70 hover:bg-zinc-50 dark:border-slate-700/60 dark:bg-[#171C2B] dark:text-zinc-300'
          "
          @click="paymentFilter = 'cash'"
        >
          Tunai
        </button>
        <button
          type="button"
          data-testid="filter-pay-qris"
          class="rounded-xl px-3 py-1.5 font-medium whitespace-nowrap transition active:scale-95"
          :class="
            paymentFilter === 'qris'
              ? 'bg-primary text-white shadow-xs'
              : 'bg-white text-zinc-600 border border-zinc-200/70 hover:bg-zinc-50 dark:border-slate-700/60 dark:bg-[#171C2B] dark:text-zinc-300'
          "
          @click="paymentFilter = 'qris'"
        >
          QRIS
        </button>
        <button
          type="button"
          data-testid="filter-pay-transfer"
          class="rounded-xl px-3 py-1.5 font-medium whitespace-nowrap transition active:scale-95"
          :class="
            paymentFilter === 'transfer'
              ? 'bg-primary text-white shadow-xs'
              : 'bg-white text-zinc-600 border border-zinc-200/70 hover:bg-zinc-50 dark:border-slate-700/60 dark:bg-[#171C2B] dark:text-zinc-300'
          "
          @click="paymentFilter = 'transfer'"
        >
          Transfer
        </button>
        <button
          type="button"
          data-testid="filter-pay-card"
          class="rounded-xl px-3 py-1.5 font-medium whitespace-nowrap transition active:scale-95"
          :class="
            paymentFilter === 'card'
              ? 'bg-primary text-white shadow-xs'
              : 'bg-white text-zinc-600 border border-zinc-200/70 hover:bg-zinc-50 dark:border-slate-700/60 dark:bg-[#171C2B] dark:text-zinc-300'
          "
          @click="paymentFilter = 'card'"
        >
          Kartu / Debit
        </button>
      </div>
    </div>

    <!-- Sort Order Filter Row -->
    <div class="space-y-1">
      <div class="flex items-center justify-between">
        <span class="text-[11px] font-semibold text-zinc-500 uppercase tracking-wider">Urutan:</span>
      </div>
      <div class="flex items-center gap-1.5 overflow-x-auto pb-1 text-xs no-scrollbar">
        <button
          type="button"
          data-testid="filter-sort-newest"
          class="rounded-xl px-3 py-1.5 font-medium whitespace-nowrap transition active:scale-95 cursor-pointer"
          :class="
            sortOrder === 'newest'
              ? 'bg-primary text-white shadow-xs'
              : 'bg-white text-zinc-600 border border-zinc-200/70 hover:bg-zinc-50 dark:border-slate-700/60 dark:bg-[#171C2B] dark:text-zinc-300'
          "
          @click="sortOrder = 'newest'"
        >
          Terbaru
        </button>
        <button
          type="button"
          data-testid="filter-sort-oldest"
          class="rounded-xl px-3 py-1.5 font-medium whitespace-nowrap transition active:scale-95 cursor-pointer"
          :class="
            sortOrder === 'oldest'
              ? 'bg-primary text-white shadow-xs'
              : 'bg-white text-zinc-600 border border-zinc-200/70 hover:bg-zinc-50 dark:border-slate-700/60 dark:bg-[#171C2B] dark:text-zinc-300'
          "
          @click="sortOrder = 'oldest'"
        >
          Terlama
        </button>
        <button
          type="button"
          data-testid="filter-sort-highest"
          class="rounded-xl px-3 py-1.5 font-medium whitespace-nowrap transition active:scale-95 cursor-pointer"
          :class="
            sortOrder === 'highest'
              ? 'bg-primary text-white shadow-xs'
              : 'bg-white text-zinc-600 border border-zinc-200/70 hover:bg-zinc-50 dark:border-slate-700/60 dark:bg-[#171C2B] dark:text-zinc-300'
          "
          @click="sortOrder = 'highest'"
        >
          Nominal Tertinggi
        </button>
        <button
          type="button"
          data-testid="filter-sort-lowest"
          class="rounded-xl px-3 py-1.5 font-medium whitespace-nowrap transition active:scale-95 cursor-pointer"
          :class="
            sortOrder === 'lowest'
              ? 'bg-primary text-white shadow-xs'
              : 'bg-white text-zinc-600 border border-zinc-200/70 hover:bg-zinc-50 dark:border-slate-700/60 dark:bg-[#171C2B] dark:text-zinc-300'
          "
          @click="sortOrder = 'lowest'"
        >
          Nominal Terendah
        </button>
      </div>
    </div>

    <!-- Transaction Cards Grid -->
    <div v-if="filteredTransactions.length > 0" class="grid grid-cols-1 gap-3 min-w-0 w-full">
      <RouterLink
        v-for="transaction in filteredTransactions"
        :key="transaction.id"
        :to="`/transactions/${transaction.id}`"
        class="block w-full min-w-0 focus:outline-none"
      >
        <TransactionCard :transaction="transaction" />
      </RouterLink>
    </div>

    <!-- Empty State -->
    <div
      v-else
      class="rounded-3xl border border-zinc-200/70 bg-white p-8 text-center shadow-soft space-y-3 mt-4 dark:border-slate-700/60 dark:bg-[#171C2B]"
    >
      <div class="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-zinc-100 text-zinc-400 dark:bg-slate-800">
        <svg class="h-6 w-6" fill="none" stroke="currentColor" stroke-width="1.5" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m0 12.75h7.5m-7.5 3H12M10.5 2.25H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z" />
        </svg>
      </div>
      <div>
        <p class="text-sm font-semibold text-ink-primary dark:text-white">Tidak Ada Transaksi</p>
        <p class="mt-1 text-xs text-ink-secondary dark:text-zinc-400">
          {{ searchQuery ? 'Tidak ada transaksi yang cocok dengan pencarian Anda.' : 'Belum ada transaksi pada periode atau filter yang dipilih.' }}
        </p>
      </div>
      <button
        type="button"
        class="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 py-1.5 text-xs font-semibold text-ink-primary hover:bg-zinc-100 dark:border-slate-700 dark:bg-slate-800 dark:text-zinc-200"
        @click="resetAllFilters"
      >
        Reset Filter
      </button>
    </div>
  </div>
</template>
