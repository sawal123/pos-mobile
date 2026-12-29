<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'

import AppIcon from '@/components/base/AppIcon.vue'
import BaseButton from '@/components/base/BaseButton.vue'
import BaseCard from '@/components/base/BaseCard.vue'
import BaseModal from '@/components/base/BaseModal.vue'
import DevicePairingModal from '@/components/cloud/DevicePairingModal.vue'
import SyncPendingDetailsModal from '@/components/sync/SyncPendingDetailsModal.vue'
import { useCashStore } from '@/stores/cashStore'
import { useCloudSessionStore } from '@/stores/cloudSessionStore'
import { useCustomerStore } from '@/stores/customerStore'
import { useProductStore } from '@/stores/productStore'
import { useSubscriptionStore } from '@/stores/subscriptionStore'
import { useSyncAutoSyncStore } from '@/stores/syncAutoSyncStore'
import { useSyncOrchestratorStore } from '@/stores/syncOrchestratorStore'
import { useSyncPushStore } from '@/stores/syncPushStore'
import { useSyncPullStore } from '@/stores/syncPullStore'
import { useSyncContextGuardStore } from '@/stores/syncContextGuardStore'
import { useSyncStatusStore } from '@/stores/syncStatusStore'
import { useSyncProgressStore } from '@/stores/syncProgressStore'
import { useSyncReconciliationStore } from '@/stores/syncReconciliationStore'
import { useTransactionStore } from '@/stores/transactionStore'
import { clearLocalCache } from '@/services/localCacheService'
import {
  captureLocalSafetyBackup,
  clearLocalSafetyBackup,
  restoreLocalSafetyBackup,
  preserveUnsyncedDataAfterPull,
} from '@/services/localSafetyBackup'
import {
  SYNC_REQUIREMENT_LABELS,
  SYNC_REQUIREMENT_HINTS,
  SYNC_REQUIREMENT_ORDER,
} from '@/services/sync/syncPreconditions'

const router = useRouter()
const cashStore = useCashStore()
const cloudStore = useCloudSessionStore()
const customerStore = useCustomerStore()
const productStore = useProductStore()
const subscriptionStore = useSubscriptionStore()
const syncAutoSyncStore = useSyncAutoSyncStore()
const syncOrchestratorStore = useSyncOrchestratorStore()
const syncPushStore = useSyncPushStore()
const syncPullStore = useSyncPullStore()
const syncContextGuardStore = useSyncContextGuardStore()
const syncStatusStore = useSyncStatusStore()
const syncProgressStore = useSyncProgressStore()
const syncReconciliationStore = useSyncReconciliationStore()
const transactionStore = useTransactionStore()

const isSyncing = ref(false)
const isPulling = ref(false)
const isClearingCache = ref(false)
const isRecovering = ref(false)
const isRequeueing = ref(false)
const isAligningWorkspace = ref(false)
const syncFeedback = ref(null) // { type: 'success' | 'error', message: string }
const autoSyncDraft = ref(syncAutoSyncStore.enabled)
const showAdvancedSyncOptions = ref(false)
const showReadinessList = ref(true)

onMounted(async () => {
  await syncStatusStore.refresh()
  await syncPushStore.refreshPendingCount()
  await loadWorkspaceFootprint()
  try {
    await syncAutoSyncStore.loadPreference()
    autoSyncDraft.value = syncAutoSyncStore.enabled
  } catch {
    // Non-blocking
  }
})

watch(
  () => syncAutoSyncStore.enabled,
  (val) => {
    autoSyncDraft.value = val
  },
)

async function handleToggleAutoSync() {
  const nextVal = !autoSyncDraft.value
  autoSyncDraft.value = nextVal
  try {
    const res = await syncAutoSyncStore.setEnabled(nextVal)
    if (!res || !res.ok) {
      autoSyncDraft.value = syncAutoSyncStore.enabled
    }
  } catch {
    autoSyncDraft.value = syncAutoSyncStore.enabled
  }
}

const isOnline = computed(() => syncStatusStore.online)
const isCloudLinked = computed(() => cloudStore.isLinked)
const pendingCount = computed(() => {
  return Math.max(syncStatusStore.pendingCount || 0, syncPushStore.pendingCount || 0)
})

/**
 * Tarik data hanya relevan untuk akun dengan akses Cloud (paket berbayar).
 * Paket Free menyimpan data lokal saja, jadi tombolnya tidak ditampilkan.
 */
const canPullFromCloud = computed(() => cloudStore.cloudAccess === true)
const isAnyBusy = computed(
  () =>
    isSyncing.value ||
    isPulling.value ||
    isClearingCache.value ||
    isRecovering.value ||
    isRequeueing.value ||
    isAligningWorkspace.value,
)

const needsWorkspaceAlignment = computed(() =>
  Boolean(
    cloudStore.isAuthenticated &&
      cloudStore.selectedBusiness &&
      cloudStore.selectedOutlet &&
      cloudStore.cloudAccess === true &&
      !cloudStore.isOperationalCloudAccess,
  ),
)

async function handleAlignWorkspace() {
  if (isAligningWorkspace.value) return
  isAligningWorkspace.value = true
  syncFeedback.value = null
  try {
    let res = null
    if (cloudStore.requiresBusinessSwitch && typeof cloudStore.confirmBusinessSwitch === 'function') {
      res = await cloudStore.confirmBusinessSwitch({ migrateFromSource: true })
    } else if (typeof cloudStore.activateOperationalContext === 'function') {
      res = await cloudStore.activateOperationalContext({ confirmed: true, migrateFromSource: true })
    }
    await syncPushStore.refreshPendingCount()
    await syncStatusStore.refresh()
    if (res?.ok) {
      syncFeedback.value = {
        type: 'success',
        message: 'Ruang kerja lokal berhasil diselaraskan dengan bisnis Cloud. Sinkronisasi siap dijalankan!',
      }
    } else {
      syncFeedback.value = {
        type: 'error',
        message: res?.message || cloudStore.error || 'Gagal menyelaraskan ruang kerja lokal.',
      }
    }
  } catch (err) {
    syncFeedback.value = {
      type: 'error',
      message: err?.message || 'Gagal menyelaraskan ruang kerja lokal.',
    }
  } finally {
    isAligningWorkspace.value = false
  }
}

