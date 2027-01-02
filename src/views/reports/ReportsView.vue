<script setup>
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'

import AppIcon from '@/components/base/AppIcon.vue'
import BaseButton from '@/components/base/BaseButton.vue'
import BaseModal from '@/components/base/BaseModal.vue'
import { useBusinessStore } from '@/stores/businessStore'
import { useExpenseStore } from '@/stores/expenseStore'
import { isPaidTransaction, useTransactionStore } from '@/stores/transactionStore'
import { formatCurrency, formatDateTime, toLocalDateString } from '@/utils/formatters'

const router = useRouter()
const businessStore = useBusinessStore()
const expenseStore = useExpenseStore()
const transactionStore = useTransactionStore()

const todayStr = toLocalDateString(new Date())

// Period filter: 'all' | 'today' | '7days' | 'month' | 'custom' | 'range'
const selectedPeriod = ref('all')
const flickerDate = ref(todayStr)
const rangeStart = ref(todayStr)
const rangeEnd = ref(todayStr)
const showReceiptModal = ref(false)
const copiedNotice = ref(false)

const periods = [
  { id: 'all', label: 'Semua Waktu' },
  { id: 'today', label: 'Hari Ini' },
  { id: '7days', label: '7 Hari' },
  { id: 'month', label: 'Bulan Ini' },
  { id: 'range', label: 'Rentang' },
]

function parseLocalDate(dateStr) {
  if (typeof dateStr === 'string') {
    const parts = dateStr.split('-')
    if (parts.length === 3) {
      return new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]))
    }
  }
  return new Date()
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

function selectPeriod(periodId) {
  selectedPeriod.value = periodId
  if (periodId === 'today') {
    flickerDate.value = todayStr
  } else if (periodId === 'range') {
    if (!rangeStart.value) rangeStart.value = todayStr
    if (!rangeEnd.value) rangeEnd.value = todayStr
  }
}

function shiftFlickerDate(days) {
  const base = parseLocalDate(flickerDate.value)
  base.setDate(base.getDate() + days)
  flickerDate.value = toLocalDateString(base)
  selectedPeriod.value = flickerDate.value === todayStr ? 'today' : 'custom'
}

function onCustomDateChange(e) {
  if (e.target?.value) {
    flickerDate.value = e.target.value
    selectedPeriod.value = flickerDate.value === todayStr ? 'today' : 'custom'
  }
}

function onRangeStartChange(e) {
  const val = e.target?.value
  if (!val) return
  rangeStart.value = val
  if (rangeEnd.value && val > rangeEnd.value) {
    rangeEnd.value = val
  }
}

function onRangeEndChange(e) {
  const val = e.target?.value
  if (!val) return
  rangeEnd.value = val
  if (rangeStart.value && val < rangeStart.value) {
    rangeStart.value = val
  }
}

function matchesPeriod(dateString, period) {
  if (period === 'all') return true
  if (!dateString) return false
  const date = new Date(dateString)
  if (Number.isNaN(date.getTime())) return false

  const now = new Date()
  const txDateStr = toLocalDateString(date)

  if (period === 'today') {
    return txDateStr === todayStr
  }

  if (period === 'custom') {
    return txDateStr === flickerDate.value
  }

  if (period === 'range') {
    const start = rangeStart.value <= rangeEnd.value ? rangeStart.value : rangeEnd.value
    const end = rangeStart.value <= rangeEnd.value ? rangeEnd.value : rangeStart.value
    return txDateStr >= start && txDateStr <= end
  }

  if (period === '7days') {
    const diffTime = now.getTime() - date.getTime()
    const diffDays = diffTime / (1000 * 3600 * 24)
    return diffDays >= 0 && diffDays <= 7
  }

  if (period === 'month') {
    return (
      date.getFullYear() === now.getFullYear() &&
      date.getMonth() === now.getMonth()
    )
  }

  return true
}

