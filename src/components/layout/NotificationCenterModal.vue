<script setup>
import { computed, ref, watch } from 'vue'
import { useRouter } from 'vue-router'

import BaseButton from '@/components/base/BaseButton.vue'
import { useBusinessStore } from '@/stores/businessStore'
import { useCloudSessionStore } from '@/stores/cloudSessionStore'
import { useSyncPullStore } from '@/stores/syncPullStore'
import { useSyncPushStore } from '@/stores/syncPushStore'
import { useSyncStatusStore } from '@/stores/syncStatusStore'
import { useSyncOrchestratorStore } from '@/stores/syncOrchestratorStore'

const props = defineProps({
  isOpen: {
    type: Boolean,
    default: false,
  },
})

const emit = defineEmits(['close'])

const router = useRouter()
const businessStore = useBusinessStore()
const cloudStore = useCloudSessionStore()
const syncPushStore = useSyncPushStore()
const syncPullStore = useSyncPullStore()
const syncStatusStore = useSyncStatusStore()
const syncOrchestratorStore = useSyncOrchestratorStore()

const isSyncing = ref(false)
const syncFeedback = ref('')
const syncNeedsLogin = ref(false)

watch(
  () => props.isOpen,
  async (open) => {
    if (open) {
      syncNeedsLogin.value = !cloudStore.isAuthenticated
      try {
        await syncPushStore.refreshPendingCount()
        await syncStatusStore.refresh()
      } catch {
        // non-blocking
      }
    }
  },
  { immediate: true },
)

const isCloudAuthenticated = computed(() => Boolean(cloudStore.isAuthenticated))

const needsCloudLogin = computed(() => {
  return !isCloudAuthenticated.value || syncNeedsLogin.value
})

const isCloudInactive = computed(() => {
  return Boolean(isCloudAuthenticated.value && cloudStore.cloudAccess !== true)
})

const isCloudMode = computed(() => {
  return Boolean(
    isCloudAuthenticated.value &&
      cloudStore.cloudAccess === true &&
      (businessStore.mode === 'cloud' || (cloudStore.isLinked && cloudStore.hasCloudAccess)),
  )
})

const pendingCount = computed(() => {
  return (
    syncPushStore.pendingCount ||
    syncStatusStore.pendingCount ||
    0
  )
})

