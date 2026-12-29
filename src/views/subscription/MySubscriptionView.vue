<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'

import AppIcon from '@/components/base/AppIcon.vue'
import BaseButton from '@/components/base/BaseButton.vue'
import BaseCard from '@/components/base/BaseCard.vue'
import SubscriptionPaymentHistory from '@/components/subscription/SubscriptionPaymentHistory.vue'
import { useSubscriptionPaymentHistory } from '@/composables/useSubscriptionPaymentHistory'
import {
  PAYMENT_STATUS,
  isTerminalPaymentStatus,
  paymentStatusLabel,
  paymentStatusTone,
} from '@/services/premium/paymentStatus'
import { PLAN_PERIOD_LABELS, formatPlanPrice } from '@/services/subscription/planCatalogService'
import {
  formatServerDate,
  formatServerDateTime,
  isExpiringSoon,
  remainingTimeUntil,
  subscriptionStatusLabel,
} from '@/services/subscription/subscriptionPresentation'
import { useCloudSessionStore } from '@/stores/cloudSessionStore'
import { usePremiumCheckoutStore } from '@/stores/premiumCheckoutStore'
import { useSubscriptionPlanStore } from '@/stores/subscriptionPlanStore'
import { useSubscriptionStore } from '@/stores/subscriptionStore'

const router = useRouter()
const cloudStore = useCloudSessionStore()
const subscriptionStore = useSubscriptionStore()
const checkoutStore = usePremiumCheckoutStore()
const planStore = useSubscriptionPlanStore()

const {
  history,
  historyLoading,
  historyError,
  cancellationError,
  cancellingId,
  loadPaymentHistory,
  cancelPayment,
} = useSubscriptionPaymentHistory()
const refreshError = ref('')
const refreshing = ref(false)
const offline = ref(typeof navigator !== 'undefined' ? navigator.onLine === false : false)
const actionNotice = ref('')
const showPeriodDetails = ref(false)

function formatShortServerDate(value) {
  if (!value) return ''
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return formatServerDate(value)
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(parsed)
}

function formatCompactPeriodRange(startsAt, expiresAt) {
  if (!startsAt && !expiresAt) return '-'
  if (!startsAt) return `s/d ${formatShortServerDate(expiresAt)}`
  if (!expiresAt) return `Mulai ${formatShortServerDate(startsAt)}`
  const start = new Date(startsAt)
  const end = new Date(expiresAt)
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return `${formatServerDate(startsAt)} – ${formatServerDate(expiresAt)}`
  }
  const sameYear = start.getFullYear() === end.getFullYear()
  const startStr = new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
  }).format(start)
  const endStr = new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(end)
  return `${startStr} – ${endStr}`
}

const activeBusinessId = computed(() => cloudStore.selectedBusiness?.id ?? null)
const businessOutlets = computed(() => {
  const biz = cloudStore.businesses.find((b) => b.id === activeBusinessId.value)
  return (biz?.outlets ?? []).filter((o) => o.status !== 'inactive')
})
const isOwnerRole = computed(() => {
  const biz = cloudStore.businesses.find((b) => b.id === activeBusinessId.value)
  return (biz?.role ?? cloudStore.role) === 'owner'
})
const rawSubscription = computed(() => subscriptionStore.selectedSubscription ?? null)

const hasRawActiveSubscription = computed(() => {
  const sub = rawSubscription.value
  return (
    sub !== null &&
    typeof sub === 'object' &&
    String(sub.plan ?? '').toLowerCase() === 'cloud' &&
    String(sub.status ?? '').toLowerCase() === 'active'
  )
})