const periodLabel = computed(() => {
  switch (selectedPeriod.value) {
    case 'today':
      return `Hari Ini • ${formatDateDisplay(todayStr)}`
    case 'custom':
      return formatDateDisplay(flickerDate.value)
    case 'range': {
      const start = rangeStart.value <= rangeEnd.value ? rangeStart.value : rangeEnd.value
      const end = rangeStart.value <= rangeEnd.value ? rangeEnd.value : rangeStart.value
      if (start === end) return formatDateDisplay(start, false)
      return `${formatDateDisplay(start, false)} - ${formatDateDisplay(end, false)}`
    }
    case '7days':
      return '7 Hari Terakhir'
    case 'month':
      return 'Bulan Ini'
    case 'all':
    default:
      return 'Semua Waktu'
  }
})

// Filtered Transactions
const filteredTransactions = computed(() =>
  transactionStore.items.filter((t) =>
    matchesPeriod(t.paidAt || t.createdAt, selectedPeriod.value),
  ),
)

const paidTransactions = computed(() =>
  filteredTransactions.value.filter(isPaidTransaction),
)

// Financial Key Figures
const revenue = computed(() =>
  paidTransactions.value.reduce((sum, t) => sum + Number(t.total || 0), 0),
)

const grossProfit = computed(() =>
  paidTransactions.value.reduce(
    (sum, t) => sum + Number(t.grossProfit || 0),
    0,
  ),
)

// Filtered Expenses
const filteredExpenses = computed(() =>
  expenseStore.expenses.filter((e) =>
    matchesPeriod(e.createdAt, selectedPeriod.value),
  ),
)

const totalExpenses = computed(() =>
  filteredExpenses.value.reduce((sum, e) => sum + Number(e.amount || 0), 0),
)

// Net Profit = Gross Profit - Total Expenses
const netProfit = computed(() => grossProfit.value - totalExpenses.value)

// Total HPP = Omzet - Gross Profit
const totalHpp = computed(() => Math.max(0, revenue.value - grossProfit.value))

// Margin (%)
const netMargin = computed(() =>
  revenue.value > 0 ? Math.round((netProfit.value / revenue.value) * 100) : 0,
)

// Payment Methods Breakdown
const paymentBreakdown = computed(() => {
  const result = {
    cash: { count: 0, total: 0, label: 'Tunai', icon: 'cash' },
    qris: { count: 0, total: 0, label: 'QRIS', icon: 'pos' },
    transfer: { count: 0, total: 0, label: 'Transfer Bank', icon: 'sync' },
    card: { count: 0, total: 0, label: 'Kartu Debit', icon: 'card' },
  }

  for (const trx of paidTransactions.value) {
    const method = (trx.paymentMethod || 'cash').toLowerCase()
    const amount = Number(trx.total || 0)

    if (method === 'cash' || method === 'tunai') {
      result.cash.count++
      result.cash.total += amount
    } else if (method === 'qris') {
      result.qris.count++
      result.qris.total += amount
    } else if (method.includes('transfer') || method === 'bank') {
      result.transfer.count++
      result.transfer.total += amount
    } else {
      result.card.count++
      result.card.total += amount
    }
  }

  return Object.values(result).map((p) => ({
    ...p,
    percent: revenue.value > 0 ? Math.round((p.total / revenue.value) * 100) : 0,
  }))
})

// Top Selling Products
const topSellingItems = computed(() => {
  const map = new Map()

  for (const trx of paidTransactions.value) {
    if (!Array.isArray(trx.items)) continue

    for (const item of trx.items) {
      const name = item.name || 'Produk'
      const qty = Number(item.qty || 1)
      const price = Number(item.price || 0)
      const itemTotal = price * qty

      if (!map.has(name)) {
        map.set(name, {
          name,
          category: item.category || 'Umum',
          qty: 0,
          total: 0,
        })
      }

      const current = map.get(name)
      current.qty += qty
      current.total += itemTotal
    }
  }

  return Array.from(map.values())
    .sort((a, b) => b.qty - a.qty || b.total - a.total)
    .slice(0, 5)
})

