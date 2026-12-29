<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import AppIcon from '@/components/base/AppIcon.vue'
import BaseButton from '@/components/base/BaseButton.vue'
import BaseCard from '@/components/base/BaseCard.vue'
import BaseModal from '@/components/base/BaseModal.vue'
import BaseSheet from '@/components/base/BaseSheet.vue'
import NexaPosLogo from '@/components/base/NexaPosLogo.vue'
import { useSyncAccess } from '@/composables/useSyncAccess'
import { APP_VERSION } from '@/constants/appInfo'
import SettingsMenuItem from '@/components/settings/SettingsMenuItem.vue'
import SettingsSection from '@/components/settings/SettingsSection.vue'
import ReceiptSettingsPanel from '@/components/settings/ReceiptSettingsPanel.vue'
import CloudBackupPanel from '@/components/settings/CloudBackupPanel.vue'
import LocalDataExportPanel from '@/components/settings/LocalDataExportPanel.vue'
import { clearLocalCache } from '@/services/localCacheService'
import {
  captureLocalSafetyBackup,
  clearLocalSafetyBackup,
  restoreLocalSafetyBackup,
} from '@/services/localSafetyBackup'
import { saveOrShareJsonBackup } from '@/services/dataExportService'
import { apiRequest } from '@/services/cloud/apiClient'
import {
  RESTORE_CONFIRMATION_MESSAGE,
  createBackupPayload,
  validateBackupPayload,
} from '@/services/backupService'
import { RESTORE_MODE, getActiveRestoreSafetyEngine } from '@/services/restoreSafetyEngine'
import {
  isNativePrinterPlatform,
  listPairedPrinters,
  printTestReceipt,
} from '@/services/printer/bluetoothPrinterService'
import { SUPPORTED_PAPER_WIDTHS } from '@/services/printer/escposReceiptBuilder'
import { useBusinessStore } from '@/stores/businessStore'
import { useCartStore } from '@/stores/cartStore'
import { useCashStore } from '@/stores/cashStore'
import { useCloudSessionStore } from '@/stores/cloudSessionStore'
import { useCustomerStore } from '@/stores/customerStore'
import { useExpenseStore } from '@/stores/expenseStore'
import { usePrinterStore } from '@/stores/printerStore'
import { useReceiptStore } from '@/stores/receiptStore'
import { useProductStore } from '@/stores/productStore'
import { useShiftStore } from '@/stores/shiftStore'
import { useSubscriptionStore } from '@/stores/subscriptionStore'
import { useSyncStatusStore } from '@/stores/syncStatusStore'
import { useSyncPushStore } from '@/stores/syncPushStore'
import { useSyncPullStore } from '@/stores/syncPullStore'
import { useSyncContextGuardStore } from '@/stores/syncContextGuardStore'
import { useThemeStore } from '@/stores/themeStore'
import { useTransactionStore } from '@/stores/transactionStore'
import { isValidTaxRate, useTaxStore } from '@/stores/taxStore'

const businessStore = useBusinessStore()
const cartStore = useCartStore()
const cashStore = useCashStore()
const cloudStore = useCloudSessionStore()
const customerStore = useCustomerStore()
const expenseStore = useExpenseStore()
const printerStore = usePrinterStore()
const receiptStore = useReceiptStore()
const productStore = useProductStore()
const shiftStore = useShiftStore()
const subscriptionStore = useSubscriptionStore()
const syncStatusStore = useSyncStatusStore()
const syncPushStore = useSyncPushStore()
const syncPullStore = useSyncPullStore()
const syncContextGuardStore = useSyncContextGuardStore()
const themeStore = useThemeStore()
const transactionStore = useTransactionStore()
const taxStore = useTaxStore()
const { isSyncLocked, isSyncUnlocked } = useSyncAccess()
const route = useRoute()
const router = useRouter()

const taxDraftEnabled = ref(taxStore.enabled)
const taxDraftRate = ref(String(taxStore.rate))
const taxFeedback = ref('')
const taxRateValid = computed(() => !taxDraftEnabled.value || isValidTaxRate(taxDraftRate.value))
watch([taxDraftEnabled, taxDraftRate], () => {
  taxFeedback.value = ''
})
watch(() => [taxStore.enabled, taxStore.rate], ([newEnabled, newRate]) => {
  if (taxDraftEnabled.value !== newEnabled) {
    taxDraftEnabled.value = newEnabled
  }
  if (Number(taxDraftRate.value) !== Number(newRate)) {
    taxDraftRate.value = String(newRate)
  }
})
const taxPreview = computed(() => {
  if (!taxDraftEnabled.value || !taxRateValid.value) return 0
  return Math.round((100000 * Number(taxDraftRate.value)) / 100)
})

async function saveTaxSettings() {
  if (isCashier.value) {
    taxFeedback.value = 'Kasir tidak dapat mengubah pengaturan pajak.'
    return
  }

  const result = taxStore.setSettings({
    enabled: taxDraftEnabled.value,
    rate: taxDraftEnabled.value
      ? taxDraftRate.value
      : isValidTaxRate(taxDraftRate.value)
        ? taxDraftRate.value
        : taxStore.rate,
  })

  taxFeedback.value = result.success ? 'Pengaturan pajak berhasil disimpan.' : result.error

  if (result.success && cloudStore.isLinked && cloudStore.selectedBusiness?.id) {
    try {
      await apiRequest(`/api/mobile/businesses/${cloudStore.selectedBusiness.id}/tax-settings`, {
        method: 'PATCH',
        body: {
          tax_enabled: taxStore.enabled,
          tax_rate: taxStore.rate,
        },
      })
    } catch {
      // offline fallback: locally persisted
    }
  }
}

const VALID_SETTINGS_SECTIONS = new Set([
  'appearance',
  'tax',
  'printer',
  'receipt',
  'cloud',
  'catalog-master',
  'data',
])

const activeSection = ref(
  typeof route?.query?.section === 'string' && VALID_SETTINGS_SECTIONS.has(route.query.section)
    ? route.query.section
    : null,
)

watch(
  () => route?.query?.section,
  (section) => {
    if (typeof section === 'string' && VALID_SETTINGS_SECTIONS.has(section)) {
      activeSection.value = section
    }
  },
)

function toggleSection(section) {
  activeSection.value = activeSection.value === section ? null : section
}

const lockedFeature = ref(null)
const showPrinterSheet = ref(false)
const backupInputRef = ref(null)
const feedbackType = ref('success')
const feedbackMessage = ref('')

const printerDevices = ref([])
const printerBusy = ref(false)
const printerFeedbackType = ref('success')
const printerFeedbackMessage = ref('')

const isNativePrinter = computed(() => isNativePrinterPlatform())
const paperWidths = SUPPORTED_PAPER_WIDTHS
const printerStatusText = computed(() =>
  printerStore.hasSelectedPrinter
    ? printerStore.selectedPrinter.name || printerStore.selectedPrinter.address
    : 'Belum memilih printer',
)

// ── Subscription / entitlement presentation ─────────────────────────────────

const subscriptionStatus = computed(() => subscriptionStore.status)
const isPremium = computed(() => subscriptionStore.isPremium)
const showCloudDetails = computed(
  () => isPremium.value || subscriptionStatus.value === 'unverified',
)
const showSubscriptionSkeleton = computed(
  () => subscriptionStore.isLoading && !subscriptionStore.entitlement.plan,
)

// Cloud access and the last sync run are separate signals; neither is derived
// from the subscription, so Premium alone never claims an active sync.
const cloudAccessLabel = computed(() => {
  if (cloudStore.isAuthenticated !== true) return 'Belum ada akun'
  return subscriptionStore.hasCloudAccess ? 'Aktif' : 'Tidak aktif'
})

