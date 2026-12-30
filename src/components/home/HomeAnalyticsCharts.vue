<script setup>
import { computed, ref } from 'vue'

import { isPaidTransaction, useTransactionStore } from '@/stores/transactionStore'
import { formatCurrency } from '@/utils/formatters'

const transactionStore = useTransactionStore()

const activePeriod = ref('today') // 'today' | '7d' | '30d' | 'all'
const selectedPaymentKey = ref(null)
const selectedTopMenuIndex = ref(0)

const PERIOD_OPTIONS = [
  { id: 'today', label: 'Hari Ini' },
  { id: '7d', label: '7 Hari' },
  { id: '30d', label: '30 Hari' },
  { id: 'all', label: 'Semua' },
]

const PAYMENT_COLORS = [
  '#4945D6', // Indigo (Primary)
  '#10B981', // Emerald
  '#3B82F6', // Sky / Blue
  '#F59E0B', // Amber
  '#8B5CF6', // Violet
  '#EC4899', // Pink
  '#14B8A6', // Teal
]

const PAYMENT_LABELS = {
  cash: 'Tunai',
  tunai: 'Tunai',
  qris: 'QRIS',
  transfer: 'Transfer Bank',
  bank_transfer: 'Transfer Bank',
  card: 'Kartu Debit',
  debit: 'Kartu Debit',
  credit: 'Kartu Kredit',
  edc: 'EDC / Kartu',
  ewallet: 'E-Wallet',
  unpaid: 'Belum Lunas',
  tempo: 'Tempo / Kasbon',
}

function normalizePaymentLabel(raw) {
  const key = String(raw || 'cash').trim().toLowerCase()
  if (PAYMENT_LABELS[key]) return PAYMENT_LABELS[key]
  if (!key) return 'Tunai'
  return key
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase())
}

const filteredTransactions = computed(() => {
  const paidList = (transactionStore.items || []).filter(isPaidTransaction)
  if (activePeriod.value === 'all') return paidList

  const days = activePeriod.value === 'today' ? 1 : activePeriod.value === '7d' ? 7 : 30
  const cutoff = new Date()
  cutoff.setHours(0, 0, 0, 0)
  cutoff.setDate(cutoff.getDate() - (days - 1))
  const cutoffMs = cutoff.getTime()

  return paidList.filter((tx) => {
    const raw = tx.paidAt || tx.createdAt
    if (!raw) return false
    const ts = new Date(raw).getTime()
    return Number.isFinite(ts) && ts >= cutoffMs
  })
})

const topMenusAll = computed(() => {
  const map = new Map()

  for (const tx of filteredTransactions.value) {
    const items = Array.isArray(tx.items) ? tx.items : []
    for (const item of items) {
      const name = String(item.name || item.serviceName || 'Menu').trim() || 'Menu'
      const qty = Number(item.qty ?? item.quantity ?? 1)
      if (!Number.isFinite(qty) || qty <= 0) continue

      const unitPrice = Number(item.price ?? item.unitPrice ?? 0)
      const revenue =
        item.subtotal != null && Number.isFinite(Number(item.subtotal))
          ? Number(item.subtotal)
          : unitPrice * qty

      const key = name.toLowerCase()
      const prev = map.get(key)
      if (prev) {
        prev.qty += qty
        prev.revenue += revenue
        prev.orderCount += 1
      } else {
        map.set(key, {
          key,
          name,
          qty,
          revenue,
          orderCount: 1,
        })
      }
    }
  }

  return Array.from(map.values()).sort((a, b) => {
    if (b.qty !== a.qty) return b.qty - a.qty
    return b.revenue - a.revenue
  })
})

const totalUnitsOrdered = computed(() =>
  topMenusAll.value.reduce((sum, item) => sum + item.qty, 0),
)

const top5Menus = computed(() => topMenusAll.value.slice(0, 5))
const top15Menus = computed(() => topMenusAll.value.slice(0, 15))

const maxTopMenuQty = computed(() => {
  const max = topMenusAll.value[0]?.qty || 0
  return max > 0 ? max : 1
})