// Expense Categories Breakdown
const expenseCategoryBreakdown = computed(() => {
  const map = new Map()

  for (const exp of filteredExpenses.value) {
    const cat = exp.category || 'Lainnya'
    const amount = Number(exp.amount || 0)

    if (!map.has(cat)) {
      map.set(cat, { category: cat, total: 0, count: 0 })
    }
    const current = map.get(cat)
    current.total += amount
    current.count++
  }

  return Array.from(map.values())
    .map((c) => ({
      ...c,
      percent:
        totalExpenses.value > 0
          ? Math.round((c.total / totalExpenses.value) * 100)
          : 0,
    }))
    .sort((a, b) => b.total - a.total)
})

// Copy text receipt to clipboard
function copyReportReceipt() {
  const lines = [
    `=== RINGKASAN LAPORAN KEUANGAN ===`,
    `${businessStore.name || 'POS Mobile'} - ${businessStore.outlet || 'Outlet Utama'}`,
    `Periode: ${periodLabel.value}`,
    `Dicetak: ${formatDateTime(new Date().toISOString())}`,
    `----------------------------------`,
    `Total Transaksi : ${filteredTransactions.value.length} (${paidTransactions.value.length} lunas)`,
    `Omzet Penjualan : ${formatCurrency(revenue.value)}`,
    `Estimasi HPP    : ${formatCurrency(totalHpp.value)}`,
    `Laba Kotor (GP) : ${formatCurrency(grossProfit.value)}`,
    `Total Biaya     : ${formatCurrency(totalExpenses.value)}`,
    `----------------------------------`,
    `LABA BERSIH     : ${formatCurrency(netProfit.value)} (Margin ${netMargin.value}%)`,
    `==================================`,
  ]

  const text = lines.join('\n')
  navigator.clipboard?.writeText?.(text)
  copiedNotice.value = true
  setTimeout(() => {
    copiedNotice.value = false
  }, 2500)
}
</script>