const startsAtLabel = computed(() => formatServerDate(rawSubscription.value?.starts_at ?? null))
const expiresAtLabel = computed(() => formatServerDate(rawSubscription.value?.expires_at ?? null))
const expiresAtShortLabel = computed(() =>
  formatShortServerDate(rawSubscription.value?.expires_at ?? null),
)
const periodRangeLabel = computed(() =>
  formatCompactPeriodRange(
    rawSubscription.value?.starts_at ?? null,
    rawSubscription.value?.expires_at ?? null,
  ),
)
const checkedAtLabel = computed(() => formatServerDateTime(cloudStore.contextCheckedAt))
const remaining = computed(() => remainingTimeUntil(rawSubscription.value?.expires_at ?? null))
const expiringSoon = computed(() => isExpiringSoon(rawSubscription.value?.expires_at ?? null))
const packageQuotaLabel = computed(() => {
  const count = Math.max(1, businessOutlets.value.length || 1)
  return `${count} Cabang Cloud`
})

const businessName = computed(() => cloudStore.selectedBusiness?.name ?? '-')

const displayStatus = computed(() => {
  if (cloudStore.sessionInvalid) return 'session_invalid'
  if (cloudStore.capabilityState === 'revoked') return 'revoked'
  if (subscriptionStore.status === 'unverified' && hasRawActiveSubscription.value) {
    return 'cached_active'
  }
  return subscriptionStore.status
})

const statusBadge = computed(() => {
  switch (displayStatus.value) {
    case 'premium':
    case 'cached_active':
      return { label: 'Aktif', class: 'bg-emerald-100 text-emerald-700' }
    case 'expired':
      return { label: 'Kedaluwarsa', class: 'bg-red-100 text-red-700' }
    case 'pending':
      return { label: 'Menunggu', class: 'bg-amber-100 text-amber-700' }
    case 'session_invalid':
      return { label: 'Sesi invalid', class: 'bg-red-100 text-red-700' }
    case 'revoked':
      return { label: 'Akses dicabut', class: 'bg-red-100 text-red-700' }
    case 'unverified':
    case 'error':
      return {
        label: subscriptionStatusLabel(subscriptionStore.status),
        class: 'bg-zinc-100 text-zinc-700',
      }
    default:
      return { label: 'Free', class: 'bg-amber-100 text-amber-700' }
  }
})

const statusTitle = computed(() => {
  if (displayStatus.value === 'free') return 'Paket saat ini'
  return 'Premium Cloud'
})

const canStartOnlineFlow = computed(
  () => offline.value !== true && cloudStore.isAuthenticated && cloudStore.isLinked,
)

const pendingPayment = computed(() => {
  const paymentBusinessId = checkoutStore.pending?.businessId ?? checkoutStore.attempt?.businessId
  if (paymentBusinessId != null && String(paymentBusinessId) !== String(activeBusinessId.value))
    return null
  if (checkoutStore.pending?.status === PAYMENT_STATUS.PENDING) return checkoutStore.pending
  if (checkoutStore.payment?.status === PAYMENT_STATUS.PENDING) return checkoutStore.payment
  return null
})

const paidActivationPending = computed(
  () => checkoutStore.isPaid && subscriptionStore.isPremium !== true,
)

const latestTerminalPayment = computed(() => {
  const payment = history.value.find((item) => isTerminalPaymentStatus(item.status))
  if (!payment || payment.status === PAYMENT_STATUS.PAID) return null
  return payment
})

function periodLabel(period) {
  return PLAN_PERIOD_LABELS[period] ?? period ?? '-'
}

function formatAmount(payment) {
  if (payment?.amount === null || payment?.amount === undefined) return '-'
  return formatPlanPrice(payment.amount, payment.currency || 'IDR')
}

function paymentToneClass(status) {
  switch (paymentStatusTone(status)) {
    case 'success':
      return 'bg-emerald-100 text-emerald-700'
    case 'danger':
      return 'bg-red-100 text-red-700'
    case 'warning':
      return 'bg-amber-100 text-amber-700'
    default:
      return 'bg-zinc-100 text-zinc-700'
  }
}