async function handleManualSync() {
  if (isSyncing.value) return
  isSyncing.value = true
  syncFeedback.value = ''

  try {
    if (
      cloudStore.isAuthenticated &&
      (!cloudStore.isOperationalCloudAccess || !cloudStore.selectedOutlet) &&
      typeof cloudStore.refreshContext === 'function'
    ) {
      try {
        await cloudStore.refreshContext()
      } catch {
        // non-blocking
      }
    }

    if (cloudStore.adapter) {
      if (typeof cloudStore.adapter.loadSyncPullBinding === 'function') {
        try {
          const pb = await cloudStore.adapter.loadSyncPullBinding()
          if (pb?.deviceIdentifier && pb.deviceIdentifier.trim()) {
            cloudStore.deviceIdentifier = pb.deviceIdentifier.trim()
          }
        } catch {
          // non-blocking
        }
      }
      if (!cloudStore.deviceIdentifier && typeof cloudStore.ensureDeviceIdentifier === 'function') {
        try {
          await cloudStore.ensureDeviceIdentifier()
        } catch {
          // non-blocking
        }
      }
    }

    let res = null
    if (syncOrchestratorStore && typeof syncOrchestratorStore.syncAll === 'function') {
      res = await syncOrchestratorStore.syncAll()
    } else {
      const pushRes = await syncPushStore.pushNow()
      const pullRes = await syncPullStore.pullNow()
      res = {
        ok: pushRes?.ok !== false && pullRes?.ok !== false,
        code: pushRes?.code || pullRes?.code,
        error: pushRes?.error || pullRes?.error,
        message: pushRes?.message || pullRes?.message,
      }
    }

    // Explicit manual sync should clear a stale 403 rejection marker and retry
    // against the server (background auto-sync still keeps its anti-loop guard).
    const isRejectedPendingContext =
      res?.ok === false &&
      (res.code === 'SYNC_ENVELOPE_REJECTED_PENDING_CONTEXT_CHANGE' ||
        res.push?.code === 'SYNC_ENVELOPE_REJECTED_PENDING_CONTEXT_CHANGE')

    if (isRejectedPendingContext) {
      const pushRes = await syncPushStore.pushNow({ force: true, forceReplan: true })
      const pullRes = pushRes?.ok !== false ? await syncPullStore.pullNow() : null
      res = {
        ok: pushRes?.ok !== false && (!pullRes || pullRes?.ok !== false),
        code: pushRes?.ok === false ? pushRes?.code : pullRes?.code,
        error: pushRes?.ok === false ? pushRes?.error : pullRes?.error,
        message: pushRes?.ok === false ? pushRes?.message : pullRes?.message,
      }
    }

    if (
      res?.ok === false &&
      (res.code === 'SYNC_BUSINESS_NOT_BOUND' || res.code === 'SYNC_BOOTSTRAP_REQUIRED')
    ) {
      const activeAdapter = cloudStore.adapter?.value || cloudStore.adapter
      if (activeAdapter && typeof activeAdapter.saveSyncBootstrapState === 'function') {
        try {
          let devId = cloudStore.deviceIdentifier
          if (!devId && typeof cloudStore.ensureDeviceIdentifier === 'function') {
            devId = await cloudStore.ensureDeviceIdentifier().catch(() => null)
          }
          if (!devId && typeof activeAdapter.loadDeviceIdentifier === 'function') {
            devId = await activeAdapter.loadDeviceIdentifier().catch(() => null)
          }
          if (devId && devId !== 'null' && devId !== 'undefined') {
            await activeAdapter.saveSyncBootstrapState({
              version: 1,
              businessId: Number(cloudStore.selectedBusiness?.id),
              outletId: Number(cloudStore.selectedOutlet?.id || 1),
              deviceIdentifier: String(devId).trim(),
              registeredDeviceId: cloudStore.registeredDeviceId ? Number(cloudStore.registeredDeviceId) : null,
              status: 'staged',
              stagedAt: new Date().toISOString(),
              source: 'notification_modal_recovery',
              counts: { categories: 0, products: 0, transactions: 0 },
            })
          }
        } catch {
          // non-blocking
        }
      }
      const pushRes = await syncPushStore.pushNow()
      const pullRes = await syncPullStore.pullNow()
      res = {
        ok: pushRes?.ok !== false && pullRes?.ok !== false,
        error: pushRes?.error || pullRes?.error,
        message: pushRes?.message || pullRes?.message,
      }
    }

    await syncPushStore.refreshPendingCount()
    await syncStatusStore.refresh()

    if (res?.ok !== false) {
      syncNeedsLogin.value = false
      syncFeedback.value = 'Sinkronisasi berhasil! Semua data offline telah terkirim ke server.'
    } else {
      const rawMsg = res?.message || res?.error?.message || ''
      const errCode = res?.code || res?.error?.code || ''
      const httpStatus = res?.error?.status ?? res?.status ?? null
      const missingAuth =
        !cloudStore.isAuthenticated ||
        httpStatus === 401 ||
        errCode === 'UNAUTHENTICATED' ||
        errCode === 'TOKEN_EXPIRED' ||
        errCode === 'AUTH_REQUIRED' ||
        rawMsg.includes('Masuk akun Cloud') ||
        (errCode === 'PRECONDITION_FAILED' && !cloudStore.isAuthenticated)
      syncNeedsLogin.value = missingAuth

      if (
        rawMsg.includes('SYNC_CONTEXT') ||
        rawMsg.includes('DEVICE_IDENTIFIER_MISMATCH') ||
        rawMsg.includes('context guard')
      ) {
        syncFeedback.value = 'Sinkronisasi sedang diselaraskan dengan server. Buka menu Sinkronisasi jika kendala berlanjut.'
      } else {
        syncFeedback.value = rawMsg || 'Sinkronisasi selesai dengan beberapa penyesuaian.'
      }
    }
  } catch (err) {
    syncFeedback.value = 'Gagal melakukan sinkronisasi. Periksa koneksi internet Anda.'
  } finally {
    isSyncing.value = false
    if (!syncNeedsLogin.value) {
      setTimeout(() => {
        syncFeedback.value = ''
      }, 4000)
    }
  }
}