<template>
  <div class="w-full space-y-4 pb-36">
    <!-- Header Clean & Full-Width on Tablet -->
    <header class="flex items-center justify-between gap-3">
      <div class="flex items-center gap-3 min-w-0">
        <button
          type="button"
          class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-zinc-200/90 bg-white text-ink-primary shadow-2xs transition hover:bg-zinc-50 active:scale-95 cursor-pointer dark:border-slate-700 dark:bg-slate-800 dark:text-white"
          aria-label="Kembali ke Home"
          @click="router.push('/home')"
        >
          <svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 19l-7-7 7-7" />
          </svg>
        </button>

        <h1 class="truncate text-lg sm:text-xl font-bold tracking-tight text-ink-primary">
          Laporan Keuangan
        </h1>
      </div>

      <button
        type="button"
        class="inline-flex min-h-10 shrink-0 items-center gap-2 rounded-2xl border border-zinc-200/90 bg-white px-3.5 py-2 text-xs sm:text-sm font-semibold text-ink-primary shadow-2xs transition hover:bg-zinc-50 active:scale-95 cursor-pointer dark:border-slate-700 dark:bg-slate-800 dark:text-white"
        @click="showReceiptModal = true"
      >
        <svg class="h-4 w-4 text-ink-secondary" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
        </svg>
        <span class="whitespace-nowrap"><span class="sr-only">Ringkasan </span>Struk</span>
      </button>
    </header>

    <!-- Period Segmented Control + Date Flicker & Date Range -->
    <section class="space-y-3">
      <div class="flex items-center gap-1 overflow-x-auto no-scrollbar rounded-2xl bg-indigo-50/70 p-1.5 text-xs dark:bg-slate-800/80">
        <button
          v-for="p in periods"
          :key="p.id"
          type="button"
          :data-testid="`reports-period-${p.id}`"
          class="flex-1 min-h-9 py-2 px-3 text-center font-medium rounded-xl transition-all whitespace-nowrap cursor-pointer"
          :class="selectedPeriod === p.id ? 'bg-white font-bold text-primary shadow-xs dark:bg-slate-900 dark:text-indigo-300' : 'text-ink-secondary hover:text-ink-primary'"
          @click="selectPeriod(p.id)"
        >
          {{ p.label }}
        </button>
      </div>

      <!-- Date Flicker Navigator Bar -->
      <div class="flex items-center justify-between rounded-2xl border border-zinc-200/80 bg-white p-2 shadow-2xs dark:border-slate-700/80 dark:bg-[#171C2B]">
        <button
          type="button"
          data-testid="reports-date-flicker-prev"
          class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-ink-secondary hover:bg-zinc-100 hover:text-ink-primary active:scale-95 transition cursor-pointer dark:hover:bg-slate-800"
          title="Hari Sebelumnya"
          @click="shiftFlickerDate(-1)"
        >
          <svg class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" d="M15.75 19.5L8.25 12l7.5-7.5" />
          </svg>
        </button>

        <div class="relative flex flex-1 items-center justify-center gap-2 px-2 text-center">
          <svg class="h-4 w-4 text-primary shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" d="M6.75 3v2.25M17.25 3v2.25M3 18.75V7.5a2.25 2.25 0 012.25-2.25h13.5A2.25 2.25 0 0121 7.5v11.25m-18 0A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75m-18 0v-7.5A2.25 2.25 0 015.25 9h13.5A2.25 2.25 0 0121 11.25v7.5" />
          </svg>
          <span data-testid="reports-date-flicker-label" class="text-sm font-bold text-ink-primary truncate">
            {{ periodLabel }}
          </span>
          <input
            type="date"
            data-testid="reports-date-flicker-input"
            class="absolute inset-0 cursor-pointer opacity-0"
            :value="flickerDate"
            title="Klik untuk memilih tanggal"
            @change="onCustomDateChange"
          />
        </div>

        <button
          type="button"
          data-testid="reports-date-flicker-next"
          class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-ink-secondary hover:bg-zinc-100 hover:text-ink-primary active:scale-95 transition cursor-pointer dark:hover:bg-slate-800"
          title="Hari Berikutnya"
          @click="shiftFlickerDate(1)"
        >
          <svg class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" />
          </svg>
        </button>
      </div>

      <!-- Date Range Picker Bar -->
      <div
        v-if="selectedPeriod === 'range'"
        data-testid="reports-date-range-picker"
        class="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-2xl border border-zinc-200/80 bg-white p-3.5 shadow-2xs dark:border-slate-700/80 dark:bg-[#171C2B]"
      >
        <label class="space-y-1.5">
          <span class="block text-xs font-semibold text-ink-secondary">
            Dari Tanggal
          </span>
          <input
            type="date"
            data-testid="reports-date-range-start"
            :value="rangeStart"
            class="h-10 w-full rounded-xl border border-zinc-200 bg-white px-3 text-sm font-medium text-ink-primary focus:border-primary focus:outline-none dark:border-slate-700 dark:bg-slate-900"
            @change="onRangeStartChange"
          />
        </label>
        <label class="space-y-1.5">
          <span class="block text-xs font-semibold text-ink-secondary">
            Sampai Tanggal
          </span>
          <input
            type="date"
            data-testid="reports-date-range-end"
            :value="rangeEnd"
            class="h-10 w-full rounded-xl border border-zinc-200 bg-white px-3 text-sm font-medium text-ink-primary focus:border-primary focus:outline-none dark:border-slate-700 dark:bg-slate-900"
            @change="onRangeEndChange"
          />
        </label>
      </div>
    </section>

    <!-- Unified Financial Summary Card -->
    <section class="rounded-3xl border border-zinc-200/80 bg-white p-5 sm:p-6 shadow-soft space-y-4 dark:border-slate-700/80 dark:bg-[#171C2B]">
      <!-- Top: Label, Net Profit, Margin & Status Badge -->
      <div class="flex items-start justify-between gap-3">
        <div class="space-y-1 min-w-0">
          <p class="text-xs font-medium text-ink-secondary">
            Estimasi Laba Bersih
          </p>
          <div class="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
            <h2
              class="text-2xl sm:text-3xl font-extrabold tracking-tight tabular-nums"
              :class="netProfit >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'"
              data-testid="reports-net-profit"
            >
              {{ formatCurrency(netProfit) }}
            </h2>
            <span class="text-xs font-medium text-ink-secondary">
              Margin {{ netMargin }}%
            </span>
          </div>
        </div>

        <span
          class="shrink-0 inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold"
          :class="netProfit >= 0 ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300' : 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'"
        >
          <span class="h-1.5 w-1.5 rounded-full" :class="netProfit >= 0 ? 'bg-emerald-500' : 'bg-rose-500'" />
          {{ netProfit >= 0 ? 'Profit Bersih' : 'Defisit Usaha' }}
        </span>
      </div>

      <!-- 4 Core Metrics Grid (2 cols on phone, 4 cols on tablet/desktop) -->
      <div class="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
        <!-- Omzet -->
        <div class="rounded-2xl bg-indigo-50/45 p-3.5 sm:p-4 min-w-0 dark:bg-slate-800/70">
          <p class="text-xs font-medium text-ink-secondary">Omzet</p>
          <p class="mt-1 text-base sm:text-lg font-bold text-ink-primary tabular-nums truncate" data-testid="reports-revenue">
            {{ formatCurrency(revenue) }}
          </p>
          <span class="text-[11px] text-ink-secondary mt-0.5 block truncate">
            {{ paidTransactions.length }} nota lunas
          </span>
        </div>

        <!-- Transaksi -->
        <div class="rounded-2xl bg-indigo-50/45 p-3.5 sm:p-4 min-w-0 dark:bg-slate-800/70">
          <p class="text-xs font-medium text-ink-secondary">Transaksi</p>
          <p class="mt-1 text-base sm:text-lg font-bold text-ink-primary tabular-nums truncate" data-testid="reports-transactions-count">
            {{ filteredTransactions.length }}
          </p>
          <span class="text-[11px] text-ink-secondary mt-0.5 block truncate">
            Total nota
          </span>
        </div>

        <!-- Laba Kotor -->
        <div class="rounded-2xl bg-indigo-50/45 p-3.5 sm:p-4 min-w-0 dark:bg-slate-800/70">
          <p class="text-xs font-medium text-ink-secondary">Laba Kotor</p>
          <p class="mt-1 text-base sm:text-lg font-bold text-emerald-600 dark:text-emerald-400 tabular-nums truncate" data-testid="reports-gross-profit">
            {{ formatCurrency(grossProfit) }}
          </p>
          <span class="text-[11px] text-ink-secondary mt-0.5 block truncate">
            Sebelum biaya
          </span>
        </div>

        <!-- Pengeluaran -->
        <div class="rounded-2xl bg-indigo-50/45 p-3.5 sm:p-4 min-w-0 dark:bg-slate-800/70">
          <p class="text-xs font-medium text-ink-secondary">Pengeluaran</p>
          <p class="mt-1 text-base sm:text-lg font-bold text-rose-600 dark:text-rose-400 tabular-nums truncate" data-testid="reports-expenses">
            {{ formatCurrency(totalExpenses) }}
          </p>
          <span class="text-[11px] text-ink-secondary mt-0.5 block truncate">
            {{ filteredExpenses.length }} catatan biaya
          </span>
        </div>
      </div>
    </section>

    <!-- Secondary Breakdown Cards: 1 col on mobile, 2 cols on tablet/desktop -->
    <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <!-- Metode Pembayaran -->
      <section class="rounded-3xl border border-zinc-200/80 bg-white p-5 sm:p-6 shadow-soft space-y-4 dark:border-slate-700/80 dark:bg-[#171C2B]">
        <div class="flex items-center justify-between gap-2">
          <h3 class="text-base font-bold text-ink-primary">Metode Pembayaran</h3>
          <span class="rounded-full bg-indigo-50/80 px-3 py-1 text-xs font-semibold text-ink-secondary dark:bg-slate-800">
            {{ paidTransactions.length }} nota lunas
          </span>
        </div>

        <div class="divide-y divide-zinc-100 dark:divide-slate-800">
          <div
            v-for="p in paymentBreakdown"
            :key="p.label"
            class="flex items-center justify-between py-3 first:pt-0 last:pb-0 text-sm"
          >
            <div class="flex items-center gap-3 min-w-0">
              <span
                class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                :class="
                  p.total > 0
                    ? 'bg-indigo-50 text-primary dark:bg-indigo-500/15 dark:text-indigo-300'
                    : 'bg-indigo-50/60 text-ink-secondary dark:bg-slate-800 dark:text-slate-400'
                "
              >
                <AppIcon :name="p.icon" class="h-4 w-4" />
              </span>
              <div class="min-w-0">
                <p class="truncate font-bold text-ink-primary">{{ p.label }}</p>
                <p class="text-xs text-ink-secondary">{{ p.count }} transaksi</p>
              </div>
            </div>
            <div class="text-right shrink-0">
              <p
                class="font-bold tabular-nums"
                :class="p.total > 0 ? 'text-primary dark:text-indigo-300' : 'text-ink-primary'"
              >
                {{ formatCurrency(p.total) }}
              </p>
              <p
                class="text-xs tabular-nums"
                :class="p.total > 0 ? 'font-bold text-primary dark:text-indigo-300' : 'text-ink-secondary'"
              >
                {{ p.percent }}%
              </p>
            </div>
          </div>
        </div>
      </section>

      <!-- Produk Terlaris -->
      <section class="rounded-3xl border border-zinc-200/80 bg-white p-5 sm:p-6 shadow-soft space-y-4 dark:border-slate-700/80 dark:bg-[#171C2B]">
        <div class="flex items-center justify-between gap-2">
          <h3 class="text-base font-bold text-ink-primary">Produk Terlaris</h3>
          <span class="rounded-full bg-indigo-50/80 px-3 py-1 text-xs font-semibold text-primary dark:bg-indigo-500/15 dark:text-indigo-300">
            Top {{ topSellingItems.length }}
          </span>
        </div>

        <div v-if="topSellingItems.length" class="divide-y divide-zinc-100 dark:divide-slate-800">
          <div
            v-for="(item, idx) in topSellingItems"
            :key="item.name"
            class="flex items-center justify-between py-3 first:pt-0 last:pb-0 text-sm"
          >
            <div class="flex items-center gap-3 min-w-0">
              <span class="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-indigo-50/70 text-xs font-bold text-primary dark:bg-slate-800 dark:text-indigo-300">
                {{ idx + 1 }}
              </span>
              <div class="min-w-0">
                <p class="truncate font-bold text-ink-primary">{{ item.name }}</p>
                <p class="text-xs text-ink-secondary">{{ item.qty }} terjual</p>
              </div>
            </div>
            <div class="text-right shrink-0">
              <p class="font-bold text-ink-primary tabular-nums">{{ formatCurrency(item.total) }}</p>
            </div>
          </div>
        </div>
        <div v-else class="py-8 text-center text-xs text-ink-secondary">
          Belum ada item penjualan tercatat pada periode ini.
        </div>
      </section>
    </div>

    <!-- Pos Pengeluaran (jika ada) -->
    <section v-if="expenseCategoryBreakdown.length" class="rounded-3xl border border-zinc-200/80 bg-white p-5 sm:p-6 shadow-soft space-y-4 dark:border-slate-700/80 dark:bg-[#171C2B]">
      <div class="flex items-center justify-between gap-2">
        <h3 class="text-base font-bold text-ink-primary">Pos Pengeluaran</h3>
        <span class="text-sm font-bold text-rose-600 tabular-nums">{{ formatCurrency(totalExpenses) }}</span>
      </div>

      <div class="divide-y divide-zinc-100 dark:divide-slate-800">
        <div
          v-for="cat in expenseCategoryBreakdown"
          :key="cat.category"
          class="flex items-center justify-between py-3 first:pt-0 last:pb-0 text-sm"
        >
          <div>
            <p class="font-bold text-ink-primary">{{ cat.category }}</p>
            <p class="text-xs text-ink-secondary">{{ cat.count }} catatan</p>
          </div>
          <div class="text-right">
            <p class="font-bold text-ink-primary tabular-nums">{{ formatCurrency(cat.total) }}</p>
            <p class="text-xs text-ink-secondary tabular-nums">{{ cat.percent }}%</p>
          </div>
        </div>
      </div>
    </section>

    <!-- Modal: Ringkasan Struk Laporan Keuangan -->
    <BaseModal
      :open="showReceiptModal"
      title="Ringkasan Struk Keuangan"
      @close="showReceiptModal = false"
    >
      <div class="space-y-4">
        <!-- Thermal Receipt Style Card -->
        <div class="rounded-2xl border border-zinc-200 bg-zinc-50 p-4 font-mono text-xs text-zinc-800 shadow-inner space-y-3">
          <div class="text-center space-y-1 border-b border-dashed border-zinc-300 pb-3">
            <h4 class="font-bold text-sm tracking-wider uppercase">{{ businessStore.name || 'POS MOBILE' }}</h4>
            <p class="text-[11px] text-zinc-500">{{ businessStore.outlet || 'Outlet Utama' }}</p>
            <p class="text-[10px] text-zinc-400">Periode: {{ periodLabel }}</p>
          </div>

          <div class="space-y-1.5 py-1">
            <div class="flex justify-between">
              <span>Total Nota:</span>
              <span class="font-bold">{{ filteredTransactions.length }}</span>
            </div>
            <div class="flex justify-between">
              <span>Omzet Penjualan:</span>
              <span class="font-bold text-primary">{{ formatCurrency(revenue) }}</span>
            </div>
            <div class="flex justify-between text-zinc-600">
              <span>Estimasi Modal HPP:</span>
              <span>{{ formatCurrency(totalHpp) }}</span>
            </div>
            <div class="flex justify-between text-emerald-700 font-semibold">
              <span>Laba Kotor (GP):</span>
              <span>{{ formatCurrency(grossProfit) }}</span>
            </div>
            <div class="flex justify-between text-rose-700">
              <span>Beban Pengeluaran:</span>
              <span>-{{ formatCurrency(totalExpenses) }}</span>
            </div>
          </div>

          <div class="border-t border-dashed border-zinc-300 pt-2 flex justify-between font-bold text-sm">
            <span>LABA BERSIH:</span>
            <span :class="netProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'">
              {{ formatCurrency(netProfit) }}
            </span>
          </div>

          <div class="border-t border-dashed border-zinc-300 pt-2 text-[10px] text-zinc-500 text-center">
            Dicetak otomatis dari POS Mobile Offline System
          </div>
        </div>

        <div v-if="copiedNotice" class="rounded-xl bg-emerald-100 p-2 text-center text-xs font-semibold text-emerald-800">
          Ringkasan berhasil disalin ke clipboard!
        </div>

        <!-- Modal Actions -->
        <div class="flex items-center gap-2 pt-2">
          <BaseButton block variant="secondary" @click="copyReportReceipt">
            <svg class="mr-1.5 h-4 w-4 text-zinc-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2m0 0h2a2 2 0 012 2v3m2 4H10m0 0l3-3m-3 3l3 3" />
            </svg>
            Salin<span class="sr-only"> Teks Laporan</span>
          </BaseButton>
          <BaseButton block variant="primary" @click="showReceiptModal = false">
            Selesai
          </BaseButton>
        </div>
      </div>
    </BaseModal>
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