async function refreshAll() {
  if (refreshing.value) return { ok: false, code: 'IN_FLIGHT' }
  if (offline.value) {
    refreshError.value = 'Status belum diperiksa ulang.'
    return { ok: false, code: 'OFFLINE' }
  }

  refreshing.value = true
  refreshError.value = ''
  actionNotice.value = ''

  try {
    const contextResult = await cloudStore.refreshContext()
    const paymentResult =
      checkoutStore.hasPending || checkoutStore.payment
        ? await checkoutStore.refreshStatus()
        : { ok: true, skipped: true }
    const historyResult = await loadPaymentHistory()

    if (!contextResult?.ok || paymentResult?.ok === false || historyResult?.ok === false) {
      refreshError.value = 'Status belum diperiksa ulang.'
      return { ok: false }
    }

    return { ok: true }
  } finally {
    refreshing.value = false
  }
}

function goBack() {
  router.back()
}

function goToCloud() {
  router.push({ name: 'cloud' })
}

function goToPlanSelection() {
  actionNotice.value = ''
  if (!canStartOnlineFlow.value) {
    actionNotice.value = 'Koneksi internet dan akun Cloud tertaut diperlukan untuk checkout.'
    return
  }

  planStore.reset()
  if (displayStatus.value !== 'free') {
    planStore.enableRenewalMode()
    router.push({ name: 'subscription', query: { renew: '1' } })
    return
  }

  planStore.disableRenewalMode()
  router.push({ name: 'subscription' })
}

function payOrRenewOutlet(outlet) {
  actionNotice.value = ''
  if (!canStartOnlineFlow.value) {
    actionNotice.value = 'Koneksi internet dan akun Cloud tertaut diperlukan untuk checkout.'
    return
  }

  checkoutStore.setTargetOutlet(outlet)
  if (
    checkoutStore.attempt &&
    String(checkoutStore.attempt.outletId ?? '') !== String(outlet?.id ?? '')
  ) {
    checkoutStore.resetAttempt()
  }

  planStore.reset()
  const isOutletActive = outlet?.status === 'active' && outlet?.cloud_access !== false
  if (isOutletActive) {
    planStore.enableRenewalMode()
  } else {
    planStore.disableRenewalMode()
  }

  router.push({
    name: 'subscription',
    query: {
      outlet_id: String(outlet.id),
      ...(isOutletActive ? { renew: '1' } : {}),
    },
  })
}

async function continuePendingPayment() {
  actionNotice.value = ''
  if (offline.value) {
    actionNotice.value = 'Koneksi internet diperlukan untuk melanjutkan pembayaran.'
    return
  }

  const result = await checkoutStore.launchPayment()
  if (!result.ok) {
    actionNotice.value =
      checkoutStore.error || 'Tautan pembayaran tidak tersedia. Perbarui status terlebih dahulu.'
  }
}

function handleOnline() {
  offline.value = false
}

function handleOffline() {
  offline.value = true
}

onMounted(async () => {
  if (typeof window !== 'undefined') {
    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
  }

  if (!checkoutStore.hasPending) {
    await checkoutStore.hydratePending()
  }
  await loadPaymentHistory()
})

onBeforeUnmount(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('online', handleOnline)
    window.removeEventListener('offline', handleOffline)
  }
})

defineExpose({
  loadPaymentHistory,
  refreshAll,
})
</script>