const lastSyncLabel = computed(() => {
  const checkedAt = syncStatusStore.lastCheckedAt
  if (!checkedAt) return 'Belum ada riwayat'
  const date = new Date(checkedAt)
  if (Number.isNaN(date.getTime())) return 'Belum ada riwayat'
  return date.toLocaleString('id-ID', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
})

const expiresAtLabel = computed(() => {
  if (!subscriptionStore.expiresAt) return ''
  const date = new Date(subscriptionStore.expiresAt)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' })
})

const subscriptionView = computed(() => {
  switch (subscriptionStatus.value) {
    case 'premium':
      return {
        badge: 'PREMIUM',
        subtitle: 'Kelola langganan dan sinkronisasi Anda.',
        cardClass:
          'border-emerald-300/90 bg-gradient-to-br from-emerald-50 via-white to-white dark:border-emerald-500/35 dark:from-emerald-950/55 dark:via-[#171C2B] dark:to-[#171C2B]',
        badgeClass: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300',
        crownClass: 'bg-emerald-100 text-emerald-600 dark:bg-emerald-500/20 dark:text-emerald-300',
      }
    case 'expired':
      return {
        badge: 'EXPIRED',
        subtitle: 'Langganan Premium berakhir. Perbarui untuk mengaktifkan sinkronisasi cloud.',
        cardClass:
          'border-red-200 bg-gradient-to-br from-red-50 via-white to-white dark:border-rose-500/35 dark:from-rose-950/50 dark:via-[#171C2B] dark:to-[#171C2B]',
        badgeClass: 'bg-red-100 text-red-700 dark:bg-rose-500/20 dark:text-rose-300',
        crownClass: 'bg-red-100 text-red-600 dark:bg-rose-500/20 dark:text-rose-300',
      }
    case 'pending':
      return {
        badge: 'MENUNGGU',
        subtitle: 'Pembayaran langganan belum selesai. Selesaikan untuk mengaktifkan Premium.',
        cardClass:
          'border-amber-300/90 bg-gradient-to-br from-amber-50 via-white to-white dark:border-amber-500/35 dark:from-amber-950/45 dark:via-[#171C2B] dark:to-[#171C2B]',
        badgeClass: 'bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300',
        crownClass: 'bg-amber-100 text-amber-600 dark:bg-amber-500/20 dark:text-amber-300',
      }
    case 'unverified':
      return {
        badge: 'BELUM TERVERIFIKASI',
        subtitle: 'Data terakhir yang diketahui. Status langganan belum dikonfirmasi ulang.',
        cardClass:
          'border-zinc-300 bg-gradient-to-br from-zinc-50 via-white to-white dark:border-slate-700/80 dark:from-slate-800/55 dark:via-[#171C2B] dark:to-[#171C2B]',
        badgeClass: 'bg-zinc-200 text-zinc-700 dark:bg-slate-700/70 dark:text-slate-200',
        crownClass: 'bg-zinc-100 text-zinc-500 dark:bg-slate-800 dark:text-slate-300',
      }
    case 'error':
      return {
        badge: 'TIDAK DIKETAHUI',
        subtitle: 'Status langganan belum dapat dipastikan. Periksa koneksi lalu coba lagi.',
        cardClass: 'border-zinc-200 bg-card dark:border-slate-700/80',
        badgeClass: 'bg-zinc-100 text-zinc-600 dark:bg-slate-800 dark:text-slate-300',
        crownClass: 'bg-zinc-100 text-zinc-500 dark:bg-slate-800 dark:text-slate-300',
      }
    default:
      return {
        badge: 'FREE',
        subtitle: 'Upgrade ke Premium untuk sinkronisasi data dan dashboard.',
        cardClass:
          'border-amber-300/90 bg-gradient-to-br from-amber-50 via-white to-white dark:border-amber-500/35 dark:from-amber-950/45 dark:via-[#171C2B] dark:to-[#171C2B]',
        badgeClass: 'bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300',
        crownClass: 'bg-amber-100 text-amber-600 dark:bg-amber-500/20 dark:text-amber-300',
      }
  }
})

const cloudAccountSubtitle = computed(() => {
  if (!cloudStore.isAuthenticated) return 'Belum terhubung'
  if (!cloudStore.isLinked) return 'Belum ada bisnis tertaut'
  return cloudStore.user?.email || cloudStore.selectedBusiness?.name || 'Terhubung'
})

// PREM-M03: Cloud link presentation (display only, never authorizes)
const cloudLinked = computed(() => cloudStore.isLinked)
const cloudAccount = computed(() => cloudStore.user?.email || '-')
const isCashier = computed(
  () => cloudStore.role === 'cashier' || cloudStore.isCashierContext === true,
)
const subscriptionEntryTitle = computed(() => (cloudLinked.value ? 'Langganan Saya' : 'Langganan'))

const cloudSubscriptionLabel = computed(() => {
  if (subscriptionStore.status === 'free') return 'Free'
  return subscriptionStore.planLabel || subscriptionStore.status
})

const cloudCheckedLabel = computed(() => {
  const checkedAt = cloudStore.contextCheckedAt
  if (!checkedAt) return 'Belum diperiksa ulang'
  const date = new Date(checkedAt)
  if (Number.isNaN(date.getTime())) return 'Belum diperiksa ulang'
  return date.toLocaleString('id-ID', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
})

const showDisconnectConfirm = ref(false)
const showClearCacheConfirm = ref(false)
const isClearingCache = ref(false)

const pendingLogoutCount = computed(() => {
  return syncPushStore?.pendingCount || syncStatusStore?.pendingCount || 0
})

function goToCloud() {
  lockedFeature.value = null
  router.push({ name: 'cloud' })
}

function goToSync() {
  showDisconnectConfirm.value = false
  router.push({ name: 'sync' })
}

async function confirmDisconnect({ preserveLocalData = false } = {}) {
  showDisconnectConfirm.value = false
  if (!preserveLocalData) {
    await clearLocalCache({
      adapter: cloudStore.adapter,
      scheduler: cloudStore.scheduler,
      resetBusiness: true,
    })
    await cloudStore.logout()
    setFeedback('success', 'Akun Cloud berhasil diputuskan dan data cache lokal telah dibersihkan.')
  } else {
    // Pertahankan data transaksi & antrean offline di perangkat agar tidak hilang!
    await cloudStore.logout()
    setFeedback('success', 'Akun berhasil logout. Data transaksi offline tetap aman tersimpan di HP.')
  }
}

const offlineBackupFootprint = ref(null)
const isRestoringOffline = ref(false)
const restoreOfflineFeedback = ref(null)

async function checkOfflineBackup() {
  if (!cloudLinked.value) {
    offlineBackupFootprint.value = null
    return
  }
  try {
    if (typeof cloudStore.detectOfflineBackup === 'function') {
      offlineBackupFootprint.value = await cloudStore.detectOfflineBackup()
    }
  } catch {
    offlineBackupFootprint.value = null
  }
}

async function handleRestoreOfflineDataToCloud() {
  if (isRestoringOffline.value) return
  isRestoringOffline.value = true
  restoreOfflineFeedback.value = null
  try {
    const res = await cloudStore.restoreOfflineDataIntoCloud()
    if (res.ok) {
      const pCount = res.addedProductsCount ?? res.merged?.products ?? 0
      const tCount = res.addedTransactionsCount ?? res.merged?.transactions ?? 0
      if (pCount === 0 && tCount === 0) {
        restoreOfflineFeedback.value = {
          type: 'success',
          message: 'Semua data offline sudah ada di akun Cloud ini.',
        }
      } else {
        restoreOfflineFeedback.value = {
          type: 'success',
          message: `Berhasil memulihkan ${pCount} menu/produk dan ${tCount} transaksi offline ke akun Cloud ini!`,
        }
        setFeedback('success', `Berhasil memulihkan ${pCount} menu/produk dan ${tCount} transaksi offline!`)
      }
      setTimeout(() => {
        offlineBackupFootprint.value = null
        restoreOfflineFeedback.value = null
      }, 4000)
      try {
        const { useSyncPushStore } = await import('@/stores/syncPushStore')
        void useSyncPushStore().pushNow().catch(() => null)
      } catch {
        // ignore
      }
    } else {
      restoreOfflineFeedback.value = {
        type: 'error',
        message: res.message || 'Gagal memulihkan data offline.',
      }
      setFeedback('error', res.message || 'Gagal memulihkan data offline.')
    }
  } catch (err) {
    const msg = 'Gagal memulihkan data: ' + (err?.message || err)
    restoreOfflineFeedback.value = { type: 'error', message: msg }
    setFeedback('error', msg)
  } finally {
    isRestoringOffline.value = false
  }
}

onMounted(() => {
  void checkOfflineBackup()
})

watch(() => cloudLinked.value, () => {
  void checkOfflineBackup()
})

async function handleClearCache() {
  isClearingCache.value = true
  const adapter = cloudStore.adapter
  let backup = null

  try {
    // Snapshot dulu: pembersihan ini menghapus data lokal, dan bila pemuatan
    // ulang dari Cloud gagal, data harus bisa dikembalikan.
    backup = await captureLocalSafetyBackup({ adapter })

    await clearLocalCache({
      adapter,
      scheduler: cloudStore.scheduler,
      resetBusiness: false,
    })
    showClearCacheConfirm.value = false
    setFeedback('success', 'Data cache lokal berhasil dibersihkan.')

    if (cloudStore.isLinked && cloudStore.isOperationalCloudAccess) {
      try {
        await syncContextGuardStore.check()
        const pullRes = await syncPullStore.pullNow({ initialCloudRead: true })
        if (pullRes.ok) {
          clearLocalSafetyBackup()
          setFeedback(
            'success',
            'Data cache dibersihkan dan data Cloud berhasil dimuat ulang!',
          )
        } else {
          const restore = await restoreLocalSafetyBackup(backup, { adapter })
          setFeedback(
            'error',
            `${pullRes.message || 'Gagal memuat ulang data Cloud.'} ${
              restore.restored ? 'Data lokal Anda dikembalikan.' : ''
            }`.trim(),
          )
        }
      } catch (pullErr) {
        const restore = await restoreLocalSafetyBackup(backup, { adapter })
        setFeedback(
          'error',
          `Gagal memuat ulang data Cloud: ${pullErr?.message || pullErr}. ${
            restore.restored ? 'Data lokal Anda dikembalikan.' : ''
          }`.trim(),
        )
      }
    }
  } catch (err) {
    const restore = await restoreLocalSafetyBackup(backup, { adapter })
    setFeedback(
      'error',
      `Gagal menghapus data cache: ${err?.message || err}. ${
        restore.restored ? 'Data lokal Anda dikembalikan.' : ''
      }`.trim(),
    )
  } finally {
    isClearingCache.value = false
  }
}

function handleCloudLocked() {
  lockedFeature.value = { title: 'Backup Cloud' }
}

const lockedFeatureMessage = computed(() => {
  const label = lockedFeature.value?.title ?? 'Fitur ini'
  if (!cloudStore.isAuthenticated) {
    return `${label} terkunci karena Anda belum login Akun Cloud dan masih menggunakan paket Free (memerlukan Premium).`
  }
  return `${label} memerlukan langganan Premium untuk menyinkronkan data antar perangkat.`
})

function goToSubscription() {
  if (isCashier.value) return
  lockedFeature.value = null
  router.push({ name: cloudLinked.value ? 'my-subscription' : 'subscription' })
}

function handleBack() {
  router.back()
}

function handleSyncSelect() {
  if (isSyncLocked.value) {
    lockedFeature.value = { title: 'Sinkronisasi' }
    return
  }
  router.push({ name: 'sync' })
}

function getStoreContext() {
  return {
    businessStore,
    taxStore,
    receiptStore,
    productStore,
    customerStore,
    expenseStore,
    transactionStore,
    cashStore,
    cartStore,
    shiftStore,
  }
}

function setFeedback(type, message) {
  feedbackType.value = type
  feedbackMessage.value = message
}

function setPrinterFeedback(type, message) {
  printerFeedbackType.value = type
  printerFeedbackMessage.value = message
}

function buildBusinessSnapshot() {
  return {
    name: businessStore.name || '-',
    outlet: businessStore.outlet || '-',
    phone: businessStore.phone || '',
  }
}

// Permission/Bluetooth errors are requested here (not at startup).
async function handleSelectPrinterClick() {
  printerBusy.value = true
  setPrinterFeedback('success', '')

  try {
    const result = await listPairedPrinters()

    if (!result.success) {
      printerDevices.value = []
      setPrinterFeedback('error', result.message)
      return
    }

    if (!result.native) {
      printerDevices.value = []
      setPrinterFeedback('error', 'Pilih printer hanya tersedia di perangkat Android.')
      return
    }

    printerDevices.value = result.devices
    showPrinterSheet.value = true

    if (!result.devices.length) {
      setPrinterFeedback('error', 'Tidak ada printer Bluetooth yang sudah dipairing.')
    }
  } finally {
    printerBusy.value = false
  }
}

function handlePrinterSelected(device) {
  printerStore.selectPrinter(device)
  showPrinterSheet.value = false
  setPrinterFeedback('success', `Printer ${device.name || device.address} dipilih.`)
}

function handlePaperWidthChange(width) {
  printerStore.setPaperWidth(width)
}

function handleForgetPrinter() {
  printerStore.clearPrinter()
  setPrinterFeedback('success', 'Printer dilupakan.')
}

async function handleTestPrint() {
  if (!printerStore.hasSelectedPrinter) {
    setPrinterFeedback('error', 'Printer Bluetooth belum dipilih.')
    return
  }

  printerBusy.value = true

  try {
    const result = await printTestReceipt({
      printer: printerStore.selectedPrinter,
      paperWidth: printerStore.paperWidth,
      business: buildBusinessSnapshot(),
      receiptSettings: receiptStore.$state,
    })

    if (!result.success) {
      setPrinterFeedback('error', result.message)
      return
    }

    setPrinterFeedback('success', 'Perintah tes print dikirim ke printer.')
  } finally {
    printerBusy.value = false
  }
}

async function handleBackup() {
  try {
    const payload = createBackupPayload(getStoreContext())
    await saveOrShareJsonBackup(payload)
    setFeedback('success', 'Backup berhasil dibuat.')
  } catch (err) {
    setFeedback('error', `Gagal membuat file backup: ${err?.message || err}`)
  }
}

function handleRestoreClick() {
  if (shiftStore.isOpen) {
    setFeedback(
      'error',
      'Restore backup tidak dapat dilakukan saat shift aktif. Tutup shift terlebih dahulu.',
    )
    return
  }

  backupInputRef.value?.click()
}

async function handleRestoreFileChange(event) {
  const input = event.target
  const [file] = input.files ?? []

  if (!file) {
    input.value = ''
    return
  }

  try {
    const text = await file.text()
    let payload

    try {
      payload = JSON.parse(text)
    } catch {
      setFeedback('error', 'File backup tidak valid.')
      return
    }

    const validation = validateBackupPayload(payload)

    if (!validation.valid) {
      setFeedback('error', validation.error)
      return
    }

    if (!window.confirm(RESTORE_CONFIRMATION_MESSAGE)) {
      return
    }

    const restoreSafetyEngine = getActiveRestoreSafetyEngine()
    if (!restoreSafetyEngine) {
      setFeedback('error', 'Restore aman belum siap. Tutup dan buka kembali aplikasi.')
      return
    }

    const result = await restoreSafetyEngine.restore({
      payload,
      mode: RESTORE_MODE.SAME_DEVICE,
      confirmed: true,
    })

    if (!result.success) {
      setFeedback('error', result.error || 'Restore backup dibatalkan oleh safety engine.')
      return
    }

    setFeedback('success', 'Backup berhasil dipulihkan.')
  } finally {
    input.value = ''
  }
}
</script>

<template>
  <div class="mx-auto max-w-2xl space-y-4">
    <input
      ref="backupInputRef"
      class="hidden"
      type="file"
      accept=".json,application/json"
      @change="handleRestoreFileChange"
    />

    <div class="flex items-center gap-3">
      <button
        type="button"
        data-testid="settings-back-btn"
        class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-zinc-200 bg-card text-ink-primary transition active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
        aria-label="Kembali"
        @click="handleBack"
      >
        <AppIcon name="chevron-left" />
      </button>
      <div class="min-w-0">
        <h2 class="truncate text-2xl font-semibold text-ink-primary">Pengaturan</h2>
      </div>
    </div>

    <BaseCard v-if="businessStore.name" data-testid="active-business-card">
      <div class="flex items-center gap-3">
        <span
          class="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"
        >
          <AppIcon name="store" />
        </span>
        <div class="min-w-0 flex-1">
          <h3 class="truncate text-sm font-semibold text-ink-primary" data-testid="business-name">
            {{ businessStore.name }}
          </h3>
          <p class="mt-1 flex min-w-0 gap-1 text-xs text-ink-secondary">
            <span class="truncate" data-testid="business-outlet">{{
              businessStore.outlet || '-'
            }}</span>
            <span aria-hidden="true">&middot;</span>
            <span class="truncate" data-testid="business-type">{{
              businessStore.normalizedType || '-'
            }}</span>
          </p>
        </div>
      </div>
    </BaseCard>

    <template v-if="!isCashier">
      <div
        v-if="showSubscriptionSkeleton"
        class="animate-pulse rounded-3xl border border-zinc-200 bg-card p-4 dark:border-slate-700/60"
        data-testid="subscription-skeleton"
      >
        <div class="flex items-center gap-3">
          <div class="h-11 w-11 rounded-2xl bg-zinc-100 dark:bg-slate-800" />
          <div class="flex-1 space-y-2">
            <div class="h-3 w-20 rounded bg-zinc-100 dark:bg-slate-800" />
            <div class="h-3 w-52 rounded bg-zinc-100 dark:bg-slate-800" />
          </div>
        </div>
      </div>

      <button
        v-else
        type="button"
        data-testid="subscription-card"
        class="w-full rounded-3xl border p-4 text-left shadow-soft transition active:scale-[0.99] focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
        :class="subscriptionView.cardClass"
        aria-label="Kelola langganan"
        @click="goToSubscription"
      >
        <div class="flex items-center gap-3">
          <span
            class="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl"
            :class="subscriptionView.crownClass"
          >
            <AppIcon name="crown" />
          </span>

          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-sm font-semibold text-ink-primary">{{ subscriptionEntryTitle }}</span>
              <span
                class="rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide"
                :class="subscriptionView.badgeClass"
                data-testid="subscription-badge"
              >
                {{ subscriptionView.badge }}
              </span>
            </div>

            <p
              class="mt-1 text-xs leading-relaxed text-ink-secondary"
              data-testid="subscription-subtitle"
            >
              {{ subscriptionView.subtitle }}
            </p>
          </div>

          <AppIcon name="chevron-right" class="text-ink-secondary" />
        </div>
      </button>
    </template>

    <BaseCard
      class="divide-y divide-zinc-100 overflow-hidden !p-0 dark:divide-slate-700/45"
      data-testid="settings-menu"
    >
      <SettingsSection
        section-id="appearance"
        title="Tampilan"
        :summary="themeStore.isDark ? 'Tema gelap' : 'Tema terang'"
        :icon="themeStore.isDark ? 'moon' : 'sun'"
        :open="activeSection === 'appearance'"
        @toggle="toggleSection('appearance')"
      >
        <!-- Theme Appearance (Light / Dark + Adaptive Logo) -->
        <div class="space-y-4" data-testid="theme-settings-card">
          <div class="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              data-testid="theme-option-light"
              :aria-pressed="!themeStore.isDark"
              class="flex items-center gap-3 rounded-2xl border p-3 text-left transition active:scale-[0.99] cursor-pointer"
              :class="
                !themeStore.isDark
                  ? 'border-primary bg-primary/8 ring-2 ring-primary/20'
                  : 'border-zinc-200 bg-surface hover:border-primary/40'
              "
              @click="themeStore.setTheme('light')"
            >
              <span
                class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
                :class="
                  !themeStore.isDark ? 'bg-primary text-white' : 'bg-zinc-100 text-ink-secondary'
                "
              >
                <AppIcon name="sun" class="h-4 w-4" />
              </span>
              <span class="min-w-0">
                <span class="block text-sm font-semibold text-ink-primary">Terang</span>
              </span>
            </button>

            <button
              type="button"
              data-testid="theme-option-dark"
              :aria-pressed="themeStore.isDark"
              class="flex items-center gap-3 rounded-2xl border p-3 text-left transition active:scale-[0.99] cursor-pointer"
              :class="
                themeStore.isDark
                  ? 'border-indigo-400 bg-indigo-500/15 ring-2 ring-indigo-400/25'
                  : 'border-zinc-200 bg-surface hover:border-primary/40'
              "
              @click="themeStore.setTheme('dark')"
            >
              <span
                class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl"
                :class="
                  themeStore.isDark ? 'bg-indigo-500 text-white' : 'bg-zinc-100 text-ink-secondary'
                "
              >
                <AppIcon name="moon" class="h-4 w-4" />
              </span>
              <span class="min-w-0">
                <span class="block text-sm font-semibold text-ink-primary">Gelap</span>
              </span>
            </button>
          </div>
        </div>
      </SettingsSection>
      <SettingsSection
        section-id="tax"
        title="Pajak"
        :summary="taxStore.enabled ? `${taxStore.rate}% per transaksi` : 'Tidak aktif'"
        icon="expenses"
        :open="activeSection === 'tax'"
        @toggle="toggleSection('tax')"
      >
        <div class="space-y-5" data-testid="tax-settings-card">
          <p class="text-xs leading-relaxed text-ink-secondary">
            Berlaku untuk transaksi baru. Transaksi sebelumnya tidak berubah.
          </p>

          <form class="space-y-5" @submit.prevent="saveTaxSettings">
            <label
              class="flex cursor-pointer items-center justify-between gap-4 rounded-2xl bg-surface px-4 py-4"
            >
              <span>
                <span class="block text-sm font-semibold text-ink-primary">Aktifkan pajak</span>
                <span class="mt-1 block text-xs leading-relaxed text-ink-secondary"
                  >Nonaktifkan untuk transaksi tanpa pajak.</span
                >
              </span>
              <input
                v-model="taxDraftEnabled"
                data-testid="tax-enabled-switch"
                type="checkbox"
                role="switch"
                :aria-checked="taxDraftEnabled"
                :disabled="isCashier"
                class="size-5 shrink-0 accent-primary disabled:opacity-50"
              />
            </label>

            <div class="space-y-2">
              <label for="tax-rate-input" class="block text-sm font-medium text-ink-primary"
                >Persentase pajak</label
              >
              <div class="relative">
                <input
                  id="tax-rate-input"
                  v-model="taxDraftRate"
                  data-testid="tax-rate-input"
                  type="number"
                  min="0"
                  max="100"
                  step="0.01"
                  inputmode="decimal"
                  :disabled="!taxDraftEnabled || isCashier"
                  :aria-invalid="taxDraftEnabled && !taxRateValid"
                  aria-describedby="tax-rate-help"
                  class="h-12 w-full rounded-2xl border border-zinc-200 bg-card px-4 pr-10 text-sm text-ink-primary outline-none transition focus:border-primary focus:ring-4 focus:ring-primary/10 disabled:bg-zinc-100 disabled:text-zinc-500 dark:border-slate-700/70 dark:bg-[#121726] dark:disabled:bg-slate-800/60 dark:disabled:text-slate-500"
                />
                <span
                  class="pointer-events-none absolute right-4 top-3.5 text-sm font-medium text-ink-secondary"
                  >%</span
                >
              </div>
              <p id="tax-rate-help" class="text-xs text-ink-secondary">
                Isi angka 0–100 dengan maksimal 2 angka desimal.
              </p>
              <p
                v-if="taxDraftEnabled && !taxRateValid"
                class="text-xs font-medium text-danger"
                data-testid="tax-validation-error"
              >
                Persentase pajak tidak valid.
              </p>
            </div>

            <div
              class="rounded-2xl border border-primary/10 bg-primary/5 p-4 dark:border-indigo-400/20 dark:bg-indigo-500/10"
            >
              <p
                class="text-xs font-semibold uppercase tracking-widest text-primary dark:text-indigo-300"
              >
                Simulasi transaksi
              </p>
              <div class="mt-3 flex items-center justify-between text-sm">
                <span class="text-ink-secondary">Subtotal</span>
                <span class="font-medium text-ink-primary">Rp 100.000</span>
              </div>
              <div
                v-if="taxDraftEnabled"
                class="mt-2 flex items-center justify-between gap-3 text-sm"
              >
                <span class="text-ink-secondary">Pajak ({{ taxDraftRate || '0' }}%)</span>
                <span class="font-medium text-ink-primary">{{
                  taxRateValid ? `Rp ${taxPreview.toLocaleString('id-ID')}` : '—'
                }}</span>
              </div>
              <div
                class="mt-3 flex items-center justify-between border-t border-primary/10 pt-3 text-sm font-semibold dark:border-indigo-400/20"
              >
                <span>Total</span>
                <span data-testid="tax-preview-total">{{
                  taxRateValid ? `Rp ${(100000 + taxPreview).toLocaleString('id-ID')}` : '—'
                }}</span>
              </div>
            </div>

            <div class="flex flex-wrap items-center gap-3">
              <BaseButton type="submit" data-testid="save-tax-settings" :disabled="!taxRateValid || isCashier">
                Simpan
              </BaseButton>
              <span
                v-if="taxFeedback"
                class="text-xs text-ink-secondary"
                role="status"
                data-testid="tax-feedback"
              >
                {{ taxFeedback }}
              </span>
            </div>
            <p v-if="isCashier" class="text-xs text-amber-600 dark:text-amber-400">
              Pengaturan pajak hanya dapat diubah oleh pemilik bisnis.
            </p>
          </form>
        </div>
      </SettingsSection>
      <SettingsSection
        section-id="receipt"
        title="Pengaturan Struk"
        summary="Alamat, logo, dan footer"
        icon="transactions"
        :open="activeSection === 'receipt'"
        @toggle="toggleSection('receipt')"
      >
        <ReceiptSettingsPanel />
      </SettingsSection>
      <SettingsSection
        section-id="printer"
        title="Printer Bluetooth"
        :summary="printerStatusText"
        icon="transactions"
        :open="activeSection === 'printer'"
        @toggle="toggleSection('printer')"
      >
        <div class="space-y-4" data-testid="printer-settings-card">
          <!-- Printer Status Card -->
          <div class="flex items-center justify-between gap-3 rounded-2xl border border-zinc-200/80 bg-surface px-3.5 py-3 dark:border-slate-700/60 dark:bg-[#121726]">
            <div class="flex min-w-0 items-center gap-3">
              <span
                class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                :class="
                  printerStore.hasSelectedPrinter
                    ? 'bg-emerald-500/15 text-emerald-600 dark:bg-emerald-500/20 dark:text-emerald-400'
                    : 'bg-zinc-200/70 text-zinc-500 dark:bg-slate-800 dark:text-slate-400'
                "
                aria-hidden="true"
              >
                <svg class="h-5 w-5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M6.72 13.829c-.24.03-.48.062-.72.096m.72-.096a42.415 42.415 0 0110.56 0m-10.56 0L6.34 18m10.94-4.171c.24.03.48.062.72.096m-.72-.096L17.66 18m0 0l.229 2.523a1.125 1.125 0 01-1.12 1.227H7.231c-.662 0-1.18-.568-1.12-1.227L6.34 18m11.318 0h1.091A2.25 2.25 0 0021 15.75V9.456c0-1.081-.768-2.015-1.837-2.175a48.055 48.055 0 00-1.913-.247M6.34 18H5.25A2.25 2.25 0 013 15.75V9.456c0-1.081.768-2.015 1.837-2.175a48.041 48.041 0 011.913-.247m10.5 0a48.536 48.536 0 00-10.5 0m10.5 0V3.375c0-.621-.504-1.125-1.125-1.125h-8.25c-.621 0-1.125.504-1.125 1.125v3.659M18 10.5h.008v.008H18V10.5zm-3 0h.008v.008H15V10.5z" />
                </svg>
              </span>
              <div class="min-w-0">
                <p class="text-[11px] font-medium text-ink-secondary">Status Printer</p>
                <p class="truncate text-sm font-semibold text-ink-primary dark:text-white" data-testid="printer-status">
                  {{ printerStatusText }}
                </p>
                <p
                  v-if="printerStore.hasSelectedPrinter"
                  class="truncate font-mono text-[11px] text-ink-secondary"
                  data-testid="printer-address"
                >
                  {{ printerStore.selectedPrinter.address }}
                </p>
              </div>
            </div>
            <span
              class="inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold"
              :class="
                printerStore.hasSelectedPrinter
                  ? 'bg-emerald-500/12 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                  : 'bg-zinc-200/70 text-zinc-600 dark:bg-slate-800 dark:text-slate-400'
              "
            >
              <span
                class="h-1.5 w-1.5 rounded-full"
                :class="printerStore.hasSelectedPrinter ? 'bg-emerald-500' : 'bg-zinc-400'"
              />
              {{ printerStore.hasSelectedPrinter ? 'Siap' : 'Kosong' }}
            </span>
          </div>

          <!-- Paper Width Selector -->
          <div class="space-y-2">
            <p class="text-xs font-semibold text-ink-secondary">Ukuran Kertas</p>
            <div class="grid grid-cols-2 gap-2.5">
              <button
                v-for="width in paperWidths"
                :key="width"
                type="button"
                :data-testid="`paper-width-${width}`"
                class="flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-left transition active:scale-[0.98] cursor-pointer"
                :class="
                  printerStore.paperWidth === width
                    ? 'border-primary bg-primary/8 text-primary ring-2 ring-primary/15 dark:border-indigo-400/60 dark:bg-indigo-500/15 dark:text-indigo-200'
                    : 'border-zinc-200/80 bg-card text-ink-secondary hover:border-zinc-300 dark:border-slate-700/70 dark:bg-[#121726]'
                "
                @click="handlePaperWidthChange(width)"
              >
                <div>
                  <p class="text-sm font-bold leading-tight">{{ width }} mm</p>
                  <p class="mt-0.5 text-[11px] opacity-75">
                    {{ width === '58' ? 'Struk standar' : 'Struk lebar' }}
                  </p>
                </div>
                <span
                  class="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition"
                  :class="
                    printerStore.paperWidth === width
                      ? 'border-primary bg-primary text-white'
                      : 'border-zinc-300 dark:border-slate-600'
                  "
                  aria-hidden="true"
                >
                  <svg v-if="printerStore.paperWidth === width" class="h-3 w-3" fill="none" stroke="currentColor" stroke-width="3" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" d="M4.5 12.75l6 6 9-13.5" />
                  </svg>
                </span>
              </button>
            </div>
          </div>

          <!-- Feedback Alert -->
          <p
            v-if="printerFeedbackMessage"
            class="rounded-xl px-3.5 py-2.5 text-xs font-medium"
            :class="
              printerFeedbackType === 'error'
                ? 'bg-danger/10 text-danger'
                : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
            "
            data-testid="printer-feedback"
          >
            {{ printerFeedbackMessage }}
          </p>

          <!-- Action Buttons -->
          <div class="grid grid-cols-3 gap-2">
            <BaseButton
              variant="primary"
              size="sm"
              class="w-full"
              :disabled="printerBusy"
              data-testid="btn-select-printer"
              @click="handleSelectPrinterClick"
            >
              <svg class="h-4 w-4 shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
              </svg>
              <span>Pilih</span>
            </BaseButton>
            <BaseButton
              variant="secondary"
              size="sm"
              class="w-full"
              :disabled="printerBusy || !printerStore.hasSelectedPrinter || !isNativePrinter"
              data-testid="btn-test-print"
              @click="handleTestPrint"
            >
              <svg class="h-4 w-4 shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" d="M6.72 13.829c-.24.03-.48.062-.72.096m.72-.096a42.415 42.415 0 0110.56 0m-10.56 0L6.34 18m10.94-4.171c.24.03.48.062.72.096m-.72-.096L17.66 18m0 0l.229 2.523a1.125 1.125 0 01-1.12 1.227H7.231c-.662 0-1.18-.568-1.12-1.227L6.34 18m11.318 0h1.091A2.25 2.25 0 0021 15.75V9.456c0-1.081-.768-2.015-1.837-2.175a48.055 48.055 0 00-1.913-.247M6.34 18H5.25A2.25 2.25 0 013 15.75V9.456c0-1.081.768-2.015 1.837-2.175a48.041 48.041 0 011.913-.247m10.5 0a48.536 48.536 0 00-10.5 0m10.5 0V3.375c0-.621-.504-1.125-1.125-1.125h-8.25c-.621 0-1.125.504-1.125 1.125v3.659" />
              </svg>
              <span>Tes</span>
            </BaseButton>
            <BaseButton
              variant="secondary"
              size="sm"
              class="w-full"
              :class="printerStore.hasSelectedPrinter ? 'text-danger hover:bg-danger/10 hover:border-danger/30' : ''"
              :disabled="!printerStore.hasSelectedPrinter"
              data-testid="btn-forget-printer"
              @click="handleForgetPrinter"
            >
              <svg class="h-4 w-4 shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0" />
              </svg>
              <span>Lupakan</span>
            </BaseButton>
          </div>

          <div
            v-if="!isNativePrinter"
            class="flex items-center gap-2 rounded-xl border border-zinc-200/70 bg-zinc-50 px-3 py-2 text-xs text-ink-secondary dark:border-slate-700/60 dark:bg-slate-800/40"
          >
            <svg class="h-4 w-4 shrink-0 text-zinc-400" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true">
              <path stroke-linecap="round" stroke-linejoin="round" d="M11.25 11.25l.041-.02a.75.75 0 011.063.852l-.708 2.836a.75.75 0 001.063.853l.041-.021M21 12a9 9 0 11-18 0 9 9 0 0118 0zm-9-3.75h.008v.008H12V8.25z" />
            </svg>
            <span>Tes print Bluetooth hanya tersedia di perangkat Android.</span>
          </div>
        </div>
      </SettingsSection>
      <SettingsSection
        section-id="cloud"
        title="Akun Cloud"
        :summary="cloudAccountSubtitle"
        icon="cloud"
        :icon-box-class="cloudLinked ? 'bg-primary/10 text-primary dark:bg-indigo-500/15 dark:text-indigo-400' : 'bg-surface text-ink-secondary'"
        :badge-label="cloudLinked ? 'Terhubung' : 'Belum terhubung'"
        :badge-class="
          cloudLinked
            ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
            : 'bg-zinc-100 text-zinc-600 dark:bg-slate-800 dark:text-slate-300'
        "
        badge-testid="cloud-account-status"
        :open="activeSection === 'cloud'"
        @toggle="toggleSection('cloud')"
      >
        <template #icon>
          <svg
            v-if="cloudLinked"
            class="h-5 w-5"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" />
            <path d="m9 14 2 2 4-4" />
          </svg>
          <AppIcon v-else name="cloud" />
        </template>
        <template #summary>
          <template v-if="cloudLinked">
            <span data-testid="cloud-account-email">{{ cloudAccount }}</span>
            <span class="mx-1">·</span>
            <span data-testid="cloud-account-business">{{ cloudStore.selectedBusiness?.name ?? '-' }}</span>
          </template>
          <template v-else>{{ cloudAccountSubtitle }}</template>
        </template>

        <!-- Cloud account (PREM-M03) -->
        <div class="space-y-4" data-testid="cloud-account-card">
          <template v-if="cloudLinked">
            <!-- 3-Column Metadata Summary -->
            <div class="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <p class="text-xs font-medium text-ink-secondary">Paket</p>
                <p
                  class="mt-1 text-sm font-bold"
                  :class="
                    cloudStore.cloudAccess
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-amber-600 dark:text-amber-400'
                  "
                  data-testid="cloud-access-status"
                >
                  <span v-if="!isCashier && isPremium" data-testid="subscription-plan">{{ subscriptionStore.planLabel }}</span>
                  <span v-else data-testid="cloud-account-subscription">{{ cloudSubscriptionLabel }}</span>
                  <span class="ml-1">{{ cloudAccessLabel }}</span>
                </p>
                <p
                  v-if="!isCashier && subscriptionStatus === 'unverified' && subscriptionStore.entitlement.plan"
                  class="mt-0.5 text-[11px] text-ink-secondary"
                  data-testid="subscription-last-known-plan"
                >
                  Paket terakhir: {{ subscriptionStore.planLabel }}
                </p>
              </div>
              <div>
                <p class="text-xs font-medium text-ink-secondary">Berlaku Hingga</p>
                <p
                  v-if="!isCashier && isPremium && expiresAtLabel"
                  class="mt-1 text-sm font-bold text-ink-primary dark:text-white"
                  data-testid="subscription-expiry"
                >
                  {{ expiresAtLabel }}
                </p>
                <p v-else class="mt-1 text-sm font-bold text-ink-primary dark:text-white">
                  {{ expiresAtLabel || '-' }}
                </p>
              </div>
              <div>
                <p class="text-xs font-medium text-ink-secondary">Diperiksa</p>
                <p
                  class="mt-1 text-sm font-bold text-ink-primary dark:text-white"
                  data-testid="last-sync-status"
                >
                  <span class="sr-only">Status diperiksa: </span>{{ lastSyncLabel || cloudCheckedLabel }}
                </p>
              </div>
            </div>

            <!-- Offline Recovery in Akun Cloud -->
            <div
              v-if="offlineBackupFootprint && (offlineBackupFootprint.products > 0 || offlineBackupFootprint.transactions > 0)"
              class="rounded-2xl border border-amber-200/80 bg-amber-50/90 p-4 space-y-3 dark:border-amber-900/60 dark:bg-amber-950/35"
              data-testid="settings-offline-recovery-banner"
            >
              <div class="space-y-1">
                <p class="flex items-center gap-2 text-sm font-bold text-amber-950 dark:text-amber-200">
                  <svg
                    class="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  >
                    <path d="M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242" />
                    <path d="M12 12v9" />
                    <path d="m16 16-4-4-4 4" />
                  </svg>
                  <span>
                    <template v-if="offlineBackupFootprint.products > 0 && offlineBackupFootprint.transactions > 0">
                      {{ offlineBackupFootprint.products }} produk &amp; {{ offlineBackupFootprint.transactions }} transaksi offline ditemukan
                    </template>
                    <template v-else-if="offlineBackupFootprint.products > 0">
                      {{ offlineBackupFootprint.products }} produk offline ditemukan
                    </template>
                    <template v-else>
                      {{ offlineBackupFootprint.transactions }} transaksi offline ditemukan
                    </template>
                  </span>
                </p>
                <p class="text-xs text-amber-900/80 dark:text-amber-300/90">
                  Simpan data perangkat ke akun Cloud ini.
                </p>
              </div>
              <div
                v-if="restoreOfflineFeedback"
                class="text-xs font-semibold"
                :class="restoreOfflineFeedback.type === 'success' ? 'text-emerald-700 dark:text-emerald-300' : 'text-danger'"
              >
                {{ restoreOfflineFeedback.message }}
              </div>
              <button
                v-else
                type="button"
                :disabled="isRestoringOffline"
                class="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-white shadow-xs transition hover:bg-primary-light active:scale-[0.99] disabled:opacity-50 cursor-pointer"
                @click="handleRestoreOfflineDataToCloud"
              >
                <AppIcon name="download" class="h-4 w-4 shrink-0" />
                <span>{{ isRestoringOffline ? 'Memulihkan...' : 'Pulihkan Data' }}</span>
              </button>
            </div>

            <!-- Action Navigation Rows -->
            <div class="divide-y divide-zinc-200/70 border-y border-zinc-200/80 dark:divide-slate-800 dark:border-slate-800">
              <div class="py-1">
                <SettingsMenuItem
                  icon="sync"
                  title="Sinkronisasi"
                  :subtitle="
                    isSyncUnlocked
                      ? 'Sinkronkan data ke cloud'
                      : !cloudStore.isAuthenticated
                        ? 'Memerlukan Login & Premium'
                        : 'Memerlukan Premium'
                  "
                  testid="settings-menu-sync"
                  :locked="isSyncLocked"
                  @select="handleSyncSelect"
                />
              </div>
              <button
                type="button"
                data-testid="settings-cloud-account-entry"
                class="flex w-full items-center justify-between gap-3 py-3.5 px-1 text-left transition hover:bg-surface/60 cursor-pointer"
                @click="goToCloud"
              >
                <span class="flex items-center gap-3 min-w-0">
                  <span class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-ink-secondary">
                    <svg
                      class="h-4.5 w-4.5"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                    >
                      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
                      <circle cx="9" cy="7" r="4" />
                      <circle cx="19" cy="11" r="2" />
                      <path d="M19 8v1" />
                      <path d="M19 13v1" />
                      <path d="m21.6 9.5-.87.5" />
                      <path d="m17.27 12-.87.5" />
                      <path d="m21.6 12.5-.87-.5" />
                      <path d="m17.27 10-.87-.5" />
                    </svg>
                  </span>
                  <span class="truncate text-sm font-semibold text-ink-primary dark:text-white">
                    Kelola Akun &amp; Ganti Email
                  </span>
                </span>
                <AppIcon name="chevron-right" class="h-4 w-4 shrink-0 text-ink-secondary" />
              </button>
            </div>

            <!-- Subtle Destructive Disconnect Link -->
            <div v-if="cloudStore.isAuthenticated" class="flex justify-end pt-1">
              <button
                type="button"
                data-testid="cloud-disconnect"
                class="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-semibold text-rose-600 transition hover:bg-rose-50 hover:text-rose-700 cursor-pointer dark:text-rose-400 dark:hover:bg-rose-950/40"
                @click="showDisconnectConfirm = true"
              >
                <svg
                  class="h-3.5 w-3.5 shrink-0"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <path d="m18.84 12.25 1.72-1.71h-.02a5.004 5.004 0 0 0-.12-7.07 5.006 5.006 0 0 0-6.95 0l-1.72 1.71" />
                  <path d="m5.17 11.75-1.71 1.71a5.004 5.004 0 0 0 .12 7.07 5.006 5.006 0 0 0 6.95 0l1.71-1.71" />
                  <line x1="2" y1="2" x2="22" y2="22" />
                </svg>
                <span>Putuskan Akun Cloud</span>
              </button>
            </div>
          </template>

          <template v-else>
            <p class="text-xs leading-relaxed text-ink-secondary">
              Hubungkan POS ini dengan akun Cloud dan Dashboard. POS tetap dapat digunakan tanpa
              Cloud.
            </p>

            <div class="flex flex-wrap items-center gap-2">
              <BaseButton
                size="sm"
                data-testid="cloud-login-entry"
                @click="goToCloud"
              >
                {{ cloudStore.isAuthenticated ? 'Pilih Bisnis / Kelola Akun' : 'Masuk' }}
              </BaseButton>
              <button
                v-if="cloudStore.isAuthenticated"
                type="button"
                data-testid="cloud-disconnect"
                class="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 px-3 py-1.5 text-xs font-semibold text-rose-600 transition hover:bg-rose-50 cursor-pointer dark:border-rose-900/60 dark:text-rose-400"
                @click="showDisconnectConfirm = true"
              >
                Putuskan Akun Cloud
              </button>
            </div>

            <div class="border-t border-zinc-200/80 pt-2 dark:border-slate-800">
              <SettingsMenuItem
                icon="sync"
                title="Sinkronisasi"
                :subtitle="
                  isSyncUnlocked
                    ? 'Sinkronkan data ke cloud'
                    : !cloudStore.isAuthenticated
                      ? 'Memerlukan Login & Premium'
                      : 'Memerlukan Premium'
                "
                testid="settings-menu-sync"
                :locked="isSyncLocked"
                @select="handleSyncSelect"
              />
            </div>
          </template>
        </div>
      </SettingsSection>
      <SettingsSection
        section-id="catalog-master"
        title="Master Data & Katalog"
        summary="Kategori produk, satuan & metode pembayaran"
        icon="categories"
        :open="activeSection === 'catalog-master'"
        @toggle="toggleSection('catalog-master')"
      >
        <div class="space-y-2" data-testid="catalog-master-card">
          <SettingsMenuItem
            icon="categories"
            title="Kategori Produk"
            subtitle="Kelola pengelompokan menu & kategori produk"
            testid="settings-menu-categories"
            @select="router.push({ name: 'categories' })"
          />
          <SettingsMenuItem
            icon="package"
            title="Satuan Produk (Units)"
            subtitle="Kelola satuan takaran seperti ml, gr, pcs, pack, cup"
            testid="settings-menu-units"
            @select="router.push({ name: 'units' })"
          />
          <SettingsMenuItem
            icon="card"
            title="Metode Pembayaran"
            subtitle="Kelola metode bayar aktif di kasir (Tunai, QRIS, EDC, Transfer)"
            testid="settings-menu-payment-methods"
            @select="router.push({ name: 'payment-methods' })"
          />
        </div>
      </SettingsSection>
      <SettingsSection
        section-id="data"
        title="Backup & Data"
        summary="Backup, pemulihan, dan cache"
        icon="backup"
        :open="activeSection === 'data'"
        @toggle="toggleSection('data')"
      >
        <!-- Backup data: local (free) vs cloud (premium) -->
        <div class="space-y-5" data-testid="backup-card">
          <LocalDataExportPanel
            @feedback="({ type, message }) => setFeedback(type, message)"
          />

          <div
            class="space-y-3 rounded-3xl border border-zinc-200 bg-surface/60 p-4 dark:border-slate-700/60 dark:bg-[#121726]"
            data-testid="local-backup-section"
          >
            <div class="flex items-center justify-between gap-3">
              <div class="flex items-center gap-3">
                <span
                  class="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-primary dark:bg-indigo-500/20 dark:text-indigo-300"
                >
                  <AppIcon name="backup" />
                </span>
                <div class="min-w-0">
                  <h4 class="text-base font-semibold text-ink-primary">
                    Backup &amp; Restore Sistem (.json)
                  </h4>
                  <p class="text-xs text-ink-secondary">
                    Simpan file sistem untuk dipulihkan kembali saat ganti HP atau install ulang.
                  </p>
                </div>
              </div>
              <span
                class="shrink-0 rounded-full bg-emerald-100 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300"
              >
                Gratis
              </span>
            </div>

            <div class="flex flex-wrap gap-2">
              <BaseButton data-testid="local-backup-now" @click="handleBackup">
                Backup Data (.json)
              </BaseButton>
              <BaseButton
                variant="secondary"
                data-testid="settings-menu-restore"
                @click="handleRestoreClick"
              >
                Restore Backup
              </BaseButton>
            </div>
          </div>

          <CloudBackupPanel @locked="handleCloudLocked" />
        </div>

        <div
          class="mt-5 space-y-3 border-t border-zinc-200 pt-5 dark:border-slate-700/60"
          data-testid="cache-settings-card"
        >
          <div>
            <h4 class="text-sm font-semibold text-ink-primary">Cache Lokal</h4>
            <p class="mt-1 text-xs leading-relaxed text-ink-secondary">
              Bersihkan data produk, transaksi, dan riwayat pada perangkat ini.
            </p>
          </div>
          <BaseButton
            variant="danger"
            data-testid="btn-clear-cache"
            @click="showClearCacheConfirm = true"
          >
            Hapus Cache
          </BaseButton>
        </div>
      </SettingsSection>
    </BaseCard>

    <p
      v-if="feedbackMessage"
      class="rounded-2xl px-4 py-3 text-sm"
      :class="
        feedbackType === 'error' ? 'bg-danger/10 text-danger' : 'bg-emerald-100 text-emerald-700'
      "
      role="status"
      data-testid="settings-feedback"
    >
      {{ feedbackMessage }}
    </p>

    <BaseCard
      class="flex items-center justify-between gap-3 !border-0 !bg-transparent !px-1 !py-2 !shadow-none"
      data-testid="app-version-card"
    >
      <div class="min-w-0 space-y-1">
        <NexaPosLogo size="sm" with-wordmark />
      </div>
      <span
        data-testid="app-version-badge"
        class="shrink-0 rounded-full border border-primary/20 bg-primary/10 px-3 py-1 font-mono text-xs font-bold text-primary"
      >
        v{{ APP_VERSION }}
      </span>
    </BaseCard>

    <BaseModal :open="Boolean(lockedFeature)" title="Fitur Premium" @close="lockedFeature = null">
      <div class="space-y-4" data-testid="locked-feature-modal">
        <div class="flex items-center gap-3">
          <span
            class="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-amber-100 text-amber-600"
          >
            <AppIcon name="lock" />
          </span>
          <p class="text-sm text-ink-secondary" data-testid="locked-feature-message">
            {{ lockedFeatureMessage }}
          </p>
        </div>

        <div class="flex flex-col gap-2">
          <BaseButton block data-testid="locked-feature-cta" @click="goToSubscription">
            Upgrade
          </BaseButton>
          <BaseButton
            v-if="!cloudStore.isAuthenticated"
            variant="secondary"
            block
            data-testid="locked-feature-login-cta"
            @click="goToCloud"
          >
            Masuk Akun Cloud
          </BaseButton>
        </div>
      </div>
    </BaseModal>

    <BaseSheet
      :open="showPrinterSheet"
      title="Pilih Printer Bluetooth"
      @close="showPrinterSheet = false"
    >
      <div class="grid gap-2">
        <template v-if="printerDevices.length">
          <button
            v-for="device in printerDevices"
            :key="device.address"
            type="button"
            :data-testid="`printer-device-${device.address}`"
            class="flex min-h-12 w-full flex-col items-start justify-center rounded-2xl border border-zinc-200 px-4 py-2 text-left transition active:bg-zinc-100"
            @click="handlePrinterSelected(device)"
          >
            <span class="text-sm font-semibold text-ink-primary">{{
              device.name || 'Tanpa nama'
            }}</span>
            <span class="text-xs text-ink-secondary">{{ device.address }}</span>
          </button>
        </template>

        <template v-else>
          <p class="text-sm text-ink-secondary" data-testid="printer-empty-message">
            Tidak ada printer Bluetooth yang sudah dipairing.
          </p>
          <p class="text-sm text-ink-secondary">
            Pair printer melalui pengaturan Bluetooth Android terlebih dahulu.
          </p>
        </template>
      </div>
    </BaseSheet>

    <BaseModal
      :open="showDisconnectConfirm"
      title="Konfirmasi Logout Cloud"
      @close="showDisconnectConfirm = false"
    >
      <div class="space-y-4" data-testid="settings-disconnect-modal">
        <div
          v-if="pendingLogoutCount > 0"
          class="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
        >
          <div class="flex items-start gap-2.5">
            <AppIcon name="alert-triangle" class="mt-0.5 size-5 shrink-0 text-amber-600" />
            <div class="min-w-0 flex-1 text-xs">
              <p class="font-bold text-amber-900 dark:text-amber-100">
                Perhatian: Terdapat {{ pendingLogoutCount }} data belum tersinkron ke server!
              </p>
              <p class="mt-1 leading-relaxed text-amber-800 dark:text-amber-300">
                Jika Anda membersihkan data saat logout, transaksi yang belum terkirim ini akan hilang dari HP. Anda dapat tetap logout sambil mempertahankan data di perangkat.
              </p>
            </div>
          </div>
        </div>

        <p v-else class="text-sm text-ink-secondary">
          Apakah Anda yakin ingin logout dari akun Cloud? Sesi Cloud akan diakhiri.
        </p>

        <div v-if="pendingLogoutCount > 0" class="flex flex-col gap-2 pt-1">
          <BaseButton
            variant="primary"
            data-testid="settings-disconnect-preserve"
            @click="confirmDisconnect({ preserveLocalData: true })"
          >
            Tetap Logout (Simpan Data di HP)
          </BaseButton>
          <BaseButton
            variant="secondary"
            data-testid="settings-disconnect-go-sync"
            @click="goToSync"
          >
            Periksa & Kirim di Halaman Sinkron
          </BaseButton>
          <div class="flex items-center justify-between pt-1">
            <BaseButton
              variant="ghost"
              size="sm"
              class="text-xs text-danger hover:bg-danger/10"
              data-testid="settings-disconnect-confirm"
              @click="confirmDisconnect({ preserveLocalData: false })"
            >
              Putuskan & Hapus Data
            </BaseButton>
            <BaseButton
              variant="ghost"
              size="sm"
              data-testid="settings-disconnect-cancel"
              @click="showDisconnectConfirm = false"
            >
              Batal
            </BaseButton>
          </div>
        </div>

        <div v-else class="flex flex-wrap gap-2">
          <BaseButton
            variant="danger"
            data-testid="settings-disconnect-confirm"
            @click="confirmDisconnect({ preserveLocalData: false })"
          >
            Putuskan
          </BaseButton>
          <BaseButton
            variant="ghost"
            data-testid="settings-disconnect-cancel"
            @click="showDisconnectConfirm = false"
          >
            Batal
          </BaseButton>
        </div>
      </div>
    </BaseModal>

    <BaseModal
      :open="showClearCacheConfirm"
      title="Hapus Data Cache"
      @close="showClearCacheConfirm = false"
    >
      <div class="space-y-4" data-testid="clear-cache-modal">
        <p class="text-sm text-ink-secondary">
          Apakah Anda yakin ingin menghapus data cache lokal? Semua data menu produk, transaksi,
          riwayat kas, dan shift yang tersimpan di perangkat ini akan dibersihkan.
        </p>
        <p class="text-xs text-amber-600 bg-amber-50 p-2.5 rounded-xl border border-amber-200">
          Pastikan transaksi penting sudah disinkronkan ke Cloud atau dibackup sebelum menghapus
          cache.
        </p>
        <div class="flex flex-wrap gap-2">
          <BaseButton
            variant="danger"
            data-testid="btn-confirm-clear-cache"
            :loading="isClearingCache"
            @click="handleClearCache"
          >
            Hapus
          </BaseButton>
          <BaseButton
            variant="ghost"
            data-testid="btn-cancel-clear-cache"
            @click="showClearCacheConfirm = false"
          >
            Batal
          </BaseButton>
        </div>
      </div>
    </BaseModal>
  </div>
</template>