function goToCloudLogin() {
  emit('close')
  router.push('/cloud')
}

function goToSubscription() {
  emit('close')
  router.push({ name: cloudStore.isLinked ? 'my-subscription' : 'subscription' })
}

function goToSyncMenu() {
  emit('close')
  router.push('/sync')
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="isOpen"
      data-testid="notification-center-modal"
      class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs transition-opacity"
    >
      <!-- Backdrop dismiss -->
      <div class="fixed inset-0" @click="emit('close')" />

      <!-- Centered Modal Panel -->
      <div
        class="relative z-10 w-full max-w-md max-h-[85vh] overflow-y-auto rounded-3xl bg-white p-5 shadow-2xl dark:bg-[#121927] border border-zinc-200/80 dark:border-slate-800 space-y-4"
      >
        <!-- Header -->
        <div class="flex items-center justify-between border-b border-zinc-100 pb-3 dark:border-slate-800/80">
          <div class="flex items-center gap-2.5">
            <div
              class="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-[#0c182a] to-[#1e293b] text-sky-400 shadow-sm border border-slate-700"
            >
              <svg class="h-5 w-5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  d="M14.857 17.082a23.848 23.848 0 005.454-1.31A8.967 8.967 0 0118 9.75v-.7V9A6 6 0 006 9v.75a8.967 8.967 0 01-2.312 6.022c1.733.64 3.56 1.085 5.455 1.31m5.714 0a24.255 24.255 0 01-5.714 0m5.714 0a3 3 0 11-5.714 0"
                />
              </svg>
            </div>
            <div>
              <h3 class="text-base font-bold text-ink-primary dark:text-white">Pusat Notifikasi & Status</h3>
              <p class="text-xs text-ink-secondary dark:text-slate-400">Status sinkronisasi & informasi sistem</p>
            </div>
          </div>

          <button
            type="button"
            class="flex h-8 w-8 items-center justify-center rounded-xl text-zinc-400 hover:bg-zinc-100 hover:text-zinc-600 dark:hover:bg-slate-800 dark:hover:text-slate-200 transition"
            @click="emit('close')"
          >
            <svg class="h-5 w-5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

      <!-- Sync Status Section -->
      <div class="space-y-3">
        <!-- Card 0: Account Logged Out / Not Registered Recommendation -->
        <div
          v-if="needsCloudLogin"
          data-testid="notification-login-recommendation"
          class="rounded-2xl border border-primary/25 bg-primary/5 p-4 space-y-2.5 dark:border-sky-500/30 dark:bg-sky-950/25"
        >
          <div class="flex items-start gap-3">
            <div class="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary dark:bg-sky-500/20 dark:text-sky-400">
              <svg class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  d="M15.75 9V5.25A2.25 2.25 0 0013.5 3h-6a2.25 2.25 0 00-2.25 2.25v13.5A2.25 2.25 0 007.5 21h6a2.25 2.25 0 002.25-2.25V15M12 9l-3 3m0 0l3 3m-3-3h12.75"
                />
              </svg>
            </div>
            <div class="min-w-0 flex-1">
              <h4 class="text-xs font-bold text-ink-primary dark:text-white">
                Akun Cloud Belum Masuk / Ter-logout
              </h4>
              <p class="text-[11px] text-ink-secondary dark:text-slate-300 mt-0.5 leading-relaxed">
                Masuk ke akun Cloud (Owner atau Kode Kasir) agar perangkat terdaftar dan data dapat disinkronkan ke server.
              </p>
            </div>
          </div>

          <BaseButton
            size="sm"
            variant="primary"
            data-testid="notification-login-btn"
            class="w-full text-xs shadow-xs"
            @click="goToCloudLogin"
          >
            Masuk Akun Cloud
          </BaseButton>
        </div>

        <!-- Card 0b: Cloud Subscription Inactive / Expired -->
        <div
          v-else-if="isCloudInactive"
          data-testid="notification-cloud-inactive-card"
          class="rounded-2xl border border-rose-200 bg-rose-50/80 p-4 space-y-2.5 dark:border-rose-900/50 dark:bg-rose-950/30"
        >
          <div class="flex items-start gap-3">
            <div class="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-rose-500/15 text-rose-600 dark:bg-rose-500/20 dark:text-rose-400">
              <svg class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z"
                />
              </svg>
            </div>
            <div class="min-w-0 flex-1">
              <h4 class="text-xs font-bold text-rose-900 dark:text-rose-200">
                Langganan Cloud Tidak Aktif / Kedaluwarsa
              </h4>
              <p class="text-[11px] text-rose-800/90 dark:text-rose-300/80 mt-0.5 leading-relaxed">
                Akses Cloud Sync untuk bisnis ini sedang nonaktif. POS lokal tetap bisa digunakan, namun sinkronisasi Cloud dijeda hingga paket diperpanjang.
              </p>
            </div>
          </div>

          <BaseButton
            size="sm"
            variant="primary"
            data-testid="notification-subscription-btn"
            class="w-full text-xs shadow-xs"
            @click="goToSubscription"
          >
            Cek / Perpanjang Langganan
          </BaseButton>
        </div>

        <!-- Card 1: Data Pending Sync -->
        <div
          v-if="pendingCount > 0"
          class="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 space-y-2.5 dark:border-amber-500/30 dark:bg-amber-950/20"
        >
          <div class="flex items-start gap-3">
            <div class="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-500/20 text-amber-600 dark:text-amber-400">
              <svg class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" d="M12 9v3.75m9-.75a9 9 0 11-18 0 9 9 0 0118 0zm-9 3.75h.008v.008H12v-.008z" />
              </svg>
            </div>
            <div class="min-w-0 flex-1">
              <h4 class="text-xs font-bold text-amber-900 dark:text-amber-200">
                {{ pendingCount }} Data Menunggu Sinkronisasi
              </h4>
              <p class="text-[11px] text-amber-800/90 dark:text-amber-300/80 mt-0.5 leading-relaxed">
                {{
                  needsCloudLogin
                    ? 'Masuk akun Cloud terlebih dahulu untuk mengirim data ke server.'
                    : (isCloudInactive
                        ? 'Data tersimpan aman di perangkat dan akan tersinkron setelah langganan Cloud aktif kembali.'
                        : 'Terdapat pesanan atau perubahan katalog yang belum tersinkron ke server web Cloud.')
                }}
              </p>
            </div>
          </div>

          <div v-if="!needsCloudLogin && !isCloudInactive" class="flex items-center gap-2 pt-1">
            <BaseButton
              size="sm"
              variant="primary"
              class="w-full text-xs shadow-xs"
              :disabled="isSyncing || !syncStatusStore.online"
              @click="handleManualSync"
            >
              <svg
                v-if="isSyncing"
                class="mr-1.5 h-3.5 w-3.5 animate-spin"
                fill="none"
                viewBox="0 0 24 24"
              >
                <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4" />
                <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
              </svg>
              <span>{{ isSyncing ? 'Menyinkronkan...' : 'Sinkronkan Sekarang' }}</span>
            </BaseButton>
          </div>
        </div>

        <!-- Card 2: All In Sync (No pending) -->
        <div
          v-else-if="syncStatusStore.online"
          class="flex items-center gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3.5 dark:border-emerald-500/30 dark:bg-emerald-950/20"
        >
          <div class="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-500/20 text-emerald-600 dark:text-emerald-400">
            <svg class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" d="M4.5 12.75l6 6 9-13.5" />
            </svg>
          </div>
          <div class="min-w-0 flex-1">
            <h4 class="text-xs font-bold text-emerald-900 dark:text-emerald-200">Semua Data Telah Sinkron</h4>
            <p class="text-[11px] text-emerald-800/80 dark:text-emerald-300/80">
              Transaksi dan katalog selaras dengan dashboard web Cloud.
            </p>
          </div>
        </div>

        <!-- Card 3: Offline status -->
        <div
          v-if="!syncStatusStore.online"
          class="flex items-center gap-3 rounded-2xl border border-zinc-200 bg-zinc-50 p-3.5 dark:border-slate-700/60 dark:bg-slate-800/50"
        >
          <div class="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-zinc-200 text-zinc-600 dark:bg-slate-700 dark:text-slate-300">
            <svg class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" d="M3 3l18 18M10.5 10.5a6 6 0 00-6.708 5.708M15 15a6 6 0 012.208-4.708" />
            </svg>
          </div>
          <div class="min-w-0 flex-1">
            <h4 class="text-xs font-bold text-zinc-800 dark:text-slate-200">Perangkat Sedang Offline</h4>
            <p class="text-[11px] text-zinc-600 dark:text-slate-400">
              Aplikasi tetap beroperasi penuh. Data tersimpan aman di HP dan disinkronkan saat online.
            </p>
          </div>
        </div>

        <!-- Sync Feedback Message -->
        <p v-if="syncFeedback" class="text-center text-xs font-semibold text-primary dark:text-sky-400">
          {{ syncFeedback }}
        </p>
      </div>

      <!-- Feature & Branch Updates Section -->
      <div class="rounded-2xl border border-zinc-100 bg-zinc-50/80 p-3.5 space-y-2 dark:border-slate-800 dark:bg-slate-800/40">
        <p class="text-[10px] font-bold uppercase tracking-wider text-ink-secondary dark:text-slate-400">
          Informasi Cabang & Fitur
        </p>
        <div class="space-y-1.5 text-xs">
          <div class="flex items-center justify-between text-ink-primary dark:text-slate-200">
            <span class="text-zinc-500 dark:text-slate-400">Cabang Aktif:</span>
            <span class="font-bold">{{ businessStore.outlet || 'Outlet Utama' }}</span>
          </div>
          <div class="flex items-center justify-between text-ink-primary dark:text-slate-200">
            <span class="text-zinc-500 dark:text-slate-400">Mode Operasi:</span>
            <span
              class="font-semibold"
              :class="
                isCloudMode
                  ? 'text-sky-600 dark:text-sky-400'
                  : (isCloudInactive || (businessStore.mode === 'cloud' && !isCloudAuthenticated)
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-sky-600 dark:text-sky-400')
              "
            >
              {{
                isCloudMode
                  ? 'Cloud Mode'
                  : (isCloudInactive
                      ? 'Cloud Nonaktif'
                      : (businessStore.mode === 'cloud' && !isCloudAuthenticated
                          ? 'Cloud (Belum Login)'
                          : 'Free Mode'))
              }}
            </span>
          </div>
          <div class="flex items-center justify-between text-ink-primary dark:text-slate-200">
            <span class="text-zinc-500 dark:text-slate-400">Auto-Sync Realtime:</span>
            <span
              class="font-semibold"
              :class="isCloudMode ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'"
            >
              {{ isCloudMode ? 'Aktif' : 'Dijeda' }}
            </span>
          </div>
        </div>
      </div>

      <!-- Footer Action -->
      <div class="flex gap-2 pt-1">
        <BaseButton
          variant="secondary"
          size="sm"
          class="w-full text-xs"
          @click="goToSyncMenu"
        >
          Buka Halaman Sinkronisasi Lengkap
        </BaseButton>
      </div>
    </div>
  </div>
  </Teleport>
</template>
