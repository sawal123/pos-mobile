<script setup>
import { computed, onMounted, watch } from 'vue'

import AppIcon from '@/components/base/AppIcon.vue'
import BaseButton from '@/components/base/BaseButton.vue'
import { CLOUD_BACKUP_PHASE, usePremiumCloudBackupStore } from '@/stores/premiumCloudBackupStore'
import {
  CLOUD_RESTORE_MESSAGES,
  CLOUD_RESTORE_PHASE,
  useCloudRestoreStore,
} from '@/stores/cloudRestoreStore'
import { useBusinessStore } from '@/stores/businessStore'
import { useCartStore } from '@/stores/cartStore'
import { useCashStore } from '@/stores/cashStore'
import { useCloudSessionStore } from '@/stores/cloudSessionStore'
import { useCustomerStore } from '@/stores/customerStore'
import { useExpenseStore } from '@/stores/expenseStore'
import { useProductStore } from '@/stores/productStore'
import { useShiftStore } from '@/stores/shiftStore'
import { useSubscriptionStore } from '@/stores/subscriptionStore'
import { useTaxStore } from '@/stores/taxStore'
import { useReceiptStore } from '@/stores/receiptStore'
import { useTransactionStore } from '@/stores/transactionStore'

const emit = defineEmits(['locked'])

const store = usePremiumCloudBackupStore()
const restoreStore = useCloudRestoreStore()
const cloudStore = useCloudSessionStore()
const subscriptionStore = useSubscriptionStore()

const businessStore = useBusinessStore()
const cartStore = useCartStore()
const cashStore = useCashStore()
const customerStore = useCustomerStore()
const expenseStore = useExpenseStore()
const productStore = useProductStore()
const shiftStore = useShiftStore()
const taxStore = useTaxStore()
const receiptStore = useReceiptStore()
const transactionStore = useTransactionStore()

const locked = computed(() => store.isCloudBackupLocked)
const canRetry = computed(() => store.canRetry)

const lockMessage = computed(() => {
  if (cloudStore.isAuthenticated !== true || cloudStore.isLinked !== true) {
    return 'Hubungkan dan tautkan akun Cloud untuk mengaktifkan Backup Cloud.'
  }
  if (subscriptionStore.isPremium !== true) {
    return 'Backup Cloud memerlukan langganan Premium yang aktif.'
  }
  return 'Backup Cloud belum tersedia saat ini.'
})

const busyLabel = computed(() => {
  switch (store.phase) {
    case CLOUD_BACKUP_PHASE.PREPARING:
      return 'Menyiapkan…'
    case CLOUD_BACKUP_PHASE.HASHING:
      return 'Memeriksa…'
    case CLOUD_BACKUP_PHASE.UPLOADING:
      return 'Mengunggah…'
    default:
      return 'Backup ke Cloud'
  }
})

const statusMessage = computed(() => {
  if (store.phase === CLOUD_BACKUP_PHASE.SUCCESS) {
    return 'Backup Cloud berhasil diunggah.'
  }
  if (store.error) return store.error
  return ''
})

const statusTone = computed(() => {
  if (store.phase === CLOUD_BACKUP_PHASE.SUCCESS) return 'success'
  if (store.error) return 'error'
  return 'idle'
})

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
  if (locked.value) {
    emit('locked')
    return
  }

  await store.startBackup({ stores: getStoreContext() })
}

async function handleRefresh() {
  if (locked.value) {
    emit('locked')
    return
  }
  await store.refreshList()
}