const highlightedTopMenu = computed(() => {
  if (!top5Menus.value.length) return null
  return top5Menus.value[selectedTopMenuIndex.value] || top5Menus.value[0]
})

const paymentMethodStats = computed(() => {
  const map = new Map()

  for (const tx of filteredTransactions.value) {
    const label = normalizePaymentLabel(tx.paymentMethod)
    const key = label.toLowerCase()
    const amount = Number(tx.total || 0)
    const prev = map.get(key)
    if (prev) {
      prev.count += 1
      prev.amount += amount
    } else {
      map.set(key, {
        key,
        label,
        count: 1,
        amount,
      })
    }
  }

  const totalCount = filteredTransactions.value.length || 1
  const sorted = Array.from(map.values()).sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count
    return b.amount - a.amount
  })

  return sorted.map((entry, idx) => ({
    ...entry,
    color: PAYMENT_COLORS[idx % PAYMENT_COLORS.length],
    percent: Math.round((entry.count / totalCount) * 100),
  }))
})

const totalPaymentTxCount = computed(() => filteredTransactions.value.length)

// Donut chart geometry (r = 52, circumference ≈ 326.73)
const DONUT_RADIUS = 52
const DONUT_CIRCUMFERENCE = 2 * Math.PI * DONUT_RADIUS

const paymentDonutSegments = computed(() => {
  const total = totalPaymentTxCount.value
  if (total === 0) return []

  let cumulativeOffset = 0
  return paymentMethodStats.value.map((item) => {
    const fraction = item.count / total
    const dashLength = fraction * DONUT_CIRCUMFERENCE
    const gap = paymentMethodStats.value.length > 1 ? 2.5 : 0
    const visibleLength = Math.max(0, dashLength - gap)
    const segment = {
      ...item,
      strokeDasharray: `${visibleLength} ${DONUT_CIRCUMFERENCE - visibleLength}`,
      strokeDashoffset: -cumulativeOffset,
    }
    cumulativeOffset += dashLength
    return segment
  })
})

const activePaymentSegment = computed(() => {
  if (!paymentMethodStats.value.length) return null
  if (!selectedPaymentKey.value) return null
  return paymentMethodStats.value.find((m) => m.key === selectedPaymentKey.value) || null
})

function setPeriod(periodId) {
  activePeriod.value = periodId
  selectedTopMenuIndex.value = 0
  selectedPaymentKey.value = null
}

function togglePaymentHighlight(key) {
  selectedPaymentKey.value = selectedPaymentKey.value === key ? null : key
}

function formatQty(value) {
  if (Number.isInteger(value)) return String(value)
  return Number(value).toFixed(1).replace(/\.0$/, '')
}

function shortMenuLabel(name) {
  const text = String(name || '')
  return text.length > 12 ? `${text.slice(0, 11)}…` : text
}
</script>

