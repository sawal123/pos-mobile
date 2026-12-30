<script setup>
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'

import AppIcon from '@/components/base/AppIcon.vue'
import BaseButton from '@/components/base/BaseButton.vue'
import BaseModal from '@/components/base/BaseModal.vue'
import CloudBackupPanel from '@/components/settings/CloudBackupPanel.vue'
import LocalDataExportPanel from '@/components/settings/LocalDataExportPanel.vue'
import { clearLocalCache } from '@/services/localCacheService'
import {
  captureLocalSafetyBackup,
  clearLocalSafetyBackup,
  restoreLocalSafetyBackup,
} from '@/services/localSafetyBackup'
import { saveOrShareJsonBackup } from '@/services/dataExportService'
import {
  RESTORE_CONFIRMATION_MESSAGE,
  createBackupPayload,
  validateBackupPayload,
} from '@/services/backupService'
import { RESTORE_MODE, getActiveRestoreSafetyEngine } from '@/services/restoreSafetyEngine'
import { useBusinessStore } from '@/stores/businessStore'
import { useCartStore } from '@/stores/cartStore'
import { useCashStore } from '@/stores/cashStore'
import { useCloudSessionStore } from '@/stores/cloudSessionStore'
import { useCustomerStore } from '@/stores/customerStore'
import { useExpenseStore } from '@/stores/expenseStore'
import { useProductStore } from '@/stores/productStore'
import { useReceiptStore } from '@/stores/receiptStore'
import { useShiftStore } from '@/stores/shiftStore'
import { useSyncContextGuardStore } from '@/stores/syncContextGuardStore'
import { useSyncPullStore } from '@/stores/syncPullStore'
import { useTaxStore } from '@/stores/taxStore'
import { useTransactionStore } from '@/stores/transactionStore'

const router = useRouter()

const businessStore = useBusinessStore()
const cartStore = useCartStore()
const cashStore = useCashStore()
const cloudStore = useCloudSessionStore()
const customerStore = useCustomerStore()
const expenseStore = useExpenseStore()
const productStore = useProductStore()
const receiptStore = useReceiptStore()
const shiftStore = useShiftStore()
const syncContextGuardStore = useSyncContextGuardStore()
const syncPullStore = useSyncPullStore()
const taxStore = useTaxStore()
const transactionStore = useTransactionStore()

const isCashier = computed(
  () => cloudStore.role === 'cashier' || cloudStore.isCashierContext === true,
)
const cloudLinked = computed(() => cloudStore.isLinked)

const backupInputRef = ref(null)
const feedbackType = ref('success')
const feedbackMessage = ref('')
const showClearCacheConfirm = ref(false)
const isClearingCache = ref(false)
const lockedFeature = ref(null)

function setFeedback(type, message) {
  feedbackType.value = type
  feedbackMessage.value = message
}

function handleBack() {
  if (typeof window !== 'undefined' && window.history.length > 1) {
    router.back()
    return
  }
  router.push({ name: 'settings' })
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

async function handleClearCache() {
  isClearingCache.value = true
  const adapter = cloudStore.adapter
  let backup = null

  try {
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
</script>

<template>
  <div class="mx-auto max-w-2xl space-y-5 pb-10">
    <input
      ref="backupInputRef"
      type="file"
      accept=".json,application/json"
      class="hidden"
      @change="handleRestoreFileChange"
    />

    <!-- Header -->
    <div class="flex items-start gap-3">
      <button
        type="button"
        data-testid="backup-back-btn"
        class="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-zinc-200 bg-white text-ink-primary shadow-2xs transition hover:bg-zinc-50 active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 cursor-pointer dark:border-slate-700 dark:bg-slate-800 dark:text-white"
        aria-label="Kembali"
        @click="handleBack"
      >
        <AppIcon name="chevron-left" />
      </button>
      <div class="min-w-0">
        <h1 class="truncate text-2xl font-bold tracking-tight text-ink-primary dark:text-white">
          Backup &amp; Data
        </h1>
        <p class="mt-0.5 text-sm text-ink-secondary">
          Unduh laporan, backup sistem, backup Cloud, dan pengelolaan cache lokal.
        </p>
      </div>
    </div>

    <!-- Feedback Banner -->
    <p
      v-if="feedbackMessage"
      class="rounded-2xl px-4 py-3 text-sm font-medium"
      :class="
        feedbackType === 'error'
          ? 'border border-danger/20 bg-danger/10 text-danger'
          : 'border border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
      "
      role="status"
      data-testid="settings-feedback"
    >
      {{ feedbackMessage }}
    </p>

    <!-- Backup & Export Cards -->
    <div class="space-y-4" data-testid="backup-card">
      <LocalDataExportPanel
        @feedback="({ type, message }) => setFeedback(type, message)"
      />

      <div
        class="space-y-3 rounded-3xl border border-zinc-200 bg-white p-5 shadow-2xs dark:border-slate-700/70 dark:bg-slate-900"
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
              <h2 class="text-base font-semibold text-ink-primary dark:text-white">
                Backup &amp; Restore Sistem (.json)
              </h2>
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

      <div
        class="space-y-3 rounded-3xl border border-zinc-200 bg-white p-5 shadow-2xs dark:border-slate-700/70 dark:bg-slate-900"
        data-testid="cache-settings-card"
      >
        <div>
          <h2 class="text-base font-semibold text-ink-primary dark:text-white">Cache Lokal</h2>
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
    </div>

    <!-- Modal Fitur Terkunci -->
    <BaseModal
      :open="Boolean(lockedFeature)"
      :title="lockedFeature?.title || 'Fitur Premium'"
      @close="lockedFeature = null"
    >
      <div class="space-y-4">
        <p class="text-sm leading-relaxed text-ink-secondary">
          {{ lockedFeatureMessage }}
        </p>
        <div class="flex flex-wrap gap-2">
          <BaseButton v-if="!isCashier" @click="goToSubscription">
            Lihat Paket Premium
          </BaseButton>
          <BaseButton variant="ghost" @click="lockedFeature = null">
            Tutup
          </BaseButton>
        </div>
      </div>
    </BaseModal>

    <!-- Modal Konfirmasi Hapus Cache -->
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
        <p class="rounded-xl border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-700 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-300">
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