function formatDate(value) {
  if (!value) return '-'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '-'
  return date.toLocaleString('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function formatSize(bytes) {
  const value = Number(bytes)
  if (!Number.isFinite(value) || value < 0) return '-'
  if (value >= 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`
  if (value >= 1024) return `${(value / 1024).toFixed(1)} KB`
  return `${value} B`
}

function deviceLabel(backup) {
  return backup?.device?.name || backup?.device?.identifier || 'Perangkat'
}

const restoreFlowStatus = computed(() => {
  switch (restoreStore.restorePhase) {
    case CLOUD_RESTORE_PHASE.DOWNLOADING:
      return 'Mengunduh backup…'
    case CLOUD_RESTORE_PHASE.VERIFYING:
      return 'Memverifikasi integritas…'
    case CLOUD_RESTORE_PHASE.VALIDATING:
      return 'Memvalidasi data…'
    case CLOUD_RESTORE_PHASE.RESTORING:
      return 'Memulihkan data…'
    case CLOUD_RESTORE_PHASE.SUCCESS:
      return CLOUD_RESTORE_MESSAGES.success
    default:
      return restoreStore.restoreError || ''
  }
})

const restoreTone = computed(() => {
  if (restoreStore.restorePhase === CLOUD_RESTORE_PHASE.SUCCESS) return 'success'
  if (
    [
      CLOUD_RESTORE_PHASE.ERROR,
      CLOUD_RESTORE_PHASE.BLOCKED,
      CLOUD_RESTORE_PHASE.ROLLING_BACK,
      CLOUD_RESTORE_PHASE.RECOVERY_REQUIRED,
    ].includes(restoreStore.restorePhase)
  ) {
    return 'error'
  }
  return 'idle'
})

const restoreOriginLabel = computed(() => {
  const origin = restoreStore.downloadedMetadata?.origin
  return origin?.name || origin?.identifier || 'Perangkat'
})

async function handleRestore(backup) {
  if (locked.value) {
    emit('locked')
    return
  }
  if (restoreStore.isBusy || restoreStore.awaitingConfirmation) return
  await restoreStore.startRestore({ backup })
}

async function handleConfirmRestore() {
  if (!restoreStore.canConfirm) return
  const result = await restoreStore.confirmRestore()
  // Best-effort only: a list refresh failure never invalidates a committed restore.
  if (result.ok) void store.refreshList()
}

function handleDismissRestore() {
  restoreStore.cancelRestore()
}

onMounted(() => {
  if (!locked.value) {
    void store.refreshList()
  }
})

// A business change or a Cloud disconnect must never leak the previous
// tenant's backup list or reuse its attempt.
watch(
  () => cloudStore.selectedBusiness?.id ?? null,
  (next, previous) => {
    if (previous !== undefined && next !== previous) {
      store.clear()
      // A relink discards uncommitted Cloud Restore state; an already
      // destructive engine restore is left to durable engine recovery.
      restoreStore.clear()
      if (!locked.value) void store.refreshList()
    }
  },
)

watch(
  () => cloudStore.isAuthenticated,
  (authenticated) => {
    if (authenticated !== true) {
      store.clear()
      restoreStore.clear()
    }
  },
)
</script>

<template>
  <div
    class="space-y-4 rounded-3xl border border-zinc-200/90 bg-white p-5 shadow-2xs sm:p-6 dark:border-slate-700/70 dark:bg-slate-900"
    data-testid="cloud-backup-section"
  >
    <div class="flex items-start justify-between gap-3">
      <div class="flex items-center gap-3.5 min-w-0">
        <span
          class="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#F3F2FF] text-primary dark:bg-indigo-500/20 dark:text-indigo-300"
        >
          <svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M12 13v8" />
            <path d="M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242" />
            <path d="m8 17 4-4 4 4" />
          </svg>
        </span>
        <div class="min-w-0">
          <h3 class="text-base font-bold tracking-tight text-ink-primary sm:text-[17px] dark:text-white">
            Backup Cloud
          </h3>
          <p class="mt-0.5 text-xs text-ink-secondary" data-testid="cloud-backup-retention">
            Tersimpan privat di Cloud (maksimal 10 backup terbaru).
          </p>
        </div>
      </div>
      <span
        class="shrink-0 rounded-full bg-amber-50 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-amber-800 dark:bg-amber-500/20 dark:text-amber-300"
      >
        Premium
      </span>
    </div>

    <div v-if="locked" class="space-y-3" data-testid="cloud-backup-locked">
      <p
        class="flex items-center gap-2 rounded-xl bg-[#F5F4FB] px-3.5 py-3 text-xs text-ink-secondary dark:bg-slate-800/70"
        data-testid="cloud-backup-lock-message"
      >
        <AppIcon name="lock" class="h-4 w-4 shrink-0 text-amber-500" />
        <span>{{ lockMessage }}</span>
      </p>
      <button
        type="button"
        data-testid="cloud-backup-locked-cta"
        class="inline-flex h-10 items-center justify-center rounded-xl border border-primary/40 bg-[#F5F4FF] px-4 text-xs font-semibold text-primary transition hover:bg-primary/10 active:scale-[0.99] cursor-pointer"
        @click="emit('locked')"
      >
        Upgrade ke Premium
      </button>
    </div>

    <template v-else>
      <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <button
          type="button"
          data-testid="cloud-backup-now"
          :disabled="store.isBusy"
          class="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-primary/40 bg-[#F5F4FF] px-4 text-sm font-semibold text-primary transition hover:bg-primary/10 active:scale-[0.99] disabled:opacity-55 cursor-pointer dark:border-indigo-400/50 dark:bg-indigo-500/15 dark:text-indigo-300"
          @click="handleBackup"
        >
          <svg class="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M12 13v8" />
            <path d="M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242" />
            <path d="m8 17 4-4 4 4" />
          </svg>
          <span>{{ busyLabel }}</span>
        </button>

        <button
          type="button"
          data-testid="cloud-backup-refresh"
          :disabled="store.listLoading"
          class="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-zinc-200/90 bg-white px-4 text-sm font-semibold text-ink-primary transition hover:border-zinc-300 hover:bg-zinc-50 active:scale-[0.99] disabled:opacity-55 cursor-pointer dark:border-slate-700 dark:bg-slate-800 dark:text-white"
          @click="handleRefresh"
        >
          <svg
            class="h-4 w-4 shrink-0"
            :class="store.listLoading ? 'animate-spin' : ''"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <path d="M21 12a9 9 0 1 1-2.64-6.36" />
            <path d="M21 3v6h-6" />
          </svg>
          <span>Perbarui Daftar</span>
        </button>
      </div>

      <div v-if="canRetry" class="flex justify-end">
        <BaseButton
          size="sm"
          variant="secondary"
          data-testid="cloud-backup-retry"
          :disabled="store.isBusy"
          @click="store.retry()"
        >
          Coba Lagi
        </BaseButton>
      </div>

      <p
        v-if="statusMessage"
        class="rounded-xl px-3.5 py-2.5 text-xs font-medium"
        :class="
          statusTone === 'error'
            ? 'border border-danger/20 bg-danger/10 text-danger'
            : 'border border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
        "
        role="status"
        data-testid="cloud-backup-status"
      >
        {{ statusMessage }}
      </p>

      <div class="space-y-2">
        <p
          v-if="store.listError"
          class="rounded-xl bg-danger/10 px-3.5 py-2.5 text-xs text-danger"
          data-testid="cloud-backup-list-error"
        >
          {{ store.listError }}
        </p>

        <p
          v-if="store.listLoading && store.backups.length === 0"
          class="rounded-2xl bg-[#F5F4FB] px-4 py-4 text-center text-xs text-ink-secondary dark:bg-slate-800/70"
          data-testid="cloud-backup-list-loading"
        >
          Memuat daftar backup…
        </p>

        <p
          v-else-if="store.backups.length === 0"
          class="rounded-2xl bg-[#F5F4FB] px-4 py-4 text-center text-xs text-ink-secondary dark:bg-slate-800/70"
          data-testid="cloud-backup-empty"
        >
          Belum ada backup Cloud tersimpan.
        </p>

        <ul v-else class="space-y-2" data-testid="cloud-backup-list">
          <li
            v-for="backup in store.backups"
            :key="backup.uuid"
            class="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-200/80 bg-[#F8F7FC] px-4 py-3 dark:border-slate-700/60 dark:bg-slate-800/60"
            data-testid="cloud-backup-item"
          >
            <div class="min-w-0">
              <p class="text-sm font-semibold text-ink-primary dark:text-white" data-testid="cloud-backup-item-date">
                {{ formatDate(backup.createdAt) }}
              </p>
              <p class="mt-0.5 text-xs text-ink-secondary">
                {{ deviceLabel(backup) }} · {{ formatSize(backup.sizeBytes) }} · v{{ backup.schemaVersion }}
              </p>
            </div>
            <BaseButton
              size="sm"
              variant="secondary"
              data-testid="cloud-backup-restore"
              :disabled="restoreStore.isBusy || restoreStore.awaitingConfirmation"
              @click="handleRestore(backup)"
            >
              Restore
            </BaseButton>
          </li>
        </ul>

        <div
          v-if="restoreStore.restorePhase !== CLOUD_RESTORE_PHASE.IDLE"
          class="space-y-3 rounded-2xl border border-zinc-200 bg-white p-3"
          data-testid="cloud-restore-flow"
        >
          <p class="text-sm font-semibold text-ink-primary">Restore Cloud</p>

          <p
            v-if="restoreFlowStatus"
            class="rounded-2xl px-3 py-2 text-sm"
            :class="
              restoreTone === 'error'
                ? 'bg-danger/10 text-danger'
                : restoreTone === 'success'
                  ? 'bg-emerald-100 text-emerald-700'
                  : 'bg-zinc-100 text-ink-secondary'
            "
            role="status"
            data-testid="cloud-restore-status"
          >
            {{ restoreFlowStatus }}
          </p>

          <div
            v-if="restoreStore.awaitingConfirmation"
            class="space-y-3"
            data-testid="cloud-restore-confirmation"
          >
            <p class="text-sm text-ink-secondary" data-testid="cloud-restore-confirmation-message">
              {{ restoreStore.confirmationMessage }}
            </p>

            <dl class="space-y-1 text-xs text-ink-secondary" data-testid="cloud-restore-metadata">
              <div class="flex justify-between gap-3">
                <dt>Tanggal backup</dt>
                <dd data-testid="cloud-restore-meta-date">
                  {{ formatDate(restoreStore.downloadedMetadata?.createdAt) }}
                </dd>
              </div>
              <div class="flex justify-between gap-3">
                <dt>Perangkat asal</dt>
                <dd data-testid="cloud-restore-meta-origin">{{ restoreOriginLabel }}</dd>
              </div>
              <div class="flex justify-between gap-3">
                <dt>Ukuran</dt>
                <dd data-testid="cloud-restore-meta-size">
                  {{ formatSize(restoreStore.downloadedMetadata?.sizeBytes) }}
                </dd>
              </div>
              <div class="flex justify-between gap-3">
                <dt>Schema</dt>
                <dd data-testid="cloud-restore-meta-schema">
                  v{{ restoreStore.downloadedMetadata?.schemaVersion }}
                </dd>
              </div>
            </dl>

            <p
              v-if="restoreStore.isCrossDevice"
              class="rounded-2xl bg-amber-50 px-3 py-2 text-xs text-amber-700"
              data-testid="cloud-restore-cross-device"
            >
              {{ restoreStore.crossDeviceWarning }}
            </p>

            <div class="flex flex-wrap gap-2">
              <BaseButton
                data-testid="cloud-restore-confirm"
                :disabled="!restoreStore.canConfirm"
                @click="handleConfirmRestore"
              >
                Restore
              </BaseButton>
              <BaseButton
                size="sm"
                variant="secondary"
                data-testid="cloud-restore-cancel"
                @click="handleDismissRestore"
              >
                Batal
              </BaseButton>
            </div>
          </div>

          <div
            v-else-if="restoreStore.isTerminal"
            class="flex flex-wrap gap-2"
            data-testid="cloud-restore-dismiss-row"
          >
            <BaseButton
              size="sm"
              variant="secondary"
              data-testid="cloud-restore-dismiss"
              @click="handleDismissRestore"
            >
              Tutup
            </BaseButton>
          </div>
        </div>

        <p
          v-if="store.listStale"
          class="text-xs text-ink-secondary"
          data-testid="cloud-backup-stale"
        >
          Menampilkan daftar terakhir yang diketahui.
        </p>
      </div>
    </template>
  </div>
</template>