<template>
  <div class="mx-auto max-w-3xl space-y-5" data-testid="my-subscription-view">
    <!-- Top Header Row (Vercel-inspired clean hierarchy) -->
    <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div class="flex items-start gap-3 min-w-0">
        <button
          type="button"
          data-testid="my-subscription-back"
          class="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-zinc-200/90 bg-white text-ink-primary shadow-2xs transition hover:bg-zinc-50 active:scale-95 cursor-pointer dark:border-slate-700 dark:bg-slate-800 dark:text-white"
          aria-label="Kembali"
          @click="goBack"
        >
          <AppIcon name="chevron-left" class="h-4 w-4" />
        </button>
        <div class="min-w-0">
          <h2 class="truncate text-2xl font-bold tracking-tight text-ink-primary dark:text-white">
            Langganan &amp; Cabang
          </h2>
          <p class="mt-0.5 text-sm text-ink-secondary">
            Kelola status paket cloud dan keaktifan outlet {{ businessName }}.
          </p>
        </div>
      </div>

      <div class="flex items-center justify-end gap-2.5 shrink-0 pl-12 sm:pl-0">
        <span
          class="text-xs text-ink-secondary"
          data-testid="my-subscription-checked-at"
        >
          Diperiksa {{ checkedAtLabel || 'Belum diperiksa ulang' }}
        </span>
        <button
          type="button"
          data-testid="refresh-subscription-cta"
          :disabled="refreshing"
          title="Perbarui Status"
          aria-label="Perbarui Status"
          class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-zinc-200/90 bg-white text-ink-primary shadow-2xs transition hover:bg-zinc-50 active:scale-95 disabled:opacity-50 cursor-pointer dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          @click="refreshAll"
        >
          <svg
            class="h-4 w-4"
            :class="{ 'animate-spin': refreshing }"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M21 12a9 9 0 1 1-2.64-6.36" />
            <polyline points="21 3 21 9 15 9" />
          </svg>
        </button>
      </div>
    </div>

    <p
      v-if="offline || refreshError"
      class="rounded-2xl border border-amber-200/80 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-300"
      data-testid="subscription-stale-notice"
    >
      Status belum diperiksa ulang.
    </p>

    <BaseCard v-if="cloudStore.sessionInvalid" class="space-y-3" data-testid="session-invalid">
      <p class="text-base font-semibold text-ink-primary">Sesi Cloud tidak valid</p>
      <p class="text-sm text-ink-secondary">
        Masuk kembali untuk melihat status langganan bisnis Cloud.
      </p>
      <BaseButton data-testid="session-login-cta" @click="goToCloud"
        ><span>Masuk<span class="sr-only"> ke Cloud</span></span></BaseButton
      >
    </BaseCard>

    <BaseCard
      v-else-if="cloudStore.capabilityState === 'revoked'"
      class="space-y-3"
      data-testid="membership-revoked"
    >
      <p class="text-base font-semibold text-ink-primary">Akses bisnis dicabut</p>
      <p class="text-sm text-ink-secondary">
        Pilih bisnis Cloud lain yang masih authorized. Data POS lokal tetap aman.
      </p>
      <BaseButton data-testid="revoked-cloud-cta" @click="goToCloud"
        ><span>Kelola<span class="sr-only"> Akun Cloud</span></span></BaseButton
      >
    </BaseCard>

    <!-- Main Subscription Card -->
    <BaseCard
      v-else
      class="space-y-5 !rounded-2xl !border-zinc-200/90 !p-5 sm:!p-6 dark:!border-slate-800"
      data-testid="subscription-management-card"
    >
      <!-- Top Summary Header -->
      <div class="flex items-start gap-3.5">
        <span
          class="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary dark:bg-indigo-500/15 dark:text-indigo-400"
        >
          <AppIcon name="crown" class="h-5 w-5" />
        </span>
        <div class="min-w-0 flex-1">
          <div class="flex flex-wrap items-center gap-2.5">
            <h3
              class="text-lg font-bold tracking-tight text-ink-primary dark:text-white"
              data-testid="my-subscription-title"
            >
              {{ displayStatus === 'free' ? 'Free' : 'Premium Cloud' }}
            </h3>
            <span
              class="rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide"
              :class="statusBadge.class"
              data-testid="my-subscription-status"
            >
              {{ statusBadge.label }}
            </span>
          </div>
          <p class="mt-1 text-sm text-ink-secondary leading-relaxed">
            <template v-if="displayStatus === 'expired' && expiresAtShortLabel">
              Masa aktif berakhir pada
              <strong class="font-semibold text-ink-primary dark:text-white">{{ expiresAtShortLabel }}</strong>.
              Perpanjang untuk mengaktifkan kembali cabang.
            </template>
            <template v-else-if="displayStatus === 'expired'">
              Masa aktif paket Cloud sudah berakhir. Perpanjang untuk mengaktifkan kembali cabang.
            </template>
            <template v-else-if="displayStatus === 'free'">
              Fitur lokal tetap tersedia. Upgrade ke Premium Cloud untuk sinkronisasi real-time.
            </template>
            <template v-else-if="expiresAtShortLabel">
              Aktif hingga
              <strong class="font-semibold text-ink-primary dark:text-white">{{ expiresAtShortLabel }}</strong>
              ({{ remaining.label }}).
            </template>
            <template v-else>
              Paket Cloud aktif untuk sinkronisasi data dan multi-perangkat.
            </template>
          </p>
        </div>
      </div>

      <p
        v-if="displayStatus === 'cached_active'"
        class="rounded-xl border border-amber-200/80 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-300"
        data-testid="cached-active-note"
      >
        Data terakhir menunjukkan aktif, tetapi status belum diperiksa ulang.
      </p>

      <p
        v-if="expiringSoon && displayStatus !== 'expired'"
        class="rounded-xl border border-amber-200/80 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-300"
        data-testid="expiring-soon-note"
      >
        Akan berakhir dalam {{ remaining.days }} hari
      </p>

      <!-- Divider + 3-Column Metadata Summary -->
      <div class="border-t border-zinc-200/80 pt-4 dark:border-slate-800">
        <div class="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <p class="text-xs font-medium text-ink-secondary">Bisnis</p>
            <p
              class="mt-1 text-sm font-bold text-ink-primary dark:text-white truncate"
              data-testid="my-subscription-business"
            >
              {{ businessName }}
            </p>
          </div>
          <div>
            <p class="text-xs font-medium text-ink-secondary">
              {{ displayStatus === 'expired' ? 'Periode Terakhir' : 'Periode Aktif' }}
            </p>
            <p class="mt-1 text-sm font-bold text-ink-primary dark:text-white">
              {{ displayStatus === 'free' ? 'Selamanya (Lokal)' : periodRangeLabel }}
            </p>
          </div>
          <div>
            <p class="text-xs font-medium text-ink-secondary">Kuota Paket</p>
            <p class="mt-1 text-sm font-bold text-ink-primary dark:text-white">
              {{ displayStatus === 'free' ? '1 Perangkat Lokal' : packageQuotaLabel }}
            </p>
          </div>
        </div>
      </div>

      <!-- Primary & Secondary Actions -->
      <div class="flex flex-wrap items-center gap-2.5 pt-1">
        <button
          type="button"
          data-testid="renewal-cta"
          :disabled="refreshing"
          class="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-white shadow-xs transition hover:bg-primary-light active:scale-[0.98] disabled:opacity-50 cursor-pointer"
          @click="goToPlanSelection"
        >
          <svg
            v-if="displayStatus !== 'free'"
            class="h-4 w-4 shrink-0"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
            <path d="M3 3v5h5" />
            <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
            <path d="M16 16h5v5" />
          </svg>
          <span>{{ displayStatus === 'free' ? 'Upgrade' : 'Perpanjang Langganan' }}<span v-if="displayStatus === 'free'" class="sr-only"> ke Premium</span></span>
        </button>

        <button
          type="button"
          data-testid="toggle-period-details-cta"
          class="inline-flex h-10 items-center justify-center rounded-xl border border-zinc-200/90 bg-white px-4 text-sm font-semibold text-ink-primary transition hover:bg-zinc-50 active:scale-[0.98] cursor-pointer dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700/70"
          @click="showPeriodDetails = !showPeriodDetails"
        >
          {{ showPeriodDetails ? 'Tutup Detail' : 'Detail Periode' }}
        </button>
      </div>

      <!-- Collapsible Period Details (kept in DOM via v-show for smooth toggle & testability) -->
      <dl
        v-show="showPeriodDetails"
        data-testid="subscription-period-details"
        class="grid grid-cols-1 gap-2 border-t border-zinc-100 pt-4 text-xs sm:grid-cols-2 dark:border-slate-800"
      >
        <div class="flex items-center justify-between rounded-xl bg-surface px-3.5 py-2.5">
          <dt class="text-ink-secondary">Paket</dt>
          <dd class="font-semibold text-ink-primary" data-testid="my-subscription-plan">
            {{ displayStatus === 'free' ? 'Free' : 'Cloud' }}
          </dd>
        </div>
        <div
          v-if="startsAtLabel"
          class="flex items-center justify-between rounded-xl bg-surface px-3.5 py-2.5"
        >
          <dt class="text-ink-secondary">Mulai</dt>
          <dd class="font-semibold text-ink-primary" data-testid="my-subscription-starts-at">
            {{ startsAtLabel }}
          </dd>
        </div>
        <div
          v-if="expiresAtLabel"
          class="flex items-center justify-between rounded-xl bg-surface px-3.5 py-2.5"
        >
          <dt class="text-ink-secondary">
            {{ displayStatus === 'expired' ? 'Berakhir' : 'Berlaku hingga' }}
          </dt>
          <dd class="font-semibold text-ink-primary" data-testid="my-subscription-expires-at">
            {{ expiresAtLabel }}
          </dd>
        </div>
        <div
          v-if="displayStatus !== 'free'"
          class="flex items-center justify-between rounded-xl bg-surface px-3.5 py-2.5"
        >
          <dt class="text-ink-secondary">Sisa masa aktif</dt>
          <dd class="font-semibold text-ink-primary" data-testid="my-subscription-remaining">
            {{ remaining.label }}
          </dd>
        </div>
      </dl>

      <div
        v-if="displayStatus === 'free'"
        class="rounded-2xl border border-indigo-100 bg-gradient-to-br from-indigo-50/70 to-purple-50/40 p-4 space-y-3 dark:border-indigo-900/40 dark:from-indigo-950/40 dark:to-slate-900/50"
        data-testid="free-benefits-card"
      >
        <div class="flex items-center gap-2 text-primary">
          <AppIcon name="crown" class="h-4 w-4 shrink-0" />
          <span class="text-xs font-bold uppercase tracking-wider">Manfaat Berlangganan Cloud</span>
        </div>
        <ul class="space-y-2 text-xs text-ink-primary">
          <li class="flex items-start gap-2.5">
            <span
              class="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary text-[10px] font-bold"
              >✓</span
            >
            <div>
              <strong class="font-semibold">Varian Menu &amp; Topping:</strong>
              <span class="text-ink-secondary ml-1"
                >Kustomisasi menu dengan opsi ukuran (Regular/Large), rasa, dan topping dengan
                penyesuaian harga otomatis.</span
              >
            </div>
          </li>
          <li class="flex items-start gap-2.5">
            <span
              class="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary text-[10px] font-bold"
              >✓</span
            >
            <div>
              <strong class="font-semibold">Sinkronisasi Cloud Real-time:</strong>
              <span class="text-ink-secondary ml-1"
                >Semua transaksi POS tersinkron otomatis ke cloud dan terhubung lintas
                kasir/perangkat.</span
              >
            </div>
          </li>
          <li class="flex items-start gap-2.5">
            <span
              class="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary text-[10px] font-bold"
              >✓</span
            >
            <div>
              <strong class="font-semibold">Web Dashboard &amp; Analitik Laba Rugi:</strong>
              <span class="text-ink-secondary ml-1"
                >Akses dashboard bisnis di laptop/PC, hitung HPP resep produk, dan kelola stok
                persediaan.</span
              >
            </div>
          </li>
          <li class="flex items-start gap-2.5">
            <span
              class="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary text-[10px] font-bold"
              >✓</span
            >
            <div>
              <strong class="font-semibold">Backup Cloud Otomatis:</strong>
              <span class="text-ink-secondary ml-1"
                >Data penjualan dan katalog aman di cloud, mudah dipulihkan kapan pun tanpa risiko
                hilang.</span
              >
            </div>
          </li>
        </ul>
      </div>

      <p
        v-if="displayStatus === 'free'"
        class="text-xs text-ink-secondary"
        data-testid="free-state-copy"
      >
        Fitur lokal tetap tersedia. Upgrade Premium memakai katalog harga terbaru dari server.
      </p>
    </BaseCard>

    <!-- Branch / Outlet Subscription Status (Cabang Terhubung) -->
    <BaseCard
      v-if="businessOutlets.length > 0"
      class="space-y-4 !rounded-2xl !border-zinc-200/90 !p-5 sm:!p-6 dark:!border-slate-800"
      data-testid="my-subscription-outlets"
    >
      <div>
        <h3 class="text-lg font-bold tracking-tight text-ink-primary dark:text-white">
          Cabang Terhubung
        </h3>
        <p class="mt-0.5 text-sm text-ink-secondary">
          1 paket {{ displayStatus === 'free' ? 'Cloud' : 'Premium Cloud' }} berlaku untuk 1 cabang.
        </p>
      </div>

      <div class="divide-y divide-zinc-200/70 border-t border-zinc-200/80 dark:divide-slate-800 dark:border-slate-800">
        <div
          v-for="outlet in businessOutlets"
          :key="outlet.id"
          class="flex flex-col gap-3 pt-4 first:pt-4 pb-1 sm:flex-row sm:items-center sm:justify-between"
        >
          <div class="flex items-start gap-3 min-w-0">
            <span
              class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/8 text-primary dark:bg-indigo-500/15 dark:text-indigo-400"
            >
              <AppIcon name="store" class="h-5 w-5" />
            </span>
            <div class="min-w-0 space-y-0.5">
              <div class="flex flex-wrap items-center gap-2">
                <span class="text-sm font-bold text-ink-primary dark:text-white">{{ outlet.name }}</span>
                <span
                  v-if="outlet.is_primary"
                  class="rounded-md bg-primary/10 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-primary dark:bg-indigo-500/20 dark:text-indigo-300"
                >
                  Utama
                </span>
                <span
                  v-if="outlet.code"
                  class="font-mono text-xs font-medium text-ink-secondary"
                >
                  {{ outlet.code }}
                </span>
              </div>
              <p class="text-xs text-ink-secondary">
                <template v-if="outlet.subscription?.expires_at">
                  Berlaku hingga {{ formatServerDate(outlet.subscription.expires_at) }}
                </template>
                <template v-else-if="outlet.status === 'pending_payment'">
                  Cabang baru belum memiliki langganan Cloud aktif.
                </template>
                <template v-else>
                  {{ outlet.cloud_access !== false ? 'Langganan Cloud aktif' : 'Perlu pembayaran atau perpanjangan' }}
                </template>
              </p>
            </div>
          </div>

          <div class="flex items-center gap-2.5 shrink-0 pl-13 sm:pl-0">
            <span
              class="rounded-full px-3 py-1 text-[11px] font-bold uppercase tracking-wide"
              :class="
                outlet.status === 'active' && outlet.cloud_access !== false
                  ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                  : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
              "
            >
              {{
                outlet.status === 'pending_payment'
                  ? 'Menunggu Pembayaran'
                  : outlet.status === 'active' && outlet.cloud_access !== false
                    ? 'Aktif'
                    : 'Tidak Aktif'
              }}
            </span>

            <button
              v-if="!outlet.is_primary && (isOwnerRole || businessOutlets.length > 1)"
              type="button"
              :data-testid="`my-subscription-pay-outlet-${outlet.id}`"
              class="inline-flex h-8 items-center justify-center rounded-xl px-3 text-xs font-semibold transition active:scale-95 cursor-pointer"
              :class="
                outlet.status === 'active' && outlet.cloud_access !== false
                  ? 'border border-zinc-200 bg-white text-ink-primary hover:bg-zinc-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                  : 'bg-primary text-white hover:bg-primary-light'
              "
              @click="payOrRenewOutlet(outlet)"
            >
              {{
                outlet.status === 'pending_payment' || outlet.cloud_access === false
                  ? 'Bayar Cabang'
                  : 'Perpanjang'
              }}
            </button>
          </div>
        </div>
      </div>
    </BaseCard>

    <BaseCard
      v-if="pendingPayment"
      class="space-y-3 border-amber-300"
      data-testid="pending-payment-panel"
    >
      <div class="flex items-center justify-between">
        <p class="text-base font-semibold text-ink-primary">Pembayaran Menunggu</p>
        <span
          class="rounded-full bg-amber-100 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-amber-700"
        >
          Menunggu
        </span>
      </div>
      <dl class="space-y-1 text-sm">
        <div class="flex items-center justify-between">
          <dt class="text-ink-secondary">Paket</dt>
          <dd class="font-medium text-ink-primary" data-testid="pending-payment-period">
            {{ periodLabel(pendingPayment.billingPeriod) }}
          </dd>
        </div>
        <div class="flex items-center justify-between">
          <dt class="text-ink-secondary">Jumlah</dt>
          <dd class="font-medium text-ink-primary" data-testid="pending-payment-amount">
            {{ formatAmount(pendingPayment) }}
          </dd>
        </div>
        <div class="flex items-center justify-between">
          <dt class="text-ink-secondary">Status</dt>
          <dd class="font-medium text-ink-primary">Menunggu pembayaran</dd>
        </div>
      </dl>
      <div class="flex flex-wrap gap-3">
        <BaseButton
          data-testid="continue-pending-payment"
          :disabled="offline"
          @click="continuePendingPayment"
        >
          <span>Lanjut<span class="sr-only">kan Pembayaran</span></span>
        </BaseButton>
        <BaseButton variant="secondary" data-testid="refresh-pending-payment" @click="refreshAll">
          <span>Perbarui<span class="sr-only"> Status</span></span>
        </BaseButton>
      </div>
    </BaseCard>

    <BaseCard v-if="paidActivationPending" class="space-y-3" data-testid="activation-pending-panel">
      <p class="text-base font-semibold text-ink-primary">Pembayaran berhasil</p>
      <p class="text-sm text-ink-secondary">Aktivasi Premium sedang diproses</p>
      <BaseButton variant="secondary" data-testid="activation-refresh-cta" @click="refreshAll">
        <span>Perbarui<span class="sr-only"> Status</span></span>
      </BaseButton>
    </BaseCard>

    <BaseCard v-if="latestTerminalPayment" class="space-y-3" data-testid="terminal-payment-panel">
      <p class="text-base font-semibold text-ink-primary">Status Pembayaran</p>
      <span
        class="inline-flex rounded-full px-2.5 py-1 text-xs font-semibold"
        :class="paymentToneClass(latestTerminalPayment.status)"
        data-testid="terminal-payment-status"
      >
        {{ paymentStatusLabel(latestTerminalPayment.status) }}
      </span>
      <p class="text-sm text-ink-secondary">
        Status pembayaran ini terpisah dari status langganan yang berasal dari context server.
      </p>
    </BaseCard>

    <SubscriptionPaymentHistory
      :payments="history"
      :loading="historyLoading"
      :error="historyError"
      :cancellation-error="cancellationError"
      :cancelling-id="cancellingId"
      :offline="offline"
      :business-id="activeBusinessId"
      @refresh="loadPaymentHistory"
      @cancel="cancelPayment"
    />

    <p
      v-if="actionNotice"
      class="rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-700"
      role="status"
      data-testid="subscription-action-notice"
    >
      {{ actionNotice }}
    </p>
  </div>
</template>