const lastSyncFormatted = computed(() => {
  // Only a completed push/pull cycle counts as a sync. Falling back to the
  // context check time (or the local status read time) produced a fake
  // "Terakhir disinkronkan" timestamp even when nothing had ever been synced.
  const raw = syncOrchestratorStore.lastSyncedAt

  if (!raw) return 'Belum pernah'
  const date = new Date(raw)
  if (Number.isNaN(date.getTime())) return 'Belum pernah'

  return date.toLocaleString('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
})

/**
 * Why a Cloud sync can or cannot run. The local precondition check inside the
 * push/pull services fails closed, so the screen must expose the same list
 * instead of claiming everything is synced.
 */
const syncReadiness = computed(() => cloudStore.syncReadiness ?? { ready: false, missing: [] })
const isSyncReady = computed(() => syncReadiness.value.ready === true)
const isCashier = computed(
  () => cloudStore.isCashierContext === true || cloudStore.role === 'cashier',
)
// PAIR-01: kode pairing 4 digit hanya untuk role kasir. Perangkat owner/member
// dikelola dari Dashboard dan di-bind otomatis oleh server.
const requiresDevicePairing = computed(() => isCashier.value)
const missingRequirements = computed(() =>
  Array.isArray(syncReadiness.value.missing) ? syncReadiness.value.missing : [],
)
const readinessRows = computed(() =>
  SYNC_REQUIREMENT_ORDER.filter(
    (key) => key !== 'device_registration' || requiresDevicePairing.value,
  ).map((key) => ({
    key,
    label: SYNC_REQUIREMENT_LABELS[key] ?? key,
    hint: SYNC_REQUIREMENT_HINTS[key] ?? '',
    ok: !missingRequirements.value.includes(key),
  })),
)
const deviceIdentifierLabel = computed(() => cloudStore.deviceIdentifier || '-')
const hasDeviceBinding = computed(
  () => cloudStore.registeredDeviceId !== null && cloudStore.registeredDeviceId !== undefined,
)
const isDeviceMissing = computed(() => requiresDevicePairing.value && !hasDeviceBinding.value)

const isPairingModalOpen = ref(false)

/**
 * Diagnostik ruang kerja.
 *
 * Kalau pengguna melihat "data hilang" padahal sebelumnya ada, penyebab paling
 * sering bukan penghapusan: saat berpindah bisnis Cloud, aplikasi menyimpan
 * data ruang kerja lama sebagai snapshot dan menampilkan ruang kerja baru yang
 * mungkin masih kosong. Footprint ini menunjukkan bahwa data tersebut masih ada
 * beserta jumlahnya, supaya tidak dikira hilang.
 */
const workspaceFootprint = ref(null)

async function loadWorkspaceFootprint() {
  const adapter = cloudStore.adapter
  if (!adapter || typeof adapter.loadWorkspaceRegistry !== 'function') return

  try {
    const registry = await adapter.loadWorkspaceRegistry()
    const active = registry?.activeWorkspaceId ?? cloudStore.activeWorkspaceId ?? null

    const others = []
    const workspaces = registry?.workspaces ?? {}

    for (const [workspaceId, meta] of Object.entries(workspaces)) {
      if (workspaceId === active) continue

      let snapshot = null
      try {
        snapshot =
          typeof adapter.loadWorkspaceSnapshot === 'function'
            ? await adapter.loadWorkspaceSnapshot(workspaceId)
            : null
      } catch {
        snapshot = null
      }

      const products = Array.isArray(snapshot?.products) ? snapshot.products.length : 0
      const transactions = Array.isArray(snapshot?.transactions) ? snapshot.transactions.length : 0
      const customers = Array.isArray(snapshot?.customers) ? snapshot.customers.length : 0

      if (products > 0 || transactions > 0 || customers > 0) {
        others.push({
          id: workspaceId,
          name: meta?.name || snapshot?.business?.name || workspaceId,
          products,
          transactions,
          customers,
        })
      }
    }

    workspaceFootprint.value = { active, others }
  } catch {
    workspaceFootprint.value = null
  }
}

const isRestoringWorkspace = ref(false)
const workspaceRestoreFeedback = ref(null)

async function handleRestoreWorkspaceData(sourceWorkspaceId) {
  if (isRestoringWorkspace.value) return
  isRestoringWorkspace.value = true
  workspaceRestoreFeedback.value = null
  try {
    const res = await cloudStore.restoreOfflineDataIntoCloud({ sourceWorkspaceId })
    if (res.ok) {
      const pCount = res.addedProductsCount ?? res.merged?.products ?? 0
      const tCount = res.addedTransactionsCount ?? res.merged?.transactions ?? 0
      const msg = `Berhasil memulihkan ${pCount} produk dan ${tCount} transaksi ke akun aktif!`
      workspaceRestoreFeedback.value = msg
      syncFeedback.value = { type: 'success', message: msg }
      await loadWorkspaceFootprint()
      await syncPushStore.refreshPendingCount()
      await syncStatusStore.refresh()
    } else {
      const msg = res.message || 'Gagal memulihkan data.'
      workspaceRestoreFeedback.value = msg
      syncFeedback.value = { type: 'error', message: msg }
    }
  } catch (err) {
    const msg = 'Gagal memulihkan: ' + (err?.message || err)
    workspaceRestoreFeedback.value = msg
    syncFeedback.value = { type: 'error', message: msg }
  } finally {
    isRestoringWorkspace.value = false
  }
}

function openPairingModal() {
  isPairingModalOpen.value = true
}

function closePairingModal() {
  isPairingModalOpen.value = false
}

/**
 * PAIR-01 — setelah kasir memasukkan kode 4 digit, `device_context` sudah
 * di-refresh oleh store. Layar hanya perlu memperbarui status + memberi tahu
 * bahwa data Cloud siap ditarik.
 */
async function handleDevicePaired() {
  isPairingModalOpen.value = false

  try {
    await syncPushStore.refreshPendingCount()
    await syncStatusStore.refresh()
  } catch {
    // Non-blocking: status cards refresh on the next visit.
  }

  syncFeedback.value = {
    type: 'success',
    message: 'Perangkat kasir berhasil dipasangkan. Tekan Tarik untuk memuat data dari server.',
  }
}

const showPendingDetailsModal = ref(false)

const syncBadgeLabel = computed(() => {
  if (pendingCount.value > 0) return `${pendingCount.value} Data Pending`
  return isSyncReady.value ? 'Semua Tersinkron' : 'Belum Siap'
})

const syncBadgeClass = computed(() => {
  if (pendingCount.value > 0) return 'bg-amber-100 text-amber-800'
  return isSyncReady.value ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-700'
})

/**
 * A failed sync keeps the technical code, but the message must be actionable:
 * a precondition failure is a configuration problem, not a network problem.
 */
function describeSyncFailure(result, fallback) {
  const code = result?.code || ''
  const message = result?.message || fallback
  if (code === 'PRECONDITION_FAILED') {
    return `${message} Periksa panel "Kesiapan Sinkronisasi" di atas.`
  }
  if (code === 'SYNC_CONTEXT_GUARD_BLOCKED' || message.includes('context guard') || message.includes('SYNC_CONTEXT')) {
    return 'Sinkronisasi sedang diselaraskan dengan server Cloud. Data transaksi lokal tetap aman di perangkat.'
  }
  return message
}

async function handleSyncNow() {
  if (isSyncing.value || isPulling.value || isClearingCache.value) return
  isSyncing.value = true
  syncFeedback.value = null

  try {
    await syncProgressStore.runWithProgress(
      {
        type: 'sync',
        title: 'Sinkronisasi Data',
        description: 'Sedang mengirim antrean data lokal dan menyinkronkan dengan server...',
      },
      async (setProgress) => {
        setProgress(20, 'Menghubungkan ke server cloud...')
        let result = null
        if (syncOrchestratorStore && typeof syncOrchestratorStore.syncAll === 'function') {
          result = await syncOrchestratorStore.syncAll()
        } else {
          result = await syncPushStore.pushNow()
        }

        // Explicit manual sync should clear a stale 403 rejection marker and retry
        // once against the server (background auto-sync keeps its anti-loop guard).
        if (
          result?.ok === false &&
          (result.code === 'SYNC_ENVELOPE_REJECTED_PENDING_CONTEXT_CHANGE' ||
            result.push?.code === 'SYNC_ENVELOPE_REJECTED_PENDING_CONTEXT_CHANGE')
        ) {
          setProgress(50, 'Mengirim ulang antrean setelah penolakan sebelumnya...')
          const forcedPush = await syncPushStore.pushNow({ force: true, forceReplan: true })
          if (forcedPush?.ok) {
            setProgress(80, 'Menarik pembaruan data dari Cloud...')
            await syncPullStore.pullNow()
            result = { ok: true }
          } else {
            result = forcedPush
          }
        }

        setProgress(60, 'Memverifikasi status antrean data...')
        // Perangkat yang belum pernah memuat data Cloud tidak bisa push/pull
        // reguler. Jika ada data offline yang menunggu dikirim, auto-stage bootstrap
        // dan kirim terlebih dahulu, baru muat data cloud.
        if (
          result?.ok === false &&
          (result.code === 'SYNC_BUSINESS_NOT_BOUND' || result.code === 'SYNC_BOOTSTRAP_REQUIRED') &&
          canPullFromCloud.value
        ) {
          if (syncPushStore.pendingCount > 0) {
            setProgress(70, 'Mengirim data offline ke server cloud...')
            const activeAdapter = adapter || cloudStore?.adapter?.value || cloudStore?.adapter
            if (activeAdapter && typeof activeAdapter.saveSyncBootstrapState === 'function') {
              try {
                await activeAdapter.saveSyncBootstrapState({
                  version: 1,
                  businessId: Number(cloudStore.selectedBusiness?.id),
                  outletId: Number(cloudStore.selectedOutlet?.id || 1),
                  deviceIdentifier: String(cloudStore.deviceIdentifier),
                  registeredDeviceId: cloudStore.registeredDeviceId ? Number(cloudStore.registeredDeviceId) : null,
                  status: 'staged',
                  stagedAt: new Date().toISOString(),
                  source: 'sync_view_recovery',
                  counts: {
                    categories: 0,
                    products: 0,
                    customers: 0,
                    expenses: 0,
                    transactions: 0,
                  },
                })
              } catch (e) {
                console.warn('SyncView auto-stage bootstrap failed:', e)
              }
            }
            const pushRetry = await syncPushStore.pushNow()
            if (pushRetry?.ok) {
              setProgress(85, 'Memuat data Cloud terbaru...')
              await syncPullStore.pullNow()
              await syncPushStore.refreshPendingCount()
              await syncStatusStore.refresh()
              setProgress(100, 'Sinkronisasi selesai!')
              syncFeedback.value = {
                type: 'success',
                message: 'Sinkronisasi berhasil! Semua data offline telah terkirim ke server Cloud.',
              }
              return { ok: true }
            }
          }

          setProgress(75, 'Memuat data Cloud pertama kali...')
          const initial = await syncPullStore.pullNow({ initialCloudRead: true })
          await syncPushStore.refreshPendingCount()
          await syncStatusStore.refresh()

          if (initial?.ok) {
            if (syncPushStore.pendingCount > 0) {
              setProgress(85, 'Mengirim data offline ke server cloud...')
              await syncPushStore.pushNow()
              await syncPushStore.refreshPendingCount()
              await syncStatusStore.refresh()
            }
            setProgress(100, 'Data Cloud berhasil dimuat ke SQLite.')
            syncFeedback.value = {
              type: 'success',
              message:
                'Data Cloud berhasil dimuat ke perangkat dan disimpan di SQLite. Sinkronisasi selesai.',
            }
            return { ok: true }
          }

          result = initial
        }

        await syncPushStore.refreshPendingCount()
        await syncStatusStore.refresh()

        if (result && result.ok === false) {
          syncFeedback.value = buildFailureFeedback(result)
          return result
        }

        setProgress(100, 'Sinkronisasi selesai!')
        syncFeedback.value = {
          type: 'success',
          message: 'Sinkronisasi berhasil! Semua data offline telah terkirim ke server.',
        }
        return { ok: true }
      },
    )
  } catch (err) {
    syncFeedback.value = {
      type: 'error',
      message: err.message || 'Terjadi kesalahan saat melakukan sinkronisasi.',
    }
  } finally {
    isSyncing.value = false
  }
}

async function handlePullNow(opts = {}) {
  if (isSyncing.value || isPulling.value || isClearingCache.value) return
  isPulling.value = true
  syncFeedback.value = null

  try {
    await syncProgressStore.runWithProgress(
      {
        type: 'pull',
        title: 'Tarik Data Cloud',
        description: 'Sedang mengunduh dan menyelaraskan katalog data dari cloud...',
      },
      async (setProgress) => {
        setProgress(25, 'Memeriksa otorisasi ruang kerja cloud...')
        await syncContextGuardStore.check()
        const sources = Array.isArray(syncContextGuardStore.sources)
          ? syncContextGuardStore.sources
          : []
        const hasCatalogBinding =
          sources.includes('push_binding') || sources.includes('pull_binding')
        const isInitial = Boolean(
          (typeof opts === 'object' && opts && opts.initialCloudRead === true) ||
          !hasCatalogBinding,
        )

        setProgress(55, 'Mengunduh data dan menyimpan ke SQLite...')
        const result = await syncPullStore.pullNow({ initialCloudRead: isInitial })
        await syncPushStore.refreshPendingCount()
        await syncStatusStore.refresh()

        if (result && !result.ok) {
          syncFeedback.value = buildFailureFeedback(result, 'Gagal menarik data cloud.')
          return result
        }

        setProgress(100, 'Data Cloud berhasil disimpan!')
        syncFeedback.value = {
          type: 'success',
          message:
            'Data Cloud berhasil dimuat ke perangkat dan disimpan di SQLite. Jumlah data: ' +
            `${result?.applied ?? 0}.`,
        }
        return { ok: true }
      },
    )
  } catch (err) {
    syncFeedback.value = {
      type: 'error',
      message: err.message || 'Gagal menarik data cloud.',
    }
  } finally {
    isPulling.value = false
  }
}

/**
 * Muat ulang data lokal dari Cloud = operasi DESTRUKTIF.
 *
 * Data lokal dihapus lebih dulu, jadi:
 *  1. wajib konfirmasi eksplisit,
 *  2. snapshot data lama disimpan sebelum dihapus,
 *  3. bila pemuatan Cloud gagal, snapshot dikembalikan apa adanya.
 *
 * Sebelumnya tombol ini langsung menghapus data tanpa konfirmasi, sehingga satu
 * kegagalan tarik data membuat seluruh riwayat pengguna hilang.
 */
const showClearConfirm = ref(false)

function requestClearAndPull() {
  if (isAnyBusy.value || !canPullFromCloud.value) return
  showClearConfirm.value = true
}

function cancelClearAndPull() {
  showClearConfirm.value = false
}

async function handleClearAndPull() {
  showClearConfirm.value = false
  if (isSyncing.value || isPulling.value || isClearingCache.value) return

  isClearingCache.value = true
  syncFeedback.value = null

  const adapter = cloudStore.adapter
  let backup = null

  try {
    await syncProgressStore.runWithProgress(
      {
        type: 'reload',
        title: 'Memuat Ulang Data Cloud',
        description: 'Sedang menyiapkan cadangan lokal dan memuat ulang data dari cloud...',
      },
      async (setProgress) => {
        setProgress(15, 'Membuat cadangan pengaman data lokal...')
        backup = await captureLocalSafetyBackup({ adapter })

        setProgress(35, 'Menyiapkan ruang penyimpanan lokal...')
        await clearLocalCache({
          pinia: null,
          adapter,
          scheduler: cloudStore.scheduler,
          resetBusiness: false,
        })
        await syncContextGuardStore.check()

        setProgress(65, 'Mengunduh seluruh data dari Cloud...')
        const pullRes = await syncPullStore.pullNow({ initialCloudRead: true })
        await syncPushStore.refreshPendingCount()
        await syncStatusStore.refresh()

        if (pullRes.ok) {
          const preserved = await preserveUnsyncedDataAfterPull(backup, { adapter })
          clearLocalSafetyBackup()
          setProgress(100, 'Data Cloud berhasil dimuat ulang!')
          syncFeedback.value = {
            type: 'success',
            message:
              preserved && preserved.preservedCount > 0
                ? `Data Cloud berhasil dimuat ulang. ${preserved.preservedCount} transaksi offline yang belum terkirim ke server tetap aman tersimpan!`
                : 'Data Cloud berhasil dimuat ulang dan disimpan di SQLite.',
          }
          await syncPushStore.refreshPendingCount()
          await syncStatusStore.refresh()
          return { ok: true }
        }

        // Pemuatan gagal → kembalikan data yang tadi dihapus.
        setProgress(80, 'Pemuatan gagal, memulihkan data lokal...')
        const restore = await restoreLocalSafetyBackup(backup, { adapter })
        syncFeedback.value = {
          type: 'error',
          code: pullRes.code,
          message: restore.restored
            ? `${pullRes.message || 'Gagal memuat data dari Cloud.'} Data lokal Anda dikembalikan, tidak ada yang hilang.`
            : `${pullRes.message || 'Gagal memuat data dari Cloud.'} ${
                restore.reason === 'EMPTY_SNAPSHOT'
                  ? ''
                  : 'Namun pemulihan otomatis gagal — gunakan Restore Backup dari Pengaturan.'
              }`,
        }
        return pullRes
      },
    )
  } catch (err) {
    const restore = await restoreLocalSafetyBackup(backup, { adapter })
    syncFeedback.value = {
      type: 'error',
      message: `Gagal memuat ulang data: ${err?.message || err}.${
        restore.restored ? ' Data lokal Anda dikembalikan.' : ''
      }`,
    }
  } finally {
    isClearingCache.value = false
  }
}

async function handleRecoverAndPush() {
  if (isAnyBusy.value) return
  isRecovering.value = true
  syncFeedback.value = null

  try {
    await syncProgressStore.runWithProgress(
      {
        type: 'sync',
        title: 'Memulihkan Pengiriman Tertunda',
        description:
          'Sedang memeriksa status pengiriman di server dan menyelesaikan transaksi...',
      },
      async (setProgress) => {
        setProgress(25, 'Memeriksa status di server cloud...')
        try {
          const reconRes = await syncReconciliationStore.reconcile()
          if (reconRes?.outcome === 'COMMITTED') {
            setProgress(100, 'Transaksi berhasil diverifikasi!')
            syncFeedback.value = {
              type: 'success',
              message:
                'Pemulihan berhasil! Transaksi tertunda telah terkonfirmasi tersimpan di Cloud.',
            }
            await syncPushStore.refreshPendingCount()
            await syncStatusStore.refresh()
            return { ok: true }
          }
        } catch (reconErr) {
          console.warn('Reconcile pre-check warning:', reconErr)
        }

        setProgress(60, 'Mengirimkan kembali data transaksi offline...')
        const pushRes = await syncPushStore.pushNow({ force: true, forceReplan: true })
        await syncPushStore.refreshPendingCount()
        await syncStatusStore.refresh()

        if (pushRes?.ok) {
          setProgress(100, 'Sinkronisasi selesai!')
          syncFeedback.value = {
            type: 'success',
            message: 'Pemulihan & sinkronisasi berhasil! Semua data offline telah terkirim.',
          }
          return { ok: true }
        }

        syncFeedback.value = buildFailureFeedback(pushRes)
        return pushRes
      },
    )
  } catch (err) {
    syncFeedback.value = {
      type: 'error',
      message: err?.message || 'Gagal melakukan pemulihan sinkronisasi.',
    }
  } finally {
    isRecovering.value = false
  }
}

async function handleRequeueTransactions() {
  if (isAnyBusy.value) return
  isRequeueing.value = true
  syncFeedback.value = null

  try {
    const res = await syncPushStore.requeueOfflineTransactions()
    if (res && res.ok) {
      if (res.count > 0) {
        syncFeedback.value = {
          type: 'success',
          message: `Berhasil menemukan dan memasukkan ${res.count} data offline (menu & transaksi) ke antrean! Silakan tekan tombol Sync untuk mengirim ke Cloud.`,
        }
      } else {
        syncFeedback.value = {
          type: 'info',
          message: 'Semua data offline (menu & transaksi) sudah ada di antrean atau sudah tersinkronkan ke Cloud.',
        }
      }
    } else {
      syncFeedback.value = {
        type: 'error',
        message: res?.message || 'Gagal memeriksa transaksi offline.',
      }
    }
    await syncPushStore.refreshPendingCount()
    await syncStatusStore.refresh()
  } catch (err) {
    syncFeedback.value = {
      type: 'error',
      message: err?.message || 'Terjadi kesalahan saat memeriksa transaksi offline.',
    }
  } finally {
    isRequeueing.value = false
  }
}

/**
 * Ubah hasil gagal dari service menjadi banner yang bisa ditindaklanjuti.
 * Pesan teknis berbahasa Inggris tidak pernah ditampilkan ke kasir.
 */
function buildFailureFeedback(
  result,
  fallback = 'Sinkronisasi gagal. Pastikan koneksi internet stabil.',
) {
  const code = result?.code

  if (code === 'INITIAL_PULL_ALREADY_IN_PROGRESS') {
    return {
      type: 'info',
      code,
      message: 'Data Cloud sedang dimuat. Tunggu sampai selesai — data akan tampil otomatis.',
    }
  }

  if (code === 'SYNC_BOOTSTRAP_REQUIRED') {
    return {
      type: 'info',
      code,
      message: 'Sinkronisasi awal data offline telah disiapkan. Silakan coba tekan "Sync" kembali untuk mengirim ke server.',
    }
  }

  if (code === 'SYNC_BUSINESS_NOT_BOUND') {
    return {
      type: 'error',
      code,
      message:
        'Perangkat ini belum memuat data Cloud. Tekan "Muat Data Cloud" untuk mengunduh dan menyimpannya ke SQLite.',
    }
  }

  if (code === 'CLOUD_INITIALIZATION_WORKSPACE_NOT_EMPTY') {
    return {
      type: 'error',
      code,
      message:
        'Data lokal masih ada, jadi data Cloud tidak dimuat agar tidak menimpa. Data Anda aman — gunakan "Muat ulang dari Cloud" hanya jika Anda yakin ingin menggantinya.',
    }
  }

  return { type: 'error', code, message: describeSyncFailure(result, fallback) }
}

function handleOpenSettingsCloud() {
  router.push({ name: 'settings', query: { section: 'cloud' } })
}

function handleBack() {
  router.back()
}
</script>

<template>
  <div class="mx-auto max-w-3xl space-y-4 pb-28 sm:pb-16" data-testid="sync-page">
    <!-- Header + Inline Online Status Pill -->
    <header
      class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
      data-testid="sync-status-card"
    >
      <div class="flex items-start gap-3 min-w-0">
        <button
          type="button"
          data-testid="sync-back-btn"
          class="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-zinc-200/90 bg-white text-ink-primary shadow-2xs transition hover:bg-zinc-50 active:scale-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 cursor-pointer dark:border-slate-700 dark:bg-slate-800 dark:text-white"
          aria-label="Kembali"
          @click="handleBack"
        >
          <AppIcon name="chevron-left" class="h-4 w-4" />
        </button>
        <div class="min-w-0">
          <h2 class="truncate text-2xl font-bold tracking-tight text-ink-primary dark:text-white">
            Koneksi &amp; Sinkronisasi
          </h2>
          <p class="mt-0.5 text-sm text-ink-secondary">
            Status server Cloud, akun tertaut, dan kesiapan perangkat.
          </p>
        </div>
      </div>

      <div class="flex items-center justify-end pl-12 sm:pl-0 shrink-0">
        <span
          class="inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-semibold"
          :class="
            isOnline
              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/70 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/50'
              : 'bg-zinc-100 text-zinc-600 border border-zinc-200/80 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700'
          "
          data-testid="connection-status-badge"
        >
          <span
            class="h-2 w-2 rounded-full"
            :class="isOnline ? 'bg-emerald-500 animate-pulse' : 'bg-zinc-400'"
          />
          <span data-testid="connection-status-title">
            {{ isOnline ? (isCloudLinked ? 'Online · Terhubung' : 'Online · Belum Login') : 'Offline · Mode Lokal' }}
          </span>
        </span>
      </div>
    </header>

    <!-- Cloud Account & Workspace Card -->
    <BaseCard
      class="space-y-4 !rounded-2xl !border-zinc-200/90 !p-5 sm:!p-6 dark:!border-slate-800"
      data-testid="sync-cloud-account-card"
    >
      <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div class="flex items-start gap-3.5 min-w-0">
          <span
            class="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary dark:bg-indigo-500/15 dark:text-indigo-400"
          >
            <svg
              v-if="isCloudLinked"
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
            <AppIcon v-else name="cloud" class="h-5 w-5" />
          </span>
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <h4 class="text-base font-bold text-ink-primary dark:text-white">
                Akun Cloud &amp; Outlet
              </h4>
              <span
                class="rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide"
                :class="
                  isCloudLinked
                    ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                    : 'bg-zinc-100 text-zinc-600 dark:bg-slate-800 dark:text-slate-300'
                "
                data-testid="cloud-link-badge"
              >
                {{ isCloudLinked ? 'Tertaut' : 'Belum Tertaut' }}
              </span>
            </div>
            <p class="mt-0.5 text-xs text-ink-secondary">
              Integrasi dashboard &amp; multi-perangkat
            </p>
          </div>
        </div>

        <button
          type="button"
          data-testid="btn-sync-open-settings"
          class="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-zinc-200/90 bg-white px-3.5 text-xs font-semibold text-ink-primary shadow-2xs transition hover:bg-zinc-50 active:scale-[0.98] cursor-pointer dark:border-slate-700 dark:bg-slate-800 dark:text-white"
          @click="handleOpenSettingsCloud"
        >
          <AppIcon name="settings" class="h-3.5 w-3.5 text-ink-secondary" />
          <span>Buka Pengaturan</span>
        </button>
      </div>

      <!-- If Authenticated: Clean 2x2 Grid -->
      <div
        v-if="cloudStore.isAuthenticated"
        class="grid grid-cols-1 gap-4 border-t border-zinc-200/80 pt-4 sm:grid-cols-2 dark:border-slate-800"
      >
        <div class="min-w-0">
          <p class="text-xs font-medium text-ink-secondary">Email Akun</p>
          <p
            class="mt-1 truncate text-sm font-bold text-ink-primary dark:text-white"
            data-testid="cloud-user-email"
          >
            {{ cloudStore.user?.email || '-' }}
          </p>
        </div>
        <div class="min-w-0">
          <p class="text-xs font-medium text-ink-secondary">Bisnis</p>
          <p
            class="mt-1 truncate text-sm font-bold text-ink-primary dark:text-white"
            data-testid="cloud-business-name"
          >
            {{ cloudStore.selectedBusiness?.name || '-' }}
          </p>
        </div>
        <div class="min-w-0">
          <p class="text-xs font-medium text-ink-secondary">Outlet Tertaut</p>
          <p
            class="mt-1 truncate text-sm font-bold text-ink-primary dark:text-white"
            data-testid="cloud-outlet-name"
          >
            {{ cloudStore.selectedOutlet?.name || '-' }}
          </p>
        </div>
        <div class="min-w-0">
          <p class="text-xs font-medium text-ink-secondary">Paket Langganan</p>
          <p
            class="mt-1 text-sm font-bold text-primary dark:text-indigo-400"
            data-testid="cloud-subscription-tier"
          >
            {{ subscriptionStore.isPremium ? 'Premium' : 'Free' }}
          </p>
        </div>
      </div>

      <!-- If Not Authenticated -->
      <div
        v-else
        class="border-t border-zinc-200/80 pt-4 text-xs text-ink-secondary space-y-1 dark:border-slate-800"
      >
        <p class="font-semibold text-ink-primary dark:text-white">Belum terhubung ke Akun Cloud</p>
        <p>
          Silakan login ke Akun Cloud melalui menu Pengaturan untuk menyinkronkan data antar
          perangkat dan dashboard web.
        </p>
      </div>
    </BaseCard>

    <!-- Cloud Readiness Checklist -->
    <BaseCard
      class="space-y-4 !rounded-2xl !border-zinc-200/90 !p-5 sm:!p-6 dark:!border-slate-800"
      data-testid="sync-readiness-card"
    >
      <div class="flex items-start justify-between gap-3">
        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-2">
            <h4 class="text-base font-bold text-ink-primary dark:text-white">
              Kesiapan Sinkronisasi
            </h4>
            <span
              class="shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide"
              :class="
                isSyncReady
                  ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                  : 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
              "
              data-testid="sync-readiness-badge"
            >
              {{
                isSyncReady
                  ? `${readinessRows.length}/${readinessRows.length} Siap`
                  : `${missingRequirements.length} Belum Siap`
              }}
            </span>
          </div>
          <p class="mt-0.5 text-xs text-ink-secondary">
            {{
              isSyncReady
                ? 'Semua syarat untuk kirim dan tarik data Cloud sudah terpenuhi.'
                : 'Syarat agar tarik dan kirim data Cloud dapat berjalan'
            }}
          </p>
        </div>

        <button
          type="button"
          class="shrink-0 text-xs font-semibold text-primary hover:underline cursor-pointer dark:text-indigo-400"
          @click="showReadinessList = !showReadinessList"
        >
          {{ showReadinessList ? 'Sembunyikan' : 'Lihat' }}
        </button>
      </div>

      <ul
        v-show="showReadinessList"
        class="grid grid-cols-1 gap-x-6 gap-y-2.5 border-t border-zinc-200/80 pt-4 sm:grid-cols-2 dark:border-slate-800"
        data-testid="sync-readiness-list"
      >
        <li
          v-for="row in readinessRows"
          :key="row.key"
          :data-testid="`sync-requirement-${row.key}`"
          :data-satisfied="row.ok ? 'true' : 'false'"
          class="flex items-start gap-2.5"
        >
          <span
            class="mt-0.5 flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full border text-[10px] font-bold"
            :class="
              row.ok
                ? 'border-emerald-500/70 text-emerald-600 dark:border-emerald-400/60 dark:text-emerald-400'
                : 'border-rose-400 bg-rose-50 text-rose-600 dark:border-rose-700 dark:bg-rose-950/50 dark:text-rose-400'
            "
            aria-hidden="true"
          >
            {{ row.ok ? '✓' : '!' }}
          </span>
          <div class="min-w-0">
            <p class="text-xs font-medium text-ink-primary dark:text-slate-200">{{ row.label }}</p>
            <p v-if="!row.ok" class="mt-0.5 text-[11px] leading-relaxed text-ink-secondary">
              {{ row.hint }}
            </p>
            <p
              v-if="!row.ok && row.key === 'device_registration'"
              class="mt-0.5 break-all font-mono text-[11px] text-ink-secondary"
              data-testid="sync-device-identifier"
            >
              ID perangkat: {{ deviceIdentifierLabel }}
            </p>
          </div>
        </li>
      </ul>

      <div
        v-if="!isSyncReady"
        class="flex flex-wrap items-center gap-2 border-t border-zinc-200/80 pt-3 dark:border-slate-800"
      >
        <BaseButton
          v-if="needsWorkspaceAlignment"
          size="sm"
          variant="primary"
          data-testid="btn-sync-align-workspace"
          :disabled="isAnyBusy"
          :loading="isAligningWorkspace"
          @click="handleAlignWorkspace"
        >
          Selaraskan Ruang Kerja Cloud
        </BaseButton>
        <BaseButton
          v-if="isDeviceMissing"
          size="sm"
          data-testid="btn-sync-pair-device"
          @click="openPairingModal"
        >
          Pasangkan Perangkat (Kode 4 Digit)
        </BaseButton>
        <BaseButton
          size="sm"
          variant="secondary"
          data-testid="btn-sync-fix-readiness"
          @click="handleOpenSettingsCloud"
        >
          Buka Pengaturan Cloud
        </BaseButton>
      </div>
      <p
        v-else-if="!requiresDevicePairing"
        class="border-t border-zinc-200/80 pt-3 text-xs leading-relaxed text-ink-secondary dark:border-slate-800"
        data-testid="sync-owner-no-pairing-note"
      >
        Perangkat owner terhubung otomatis saat sinkronisasi tanpa perlu kode pairing.
      </p>
    </BaseCard>

    <!-- Manual Sync Action Panel -->
    <BaseCard class="space-y-4" data-testid="sync-action-panel">
      <div class="flex items-start justify-between gap-3">
        <div>
          <h4 class="text-base font-bold text-ink-primary">Aksi Sinkronisasi</h4>
          <p class="text-xs text-ink-secondary mt-0.5">
            Kirim perubahan data penjualan dan stok ke server
          </p>
        </div>

        <div class="text-right">
          <span
            class="inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold"
            :class="syncBadgeClass"
            data-testid="pending-data-badge"
          >
            {{ syncBadgeLabel }}
          </span>
        </div>
      </div>

      <div class="rounded-2xl border border-zinc-200/80 bg-surface/70 p-4 space-y-2">
        <div class="flex items-center justify-between text-xs">
          <span class="text-ink-secondary">Data lokal belum terkirim:</span>
          <div class="flex items-center gap-2">
            <span
              class="font-mono font-bold text-ink-primary text-sm"
              data-testid="pending-count-value"
            >
              {{ pendingCount }}
            </span>
            <button
              v-if="pendingCount > 0"
              type="button"
              class="rounded-lg bg-sky-50 px-2 py-0.5 text-[11px] font-bold text-sky-700 border border-sky-200/70 hover:bg-sky-100 transition cursor-pointer dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800"
              data-testid="btn-view-pending-details"
              @click="showPendingDetailsModal = true"
            >
              Lihat Rincian →
            </button>
          </div>
        </div>
        <div class="flex items-center justify-between text-xs border-t border-zinc-200/50 pt-2">
          <span class="text-ink-secondary">Terakhir disinkronkan:</span>
          <span class="font-medium text-ink-primary" data-testid="last-sync-time">
            {{ lastSyncFormatted }}
          </span>
        </div>
      </div>

      <!-- Feedback alert -->
      <div
        v-if="syncFeedback"
        class="rounded-2xl p-3 text-xs flex flex-col gap-2"
        :class="
          syncFeedback.type === 'error'
            ? 'bg-danger/10 text-danger'
            : syncFeedback.type === 'info'
              ? 'bg-amber-50 text-amber-800 border border-amber-200/70'
              : 'bg-emerald-50 text-emerald-800 border border-emerald-200/60'
        "
        data-testid="sync-feedback-banner"
      >
        <div class="flex items-center gap-2">
          <span class="text-sm font-bold">{{
            syncFeedback.type === 'error' ? '!' : syncFeedback.type === 'info' ? 'i' : '✓'
          }}</span>
          <span class="flex-1">{{ syncFeedback.message }}</span>
        </div>
        <div
          v-if="syncFeedback.code === 'SYNC_BUSINESS_NOT_BOUND' && canPullFromCloud"
          class="mt-1"
        >
          <BaseButton
            size="sm"
            data-testid="btn-load-cloud-data"
            :disabled="isAnyBusy"
            @click="handlePullNow({ initialCloudRead: true })"
          >
            <span v-if="isPulling">Memuat data Cloud...</span>
            <span v-else>Muat Data Cloud</span>
          </BaseButton>
        </div>
      </div>

      <!-- Trigger Button -->
      <div>
        <BaseButton
          block
          data-testid="btn-sync-now"
          :disabled="isSyncing || (!isOnline && !cloudStore.isLinked)"
          @click="handleSyncNow"
        >
          <span v-if="isSyncing" class="flex items-center justify-center gap-2">
            <span
              class="h-4 w-4 rounded-full border-2 border-white/30 border-t-white animate-spin"
            />
            <span>Sinkronisasi...</span>
          </span>
          <span v-else class="flex items-center justify-center gap-2">
            <AppIcon name="sync" class="h-4 w-4" />
            <span>Sinkronkan Sekarang</span>
          </span>
        </BaseButton>

        <div v-if="canPullFromCloud" class="mt-2.5 flex flex-col gap-2">
          <BaseButton
            variant="secondary"
            block
            data-testid="btn-pull-cloud"
            :disabled="
              isPulling || isSyncing || isClearingCache || (!isOnline && !cloudStore.isLinked)
            "
            @click="handlePullNow"
          >
            <span v-if="isPulling" class="flex items-center justify-center gap-2">
              <span
                class="h-4 w-4 rounded-full border-2 border-primary/30 border-t-primary animate-spin"
              />
              <span>Mengunduh...</span>
            </span>
            <span v-else class="flex items-center justify-center gap-2">
              <AppIcon name="download" class="h-4 w-4" />
              <span>Tarik Data Cloud</span>
            </span>
          </BaseButton>

            <!-- Bantuan & Opsi Pemulihan Lanjutan (Collapsible) -->
            <div class="mt-1 pt-2 border-t border-zinc-100 dark:border-slate-800">
              <button
                type="button"
                class="w-full flex items-center justify-between text-xs font-medium text-ink-secondary hover:text-ink-primary transition py-1.5 cursor-pointer"
                @click="showAdvancedSyncOptions = !showAdvancedSyncOptions"
              >
                <span>Bantuan &amp; Opsi Pemulihan Lanjutan</span>
                <span class="text-xs font-bold text-ink-secondary">{{ showAdvancedSyncOptions ? '▲ Tutup' : '▼ Buka' }}</span>
              </button>

              <div v-show="showAdvancedSyncOptions" class="mt-2.5 flex flex-col gap-2.5">
                <!-- Opsi 1: Antrekan Ulang Transaksi Offline -->
                <div class="rounded-xl border border-zinc-200/80 bg-zinc-50/60 p-3 space-y-2 dark:border-slate-800 dark:bg-slate-800/40">
                  <div>
                    <h5 class="text-xs font-bold text-ink-primary dark:text-white">Antrekan Ulang Transaksi</h5>
                    <p class="text-[11px] text-ink-secondary mt-0.5 leading-relaxed">
                      Kirim kembali data penjualan offline lokal yang belum tercatat ke server.
                    </p>
                  </div>
                  <BaseButton
                    variant="outline"
                    size="sm"
                    block
                    class="h-8 text-xs font-semibold"
                    data-testid="btn-requeue-offline"
                    :disabled="isAnyBusy"
                    @click="handleRequeueTransactions"
                  >
                    <span v-if="isRequeueing" class="flex items-center justify-center gap-1.5">
                      <span class="h-3.5 w-3.5 rounded-full border-2 border-primary/30 border-t-primary animate-spin" />
                      <span>Memeriksa...</span>
                    </span>
                    <span v-else class="flex items-center justify-center gap-1.5">
                      <AppIcon name="refresh" class="h-3.5 w-3.5 shrink-0" />
                      <span>Antrekan Ulang</span>
                    </span>
                  </BaseButton>
                </div>

                <!-- Opsi 2: Pulihkan Data Offline ke Cloud -->
                <div class="rounded-xl border border-amber-200/80 bg-amber-50/50 p-3 space-y-2 dark:border-amber-900/40 dark:bg-amber-950/20">
                  <div>
                    <h5 class="text-xs font-bold text-amber-900 dark:text-amber-200">Pulihkan Data Offline</h5>
                    <p class="text-[11px] text-amber-700 dark:text-amber-300/80 mt-0.5 leading-relaxed">
                      Gabungkan data transaksi offline lokal ke akun Cloud saat ini.
                    </p>
                  </div>
                  <BaseButton
                    variant="outline"
                    size="sm"
                    block
                    class="h-8 text-xs font-semibold border-amber-400 bg-white text-amber-800 hover:bg-amber-100/70 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-300"
                    data-testid="btn-restore-offline-action"
                    :disabled="isAnyBusy"
                    :loading="isRestoringWorkspace"
                    @click="handleRestoreWorkspaceData('local:default')"
                  >
                    <span class="flex items-center justify-center gap-1.5">
                      <AppIcon name="download" class="h-3.5 w-3.5 shrink-0" />
                      <span>Pulihkan Data</span>
                    </span>
                  </BaseButton>
                </div>

                <!-- Opsi 3: Muat Ulang dari Cloud -->
                <div class="rounded-xl border border-rose-100 bg-rose-50/40 p-3 space-y-2 dark:border-rose-950/60 dark:bg-rose-950/15">
                  <div>
                    <h5 class="text-xs font-bold text-rose-900 dark:text-rose-200">Muat Ulang dari Cloud</h5>
                    <p class="text-[11px] text-rose-700/80 dark:text-rose-300/80 mt-0.5 leading-relaxed">
                      Bersihkan cache lokal dan unduh ulang seluruh data terbaru dari server.
                    </p>
                  </div>
                  <BaseButton
                    variant="ghost"
                    size="sm"
                    block
                    class="h-8 text-xs font-semibold text-danger border border-rose-200/80 bg-white hover:bg-danger/10 dark:border-rose-900/60 dark:bg-slate-900"
                    data-testid="btn-manual-clear-cache"
                    :disabled="isAnyBusy"
                    @click="requestClearAndPull"
                  >
                    <span v-if="isClearingCache">Memuat ulang...</span>
                    <span v-else class="flex items-center justify-center gap-1.5">
                      <AppIcon name="refresh" class="h-3.5 w-3.5 shrink-0" />
                      <span>Muat ulang dari Cloud</span>
                    </span>
                  </BaseButton>
                </div>
              </div>
            </div>
        </div>

        <p
          v-else
          class="mt-3 rounded-2xl bg-surface px-3 py-2 text-center text-[11px] leading-relaxed text-ink-secondary"
          data-testid="sync-free-plan-note"
        >
          Paket Free: data hanya tersimpan di perangkat ini. Tarik data Cloud tidak tersedia —
          aktifkan paket Cloud untuk menyinkronkan antar perangkat.
        </p>

        <p v-if="!isOnline" class="text-center text-[11px] text-zinc-400 mt-2">
          Perangkat sedang offline. Sambungkan WiFi atau data seluler untuk sinkronisasi.
        </p>
      </div>
    </BaseCard>

    <!-- Auto-Sync Toggle Card -->
    <BaseCard class="space-y-3" data-testid="auto-sync-card">
      <label class="flex cursor-pointer items-center justify-between gap-4">
        <div>
          <span class="block text-sm font-bold text-ink-primary">Sinkronisasi Otomatis</span>
          <span class="mt-0.5 block text-xs leading-relaxed text-ink-secondary">
            Otomatis sinkronkan data ketika perangkat terhubung ke internet.
          </span>
        </div>
        <input
          v-model="autoSyncDraft"
          data-testid="auto-sync-switch"
          type="checkbox"
          role="switch"
          class="size-5 shrink-0 accent-primary cursor-pointer"
          @change="handleToggleAutoSync"
        />
      </label>
    </BaseCard>

    <!-- Local Offline Data Summary Card -->
    <BaseCard class="space-y-3" data-testid="local-data-summary-card">
      <div>
        <h4 class="text-sm font-bold text-ink-primary">Ringkasan Data Lokal Perangkat</h4>
        <p class="text-xs text-ink-secondary">Data tersimpan di penyimpanan lokal SQLite HP</p>
      </div>

      <div class="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div class="rounded-2xl bg-surface p-3 text-center">
          <p class="text-[10px] font-medium uppercase tracking-wider text-ink-secondary">
            Transaksi
          </p>
          <p
            class="mt-1 font-mono text-base font-bold text-ink-primary"
            data-testid="local-tx-count"
          >
            {{ transactionStore.items.length }}
          </p>
        </div>
        <div class="rounded-2xl bg-surface p-3 text-center">
          <p class="text-[10px] font-medium uppercase tracking-wider text-ink-secondary">
            Entri Kas
          </p>
          <p
            class="mt-1 font-mono text-base font-bold text-ink-primary"
            data-testid="local-cash-count"
          >
            {{ cashStore.entries.length }}
          </p>
        </div>
        <div class="rounded-2xl bg-surface p-3 text-center">
          <p class="text-[10px] font-medium uppercase tracking-wider text-ink-secondary">
            Produk/Layanan
          </p>
          <p
            class="mt-1 font-mono text-base font-bold text-ink-primary"
            data-testid="local-product-count"
          >
            {{ productStore.products.length }}
          </p>
        </div>
        <div class="rounded-2xl bg-surface p-3 text-center">
          <p class="text-[10px] font-medium uppercase tracking-wider text-ink-secondary">
            Pelanggan
          </p>
          <p
            class="mt-1 font-mono text-base font-bold text-ink-primary"
            data-testid="local-customer-count"
          >
            {{ customerStore.customers.length }}
          </p>
        </div>
      </div>

      <!-- Diagnostik ruang kerja: menjelaskan "data hilang" yang sebenarnya
           hanya berada di ruang kerja lain. -->
      <div
        v-if="workspaceFootprint"
        class="space-y-2 border-t border-zinc-200/60 pt-3 text-[11px] text-ink-secondary dark:border-slate-700/50"
        data-testid="workspace-footprint"
      >
        <p>
          Ruang kerja aktif:
          <span class="font-mono font-semibold text-ink-primary">{{
            workspaceFootprint.active || '—'
          }}</span>
        </p>

        <div
          v-if="workspaceFootprint.others.length > 0"
          class="rounded-xl border border-amber-200 bg-amber-50 p-2.5 leading-relaxed text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200"
          data-testid="workspace-other-data"
        >
          <p class="font-semibold">Data dari ruang kerja lain masih tersimpan</p>
          <ul class="mt-1 list-disc pl-4">
            <li v-for="other in workspaceFootprint.others" :key="other.id">
              <span class="font-mono">{{ other.id }}</span> — {{ other.name }}:
              {{ other.products }} produk, {{ other.transactions }} transaksi,
              {{ other.customers }} pelanggan
            </li>
          </ul>
          <p class="mt-1">
            Data tersebut tidak hilang, hanya tidak sedang aktif di ruang kerja ini. Anda dapat memulihkan dan menggabungkan data tersebut ke akun saat ini.
          </p>
          <div v-if="workspaceRestoreFeedback" class="mt-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
            {{ workspaceRestoreFeedback }}
          </div>
          <div v-else class="mt-2.5 flex flex-wrap gap-2">
            <BaseButton
              size="sm"
              variant="primary"
              :loading="isRestoringWorkspace"
              @click="handleRestoreWorkspaceData(workspaceFootprint.others[0].id)"
            >
              <AppIcon name="download" class="mr-1.5 size-3.5" />
              Pulihkan Data ke Akun Ini
            </BaseButton>
          </div>
        </div>
      </div>
    </BaseCard>

    <DevicePairingModal
      :open="isPairingModalOpen"
      :business-name="cloudStore.selectedBusiness?.name || ''"
      @close="closePairingModal"
      @paired="handleDevicePaired"
    />

    <BaseModal
      :open="showClearConfirm"
      title="Muat ulang data dari Cloud?"
      data-testid="clear-cloud-confirm"
      @close="cancelClearAndPull"
    >
      <div class="space-y-4">
        <div
          v-if="pendingCount > 0 || syncStatusStore.hasInflight || syncStatusStore.reconciliationRequired"
          class="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-200"
          data-testid="clear-warning-pending-alert"
        >
          <div class="flex items-center gap-1.5 font-bold text-amber-800 dark:text-amber-300">
            <span>⚠️</span>
            <span>Perhatian: Ada Data/Transaksi Belum Tersinkron</span>
          </div>
          <p class="mt-1 leading-relaxed">
            Terdapat {{ pendingCount }} data atau transaksi lokal yang belum terkirim ke Cloud (atau tertunda karena jaringan). Sistem proteksi kami akan mengamankan dan mempertahankan transaksi offline Anda, namun disarankan untuk menekan <strong>Sync</strong> atau <strong>Pulihkan</strong> terlebih dahulu.
          </p>
        </div>
        <p class="text-sm leading-relaxed text-ink-secondary">
          Data lokal di perangkat ini (<span class="font-semibold text-ink-primary"
            >produk, transaksi, pelanggan, kas, dan shift</span
          >) akan dihapus lebih dulu, lalu diunduh ulang dari Cloud.
        </p>
        <p class="text-xs leading-relaxed text-ink-secondary">
          Gunakan hanya jika Anda yakin data di Cloud sudah lengkap. Sebelum menghapus, aplikasi
          menyimpan snapshot lokal dan akan mempertahankan transaksi offline yang belum terkirim.
        </p>
        <div class="flex items-center justify-end gap-2">
          <BaseButton
            variant="ghost"
            size="sm"
            data-testid="btn-cancel-clear-and-pull"
            @click="cancelClearAndPull"
          >
            Batal
          </BaseButton>
          <BaseButton
            variant="danger"
            size="sm"
            data-testid="btn-confirm-clear-and-pull"
            :disabled="isAnyBusy"
            @click="handleClearAndPull"
          >
            Hapus &amp; Muat Ulang
          </BaseButton>
        </div>
      </div>
    </BaseModal>

    <!-- Modal Rincian Data Pending -->
    <SyncPendingDetailsModal v-model="showPendingDetailsModal" />
  </div>
</template>