<template>
  <section class="space-y-4" data-testid="home-analytics-charts">
    <!-- Section Header & Shared Period Switcher -->
    <div class="flex flex-wrap items-center justify-between gap-2 px-1">
      <div>
        <h3 class="text-base font-bold text-ink-primary dark:text-white">Ringkasan Analitik</h3>
        <p class="text-xs text-ink-secondary">Menu terlaris &amp; distribusi metode pembayaran</p>
      </div>

      <div class="flex items-center rounded-full bg-zinc-100 p-0.5 text-xs font-medium dark:bg-slate-800">
        <button
          v-for="period in PERIOD_OPTIONS"
          :key="period.id"
          type="button"
          :data-testid="`analytics-period-${period.id}`"
          class="rounded-full px-2.5 py-1 transition whitespace-nowrap cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
          :class="
            activePeriod === period.id
              ? 'bg-white text-primary shadow-xs font-semibold dark:bg-slate-900 dark:text-indigo-300'
              : 'text-zinc-500 hover:text-ink-primary dark:text-slate-400'
          "
          @click="setPeriod(period.id)"
        >
          {{ period.label }}
        </button>
      </div>
    </div>

    <!-- Row 1: Top Menu Bar Chart + Payment Methods Donut Chart -->
    <div class="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <!-- Card 1: Menu Paling Banyak Dipesan (Top 5 Column Chart) -->
      <div
        class="flex flex-col justify-between rounded-3xl border border-zinc-200/80 bg-white p-5 shadow-soft space-y-4 dark:border-slate-700/70 dark:bg-slate-900"
        data-testid="home-top-menu-chart"
      >
        <div class="flex items-start justify-between gap-2">
          <div>
            <h4 class="text-sm font-bold text-ink-primary sm:text-base dark:text-white">
              Menu Paling Banyak Dipesan
            </h4>
            <p class="text-xs text-ink-secondary">Perbandingan top 5 menu terlaris</p>
          </div>
          <span
            v-if="totalUnitsOrdered > 0"
            class="shrink-0 rounded-full bg-primary/10 px-2.5 py-1 text-[11px] font-semibold text-primary dark:bg-indigo-500/20 dark:text-indigo-300"
          >
            {{ formatQty(totalUnitsOrdered) }} porsi
          </span>
        </div>

        <template v-if="top5Menus.length">
          <!-- Highlighted Menu Summary -->
          <div
            v-if="highlightedTopMenu"
            class="flex items-center justify-between gap-3 rounded-2xl bg-[#F5F4FB] px-3.5 py-2.5 dark:bg-slate-800/70"
          >
            <div class="min-w-0">
              <p class="truncate text-xs font-bold text-ink-primary dark:text-white">
                {{ highlightedTopMenu.name }}
              </p>
              <p class="text-[11px] text-ink-secondary">
                {{ formatQty(highlightedTopMenu.qty) }} dipesan &middot;
                {{ Math.round((highlightedTopMenu.qty / Math.max(totalUnitsOrdered, 1)) * 100) }}% dari total
              </p>
            </div>
            <p class="shrink-0 font-mono text-sm font-bold text-primary dark:text-indigo-300">
              {{ formatCurrency(highlightedTopMenu.revenue) }}
            </p>
          </div>

          <!-- Vertical Column Bar Chart -->
          <div class="grid grid-cols-5 items-end gap-2 pt-2" style="height: 168px">
            <button
              v-for="(item, idx) in top5Menus"
              :key="item.key"
              type="button"
              class="group flex h-full flex-col items-center justify-end gap-1.5 cursor-pointer focus:outline-none"
              :title="`${item.name}: ${formatQty(item.qty)} dipesan (${formatCurrency(item.revenue)})`"
              @click="selectedTopMenuIndex = idx"
            >
              <span
                class="font-mono text-[11px] font-bold transition"
                :class="
                  selectedTopMenuIndex === idx
                    ? 'text-primary dark:text-indigo-300'
                    : 'text-ink-secondary group-hover:text-ink-primary'
                "
              >
                {{ formatQty(item.qty) }}
              </span>

              <div class="flex w-full flex-1 items-end justify-center">
                <div
                  class="w-full max-w-[40px] rounded-t-xl transition-all duration-300"
                  :class="
                    selectedTopMenuIndex === idx
                      ? 'bg-primary shadow-sm shadow-primary/25 dark:bg-indigo-500'
                      : 'bg-primary/25 group-hover:bg-primary/45 dark:bg-indigo-500/30 dark:group-hover:bg-indigo-500/50'
                  "
                  :style="{
                    height: `${Math.max(14, Math.round((item.qty / maxTopMenuQty) * 100))}%`,
                  }"
                />
              </div>

              <span
                class="w-full truncate text-center text-[10px] font-medium transition"
                :class="
                  selectedTopMenuIndex === idx
                    ? 'font-bold text-primary dark:text-indigo-300'
                    : 'text-ink-secondary'
                "
              >
                {{ shortMenuLabel(item.name) }}
              </span>
            </button>
          </div>
        </template>

        <div
          v-else
          class="flex flex-1 flex-col items-center justify-center rounded-2xl bg-[#F5F4FB] px-4 py-10 text-center dark:bg-slate-800/60"
        >
          <p class="text-xs font-semibold text-ink-secondary">Belum ada data pesanan pada periode ini.</p>
        </div>
      </div>

      <!-- Card 2: Metode Pembayaran yang Digunakan (Donut Chart + Legend) -->
      <div
        class="flex flex-col justify-between rounded-3xl border border-zinc-200/80 bg-white p-5 shadow-soft space-y-4 dark:border-slate-700/70 dark:bg-slate-900"
        data-testid="home-payment-method-chart"
      >
        <div class="flex items-start justify-between gap-2">
          <div>
            <h4 class="text-sm font-bold text-ink-primary sm:text-base dark:text-white">
              Metode Pembayaran
            </h4>
            <p class="text-xs text-ink-secondary">Distribusi transaksi berdasarkan cara bayar</p>
          </div>
          <span
            v-if="totalPaymentTxCount > 0"
            class="shrink-0 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
          >
            {{ totalPaymentTxCount }} trx
          </span>
        </div>

        <template v-if="paymentMethodStats.length">
          <div class="flex flex-col items-center gap-5 sm:flex-row">
            <!-- SVG Donut -->
            <div class="relative flex h-36 w-36 shrink-0 items-center justify-center">
              <svg viewBox="0 0 132 132" class="h-full w-full -rotate-90" aria-hidden="true">
                <circle
                  cx="66"
                  cy="66"
                  :r="DONUT_RADIUS"
                  fill="none"
                  stroke="#F1F0F8"
                  stroke-width="18"
                  class="dark:stroke-slate-800"
                />
                <circle
                  v-for="seg in paymentDonutSegments"
                  :key="seg.key"
                  cx="66"
                  cy="66"
                  :r="DONUT_RADIUS"
                  fill="none"
                  :stroke="seg.color"
                  :stroke-width="selectedPaymentKey === seg.key ? 21 : 18"
                  :stroke-dasharray="seg.strokeDasharray"
                  :stroke-dashoffset="seg.strokeDashoffset"
                  stroke-linecap="butt"
                  class="transition-all duration-300 cursor-pointer"
                  :class="
                    selectedPaymentKey && selectedPaymentKey !== seg.key
                      ? 'opacity-35'
                      : 'opacity-100'
                  "
                  @click="togglePaymentHighlight(seg.key)"
                />
              </svg>

              <div class="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center px-4">
                <template v-if="activePaymentSegment">
                  <span class="font-mono text-lg font-extrabold text-ink-primary dark:text-white">
                    {{ activePaymentSegment.percent }}%
                  </span>
                  <span class="max-w-[82px] truncate text-[10px] font-semibold text-ink-secondary">
                    {{ activePaymentSegment.label }}
                  </span>
                </template>
                <template v-else>
                  <span class="font-mono text-xl font-extrabold text-ink-primary dark:text-white">
                    {{ totalPaymentTxCount }}
                  </span>
                  <span class="text-[10px] font-semibold text-ink-secondary">Transaksi</span>
                </template>
              </div>
            </div>

            <!-- Legend List -->
            <div class="w-full min-w-0 flex-1 space-y-2">
              <button
                v-for="item in paymentMethodStats"
                :key="item.key"
                type="button"
                class="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left transition cursor-pointer"
                :class="
                  selectedPaymentKey === item.key
                    ? 'bg-[#F5F4FB] ring-1 ring-primary/25 dark:bg-slate-800'
                    : 'hover:bg-zinc-50 dark:hover:bg-slate-800/60'
                "
                @click="togglePaymentHighlight(item.key)"
              >
                <div class="flex min-w-0 items-center gap-2">
                  <span
                    class="h-2.5 w-2.5 shrink-0 rounded-full"
                    :style="{ backgroundColor: item.color }"
                  />
                  <div class="min-w-0">
                    <p class="truncate text-xs font-bold text-ink-primary dark:text-white">
                      {{ item.label }}
                    </p>
                    <p class="text-[11px] text-ink-secondary">
                      {{ item.count }} transaksi &middot; {{ item.percent }}%
                    </p>
                  </div>
                </div>
                <span class="shrink-0 font-mono text-xs font-bold text-ink-primary dark:text-slate-200">
                  {{ formatCurrency(item.amount) }}
                </span>
              </button>
            </div>
          </div>
        </template>

        <div
          v-else
          class="flex flex-1 flex-col items-center justify-center rounded-2xl bg-[#F5F4FB] px-4 py-10 text-center dark:bg-slate-800/60"
        >
          <p class="text-xs font-semibold text-ink-secondary">Belum ada transaksi pembayaran pada periode ini.</p>
        </div>
      </div>
    </div>

    <!-- Row 2: 15 Menu Paling Banyak Dipesan (Ranked Horizontal Bar Chart) -->
    <div
      class="rounded-3xl border border-zinc-200/80 bg-white p-5 shadow-soft space-y-4 dark:border-slate-700/70 dark:bg-slate-900"
      data-testid="home-top-15-menu-chart"
    >
      <div class="flex items-start justify-between gap-2">
        <div>
          <h4 class="text-sm font-bold text-ink-primary sm:text-base dark:text-white">
            15 Menu Paling Banyak Dipesan
          </h4>
          <p class="text-xs text-ink-secondary">
            Peringkat menu terlaris berdasarkan jumlah porsi terjual
          </p>
        </div>
        <span
          v-if="top15Menus.length"
          class="shrink-0 rounded-full bg-[#F5F4FB] px-2.5 py-1 text-[11px] font-semibold text-ink-secondary dark:bg-slate-800 dark:text-slate-300"
        >
          {{ top15Menus.length }} Menu
        </span>
      </div>

      <div v-if="top15Menus.length" class="grid grid-cols-1 gap-x-6 gap-y-3 md:grid-cols-2">
        <div
          v-for="(item, idx) in top15Menus"
          :key="item.key"
          class="space-y-1.5"
          data-testid="top-15-menu-row"
        >
          <div class="flex items-center justify-between gap-2">
            <div class="flex min-w-0 items-center gap-2">
              <span
                class="flex h-5 w-5 shrink-0 items-center justify-center rounded-md font-mono text-[10px] font-bold"
                :class="
                  idx === 0
                    ? 'bg-primary text-white'
                    : idx === 1
                      ? 'bg-primary/15 text-primary dark:bg-indigo-500/25 dark:text-indigo-300'
                      : idx === 2
                        ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                        : 'bg-zinc-100 text-zinc-600 dark:bg-slate-800 dark:text-slate-400'
                "
              >
                {{ idx + 1 }}
              </span>
              <span class="truncate text-xs font-semibold text-ink-primary dark:text-white">
                {{ item.name }}
              </span>
            </div>

            <div class="flex shrink-0 items-baseline gap-2 text-right">
              <span class="font-mono text-xs font-bold text-primary dark:text-indigo-300">
                {{ formatQty(item.qty) }}x
              </span>
              <span class="font-mono text-[11px] text-ink-secondary">
                {{ formatCurrency(item.revenue) }}
              </span>
            </div>
          </div>

          <!-- Proportional Horizontal Bar -->
          <div class="h-1.5 w-full overflow-hidden rounded-full bg-[#F3F2FA] dark:bg-slate-800">
            <div
              class="h-full rounded-full transition-all duration-300"
              :class="
                idx === 0
                  ? 'bg-primary dark:bg-indigo-500'
                  : idx < 3
                    ? 'bg-primary/70 dark:bg-indigo-400'
                    : 'bg-primary/35 dark:bg-indigo-500/50'
              "
              :style="{ width: `${Math.max(4, Math.round((item.qty / maxTopMenuQty) * 100))}%` }"
            />
          </div>
        </div>
      </div>

      <div
        v-else
        class="rounded-2xl bg-[#F5F4FB] px-4 py-8 text-center text-xs font-semibold text-ink-secondary dark:bg-slate-800/60"
      >
        Belum ada menu yang dipesan pada periode ini.
      </div>
    </div>
  </section>
</template>
