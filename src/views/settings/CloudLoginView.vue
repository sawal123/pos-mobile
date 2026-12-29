<script setup>
import { ref, computed, watch, onMounted, onUnmounted } from 'vue'
import { Capacitor } from '@capacitor/core'
import { useRoute, useRouter } from 'vue-router'

import BaseButton from '@/components/base/BaseButton.vue'
import BaseInput from '@/components/base/BaseInput.vue'
import BaseCard from '@/components/base/BaseCard.vue'
import BaseModal from '@/components/base/BaseModal.vue'
import AppIcon from '@/components/base/AppIcon.vue'
import {
  describeCashierCodeLoginError,
  describeForgotPasswordError,
  describeGoogleLoginError,
  describeLoginError,
  describeRegisterError,
  describeResetPasswordError,
} from '@/services/cloud/cloudLoginErrors'
import { describeOtpError } from '@/services/cloud/cloudLoginErrors'
import {
  getPendingRegistrationMetadata,
  clearPendingRegistrationMetadata,
} from '@/services/cloud/authService'
import { clearLocalCache } from '@/services/localCacheService'
import { useBusinessStore } from '@/stores/businessStore'
import { useCashierStore } from '@/stores/cashierStore'
import { useCloudSessionStore } from '@/stores/cloudSessionStore'
import { usePremiumCheckoutStore } from '@/stores/premiumCheckoutStore'
import { useSubscriptionStore } from '@/stores/subscriptionStore'
import { useSyncPushStore } from '@/stores/syncPushStore'
import { useSyncPullStore } from '@/stores/syncPullStore'
import { useSyncBootstrapStore } from '@/stores/syncBootstrapStore'
import { useSyncConflictStore } from '@/stores/syncConflictStore'
import { useSyncOrchestratorStore } from '@/stores/syncOrchestratorStore'
import { useSyncHealthStore } from '@/stores/syncHealthStore'
import { useSyncRecoveryStore } from '@/stores/syncRecoveryStore'
import { useSyncActivityLogStore } from '@/stores/syncActivityLogStore'
import { useSyncAutoSyncStore } from '@/stores/syncAutoSyncStore'
import { useSyncContextGuardStore } from '@/stores/syncContextGuardStore'
import { useSyncStatusStore } from '@/stores/syncStatusStore'
import { useSyncProgressStore } from '@/stores/syncProgressStore'
import { useSyncReconciliationStore } from '@/stores/syncReconciliationStore'
import { useProductStore } from '@/stores/productStore'
import CloudAuthCard from '@/components/cloud/auth/CloudAuthCard.vue'
import CloudEmailChangeCard from '@/components/cloud/auth/CloudEmailChangeCard.vue'
import CloudEmailOtpView from '@/components/cloud/auth/CloudEmailOtpView.vue'
import CloudGoogleLinkCard from '@/components/cloud/auth/CloudGoogleLinkCard.vue'
import DevicePairingModal from '@/components/cloud/DevicePairingModal.vue'
import { cancelGoogleSignIn, signInWithGoogle } from '@/services/cloud/googleNativeAuthService'

let route = null
try {
  route = typeof useRoute === 'function' ? useRoute() : null
} catch {
  route = null
}

let router = null
try {
  router = typeof useRouter === 'function' ? useRouter() : null
} catch {
  router = null
}
const businessStore = useBusinessStore()
const cashierStore = useCashierStore()
const cloudStore = useCloudSessionStore()
const checkoutStore = usePremiumCheckoutStore()
const subscriptionStore = useSubscriptionStore()
const productStore = useProductStore()
const isOnboarding = computed(
  () => route?.name === 'cloud-onboarding' || route?.path === '/setup/cloud',
)
const syncPushStore = useSyncPushStore()
const syncPullStore = useSyncPullStore()
const syncBootstrapStore = useSyncBootstrapStore()
const syncConflictStore = useSyncConflictStore()
const syncOrchestratorStore = useSyncOrchestratorStore()
const syncHealthStore = useSyncHealthStore()
const syncRecoveryStore = useSyncRecoveryStore()
const syncActivityLogStore = useSyncActivityLogStore()
const syncAutoSyncStore = useSyncAutoSyncStore()
const syncContextGuardStore = useSyncContextGuardStore()
const syncStatusStore = useSyncStatusStore()
const syncProgressStore = useSyncProgressStore()
const syncReconciliationStore = useSyncReconciliationStore()

// ── Form state ──────────────────────────────────────────────────────────────
const authMode = ref(route?.query?.tab === 'register' ? 'register' : 'login')
const loginRole = ref(route?.query?.role === 'cashier' ? 'cashier' : 'owner')
const email = ref('')
const password = ref('')
const showPassword = ref(false)
const step = ref('login') // 'login' | 'select-business' | 'confirm-link' | 'select-outlet' | 'done'
const pendingBusiness = ref(null)
const loginErrorMessage = ref('')
const googleLinkCollision = ref(false)
const accountSettingsOpen = ref(false)
const accountSettingsMounted = ref(false)

watch([() => cloudStore.isAuthenticated, googleLinkCollision], ([authenticated, collision]) => {
  if (authenticated && collision) {
    accountSettingsOpen.value = true
    accountSettingsMounted.value = true
  }
})

function toggleAccountSettings(event) {
  accountSettingsOpen.value = event.target.open
  if (event.target.open) accountSettingsMounted.value = true
}

const cloudPageTitle = computed(() => {
  if (!cloudStore.isAuthenticated) return isOnboarding.value ? 'Masuk ke Akun Cloud' : 'Cloud Login'
  if (isLinked.value && step.value === 'done') return 'Cloud Anda'
  if (step.value === 'select-outlet') return 'Pilih outlet'
  return 'Hubungkan bisnis'
})

const cloudPageDescription = computed(() => {
  if (!cloudStore.isAuthenticated) return 'Hubungkan akun untuk menggunakan bisnis Cloud Anda.'
  if (isLinked.value && step.value === 'done') return 'Kelola data toko dari perangkat ini.'
  if (step.value === 'select-outlet') return 'Pilih lokasi yang akan digunakan di perangkat ini.'
  return 'Pilih bisnis untuk mulai berjualan.'
})

// In-app Cloud Registration state
const registerName = ref(businessStore.owner?.trim() || businessStore.name?.trim() || '')
const registerEmail = ref('')
const registerPassword = ref('')
const registerPasswordConfirmation = ref('')
const registerBusinessName = ref(businessStore.name?.trim() || '')
const registerErrorMessage = ref('')
const showRegisterPassword = ref(false)
const otpErrorMessage = ref('')
const otpVerifiedMessage = ref('')
const pendingRegistration = ref(null)
const googleLoading = ref(false)
let googleOperationSequence = 0

// Password Recovery & Verified Email Change state (AUTH-M07)
const recoveryEmail = ref('')
const recoveryLoading = ref(false)
const forgotErrorMessage = ref('')
const forgotSuccessMessage = ref('')
const resetErrorMessage = ref('')
const resetSuccessMessage = ref('')
const emailChangeCompleted = ref(false)
let recoveryOperationSequence = 0

onUnmounted(() => {
  googleOperationSequence += 1
  recoveryOperationSequence += 1
  void cancelGoogleSignIn()
})

watch(
  () => route?.query?.role,
  (newRole) => {
    if (newRole === 'cashier') {
      authMode.value = 'login'
      loginRole.value = 'cashier'
    } else if (newRole === 'owner') {
      loginRole.value = 'owner'
    }
  },
)

watch(
  () => route?.query?.tab,
  (newTab) => {
    if (newTab === 'register') {
      authMode.value = 'register'
    } else if (newTab === 'login') {
      authMode.value = 'login'
    }
  },
)

const showDisconnectConfirm = ref(false)
const syncAllMessage = ref('')
const syncAllSuccess = ref(false)
const syncMessage = ref('')
const syncSuccess = ref(false)
const pullMessage = ref('')
const pullSuccess = ref(false)
const bootstrapMessage = ref('')
const bootstrapSuccess = ref(false)
const conflictMessage = ref('')
const conflictSuccess = ref(false)
const recoveryMessage = ref('')
const recoverySuccess = ref(false)
const reconciliationMessage = ref('')
const reconciliationSuccess = ref(false)
const autoSyncMessage = ref('')
const autoSyncSuccess = ref(false)
const showClearConfirm = ref(false)
const showSwitchModal = ref(false)
const switchErrorMessage = ref('')

// Confirmation copy for a required workspace switch (never an error banner).
const switchPrompt = computed(() =>
  showSwitchModal.value ? (cloudStore.pendingSwitch?.confirmation ?? null) : null,
)

// ── Derived ─────────────────────────────────────────────────────────────────
const canSync = computed(
  () =>
    cloudStore.isAuthenticated &&
    cloudStore.isOperationalCloudAccess &&
    Boolean(cloudStore.selectedBusiness) &&
    Boolean(cloudStore.selectedOutlet) &&
    (cloudStore.isDeviceRegistered || cloudStore.role !== 'cashier'),
)

const isContextGuardBlocked = computed(
  () => canSync.value && syncContextGuardStore.status === 'blocked',
)

const isContextGuardMutationBlocked = computed(() => {
  if (!canSync.value) return false
  if (syncContextGuardStore.loading) return true
  return !['safe', 'unbound'].includes(syncContextGuardStore.status)
})

const isInitialPullRunning = ref(false)

const isPushOnlyWorkspace = computed(() => {
  const sources = syncContextGuardStore.sources ?? []
  return (
    canSync.value &&
    !isContextGuardBlocked.value &&
    sources.includes('push_binding') &&
    !sources.includes('pull_binding')
  )
})

const hasMeaningfulStagedBootstrap = computed(() => {
  if (!syncBootstrapStore.isStaged) return false
  const counts = syncBootstrapStore.bootstrapState?.counts
  if (!counts || typeof counts !== 'object') {
    return (syncBootstrapStore.previewCounts?.total ?? 0) > 0
  }
  const total = Object.values(counts).reduce((sum, n) => sum + (Number(n) || 0), 0)
  return total > 0
})

const isFreshWorkspace = computed(() => {
  if (!canSync.value || isContextGuardBlocked.value) return false
  const status = syncContextGuardStore.status
  const sources = syncContextGuardStore.sources ?? []

  if (status === 'unbound') {
    return !sources.includes('push_binding')
  }

  if (status === 'safe') {
    if (sources.length === 0) return false
    return !sources.includes('pull_binding') && !sources.includes('push_binding')
  }

  return false
})

const canInitializeCloudData = computed(
  () =>
    isFreshWorkspace.value && !hasMeaningfulStagedBootstrap.value && !isInitialPullRunning.value,
)

const isAnySyncOperationBusy = computed(
  () =>
    syncOrchestratorStore.loading ||
    syncPushStore.loading ||
    syncPullStore.loading ||
    syncBootstrapStore.loading ||
    syncConflictStore.loading ||
    syncHealthStore.loading ||
    syncRecoveryStore.loading ||
    syncReconciliationStore.loading ||
    syncActivityLogStore.loading ||
    syncAutoSyncStore.running ||
    cloudStore.loading,
)

const isZeroBusiness = computed(
  () =>
    cloudStore.isAuthenticated &&
    (cloudStore.hasResolvedZeroBusiness ||
      (cloudStore.hasResolvedBusinessContext && cloudStore.businesses.length === 0)) &&
    !cloudStore.selectedBusiness,
)

// PREM-M03: link presentation
const isLinked = computed(() => cloudStore.isLinked)

const isUnlinkedBusiness = computed(
  () => cloudStore.isAuthenticated && !isLinked.value && !isZeroBusiness.value,
)

const localBusinessName = computed(() => businessStore.name || 'Bisnis lokal ini')

const cloudAccountEmail = computed(() => cloudStore.user?.email || '—')

const cloudSubscriptionLabel = computed(() => {
  if (!cloudStore.cloudAccess) {
    return subscriptionStore.status === 'free' ? 'Free' : 'Cloud (Belum Aktif)'
  }
  if (subscriptionStore.status === 'free') return 'Free'
  return subscriptionStore.planLabel || subscriptionStore.status
})

const contextCheckedLabel = computed(() => {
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

const activeBusinessOutlets = computed(() => {
  const biz = cloudStore.businesses.find((b) => b.id === cloudStore.selectedBusiness?.id)
  return (biz?.outlets ?? []).filter((o) => o.status === 'active' && o.cloud_access !== false)
})

const allBusinessOutlets = computed(() => {
  const biz = cloudStore.businesses.find((b) => b.id === cloudStore.selectedBusiness?.id)
  return (biz?.outlets ?? []).filter((o) => o.status !== 'inactive')
})

const isOwnerRole = computed(() => {
  const biz = cloudStore.businesses.find((b) => b.id === cloudStore.selectedBusiness?.id)
  return (biz?.role ?? cloudStore.role) === 'owner'
})

const isCashierRole = computed(() => {
  const biz = cloudStore.businesses.find((b) => b.id === cloudStore.selectedBusiness?.id)
  return (biz?.role ?? cloudStore.role) === 'cashier'
})

const showCashierPairingModal = ref(false)

const zeroActiveOutlets = computed(
  () => step.value === 'select-outlet' && activeBusinessOutlets.value.length === 0,
)

const recoveryPlan = computed(() => {
  if (!syncHealthStore.lastResult) return null
  return syncRecoveryStore.getRecoveryPlan(syncHealthStore.lastResult)
})

// INT-04: when an envelope is awaiting reconciliation, re-sending ("Coba Ulang
// Push") would be a misleading no-op — the dedicated reconciliation section
// provides the controlled action instead.
const recoveryActions = computed(() => {
  const actions = recoveryPlan.value?.availableActions ?? []
  if (syncStatusStore.reconciliationRequired) {
    return actions.filter((action) => action !== 'RETRY_INFLIGHT')
  }
  return actions
})

// INT-04: granular acceptance presentation for a retained in-flight envelope.
const reconciliationPresentation = computed(() => {
  if (!syncStatusStore.hasInflight) return null

  const outcome = syncStatusStore.reconciliationOutcome
  const acceptance = syncStatusStore.acceptance

  if (outcome === 'access_denied') {
    return {
      tone: 'danger',
      message:
        'Akses cloud ditolak. Data lokal tetap aman. Hubungi owner/support sebelum mencoba rekonsiliasi lagi.',
    }
  }
  if (outcome === 'cleanup_failed') {
    return {
      tone: 'danger',
      message: 'Server sudah menerima pengiriman, tetapi pembersihan antrean lokal gagal.',
    }
  }
  if (acceptance === 'accepted') {
    return {
      tone: 'info',
      message:
        'Pengiriman sudah diterima server. Selesaikan pembersihan lokal dengan rekonsiliasi.',
    }
  }
  // Membership/subscription revoked while a request is outstanding: keep the
  // pending envelope visible instead of hiding it behind a synced-looking UI.
  if (!cloudStore.hasCloudAccess || !cloudStore.isAuthenticated) {
    return {
      tone: 'danger',
      message:
        'Akses cloud (membership/langganan) tidak aktif. Pengiriman yang tertunda tetap tersimpan lokal dan belum tersinkron; hubungi owner/support.',
    }
  }
  if (!syncStatusStore.online) {
    return {
      tone: 'muted',
      message: 'Status pengiriman belum pasti dan menunggu koneksi internet.',
    }
  }
  if (acceptance === 'unknown' || syncStatusStore.reconciliationRequired) {
    return {
      tone: 'warning',
      message:
        'Status penerimaan pengiriman belum pasti. Lakukan rekonsiliasi terkontrol dan jangan mengirim ulang paksa.',
    }
  }
  return {
    tone: 'warning',
    message: 'Terdapat pengiriman yang belum selesai dan perlu diperiksa.',
  }
})

watch(canSync, async (isReady) => {
  if (isReady) {
    await syncPushStore.refreshPendingCount()
  }
})

// Invalidate health, recovery, and check context guard when cloud context changes
watch(
  () => [
    cloudStore.user?.id,
    cloudStore.selectedBusiness?.id,
    cloudStore.selectedOutlet?.id,
    cloudStore.cloudAccess,
    cloudStore.isOperationalCloudAccess,
    cloudStore.deviceIdentifier,
    cloudStore.registeredDeviceId,
  ],
  async () => {
    syncHealthStore.resetResult()
    resetRecoveryPresentation()
    syncReconciliationStore.resetResult()
    reconciliationMessage.value = ''
    showClearConfirm.value = false
    syncContextGuardStore.resetPresentation()
    // INT-04: re-read local sync state so a retained envelope stays visible
    // even after a membership/subscription revocation flips cloud access off.
    await syncStatusStore.refresh()
    if (canSync.value) {
      await syncContextGuardStore.check()
    }
  },
)

onMounted(async () => {
  if (!registerName.value && (businessStore.owner || businessStore.name)) {
    registerName.value = (businessStore.owner || businessStore.name).trim()
  }
  if (!registerBusinessName.value && businessStore.name) {
    registerBusinessName.value = businessStore.name.trim()
  }

  const pending = getPendingRegistrationMetadata()
  if (pending?.registrationId) {
    pendingRegistration.value = pending
    if (pending.otpExpiresAt && Date.parse(pending.otpExpiresAt) <= Date.now()) {
      otpErrorMessage.value = describeOtpError({ code: 'OTP_EXPIRED' }).message
    }
  }

  if (canSync.value) {
    await syncContextGuardStore.check()
  } else {
    syncContextGuardStore.resetPresentation()
  }
  void syncStatusStore.refresh()
  void checkOfflineBackupFootprint()
})

// ── Helpers ─────────────────────────────────────────────────────────────────
function getPlatform() {
  try {
    const p = Capacitor.getPlatform()
    if (p === 'android' || p === 'ios') return p
  } catch {
    // web / test
  }
  return null
}

function resetRecoveryPresentation() {
  syncRecoveryStore.resetResult()
  recoveryMessage.value = ''
  recoverySuccess.value = false
}

function snapshotCloudContext() {
  return {
    businessId:
      cloudStore.selectedBusiness?.id != null ? Number(cloudStore.selectedBusiness.id) : null,
    outletId: cloudStore.selectedOutlet?.id != null ? Number(cloudStore.selectedOutlet.id) : null,
    deviceIdentifier:
      cloudStore.deviceIdentifier != null ? String(cloudStore.deviceIdentifier) : null,
    registeredDeviceId:
      cloudStore.registeredDeviceId != null ? Number(cloudStore.registeredDeviceId) : null,
  }
}

function buildContextFingerprint() {
  const userId = cloudStore.user?.id != null ? String(cloudStore.user.id) : ''
  const bizId =
    cloudStore.selectedBusiness?.id != null ? String(cloudStore.selectedBusiness.id) : ''
  const outletId = cloudStore.selectedOutlet?.id != null ? String(cloudStore.selectedOutlet.id) : ''
  const cloudAccess = cloudStore.cloudAccess === true ? '1' : '0'
  const devId =
    cloudStore.deviceIdentifier != null ? String(cloudStore.deviceIdentifier).trim() : ''
  const regId = cloudStore.registeredDeviceId != null ? String(cloudStore.registeredDeviceId) : ''
  return `${userId}:${bizId}:${outletId}:${cloudAccess}:${devId}:${regId}`
}

async function ensureContextGuardAllowsMutation() {
  if (!canSync.value) return false

  const fingerprintBefore = buildContextFingerprint()

  const result = await syncContextGuardStore.check()

  const fingerprintAfter = buildContextFingerprint()

  if (fingerprintBefore !== fingerprintAfter) {
    return false
  }

  return (
    result?.ok === true &&
    (result.status === 'safe' || result.status === 'unbound') &&
    !syncContextGuardStore.loading &&
    ['safe', 'unbound'].includes(syncContextGuardStore.status)
  )
}

function formatActivityAction(action) {
  const map = {
    PUSH_NOW: 'Sync Sekarang',
    PULL_NOW: 'Tarik Data Cloud',
    BOOTSTRAP: 'Siapkan Data Lokal',
    SYNC_ALL: 'Sinkronkan Semua',
    USE_SERVER: 'Gunakan Cloud',
    KEEP_LOCAL: 'Pertahankan Lokal',
    CHECK_HEALTH: 'Periksa Status Sync',
    RETRY_INFLIGHT: 'Coba Ulang Push',
    CONTINUE_PENDING: 'Lanjutkan Sinkronisasi',
    PREPARE_BOOTSTRAP: 'Siapkan Data Lokal',
    CONTINUE_BOOTSTRAP: 'Lanjutkan Data Bootstrap',
    RECONCILE_REQUEST: 'Periksa Rekonsiliasi',
  }
  return map[action] || action || 'Sinkronisasi'
}

function formatActivitySummary(entry) {
  const s = entry.summary || {}
  if (entry.type === 'push') {
    return `${s.sent ?? 0} dikirim${s.remaining != null ? ` • ${s.remaining} sisa` : ''}${s.blocked ? ` • ${s.blocked} diblokir` : ''}`
  }
  if (entry.type === 'pull') {
    return `${s.applied ?? 0} diterapkan • ${s.fetched ?? 0} ditarik${s.ignored ? ` • ${s.ignored} diabaikan` : ''}`
  }
  if (entry.type === 'full_sync') {
    return `${s.pushed ?? 0} dikirim • ${s.pulled ?? 0} diterapkan`
  }
  if (entry.type === 'bootstrap') {
    return `${s.stagedCount ?? 0} data disiapkan`
  }
  if (entry.type === 'health') {
    return `Status: ${s.healthStatus || 'unknown'} • ${s.pending ?? 0} pending • ${s.conflicts ?? 0} konflik`
  }
  if (entry.type === 'recovery') {
    return `Pemulihan: ${formatActivityAction(entry.action)}`
  }
  if (entry.type === 'reconciliation') {
    return `Rekonsiliasi: ${entry.code || 'Selesai'}`
  }
  if (entry.type === 'conflict') {
    return `Penyelesaian: ${formatActivityAction(entry.action)}`
  }
  return entry.code || ''
}

function formatActivityTime(dateStr) {
  if (!dateStr) return '-'
  try {
    const d = new Date(dateStr)
    return d.toLocaleString('id-ID', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
  } catch {
    return dateStr
  }
}

const visibleActivityEntries = computed(() => syncActivityLogStore.entries.slice(0, 10))

function classifyPushStatus(result) {
  if (result.ok) {
    const remaining = result.remaining ?? 0
    const blockedLen = result.blocked?.length ?? 0
    if (remaining === 0 && blockedLen === 0) {
      return 'success'
    }
    return 'attention'
  }
  if (['PUSH_ALREADY_IN_PROGRESS', 'SYNC_STALE_CONFLICT_ENVELOPE_CLEARED'].includes(result.code)) {
    return 'attention'
  }
  const blockedCodes = [
    'PRECONDITION_FAILED',
    'SYNC_CONTEXT_GUARD_BLOCKED',
    'SYNC_BUSINESS_BINDING_MISMATCH',
    'SYNC_BOOTSTRAP_CONTEXT_MISMATCH',
    'SYNC_ENVELOPE_CONTEXT_MISMATCH',
    'SYNC_BOOTSTRAP_REQUIRED',
    'SYNC_CONFLICT',
    'SYNC_CONFLICT_PENDING',
    'SYNC_PUSH_BLOCKED_PENDING',
    'LOCAL_PENDING_SYNC_CONFLICT',
  ]
  if (blockedCodes.includes(result.code)) return 'blocked'
  return 'failed'
}

function classifyPullStatus(result) {
  if (result.ok) return 'success'
  const blockedCodes = [
    'PRECONDITION_FAILED',
    'SYNC_CONTEXT_GUARD_BLOCKED',
    'LOCAL_PENDING_SYNC_CONFLICT',
    'SYNC_PULL_CONTEXT_MISMATCH',
    'SYNC_BUSINESS_BINDING_MISMATCH',
    'SYNC_BUSINESS_NOT_BOUND',
    'SYNC_CONFLICT',
  ]
  if (blockedCodes.includes(result.code)) return 'blocked'
  return 'failed'
}

function classifyFullSyncStatus(result) {
  if (result.ok) return 'success'
  if (result.code === 'SYNC_MORE_PUSH_PENDING') return 'attention'
  const blockedCodes = [
    'SYNC_CONFLICT',
    'SYNC_CONFLICT_PENDING',
    'SYNC_PUSH_BLOCKED_PENDING',
    'LOCAL_PENDING_SYNC_CONFLICT',
    'PRECONDITION_FAILED',
    'SYNC_CONTEXT_GUARD_BLOCKED',
    'SYNC_BUSINESS_BINDING_MISMATCH',
    'SYNC_BOOTSTRAP_CONTEXT_MISMATCH',
    'SYNC_ENVELOPE_CONTEXT_MISMATCH',
    'SYNC_BOOTSTRAP_REQUIRED',
  ]
  if (blockedCodes.includes(result.code)) return 'blocked'
  return 'failed'
}

function classifyBootstrapStatus(result) {
  if (result.ok) return 'success'
  const blockedCodes = [
    'BOOTSTRAP_PRECONDITION_FAILED',
    'SYNC_CONTEXT_GUARD_BLOCKED',
    'BOOTSTRAP_SYNC_ALREADY_STARTED',
    'BOOTSTRAP_PUSH_INFLIGHT',
    'BOOTSTRAP_ALREADY_STAGED',
    'BOOTSTRAP_PENDING_DELETE_CONFLICT',
    'BOOTSTRAP_SERVER_NOT_EMPTY',
    'BOOTSTRAP_PREFLIGHT_FAILED',
    'BOOTSTRAP_DEPENDENCY_MISSING',
  ]
  if (blockedCodes.includes(result.code)) return 'blocked'
  return 'failed'
}

function classifyRecoveryStatus(result) {
  if (result.ok || result.code === 'SYNC_RECOVERY_NOT_REQUIRED') return 'success'
  if (result.code === 'SYNC_RECOVERY_ALREADY_IN_PROGRESS') return 'attention'
  const blockedCodes = [
    'SYNC_CONTEXT_GUARD_BLOCKED',
    'SYNC_RECOVERY_CONFLICT_ACTION_REQUIRED',
    'SYNC_RECOVERY_MANUAL_INTERVENTION_REQUIRED',
    'SYNC_RECOVERY_NO_SAFE_ACTION',
    'SYNC_RECOVERY_ACTION_NOT_APPLICABLE',
  ]
  if (blockedCodes.includes(result.code)) return 'blocked'
  return 'failed'
}

function classifyHealthStatus(result) {
  if (result.status === 'ready') return 'success'
  if (result.status === 'attention') return 'attention'
  if (result.status === 'blocked') return 'blocked'
  return 'failed'
}

async function handleRefreshActivityLog() {
  if (isAnySyncOperationBusy.value) return
  await syncActivityLogStore.refresh({ limit: 10 })
}

async function handleConfirmClearActivityLog() {
  if (isAnySyncOperationBusy.value) return
  await syncActivityLogStore.clearHistory()
  showClearConfirm.value = false
}

async function handleToggleAutoSync(event) {
  if (isAnySyncOperationBusy.value || isContextGuardMutationBlocked.value) return
  const target = event.target.checked
  if (target && syncContextGuardStore.status !== 'safe') {
    autoSyncSuccess.value = false
    autoSyncMessage.value =
      'Inisialisasi data Cloud harus diselesaikan terlebih dahulu sebelum mengaktifkan sinkronisasi otomatis.'
    return
  }
  const res = await syncAutoSyncStore.setEnabled(target)
  if (res.ok) {
    autoSyncSuccess.value = true
    autoSyncMessage.value = target
      ? 'Sinkronisasi otomatis aktif untuk koneksi dan konteks ini.'
      : 'Sinkronisasi otomatis dinonaktifkan.'
  } else {
    autoSyncSuccess.value = false
    autoSyncMessage.value = res.message || 'Gagal mengubah pengaturan sinkronisasi otomatis.'
  }
}

async function handleCheckSyncHealth() {
  if (isAnySyncOperationBusy.value) return
  resetRecoveryPresentation()
  const startedAt = new Date().toISOString()
  const ctx = snapshotCloudContext()
  let result
  try {
    result = await syncHealthStore.checkHealth()
  } catch {
    const finishedAt = new Date().toISOString()
    void syncActivityLogStore.record({
      type: 'health',
      action: 'CHECK_HEALTH',
      status: 'failed',
      code: 'EXCEPTION',
      startedAt,
      finishedAt,
      ...ctx,
      summary: {},
    })
    return
  }

  const finishedAt = new Date().toISOString()
  const status = classifyHealthStatus(result)

  void syncActivityLogStore.record({
    type: 'health',
    action: 'CHECK_HEALTH',
    status,
    code: result.code || 'HEALTH_CHECK_COMPLETED',
    startedAt,
    finishedAt,
    ...ctx,
    summary: {
      healthStatus: result.status,
      pending: result.summary?.pendingCount ?? 0,
      conflicts: result.summary?.openConflictCount ?? 0,
      hasInflight: result.summary?.hasInflight ?? false,
    },
  })
}

async function handleRecovery(action) {
  if (isAnySyncOperationBusy.value || isContextGuardMutationBlocked.value) return
  syncHealthStore.resetResult()
  resetRecoveryPresentation()
  const startedAt = new Date().toISOString()
  const ctx = snapshotCloudContext()
  let result
  try {
    result = await syncRecoveryStore.recover(action)
  } catch (err) {
    const finishedAt = new Date().toISOString()
    void syncActivityLogStore.record({
      type: 'recovery',
      action,
      status: 'failed',
      code: 'EXCEPTION',
      startedAt,
      finishedAt,
      ...ctx,
      summary: {},
    })
    recoverySuccess.value = false
    recoveryMessage.value = err.message || 'Pemulihan gagal.'
    return
  }

  const finishedAt = new Date().toISOString()
  const status = classifyRecoveryStatus(result)

  void syncActivityLogStore.record({
    type: 'recovery',
    action,
    status,
    code: result.code || (result.ok ? 'RECOVERY_COMPLETED' : 'RECOVERY_FAILED'),
    startedAt,
    finishedAt,
    ...ctx,
    summary: {
      action,
      stage: result.stage || null,
    },
  })

  try {
    await syncPushStore.refreshPendingCount()
  } catch {
    // Non-blocking best-effort refresh
  }

  try {
    await syncConflictStore.loadConflicts()
  } catch {
    // Non-blocking best-effort refresh
  }

  if (result.ok) {
    recoverySuccess.value = true
    recoveryMessage.value = result.message || 'Pemulihan sinkronisasi berhasil.'
  } else {
    recoverySuccess.value = false
    recoveryMessage.value = result.message || result.error?.message || 'Pemulihan gagal.'
  }
}

// INT-04: controlled, single-shot re-check of a retained envelope's server
// outcome. Never loops, never auto-generates a new request_id.
async function handleReconcileRequests() {
  if (isAnySyncOperationBusy.value) return
  reconciliationMessage.value = ''
  const startedAt = new Date().toISOString()
  const ctx = snapshotCloudContext()
  let result
  try {
    result = await syncReconciliationStore.reconcile()
  } catch (err) {
    result = { ok: false, code: 'EXCEPTION', message: err.message }
  }

  const finishedAt = new Date().toISOString()
  const status = result.ok
    ? result.code === 'SYNC_RECONCILIATION_NOT_FOUND'
      ? 'attention'
      : 'success'
    : result.code === 'SYNC_RECONCILIATION_ACCESS_DENIED'
      ? 'blocked'
      : 'failed'

  void syncActivityLogStore.record({
    type: 'reconciliation',
    action: 'RECONCILE_REQUEST',
    status,
    code: result.code || 'SYNC_RECONCILIATION_COMPLETED',
    startedAt,
    finishedAt,
    ...ctx,
    summary: { stage: result.code || null },
  })

  reconciliationSuccess.value =
    result.ok === true && result.code !== 'SYNC_RECONCILIATION_NOT_FOUND'
  reconciliationMessage.value = result.message || result.error?.message || 'Rekonsiliasi selesai.'

  try {
    await syncPushStore.refreshPendingCount()
  } catch {
    // Non-blocking best-effort refresh
  }
  try {
    await syncStatusStore.refresh()
  } catch {
    // Non-blocking best-effort refresh
  }
}

async function handleSyncAll() {
  if (isAnySyncOperationBusy.value || isContextGuardMutationBlocked.value) return
  resetRecoveryPresentation()
  syncHealthStore.resetResult()
  syncAllMessage.value = ''
  const startedAt = new Date().toISOString()
  const ctx = snapshotCloudContext()
  let result
  try {
    syncProgressStore.start({
      type: 'sync',
      title: 'Sinkronkan Semua Data',
      description: 'Sedang menyinkronkan data lokal dan cloud secara menyeluruh...',
    })
    result = await syncOrchestratorStore.syncAll()
  } catch (err) {
    syncProgressStore.finishError(err.message || 'Sinkronisasi gagal.')
    const finishedAt = new Date().toISOString()
    void syncActivityLogStore.record({
      type: 'full_sync',
      action: 'SYNC_ALL',
      status: 'failed',
      code: 'EXCEPTION',
      startedAt,
      finishedAt,
      ...ctx,
      summary: {},
    })
    syncAllSuccess.value = false
    syncAllMessage.value = err.message || 'Sinkronisasi gagal.'
    return
  }

  const finishedAt = new Date().toISOString()
  const status = classifyFullSyncStatus(result)

  void syncActivityLogStore.record({
    type: 'full_sync',
    action: 'SYNC_ALL',
    status,
    code: result.code || (result.ok ? 'SYNC_ALL_COMPLETED' : 'SYNC_ALL_FAILED'),
    startedAt,
    finishedAt,
    ...ctx,
    summary: {
      pushed: result.push?.removedQueueIds?.length ?? 0,
      pulled: result.pull?.applied ?? 0,
      stage: result.stage || null,
    },
  })

  await syncConflictStore.loadConflicts()
  await syncPushStore.refreshPendingCount()

  if (result.ok) {
    syncAllSuccess.value = true
    const sent = result.push?.removedQueueIds?.length ?? 0
    const applied = result.pull?.applied ?? 0
    if (sent === 0 && applied === 0) {
      syncAllMessage.value = 'Sinkronisasi selesai. Semua data sudah terbaru.'
    } else {
      syncAllMessage.value = `Sinkronisasi selesai. ${sent} data dikirim, ${applied} perubahan diterapkan.`
    }
    await syncProgressStore.finishSuccess(syncAllMessage.value)
  } else {
    syncAllSuccess.value = false
    if (result.code === 'SYNC_MORE_PUSH_PENDING') {
      syncAllMessage.value =
        'Masih ada data lokal yang menunggu dikirim. Tekan Sinkronkan Semua kembali.'
    } else if (result.code === 'SYNC_CONFLICT_PENDING') {
      syncAllMessage.value = 'Ada konflik sinkronisasi yang harus diselesaikan terlebih dahulu.'
    } else if (result.code === 'SYNC_PUSH_BLOCKED_PENDING') {
      syncAllMessage.value = 'Ada data lokal yang belum dapat disinkronkan dan perlu diperiksa.'
    } else {
      syncAllMessage.value = result.error?.message ?? result.message ?? 'Sinkronisasi gagal.'
    }
    syncProgressStore.finishError(syncAllMessage.value)
  }
}

async function handleSyncNow() {
  if (isAnySyncOperationBusy.value || isContextGuardMutationBlocked.value) return
  resetRecoveryPresentation()
  syncHealthStore.resetResult()
  syncMessage.value = ''
  const startedAt = new Date().toISOString()
  const ctx = snapshotCloudContext()
  let result
  try {
    syncProgressStore.start({
      type: 'sync',
      title: 'Sync Sekarang',
      description: 'Sedang mengirim antrean transaksi lokal ke server...',
    })
    result = await syncPushStore.pushNow()
  } catch (err) {
    syncProgressStore.finishError(err.message || 'Sinkronisasi gagal.')
    const finishedAt = new Date().toISOString()
    void syncActivityLogStore.record({
      type: 'push',
      action: 'PUSH_NOW',
      status: 'failed',
      code: 'EXCEPTION',
      startedAt,
      finishedAt,
      ...ctx,
      summary: {},
    })
    syncSuccess.value = false
    syncMessage.value = err.message || 'Sinkronisasi gagal.'
    return
  }

  const finishedAt = new Date().toISOString()
  const status = classifyPushStatus(result)

  void syncActivityLogStore.record({
    type: 'push',
    action: 'PUSH_NOW',
    status,
    code: result.code || (result.ok ? 'SYNC_PUSH_SUCCESS' : 'SYNC_PUSH_FAILED'),
    startedAt,
    finishedAt,
    ...ctx,
    summary: {
      sent: result.removedQueueIds?.length ?? 0,
      remaining: result.remaining ?? null,
      blocked: result.blocked?.length ?? 0,
    },
  })

  await syncConflictStore.loadConflicts()
  if (result.ok) {
    syncSuccess.value = true
    const sent = result.removedQueueIds?.length ?? 0
    const rem = result.remaining ?? 0
    if (sent === 0 && rem === 0) {
      syncMessage.value = 'Tidak ada perubahan lokal untuk dikirim.'
    } else {
      syncMessage.value = `${sent} data berhasil dikirim, ${rem} masih menunggu.`
    }
    await syncProgressStore.finishSuccess(syncMessage.value)
  } else {
    syncSuccess.value = false
    syncMessage.value = result.error?.message ?? result.message ?? 'Sinkronisasi gagal.'
    syncProgressStore.finishError(syncMessage.value)
  }
}

async function autoPullAfterActivation() {
  if (isInitialPullRunning.value || syncPullStore.loading) return
  try {
    await syncStatusStore.refresh()
    if (canSync.value) {
      await syncContextGuardStore.check()
    }
    if (!canSync.value || isContextGuardMutationBlocked.value) return
    const sources = syncContextGuardStore.sources ?? []
    const hasCatalogBinding = sources.includes('pull_binding') || sources.includes('push_binding')
    const isInitial = Boolean(!hasCatalogBinding || isFreshWorkspace.value)
    return await handlePullNow({ initialCloudRead: isInitial })
  } catch (err) {
    console.warn('Auto-pull after activation error:', err)
  }
}

async function handleClearAndPull() {
  if (isAnySyncOperationBusy.value) return
  try {
    await clearLocalCache({
      pinia: null,
      adapter: cloudStore.adapter,
      scheduler: cloudStore.scheduler,
      resetBusiness: false,
    })
    pullMessage.value = ''
    await syncContextGuardStore.check()
    await handlePullNow({ initialCloudRead: true })
  } catch (err) {
    pullSuccess.value = false
    pullMessage.value = 'Gagal membersihkan cache: ' + (err?.message || err)
  }
}

async function handlePullNow({ initialCloudRead = false } = {}) {
  if (isAnySyncOperationBusy.value) return
  if (canSync.value && (syncContextGuardStore.loading || syncContextGuardStore.status === 'idle')) {
    await syncContextGuardStore.check()
  }
  if (isContextGuardMutationBlocked.value) return
  const isInitial = Boolean(initialCloudRead || isFreshWorkspace.value)
  if (isInitial && isInitialPullRunning.value) return
  if (isInitial) {
    isInitialPullRunning.value = true
  }

  try {
    resetRecoveryPresentation()
    syncHealthStore.resetResult()
    pullMessage.value = ''
    const startedAt = new Date().toISOString()
    const ctx = snapshotCloudContext()
    const wasPushOnly = isPushOnlyWorkspace.value
    let result
    try {
      syncProgressStore.start({
        type: 'pull',
        title: isInitial ? 'Memuat Data Cloud' : 'Tarik Data Cloud',
        description: 'Sedang mengunduh dan menyelaraskan katalog data dari cloud...',
      })
      result = await syncPullStore.pullNow({ initialCloudRead: isInitial })
    } catch (err) {
      syncProgressStore.finishError(err.message || 'Gagal menarik data cloud.')
      const finishedAt = new Date().toISOString()
      void syncActivityLogStore.record({
        type: 'pull',
        action: 'PULL_NOW',
        status: 'failed',
        code: 'EXCEPTION',
        startedAt,
        finishedAt,
        ...ctx,
        summary: {},
      })
      pullSuccess.value = false
      pullMessage.value = err.message || 'Gagal menarik data cloud.'
      return
    }

    const finishedAt = new Date().toISOString()
    const status = classifyPullStatus(result)

    void syncActivityLogStore.record({
      type: 'pull',
      action: 'PULL_NOW',
      status,
      code: result.code || (result.ok ? 'SYNC_PULL_SUCCESS' : 'SYNC_PULL_FAILED'),
      startedAt,
      finishedAt,
      ...ctx,
      summary: {
        fetched: typeof result.fetched === 'number' ? result.fetched : 0,
        applied: typeof result.applied === 'number' ? result.applied : 0,
        ignored: typeof result.ignored === 'number' ? result.ignored : 0,
        cursorBefore:
          typeof result.cursorBefore === 'number' &&
          Number.isInteger(result.cursorBefore) &&
          result.cursorBefore >= 0
            ? result.cursorBefore
            : null,
        cursorAfter:
          typeof result.cursorAfter === 'number' &&
          Number.isInteger(result.cursorAfter) &&
          result.cursorAfter >= 0
            ? result.cursorAfter
            : null,
      },
    })

    await syncConflictStore.loadConflicts()
    if (result.ok) {
      if (initialCloudRead) {
        let guard = null
        let statusRefresh = null
        try {
          guard = await syncContextGuardStore.check()
          statusRefresh = await syncStatusStore.refresh()
          await syncPushStore.refreshPendingCount()
        } catch {
          pullSuccess.value = false
          pullMessage.value =
            'Data Cloud telah diterapkan, tetapi status sinkronisasi belum dapat diverifikasi. Pengiriman tetap diblokir sampai status aman.'
          return
        }

        if (!guard?.ok || guard.status !== 'safe' || !statusRefresh?.ok) {
          pullSuccess.value = false
          pullMessage.value =
            'Data Cloud telah diterapkan, tetapi status sinkronisasi belum dapat diverifikasi. Pengiriman tetap diblokir sampai status aman.'
          return
        }
      }

      if (wasPushOnly && !initialCloudRead) {
        try {
          await syncContextGuardStore.check()
          await syncStatusStore.refresh()
          await syncPushStore.refreshPendingCount()
        } catch {
          // Pull already succeeded; the next status refresh will reconcile the UI.
        }
      }

      await syncPushStore.refreshPendingCount().catch(() => null)
      pullSuccess.value = true
      const applied = result.applied ?? 0
      if (applied === 0) {
        pullMessage.value = initialCloudRead
          ? 'Tidak ada data Cloud baru untuk dimuat.'
          : 'Data lokal sudah terbaru.'
      } else {
        pullMessage.value = `${applied} perubahan cloud diterapkan.`
      }
      await syncProgressStore.finishSuccess(pullMessage.value)
      return result
    } else {
      pullSuccess.value = false
      if (result.code === 'CLOUD_INITIALIZATION_WORKSPACE_NOT_EMPTY') {
        pullMessage.value =
          'Data lokal belum tersinkron (misal: shift/kas yang sedang berjalan). Bersihkan cache lokal jika ingin memuat ulang dari Cloud.'
      } else {
        pullMessage.value = result.error?.message ?? result.message ?? 'Gagal menarik data cloud.'
      }
      syncProgressStore.finishError(pullMessage.value)
      return result
    }
  } finally {
    if (isInitial) {
      isInitialPullRunning.value = false
    }
  }
}

async function handleBootstrapNow() {
  if (isAnySyncOperationBusy.value || isContextGuardMutationBlocked.value) return
  resetRecoveryPresentation()
  syncHealthStore.resetResult()
  bootstrapMessage.value = ''
  const startedAt = new Date().toISOString()
  const ctx = snapshotCloudContext()
  let result
  try {
    result = await syncBootstrapStore.bootstrapNow()
  } catch (err) {
    const finishedAt = new Date().toISOString()
    void syncActivityLogStore.record({
      type: 'bootstrap',
      action: 'BOOTSTRAP',
      status: 'failed',
      code: 'EXCEPTION',
      startedAt,
      finishedAt,
      ...ctx,
      summary: {},
    })
    bootstrapSuccess.value = false
    bootstrapMessage.value = err.message || 'Gagal menyiapkan data lokal.'
    return
  }

  const finishedAt = new Date().toISOString()
  const status = classifyBootstrapStatus(result)

  void syncActivityLogStore.record({
    type: 'bootstrap',
    action: 'BOOTSTRAP',
    status,
    code: result.code || (result.ok ? 'BOOTSTRAP_STAGED' : 'BOOTSTRAP_FAILED'),
    startedAt,
    finishedAt,
    ...ctx,
    summary: {
      stagedCount: result.stagedCount ?? 0,
    },
  })

  if (result.ok) {
    bootstrapSuccess.value = true
    bootstrapMessage.value = 'Data lokal siap disinkronkan. Gunakan Sync Sekarang.'
    await syncPushStore.refreshPendingCount()
  } else {
    bootstrapSuccess.value = false
    if (result.code === 'BOOTSTRAP_PREFLIGHT_FAILED') {
      bootstrapMessage.value = 'Sebagian data lokal belum kompatibel untuk sinkronisasi.'
    } else if (result.code === 'BOOTSTRAP_SERVER_NOT_EMPTY') {
      bootstrapMessage.value =
        'Bisnis Cloud sudah memiliki data. Gunakan Muat Data Cloud untuk perangkat baru, bukan Siapkan Data Lokal.'
    } else {
      bootstrapMessage.value =
        result.error?.message ?? result.message ?? 'Gagal menyiapkan data lokal.'
    }
  }
}

async function handleUseServer(conflictId) {
  if (isAnySyncOperationBusy.value || isContextGuardMutationBlocked.value) return
  const guardAllowed = await ensureContextGuardAllowsMutation()
  if (!guardAllowed) return

  resetRecoveryPresentation()
  syncHealthStore.resetResult()
  conflictMessage.value = ''
  const startedAt = new Date().toISOString()
  const ctx = snapshotCloudContext()
  let result
  try {
    result = await syncConflictStore.useServer(conflictId)
  } catch (err) {
    const finishedAt = new Date().toISOString()
    void syncActivityLogStore.record({
      type: 'conflict',
      action: 'USE_SERVER',
      status: 'failed',
      code: 'EXCEPTION',
      startedAt,
      finishedAt,
      ...ctx,
      summary: {},
    })
    conflictSuccess.value = false
    conflictMessage.value = err.message || 'Gagal menyelesaikan konflik.'
    return
  }

  const finishedAt = new Date().toISOString()
  void syncActivityLogStore.record({
    type: 'conflict',
    action: 'USE_SERVER',
    status: result.ok ? 'success' : 'failed',
    code:
      result.code || (result.ok ? 'CONFLICT_USE_SERVER_RESOLVED' : 'CONFLICT_RESOLUTION_FAILED'),
    startedAt,
    finishedAt,
    ...ctx,
    summary: {},
  })

  if (result.ok) {
    conflictSuccess.value = true
    conflictMessage.value = 'Gunakan Tarik Data Cloud untuk mengambil data server.'
    await syncPushStore.refreshPendingCount()
  } else {
    conflictSuccess.value = false
    conflictMessage.value = result.message || 'Gagal menyelesaikan konflik.'
  }
}

async function handleKeepLocal(conflictId) {
  if (isAnySyncOperationBusy.value || isContextGuardMutationBlocked.value) return
  const guardAllowed = await ensureContextGuardAllowsMutation()
  if (!guardAllowed) return

  resetRecoveryPresentation()
  syncHealthStore.resetResult()
  conflictMessage.value = ''
  const startedAt = new Date().toISOString()
  const ctx = snapshotCloudContext()
  let result
  try {
    result = await syncConflictStore.keepLocal(conflictId)
  } catch (err) {
    const finishedAt = new Date().toISOString()
    void syncActivityLogStore.record({
      type: 'conflict',
      action: 'KEEP_LOCAL',
      status: 'failed',
      code: 'EXCEPTION',
      startedAt,
      finishedAt,
      ...ctx,
      summary: {},
    })
    conflictSuccess.value = false
    conflictMessage.value = err.message || 'Gagal menyelesaikan konflik.'
    return
  }

  const finishedAt = new Date().toISOString()
  void syncActivityLogStore.record({
    type: 'conflict',
    action: 'KEEP_LOCAL',
    status: result.ok ? 'success' : 'failed',
    code:
      result.code || (result.ok ? 'CONFLICT_KEEP_LOCAL_RESOLVED' : 'CONFLICT_RESOLUTION_FAILED'),
    startedAt,
    finishedAt,
    ...ctx,
    summary: {},
  })

  if (result.ok) {
    conflictSuccess.value = true
    conflictMessage.value =
      'Konflik selesai. Gunakan Sync Sekarang untuk mengirim ulang data lokal.'
    await syncPushStore.refreshPendingCount()
  } else {
    conflictSuccess.value = false
    conflictMessage.value = result.message || 'Gagal menyelesaikan konflik.'
  }
}

// ── Login flow ───────────────────────────────────────────────────────────────
async function handleLogin() {
  if (!email.value || !password.value) return

  loginErrorMessage.value = ''

  const result = await cloudStore.login(email.value, password.value)

  if (!result.ok) {
    if (result.state === 'two_factor_required') {
      loginErrorMessage.value =
        'Akun memerlukan verifikasi 2FA tambahan. Penyelesaian interaktif akan tersedia pada AUTH-M08.'
      return
    }
    loginErrorMessage.value = describeLoginError(result.error).message
    return
  }

  const { businesses } = result

  if (businesses.length === 0) {
    step.value = 'done'
    return
  }

  // PREM-M03: never auto-link – the user must confirm the Cloud business.
  pendingBusiness.value = businesses.length === 1 ? businesses[0] : null
  step.value = businesses.length === 1 ? 'confirm-link' : 'select-business'
}

function continueAfterCloudLogin(businesses) {
  if (!Array.isArray(businesses)) return
  if (businesses.length === 0) {
    step.value = 'done'
    return
  }

  // Never auto-link a Cloud business; the user must confirm it explicitly.
  pendingBusiness.value = businesses.length === 1 ? businesses[0] : null
  step.value = businesses.length === 1 ? 'confirm-link' : 'select-business'
}

// ── In-App Registration flow ─────────────────────────────────────────────────
async function handleRegister() {
  registerErrorMessage.value = ''

  if (
    !registerName.value.trim() ||
    !registerEmail.value.trim() ||
    !registerBusinessName.value.trim() ||
    !registerPassword.value
  ) {
    registerErrorMessage.value = 'Mohon isi nama lengkap, nama bisnis, email, dan password.'
    return
  }

  if (registerPassword.value.length < 8) {
    registerErrorMessage.value = 'Password minimal 8 karakter.'
    return
  }

  if (registerPassword.value !== registerPasswordConfirmation.value) {
    registerErrorMessage.value = 'Konfirmasi password tidak cocok.'
    return
  }

  const result = await cloudStore.register({
    name: registerName.value.trim(),
    email: registerEmail.value.trim(),
    password: registerPassword.value,
    password_confirmation: registerPasswordConfirmation.value,
    business_name: registerBusinessName.value.trim(),
  })

  if (!result.ok) {
    registerErrorMessage.value = describeRegisterError(result.error).message
    return
  }

  if (result.state === 'pending_email') {
    pendingRegistration.value = {
      ...result.registration,
      email: registerEmail.value.trim(),
    }
    otpErrorMessage.value = ''
    authMode.value = 'login'
    return
  }

  registerErrorMessage.value = 'Registrasi belum dapat dilanjutkan.'
}

async function handleOtpVerify({ registrationId, code }) {
  otpErrorMessage.value = ''
  const result = await cloudStore.verifyRegistrationOtp(registrationId, code)
  if (!result.ok) {
    otpErrorMessage.value = describeOtpError(result.error).message
    return
  }

  const verifiedEmail = pendingRegistration.value?.email || registerEmail.value.trim()
  pendingRegistration.value = null
  clearPendingRegistrationMetadata()
  password.value = ''
  registerPassword.value = ''
  registerPasswordConfirmation.value = ''
  email.value = verifiedEmail
  authMode.value = 'login'
  otpVerifiedMessage.value = 'Email berhasil diverifikasi. Silakan masuk dengan password Anda.'
}

async function handleOtpResend({ registrationId }) {
  otpErrorMessage.value = ''
  const result = await cloudStore.resendRegistrationOtp(
    registrationId,
    pendingRegistration.value?.email || '',
  )
  if (!result.ok) {
    otpErrorMessage.value = describeOtpError(result.error).message
    return
  }
  pendingRegistration.value = {
    ...pendingRegistration.value,
    ...result.registration,
  }
}

function handleOtpBack() {
  otpErrorMessage.value = ''
  pendingRegistration.value = null
  clearPendingRegistrationMetadata()
  authMode.value = 'register'
}

function handleOtpOffline() {
  pendingRegistration.value = null
  authMode.value = 'login'
  otpErrorMessage.value =
    'Registrasi belum selesai. POS offline tetap dapat digunakan tanpa Cloud Login.'
  if (router?.push) void router.push({ name: 'pos' })
}

async function handleGoogleClick() {
  if (googleLoading.value || cloudStore.loading) return

  const operationId = ++googleOperationSequence
  const isCurrentOperation = () => googleOperationSequence === operationId
  googleLoading.value = true
  loginErrorMessage.value = ''
  registerErrorMessage.value = ''

  try {
    const providerResult = await signInWithGoogle()
    if (!isCurrentOperation()) return
    if (!providerResult.ok) {
      const description = describeGoogleLoginError(providerResult)
      if (description.message) {
        loginErrorMessage.value = description.message
        registerErrorMessage.value = description.message
      }
      return
    }

    let idToken = providerResult.idToken
    try {
      if (!isCurrentOperation()) return
      const result = await cloudStore.loginWithGoogle(idToken, 'android', {
        isActive: isCurrentOperation,
      })
      if (!isCurrentOperation()) return
      if (!result.ok) {
        if (result.state === 'two_factor_required') {
          const message = describeGoogleLoginError(result.error).message
          loginErrorMessage.value = message
          registerErrorMessage.value = message
          return
        }

        const description = describeGoogleLoginError(result.error)
        loginErrorMessage.value = description.message
        registerErrorMessage.value = description.message
        if (description.kind === 'account-link-required') {
          authMode.value = 'login'
          googleLinkCollision.value = true
        }
        return
      }

      continueAfterCloudLogin(result.businesses)
    } finally {
      // Release the assertion reference as soon as the exchange is complete.
      idToken = null
      providerResult.idToken = null
    }
  } catch (error) {
    if (isCurrentOperation()) {
      const description = describeGoogleLoginError(error)
      loginErrorMessage.value = description.message
      registerErrorMessage.value = description.message
    }
  } finally {
    if (isCurrentOperation()) googleLoading.value = false
  }
}

function handleForgotPassword(payload) {
  if (payload?.email) {
    recoveryEmail.value = payload.email
  } else if (email.value) {
    recoveryEmail.value = email.value
  }
  forgotErrorMessage.value = ''
  forgotSuccessMessage.value = ''
  resetErrorMessage.value = ''
  resetSuccessMessage.value = ''
  loginErrorMessage.value = ''
  authMode.value = 'forgot'
}

async function handleForgotSubmit(payload) {
  if (recoveryLoading.value) return
  const targetEmail = String(payload?.email ?? '').trim()
  recoveryEmail.value = targetEmail
  forgotErrorMessage.value = ''
  forgotSuccessMessage.value = ''
  const opId = ++recoveryOperationSequence
  recoveryLoading.value = true
  try {
    const result = await cloudStore.forgotPassword(targetEmail)
    if (opId !== recoveryOperationSequence) return
    if (!result.ok) {
      forgotErrorMessage.value = describeForgotPasswordError(result.error).message
      return
    }
    forgotSuccessMessage.value =
      'Jika akun memenuhi syarat, instruksi pemulihan akan dikirim ke alamat email tersebut. Periksa kotak masuk dan folder spam.'
  } finally {
    if (opId === recoveryOperationSequence) {
      recoveryLoading.value = false
    }
  }
}

function handleGoToReset() {
  resetErrorMessage.value = ''
  resetSuccessMessage.value = ''
  authMode.value = 'reset'
}

function handleBackToForgot() {
  forgotErrorMessage.value = ''
  resetErrorMessage.value = ''
  resetSuccessMessage.value = ''
  authMode.value = 'forgot'
}

function handleBackToLogin() {
  recoveryOperationSequence += 1
  recoveryLoading.value = false
  forgotErrorMessage.value = ''
  forgotSuccessMessage.value = ''
  resetErrorMessage.value = ''
  if (resetSuccessMessage.value) {
    otpVerifiedMessage.value = resetSuccessMessage.value
    resetSuccessMessage.value = ''
  }
  if (recoveryEmail.value) {
    email.value = recoveryEmail.value
  }
  authMode.value = 'login'
}

async function handleResetSubmit(payload) {
  if (recoveryLoading.value) return
  const targetEmail = String(payload?.email ?? '').trim()
  recoveryEmail.value = targetEmail
  resetErrorMessage.value = ''
  resetSuccessMessage.value = ''
  const opId = ++recoveryOperationSequence
  recoveryLoading.value = true
  try {
    const result = await cloudStore.resetPassword({
      email: targetEmail,
      token: payload?.token,
      password: payload?.password,
      password_confirmation: payload?.password_confirmation,
    })
    if (opId !== recoveryOperationSequence) return
    if (!result.ok) {
      resetErrorMessage.value = describeResetPasswordError(result.error).message
      return
    }
    email.value = targetEmail
    password.value = ''
    resetSuccessMessage.value = 'Password berhasil diubah. Silakan masuk kembali.'
  } finally {
    if (opId === recoveryOperationSequence) {
      recoveryLoading.value = false
    }
  }
}

function handleRecoveryOffline() {
  recoveryOperationSequence += 1
  recoveryLoading.value = false
  forgotErrorMessage.value = ''
  forgotSuccessMessage.value = ''
  resetErrorMessage.value = ''
  resetSuccessMessage.value = ''
  authMode.value = 'login'
  if (router?.push) void router.push({ name: 'pos' })
}

function handleEmailChangeSessionRevoked(payload = {}) {
  const isAuthoritativeSuccess = payload?.outcome === 'verified' && payload?.state === 'verified'
  emailChangeCompleted.value = isAuthoritativeSuccess
  step.value = 'login'
  authMode.value = 'login'
  email.value = ''
  password.value = ''
  if (isAuthoritativeSuccess) {
    otpVerifiedMessage.value = 'Email berhasil diperbarui. Silakan masuk kembali.'
    loginErrorMessage.value = ''
  } else {
    otpVerifiedMessage.value = ''
    loginErrorMessage.value =
      'Sesi Cloud telah berakhir, tetapi perubahan email belum dapat dipastikan. Periksa email akun atau masuk kembali.'
  }
}

function handleAuthLogin(payload) {
  emailChangeCompleted.value = false
  email.value = payload.email
  password.value = payload.password
  void handleLogin()
}

async function handleCashierCodeLogin(payload) {
  emailChangeCompleted.value = false
  loginErrorMessage.value = ''

  const result = await cloudStore.loginWithCashierCode({
    code: payload?.code ?? '',
    deviceName: payload?.deviceName ?? '',
  })

  if (!result.ok) {
    loginErrorMessage.value = describeCashierCodeLoginError(result.error).message
    return
  }

  continueAfterCloudLogin(result.businesses)
}

function handleLoginRoleChange(role) {
  loginRole.value = role === 'cashier' ? 'cashier' : 'owner'
  loginErrorMessage.value = ''
}

function handleAuthRegister(payload) {
  registerName.value = payload.name
  registerBusinessName.value = payload.businessName
  registerEmail.value = payload.email
  registerPassword.value = payload.password
  registerPasswordConfirmation.value = payload.passwordConfirmation
  void handleRegister()
}

function handleSelectBusiness(businessId) {
  const biz = cloudStore.businesses.find((b) => b.id === businessId)
  if (!biz) return
  pendingBusiness.value = biz
  step.value = 'confirm-link'
}

async function handleConfirmLink() {
  if (!pendingBusiness.value) return

  const biz = pendingBusiness.value
  const result = await cloudStore.selectBusiness(biz.id)
  if (!result.ok) return

  await advanceAfterBusiness(biz)
}

function handleCancelLink() {
  pendingBusiness.value = null
  step.value = cloudStore.businesses.length > 1 ? 'select-business' : 'login'
}

async function handleRelink() {
  loginErrorMessage.value = ''

  const result = await cloudStore.refreshContext()

  if (!result.ok) {
    loginErrorMessage.value =
      result.code === 'TOKEN_INVALID'
        ? (cloudStore.error ?? 'Sesi Cloud tidak valid.')
        : describeLoginError(result.error).message
    return
  }

  if (cloudStore.businesses.length === 0) return

  pendingBusiness.value = cloudStore.businesses.length === 1 ? cloudStore.businesses[0] : null
  step.value = cloudStore.businesses.length === 1 ? 'confirm-link' : 'select-business'
}

function goToSubscription() {
  router.push({ name: cloudStore.isLinked ? 'my-subscription' : 'subscription' })
}

async function advanceAfterBusiness(biz) {
  if (!biz.cloud_access) {
    const visibleOutlets = (biz.outlets ?? []).filter((o) => o.status !== 'inactive')
    const defaultOutlet =
      visibleOutlets.find((o) => o.is_primary) || visibleOutlets[0] || null
    if (defaultOutlet && !cloudStore.selectedOutlet) {
      await cloudStore.selectOutlet(defaultOutlet.id).catch(() => null)
    }
    step.value = 'done'
    return
  }

  const actOutlets = (biz.outlets ?? []).filter(
    (o) => o.status === 'active' && o.cloud_access !== false,
  )
  const visibleOutlets = (biz.outlets ?? []).filter((o) => o.status !== 'inactive')
  const ownerRole = (biz.role ?? cloudStore.role) === 'owner'

  if (actOutlets.length === 0) {
    step.value = 'select-outlet' // zero-outlet error shown
    return
  }

  // MULTI-CABANG CASHIER: Kasir terkunci pada 1 cabang spesifik yang ditugaskan
  if (!ownerRole && (biz.role === 'cashier' || cloudStore.role === 'cashier')) {
    const cashierOutlet = actOutlets[0] || visibleOutlets[0]
    if (cashierOutlet) {
      const outletResult = await cloudStore.selectOutlet(cashierOutlet.id)
      if (!outletResult.ok) return
      await finishDeviceStep()
      return
    }
  }

  // MULTI-OUTLET: owners always see the outlet/branch chooser when selecting a
  // business (or when there is more than one branch, including pending-payment
  // branches) so they can explicitly pick which branch this POS device operates.
  if (actOutlets.length === 1 && !ownerRole && visibleOutlets.length <= 1) {
    const outletResult = await cloudStore.selectOutlet(actOutlets[0].id)
    if (!outletResult.ok) return
    await finishDeviceStep()
    return
  }

  step.value = 'select-outlet'
}

function openSwitchOutlet() {
  if (isAnySyncOperationBusy.value || isCashierRole.value) return
  cloudStore.error = null
  step.value = 'select-outlet'
}

function handleCancelSelectOutlet() {
  cloudStore.error = null
  if (cloudStore.isLinked && cloudStore.selectedOutlet) {
    step.value = 'done'
    return
  }
  step.value = cloudStore.businesses.length > 1 ? 'select-business' : 'login'
}

async function refreshOutletList() {
  if (isAnySyncOperationBusy.value) return
  await cloudStore.refreshContext()
}

function formatOutletSubscriptionLabel(outlet) {
  if (!outlet) return ''
  if (outlet.status === 'pending_payment') {
    return 'Menunggu pembayaran langganan cabang'
  }
  if (outlet.cloud_access === false || outlet.status !== 'active') {
    return 'Langganan Cloud cabang tidak aktif'
  }
  const expiresAt = outlet.subscription?.expires_at
  if (expiresAt) {
    const d = new Date(expiresAt)
    if (!Number.isNaN(d.getTime())) {
      return `Cloud Aktif s/d ${d.toLocaleDateString('id-ID', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })}`
    }
  }
  return 'Cloud Aktif'
}

function handlePayOutletSubscription(outlet) {
  if (!outlet) return
  checkoutStore.setTargetOutlet(outlet)
  if (router?.push) {
    void router.push({
      name: cloudStore.isLinked ? 'subscription' : 'subscription',
      query: { outlet_id: String(outlet.id) },
    })
  }
}

async function handleSelectOutlet(outletId) {
  const result = await cloudStore.selectOutlet(outletId)
  if (!result.ok) return
  await finishDeviceStep()
}

/**
 * Shared post-activation handling. A required business switch is a
 * confirmation, not a failure: it opens the "Beralih Bisnis?" modal instead of
 * sending the user back as if something went wrong.
 *
 * @param {object} activation Result of `cloudStore.activateOperationalContext()`.
 * @returns {boolean} true when the flow may continue to the "done" step.
 */
function applyActivationResult(activation) {
  if (activation.ok) {
    step.value = 'done'
    businessStore.mode = 'cloud'
    if (canSync.value) {
      void autoPullAfterActivation()
    }
    if (cloudStore.pushPolicy.role === 'cashier' || cloudStore.role === 'cashier') {
      if (router?.push) {
        void router.push({ name: 'home' })
      }
    } else {
      void checkAdminOfflineAdoption()
    }
    return true
  }
  if (activation.code === 'BUSINESS_SWITCH_CONFIRMATION_REQUIRED') {
    switchErrorMessage.value = ''
    showSwitchModal.value = true
    return false
  }
  step.value = 'select-outlet'
  return false
}

const offlineBackupFootprint = ref(null)
const isRestoringOffline = ref(false)
const restoreSuccessMessage = ref('')
const showAdminOfflineDataModal = ref(false)
const isHandlingAdminOfflineData = ref(false)

async function checkAdminOfflineAdoption() {
  await checkOfflineBackupFootprint()
  if (cloudStore.role !== 'cashier' && offlineBackupFootprint.value) {
    showAdminOfflineDataModal.value = true
  }
}

async function handleAdminMergeAndPush() {
  if (isHandlingAdminOfflineData.value) return
  isHandlingAdminOfflineData.value = true
  try {
    const res = await cloudStore.restoreOfflineDataIntoCloud()
    if (res.ok) {
      if (canSync.value) {
        void syncPushStore.pushNow().catch(() => null)
      }
    }
  } finally {
    isHandlingAdminOfflineData.value = false
    showAdminOfflineDataModal.value = false
    offlineBackupFootprint.value = null
  }
}

async function handleAdminWipeOfflineData() {
  if (isHandlingAdminOfflineData.value) return
  isHandlingAdminOfflineData.value = true
  try {
    const adapter = cloudStore.adapter
    if (adapter) {
      if (typeof adapter.saveWorkspaceSnapshot === 'function') {
        await adapter.saveWorkspaceSnapshot('local:default', null).catch(() => {})
      }
      if (typeof adapter.replaceSyncQueueItems === 'function') {
        await adapter.replaceSyncQueueItems([]).catch(() => {})
      }
    }
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.removeItem('netkasir.local_safety_backup.v1')
      } catch {}
    }
    offlineBackupFootprint.value = null
    showAdminOfflineDataModal.value = false
    if (canSync.value && typeof syncPullStore?.pullLatestCatalog === 'function') {
      void syncPullStore.pullLatestCatalog().catch(() => {})
    }
  } finally {
    isHandlingAdminOfflineData.value = false
    showAdminOfflineDataModal.value = false
  }
}

async function checkOfflineBackupFootprint() {
  const adapter = cloudStore.adapter
  if (!adapter || typeof adapter.loadWorkspaceSnapshot !== 'function') return
  try {
    const active = cloudStore.activeWorkspaceId
    if (active && active !== 'local:default') {
      const snap = await adapter.loadWorkspaceSnapshot('local:default')
      const products = Array.isArray(snap?.products) ? snap.products.length : 0
      const transactions = Array.isArray(snap?.transactions) ? snap.transactions.length : 0
      if (products > 0 || transactions > 0) {
        offlineBackupFootprint.value = { products, transactions }
        return
      }
    }
    offlineBackupFootprint.value = null
  } catch {
    offlineBackupFootprint.value = null
  }
}

async function handleRestoreOfflineDataToCloud() {
  if (isRestoringOffline.value) return
  isRestoringOffline.value = true
  restoreSuccessMessage.value = ''
  try {
    const res = await cloudStore.restoreOfflineDataIntoCloud()
    if (res.ok) {
      const addedProducts = Number(res.addedProductsCount ?? res.productsCount ?? 0)
      const addedTransactions = Number(res.addedTransactionsCount ?? res.transactionsCount ?? 0)
      if (addedProducts === 0 && addedTransactions === 0) {
        restoreSuccessMessage.value = 'Semua data lokal sudah selaras dengan akun Cloud ini.'
      } else {
        restoreSuccessMessage.value = `Berhasil memulihkan ${addedProducts} produk dan ${addedTransactions} transaksi ke akun Cloud ini!`
      }
      await checkOfflineBackupFootprint()
      if (addedProducts === 0 && addedTransactions === 0) {
        setTimeout(() => {
          offlineBackupFootprint.value = null
        }, 2500)
      }
      if (canSync.value) {
        void syncPushStore.pushNow().catch(() => null)
      }
    } else {
      switchErrorMessage.value = res.message || 'Gagal memulihkan data offline.'
    }
  } catch (err) {
    switchErrorMessage.value = 'Gagal memulihkan data: ' + (err?.message || err)
  } finally {
    isRestoringOffline.value = false
  }
}

async function handleConfirmBusinessSwitch({ migrateFromSource = null } = {}) {
  if (isAnySyncOperationBusy.value) return
  switchErrorMessage.value = ''
  const shouldMigrate =
    migrateFromSource !== null
      ? migrateFromSource
      : Boolean(switchPrompt.value?.hasOfflineData)
  const result = await cloudStore.confirmBusinessSwitch({
    autoSyncRunning: syncAutoSyncStore.running === true,
    migrateFromSource: shouldMigrate,
  })
  if (result.ok) {
    showSwitchModal.value = false
    await cloudStore.ensureDeviceBinding({ platform: getPlatform() }).catch(() => null)
    step.value = 'done'
    businessStore.mode = 'cloud'
    if (canSync.value) {
      if (shouldMigrate) {
        void syncPushStore.pushNow().catch(() => null)
      } else {
        await autoPullAfterActivation()
      }
    }
    if (router?.push) {
      void router.push({ name: 'home' })
    }
    return
  }
  switchErrorMessage.value = result.message ?? result.error?.message ?? 'Perpindahan bisnis gagal.'
}

function handleCancelBusinessSwitch() {
  cloudStore.cancelBusinessSwitch()
  showSwitchModal.value = false
  switchErrorMessage.value = ''
  step.value = 'done'
}

/**
 * INT-02 + PAIR-01:
 *  - kasir: hanya *resolve* `device_context` milik perangkat yang sudah dipasangkan
 *    pemilik lewat kode 4 digit (tidak pernah mendaftar sendiri);
 *  - owner/member: tidak perlu pairing, perangkat di-bind otomatis oleh server.
 */
async function finishDeviceStep() {
  if (cloudStore.pushPolicy.role === 'cashier' || cloudStore.role === 'cashier') {
    await cloudStore.resolveCashierDevice().catch(() => null)

    if (cloudStore.selectedBusiness?.business_type_status !== 'legacy') {
      const activation = await cloudStore.activateOperationalContext()
      if (!applyActivationResult(activation)) return
      if (!cloudStore.registeredDeviceId) {
        showCashierPairingModal.value = true
      }
      return
    }

    step.value = 'done'
    businessStore.mode = 'cloud'
    if (!cloudStore.registeredDeviceId) {
      showCashierPairingModal.value = true
    } else if (canSync.value) {
      void autoPullAfterActivation()
    }
    if (router?.push && cloudStore.registeredDeviceId) {
      void router.push({ name: 'home' })
    }
    return
  }

  // Owner/member: never register a device from the app. The dashboard owns
  // device management; the binding is resolved silently so sync metadata stays
  // consistent, and a failure never blocks the login itself.
  if (cloudStore.selectedBusiness?.business_type_status !== 'legacy') {
    const activation = await cloudStore.activateOperationalContext()
    if (!activation.ok) {
      applyActivationResult(activation)
      return
    }
    await cloudStore.ensureDeviceBinding({ platform: getPlatform() }).catch(() => null)
    step.value = 'done'
    businessStore.mode = 'cloud'
    if (canSync.value) {
      await autoPullAfterActivation()
    }
    if (router?.push) {
      void router.push({ name: 'home' })
    }
    return
  }

  step.value = 'done'
  businessStore.mode = 'cloud'
  await cloudStore.ensureDeviceBinding({ platform: getPlatform() }).catch(() => null)
  if (canSync.value) {
    await autoPullAfterActivation()
  }
  if (router?.push) {
    void router.push({ name: 'home' })
  }
}

async function handleCashierPaired() {
  showCashierPairingModal.value = false
  step.value = 'done'
  businessStore.mode = 'cloud'
  if (canSync.value) {
    await autoPullAfterActivation()
  }
  if (router?.push) {
    void router.push({ name: 'home' })
  }
}

function requestDisconnect() {
  if (isAnySyncOperationBusy.value) return
  showDisconnectConfirm.value = true
}

async function confirmDisconnect({ preserveLocalData = false } = {}) {
  showDisconnectConfirm.value = false
  resetRecoveryPresentation()
  syncHealthStore.resetResult()
  autoSyncMessage.value = ''
  autoSyncSuccess.value = false
  syncAutoSyncStore.resetPresentation()

  if (!preserveLocalData) {
    await clearLocalCache({
      pinia: null,
      adapter: cloudStore.adapter,
      scheduler: cloudStore.scheduler,
      resetBusiness: true,
    })
  }

  await cloudStore.logout()
  googleLinkCollision.value = false
  email.value = ''
  password.value = ''
  pendingBusiness.value = null
  loginErrorMessage.value = ''
  step.value = 'login'
}

watch(
  [
    () => cloudStore.user?.id,
    () => cloudStore.selectedBusiness?.id,
    () => cloudStore.selectedOutlet?.id,
    () => cloudStore.registeredDeviceId,
    () => cloudStore.deviceIdentifier,
    () => canSync.value,
  ],
  async () => {
    autoSyncMessage.value = ''
    autoSyncSuccess.value = false
    syncAutoSyncStore.resetPresentation()
    if (canSync.value) {
      await syncAutoSyncStore.loadPreference()
    } else {
      syncAutoSyncStore.enabled = false
    }
  },
)

// Sync context to adapter on mount (if already hydrated)
onMounted(async () => {
  if (cloudStore.isLinked) {
    step.value = 'done'
  }

  if (cloudStore.isAuthenticated) {
    try {
      await syncPushStore.refreshPendingCount()
      await syncConflictStore.loadConflicts()
      await syncActivityLogStore.refresh({ limit: 10 })
      if (canSync.value) {
        await syncAutoSyncStore.loadPreference()
      }
    } catch {
      // Non-blocking best-effort refresh
    }
  }

  if (canSync.value && productStore.products.length === 0 && !syncPullStore.loading) {
    void autoPullAfterActivation()
  }
})
</script>

<template>
  <div
    :class="
      isOnboarding
        ? 'min-h-dvh flex flex-col justify-center items-center bg-[#F7F8FC] px-4 py-8 sm:px-6'
        : ''
    "
  >
    <div
      :class="[
        'w-full space-y-5 pb-6 mx-auto',
        isOnboarding && !cloudStore.isAuthenticated
          ? 'max-w-md'
          : 'max-w-2xl'
      ]"
    >
      <!-- Back button during onboarding login step -->
      <div v-if="isOnboarding && !cloudStore.isAuthenticated && step === 'login'" class="mb-2">
        <button
          id="cloud-onboarding-back-btn"
          type="button"
          aria-label="Kembali ke pilihan awal"
          title="Kembali ke pilihan awal"
          data-testid="cloud-onboarding-back"
          class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-zinc-200 bg-white text-ink-primary shadow-2xs transition hover:bg-zinc-50 active:scale-95 cursor-pointer dark:border-slate-700 dark:bg-slate-800 dark:text-zinc-200"
          @click="router.push({ name: 'welcome' })"
        >
          <span class="sr-only">Kembali ke pilihan awal</span>
          <svg class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true">
            <path stroke-linecap="round" stroke-linejoin="round" d="M15 19l-7-7 7-7" />
          </svg>
        </button>
      </div>

      <header class="space-y-4" data-testid="cloud-page-header">
        <div class="flex items-center gap-3">
          <span
            class="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-primary"
          >
            <AppIcon name="cloud" class="size-6" />
          </span>
          <div class="min-w-0">
            <h1 class="text-2xl font-semibold tracking-tight text-ink-primary">
              {{ cloudPageTitle }}
            </h1>
            <p class="mt-1 text-sm leading-relaxed text-ink-secondary">
              {{ cloudPageDescription }}
            </p>
          </div>
        </div>
        <div
          v-if="cloudStore.isAuthenticated && !(isLinked && step === 'done')"
          class="flex items-center gap-3 rounded-2xl border border-zinc-200/70 bg-white px-4 py-3"
          data-testid="cloud-signed-in-account"
        >
          <span
            class="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary"
            aria-hidden="true"
          >
            {{ (cloudStore.user?.name || cloudStore.user?.email || 'A').slice(0, 1).toUpperCase() }}
          </span>
          <div class="min-w-0 flex-1">
            <p class="truncate text-sm font-medium text-ink-primary">
              {{ cloudStore.user?.name || 'Akun Cloud' }}
            </p>
            <p class="truncate text-xs text-ink-secondary" data-testid="link-cloud-account">
              {{ cloudAccountEmail }}
            </p>
          </div>
          <span
            class="flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-700"
          >
            <span class="size-1.5 rounded-full bg-emerald-500" aria-hidden="true"></span> Masuk
          </span>
        </div>
      </header>

      <!-- ZERO BUSINESS STATE (Reachable when authenticated but has 0 businesses) -->
      <BaseCard v-if="isZeroBusiness" id="cloud-no-business" class="space-y-3">
        <p class="rounded-2xl bg-danger/10 px-4 py-3 text-sm text-danger">
          Akun Anda belum memiliki Business. Buat Business terlebih dahulu di dashboard web.
        </p>
        <BaseButton
          id="cloud-logout-btn"
          variant="danger"
          :disabled="isAnySyncOperationBusy"
          :loading="cloudStore.loading"
          @click="requestDisconnect"
        >
          Putuskan
        </BaseButton>
      </BaseCard>

      <!-- LOGGED IN STATE -->
      <BaseCard v-else-if="isLinked && step === 'done'" id="cloud-logged-in" class="space-y-4">
        <!-- Offline Backup Recovery Banner -->
        <div
          v-if="offlineBackupFootprint"
          id="offline-recovery-banner"
          class="rounded-2xl border px-4 py-3.5 transition-colors"
          :class="
            restoreSuccessMessage
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200'
              : 'border-amber-200/90 bg-amber-50/90 text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200'
          "
        >
          <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div class="min-w-0 flex-1 space-y-0.5">
              <p class="flex items-center gap-2 text-sm font-bold">
                <svg
                  v-if="!restoreSuccessMessage"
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
                <AppIcon v-else name="check" class="size-4 shrink-0 text-emerald-600" />
                <span>
                  <template v-if="restoreSuccessMessage">Data Offline Selesai Diselaraskan</template>
                  <template v-else-if="offlineBackupFootprint.products > 0 && offlineBackupFootprint.transactions > 0">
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
              <p
                v-if="!restoreSuccessMessage"
                class="text-xs leading-relaxed text-amber-900/80 dark:text-amber-300/90"
              >
                Pulihkan data perangkat sebelum login ke akun Cloud ini.
              </p>
              <p v-else class="text-xs font-medium text-emerald-700 dark:text-emerald-300">
                {{ restoreSuccessMessage }}
              </p>
            </div>
            <button
              v-if="!restoreSuccessMessage"
              type="button"
              :disabled="isRestoringOffline"
              class="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-zinc-200/90 bg-white px-3.5 text-xs font-semibold text-ink-primary shadow-2xs transition hover:bg-zinc-50 active:scale-[0.98] disabled:opacity-50 cursor-pointer dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              @click="handleRestoreOfflineDataToCloud"
            >
              <AppIcon name="download" class="size-3.5 text-primary dark:text-indigo-400" />
              <span>{{ isRestoringOffline ? 'Memulihkan...' : 'Pulihkan Data' }}</span>
            </button>
          </div>
        </div>

        <!-- Onboarding Next Step Guidance Card -->
        <div
          v-if="isOnboarding || !cashierStore.activeCashier?.pinConfigured"
          id="cloud-onboarding-next-card"
          data-testid="cloud-onboarding-next"
          class="rounded-2xl border border-primary/20 bg-primary/5 p-4 sm:p-5"
        >
          <div class="flex items-start gap-3.5">
            <span
              class="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary text-white"
            >
              <AppIcon name="store" class="size-5" />
            </span>
            <div class="min-w-0 flex-1">
              <h3 class="text-base font-bold text-ink-primary">Siap mulai berjualan</h3>
              <p class="mt-1 text-sm leading-relaxed text-ink-secondary">
                {{
                  cashierStore.activeCashier?.pinConfigured
                    ? 'PIN kasir dan sesi shift telah disinkronkan dari Cloud. Kasir siap melakukan transaksi.'
                    : 'Siapkan PIN kasir untuk melanjutkan ke POS.'
                }}
              </p>
              <div class="mt-4 flex flex-wrap gap-2.5">
                <BaseButton
                  v-if="cashierStore.activeCashier?.pinConfigured"
                  id="cloud-onboarding-continue-pos-btn"
                  data-testid="cloud-onboarding-continue-pos"
                  variant="primary"
                  @click="router.push({ name: 'pos' })"
                >
                  Mulai Transaksi POS
                </BaseButton>
                <BaseButton
                  v-if="!cashierStore.activeCashier?.pinConfigured"
                  id="cloud-onboarding-continue-pin-btn"
                  data-testid="cloud-onboarding-continue-pin"
                  variant="primary"
                  @click="router.push({ name: 'pin-setup' })"
                >
                  Lanjut ke PIN kasir
                </BaseButton>
              </div>
            </div>
          </div>
        </div>
        <!-- Workspace Alignment Pending Banner (Cloud active, local workspace awaiting alignment) -->
        <div
          v-if="cloudStore.cloudAccess === true && !cloudStore.isOperationalCloudAccess && cloudStore.selectedBusiness"
          data-testid="cloud-workspace-align-banner"
          class="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200 space-y-2.5"
        >
          <div class="flex items-start gap-3">
            <AppIcon name="alert-circle" class="mt-0.5 size-5 shrink-0 text-amber-600" />
            <div class="min-w-0 flex-1">
              <p class="text-sm font-semibold">Ruang Kerja Lokal Belum Selaras dengan Bisnis Cloud</p>
              <p class="mt-1 text-xs leading-relaxed text-amber-800 dark:text-amber-300">
                Langganan Cloud sudah aktif, tetapi ruang kerja lokal perangkat ini masih menggunakan identitas lama. Selaraskan ruang kerja agar sinkronisasi dapat berjalan.
              </p>
            </div>
          </div>
          <BaseButton
            size="sm"
            variant="primary"
            data-testid="cloud-align-workspace-btn"
            :loading="cloudStore.loading"
            @click="
              cloudStore.requiresBusinessSwitch
                ? (showSwitchModal = true)
                : handleConfirmBusinessSwitch({ migrateFromSource: true })
            "
          >
            Selaraskan Ruang Kerja Sekarang
          </BaseButton>
        </div>

        <!-- PREM-M03: link status summary -->
        <div
          id="cloud-link-summary"
          class="space-y-4"
        >
          <!-- Business Header Row -->
          <div class="flex items-start gap-3.5">
            <span
              class="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary dark:bg-indigo-500/15 dark:text-indigo-400"
            >
              <AppIcon name="store" class="h-5 w-5" />
            </span>
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-2">
                <h3
                  class="text-lg font-bold tracking-tight text-ink-primary dark:text-white truncate"
                  data-testid="cloud-link-business"
                >
                  {{ cloudStore.selectedBusiness?.name ?? '-' }}
                </h3>
                <span
                  class="inline-flex items-center rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide"
                  :class="
                    cloudStore.cloudAccess
                      ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                      : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                  "
                >
                  {{ cloudStore.cloudAccess ? 'Terhubung' : 'Mode Lokal' }}
                </span>
              </div>
              <p class="mt-0.5 text-xs text-ink-secondary truncate">
                <span data-testid="cloud-link-email">{{ cloudAccountEmail }}</span>
                <span class="mx-1">·</span>
                <span>Paket <span data-testid="cloud-link-subscription">{{ cloudSubscriptionLabel }}</span></span>
              </p>
            </div>
          </div>

          <!-- Active Outlet Highlight Box -->
          <div
            class="flex flex-col gap-3 rounded-2xl bg-surface px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between dark:bg-slate-800/50"
          >
            <div class="min-w-0 space-y-1">
              <p class="text-[10px] font-bold uppercase tracking-wider text-ink-secondary">
                Outlet Aktif
              </p>
              <div
                class="flex flex-wrap items-center gap-2 text-sm font-bold text-ink-primary dark:text-white"
                data-testid="cloud-link-outlet"
              >
                <span>{{ cloudStore.selectedOutlet?.name ?? '-' }}</span>
                <span
                  v-if="cloudStore.selectedOutlet?.code"
                  class="font-mono text-xs font-medium text-ink-secondary"
                >
                  {{ cloudStore.selectedOutlet.code }}
                </span>
                <span
                  v-if="cloudStore.selectedOutlet?.is_primary"
                  class="rounded-md bg-primary/10 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-primary dark:bg-indigo-500/20 dark:text-indigo-300"
                >
                  Utama
                </span>
              </div>
            </div>

            <button
              v-if="!isCashierRole && (isOwnerRole || allBusinessOutlets.length > 1)"
              id="cloud-switch-outlet-btn"
              type="button"
              :disabled="isAnySyncOperationBusy || cloudStore.loading"
              class="inline-flex h-9 shrink-0 items-center justify-center rounded-xl border border-zinc-200/90 bg-white px-3.5 text-xs font-semibold text-ink-primary shadow-2xs transition hover:bg-zinc-50 active:scale-[0.98] disabled:opacity-50 cursor-pointer dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              @click="openSwitchOutlet"
            >
              Ganti Cabang
            </button>
          </div>

          <!-- Cashier Unpaired Warning Card -->
          <div
            v-if="isCashierRole && !cloudStore.registeredDeviceId"
            id="cloud-cashier-unpaired-card"
            class="rounded-2xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 shadow-2xs space-y-2"
            data-testid="cloud-cashier-unpaired-card"
          >
            <div class="flex items-center gap-2">
              <span class="text-base">📱</span>
              <span class="font-bold">Perangkat Kasir Belum Dipasangkan</span>
            </div>
            <p class="text-amber-700 leading-relaxed text-[11px]">
              Perangkat ini belum dipasangkan dengan Dashboard Toko. Minta kode pairing 4 digit dari pemilik toko untuk menghubungkan perangkat kasir ini.
            </p>
            <BaseButton
              id="cloud-cashier-pair-btn"
              data-testid="cloud-cashier-pair-btn"
              size="sm"
              variant="primary"
              :disabled="isAnySyncOperationBusy || cloudStore.loading"
              @click="showCashierPairingModal = true"
            >
              Pasangkan Perangkat (4 Digit)
            </BaseButton>
          </div>

          <!-- Primary CTA: Mulai Kasir (POS) -->
          <div class="flex flex-col sm:flex-row gap-2">
            <button
              id="cloud-done-go-pos-btn"
              data-testid="cloud-done-go-pos"
              type="button"
              class="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-white shadow-xs transition hover:bg-primary-light active:scale-[0.99] cursor-pointer"
              @click="router.push({ name: 'pos' })"
            >
              <AppIcon name="pos" class="h-4 w-4 shrink-0" />
              <span>{{ cloudStore.cloudAccess ? 'Mulai Kasir (POS) →' : 'Lanjut ke Kasir (Mode Lokal) →' }}</span>
            </button>
            <button
              v-if="!cloudStore.cloudAccess"
              id="cloud-activate-subscription-btn"
              data-testid="cloud-activate-subscription"
              type="button"
              class="inline-flex h-11 items-center justify-center rounded-xl border border-zinc-200/90 bg-white px-4 text-sm font-semibold text-ink-primary transition hover:bg-zinc-50 cursor-pointer dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              @click="goToSubscription"
            >
              Aktifkan Cloud Sync
            </button>
          </div>
        </div>

        <!-- P23: Context Guard Warning Banner -->
        <div
          v-if="isContextGuardBlocked"
          id="sync-context-guard-warning"
          class="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900 shadow-sm"
        >
          <div class="flex items-start gap-3">
            <span class="text-lg">⚠️</span>
            <div>
              <p class="font-semibold">Konteks sinkronisasi tidak cocok dengan data lokal.</p>
              <p class="mt-1 text-xs text-rose-700">
                {{
                  syncContextGuardStore.code === 'SYNC_CONTEXT_MISMATCH'
                    ? 'Data sinkronisasi lokal terikat pada outlet/perangkat berbeda.'
                    : syncContextGuardStore.code === 'SYNC_CONTEXT_BUSINESS_MISMATCH'
                      ? 'Data sinkronisasi lokal terikat pada bisnis berbeda.'
                      : syncContextGuardStore.code === 'SYNC_CONTEXT_METADATA_CONFLICT'
                        ? 'Metadata sinkronisasi lokal tidak konsisten.'
                        : syncContextGuardStore.code === 'SYNC_CONTEXT_METADATA_INVALID'
                          ? 'Metadata sinkronisasi lokal tidak valid.'
                          : 'Operasi sinkronisasi diblokir untuk mencegah ketidakkonsistenan data.'
                }}
              </p>
            </div>
          </div>
        </div>

        <!-- Workspace recovery required -->
        <div
          v-if="cloudStore.workspaceRecoveryRequired"
          id="workspace-recovery-warning"
          class="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900 shadow-sm"
        >
          <p class="font-semibold">Pemulihan ruang kerja diperlukan.</p>
          <p class="mt-1 text-xs text-rose-700">
            Perpindahan bisnis sebelumnya terhenti dan pemulihan otomatis tidak selesai.
            Sinkronisasi dan akses data tenant diblokir sampai data ruang kerja dipastikan
            konsisten.
          </p>
        </div>

        <!-- P13: Manual Pull Section -->
        <div
          v-if="canSync"
          id="cloud-pull-section"
          class="space-y-3 rounded-2xl border border-zinc-200/80 bg-white p-4"
        >
          <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div class="flex items-start gap-3 min-w-0">
              <span class="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-primary dark:text-indigo-400">
                <AppIcon name="products" class="h-4.5 w-4.5" />
              </span>
              <div class="min-w-0">
                <p class="text-sm font-bold text-ink-primary dark:text-white">Katalog Cloud</p>
                <p class="text-xs text-ink-secondary">Produk dan kategori bisnis Anda</p>
              </div>
            </div>
            <BaseButton
              id="pull-now-btn"
              v-show="!canInitializeCloudData"
              variant="secondary"
              size="sm"
              :disabled="
                isAnySyncOperationBusy || isContextGuardMutationBlocked || isFreshWorkspace
              "
              :loading="syncPullStore.loading"
              aria-label="Tarik Data Cloud"
              title="Tarik Data Cloud"
              class="w-full shrink-0 !rounded-xl sm:w-auto"
              @click="handlePullNow"
            >
              <AppIcon name="refresh" class="h-3.5 w-3.5" />
              <span class="ml-1.5">Muat Ulang</span>
            </BaseButton>
          </div>

          <p
            v-if="isPushOnlyWorkspace"
            id="cloud-push-only-notice"
            class="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800"
          >
            Perangkat ini sudah terhubung untuk mengirim data. Gunakan Tarik untuk mengambil data
            Cloud pertama kali tanpa menghapus data lokal.
          </p>

          <div v-if="canInitializeCloudData" id="cloud-initialization-notice" class="space-y-3">
            <p class="text-xs text-ink-secondary">Katalog belum dimuat di perangkat ini.</p>
            <BaseButton
              id="cloud-initialize-btn"
              variant="primary"
              size="md"
              :disabled="
                isAnySyncOperationBusy || isContextGuardMutationBlocked || isInitialPullRunning
              "
              :loading="syncPullStore.loading || isInitialPullRunning"
              aria-label="Muat Data Cloud"
              title="Muat Data Cloud"
              class="mt-3 w-full sm:w-auto"
              @click="handlePullNow({ initialCloudRead: true })"
            >
              <AppIcon name="download" class="h-4 w-4" />
              <span class="ml-1.5">Muat Data Cloud</span>
            </BaseButton>
          </div>

          <p
            v-if="pullMessage"
            id="pull-result-message"
            class="rounded-xl px-3 py-2 text-xs font-medium"
            :class="pullSuccess ? 'bg-emerald-50 text-emerald-700' : 'bg-danger/10 text-danger'"
          >
            {{ pullMessage }}
          </p>

          <div
            v-if="syncPullStore.lastResult?.code === 'CLOUD_INITIALIZATION_WORKSPACE_NOT_EMPTY'"
            id="clear-and-pull-section"
            class="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-3.5 space-y-2"
          >
            <p class="text-xs text-amber-800">
              Ada data lokal yang belum tersinkron (seperti kas/shift). Jika Anda ingin menggunakan
              data Cloud sepenuhnya di perangkat ini, bersihkan cache lokal lalu muat ulang dari
              Cloud.
            </p>
            <BaseButton
              id="clear-and-pull-btn"
              variant="secondary"
              size="sm"
              class="w-full sm:w-auto text-amber-800 border-amber-300 hover:bg-amber-100"
              :disabled="isAnySyncOperationBusy || isInitialPullRunning"
              :loading="isInitialPullRunning"
              @click="handleClearAndPull"
            >
              <AppIcon name="trash" class="h-4 w-4 text-amber-700" />
              <span class="ml-1.5 font-medium">Bersihkan</span>
            </BaseButton>
          </div>
        </div>

        <details
          v-if="canSync"
          id="cloud-sync-details"
          class="group rounded-2xl border border-zinc-200/80"
          :open="
            syncConflictStore.openConflictCount > 0 ||
            syncStatusStore.reconciliationRequired ||
            syncBootstrapStore.hasContextMismatch
          "
        >
          <summary
            class="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-semibold text-ink-primary [&::-webkit-details-marker]:hidden dark:text-white"
          >
            <span class="flex items-center gap-3">
              <AppIcon name="sync" class="size-4 text-ink-secondary" />
              <span>Sinkronisasi &amp; Riwayat</span>
            </span>
            <AppIcon
              name="chevron-right"
              class="size-4 text-ink-secondary transition-transform group-open:rotate-90"
            />
          </summary>
          <div class="space-y-4 border-t border-zinc-100 p-4">
            <p class="text-xs text-ink-secondary" data-testid="cloud-link-checked">
              Diperiksa: {{ contextCheckedLabel }}
            </p>

            <!-- P14: Initial Bootstrap Section (Free to Cloud) -->
            <div
              v-if="canSync && !syncBootstrapStore.isStaged"
              id="cloud-bootstrap-section"
              class="space-y-3 rounded-2xl border border-primary/20 bg-primary/5 p-4"
            >
              <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div class="min-w-0">
                  <p class="text-sm font-semibold text-ink-primary">Siapkan Data Lokal ke Cloud</p>
                  <p class="text-xs text-ink-secondary">
                    Upload data offline/FREE yang sudah ada ke server cloud untuk pertama kali
                  </p>
                </div>
                <BaseButton
                  id="bootstrap-btn"
                  variant="primary"
                  size="md"
                  :disabled="isAnySyncOperationBusy || isContextGuardMutationBlocked"
                  :loading="syncBootstrapStore.loading"
                  aria-label="Siapkan Data Lokal ke Cloud"
                  title="Siapkan Data Lokal ke Cloud"
                  class="w-full shrink-0 sm:w-auto"
                  @click="handleBootstrapNow"
                >
                  <AppIcon name="upload" class="h-4 w-4" />
                  <span class="ml-1.5">Siapkan</span>
                </BaseButton>
              </div>

              <div class="grid grid-cols-2 gap-2 text-xs text-ink-secondary sm:grid-cols-3">
                <div id="preview-products">
                  Produk: {{ syncBootstrapStore.previewCounts.products }}
                </div>
                <div id="preview-categories">
                  Kategori: {{ syncBootstrapStore.previewCounts.categories }}
                </div>
                <div id="preview-customers">
                  Pelanggan: {{ syncBootstrapStore.previewCounts.customers }}
                </div>
                <div id="preview-expenses">
                  Pengeluaran: {{ syncBootstrapStore.previewCounts.expenses }}
                </div>
                <div id="preview-transactions">
                  Transaksi: {{ syncBootstrapStore.previewCounts.transactions }}
                </div>
              </div>

              <p
                v-if="bootstrapMessage && !syncBootstrapStore.isStaged"
                id="bootstrap-result-message"
                class="rounded-xl px-3 py-2 text-xs font-medium"
                :class="
                  bootstrapSuccess ? 'bg-emerald-50 text-emerald-700' : 'bg-danger/10 text-danger'
                "
              >
                {{ bootstrapMessage }}
              </p>
            </div>

            <!-- P14: Bootstrap Context Mismatch Notice -->
            <div
              v-if="canSync && syncBootstrapStore.hasContextMismatch"
              id="cloud-bootstrap-mismatch-notice"
              class="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-800"
            >
              Data lokal sudah disiapkan untuk Business/Outlet lain.
            </div>

            <!-- P14: Bootstrap Staged Notice -->
            <div
              v-else-if="canSync && syncBootstrapStore.isStagedForCurrentContext"
              id="cloud-bootstrap-staged-notice"
              class="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800"
            >
              Data lokal siap disinkronkan. Gunakan Sync Sekarang.
            </div>

            <!-- P17: Sync Health & Diagnostics Section -->
            <div
              v-if="canSync"
              id="cloud-health-section"
              class="space-y-3 rounded-2xl border border-primary/20 bg-primary/5 p-4"
            >
              <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div class="min-w-0">
                  <p class="text-sm font-semibold text-ink-primary">Status Sinkronisasi</p>
                  <p class="text-xs text-ink-secondary">
                    Periksa kondisi outbox, konflik, envelope, dan binding lokal
                  </p>
                </div>
                <BaseButton
                  id="sync-health-btn"
                  variant="secondary"
                  size="md"
                  :disabled="isAnySyncOperationBusy"
                  :loading="syncHealthStore.loading"
                  aria-label="Periksa Status Sync"
                  title="Periksa Status Sync"
                  class="w-full shrink-0 sm:w-auto"
                  @click="handleCheckSyncHealth"
                >
                  <AppIcon name="shield" class="h-4 w-4" />
                  <span class="ml-1.5">Periksa</span>
                </BaseButton>
              </div>

              <div
                v-if="syncHealthStore.summary"
                class="grid grid-cols-2 gap-2 text-xs text-ink-secondary sm:grid-cols-3"
              >
                <div id="health-pending-count">
                  Pending: {{ syncHealthStore.summary.pendingCount }}
                </div>
                <div id="health-conflict-count">
                  Konflik: {{ syncHealthStore.summary.openConflictCount }}
                </div>
                <div id="health-inflight-status">
                  In-flight: {{ syncHealthStore.summary.hasInflight ? 'Ya' : 'Tidak' }}
                </div>
                <div id="health-pull-cursor">
                  Pull Cursor: {{ syncHealthStore.summary.pullCursor }}
                </div>
                <div id="health-bootstrap-status">
                  Bootstrap:
                  {{
                    syncHealthStore.summary.bootstrapStatus === 'completed'
                      ? 'Completed'
                      : syncHealthStore.summary.bootstrapStatus === 'staged'
                        ? 'Staged'
                        : syncHealthStore.summary.bootstrapStatus === 'invalid'
                          ? 'Invalid'
                          : 'Belum'
                  }}
                </div>
              </div>

              <div v-if="syncHealthStore.status">
                <p
                  id="sync-health-status-message"
                  class="rounded-xl px-3 py-2 text-xs font-medium"
                  :class="{
                    'bg-emerald-50 text-emerald-700': syncHealthStore.status === 'ready',
                    'bg-amber-50 text-amber-700': syncHealthStore.status === 'attention',
                    'bg-danger/10 text-danger': syncHealthStore.status === 'blocked',
                  }"
                >
                  {{
                    syncHealthStore.status === 'ready'
                      ? 'Status sinkronisasi lokal sehat.'
                      : syncHealthStore.status === 'attention'
                        ? 'Sinkronisasi memerlukan perhatian.'
                        : 'Sinkronisasi memerlukan tindakan sebelum dapat dilanjutkan.'
                  }}
                </p>

                <div
                  v-if="syncHealthStore.issues && syncHealthStore.issues.length > 0"
                  class="mt-2 space-y-1"
                >
                  <div
                    v-for="(issue, index) in syncHealthStore.issues"
                    :key="`${issue.code}-${index}`"
                    :id="`health-issue-${issue.code}-${index}`"
                    class="flex items-center justify-between rounded-lg px-3 py-1.5 text-xs"
                    :class="
                      issue.severity === 'blocked'
                        ? 'bg-danger/5 text-danger'
                        : 'bg-amber-500/10 text-amber-800'
                    "
                  >
                    <span>{{ issue.message }}</span>
                    <span class="font-mono uppercase font-semibold text-[10px]">{{
                      issue.severity
                    }}</span>
                  </div>
                </div>

                <p
                  v-if="syncHealthStore.lastCheckedAt"
                  id="health-last-checked-at"
                  class="mt-2 text-[10px] text-ink-secondary"
                >
                  Terakhir diperiksa: {{ syncHealthStore.lastCheckedAt }}
                </p>
              </div>
            </div>

            <!-- P18: Manual Sync Recovery Center -->
            <div
              v-if="
                canSync &&
                (syncHealthStore.lastResult ||
                  syncRecoveryStore.loading ||
                  recoveryMessage ||
                  syncRecoveryStore.lastResult)
              "
              id="cloud-recovery-section"
              class="space-y-3 rounded-2xl border border-primary/20 bg-primary/5 p-4"
            >
              <div>
                <p class="text-sm font-semibold text-ink-primary">Pemulihan Sinkronisasi</p>
                <p id="recovery-plan-message" class="text-xs text-ink-secondary">
                  {{
                    recoveryPlan?.message ||
                    'Pilih tindakan pemulihan yang sesuai berdasarkan status diagnostik.'
                  }}
                </p>
              </div>

              <div
                v-if="recoveryPlan?.availableActions && recoveryPlan.availableActions.length > 0"
                class="flex flex-wrap gap-2"
              >
                <BaseButton
                  v-if="recoveryActions.includes('RETRY_INFLIGHT')"
                  id="recovery-retry-inflight-btn"
                  variant="primary"
                  size="sm"
                  :disabled="isAnySyncOperationBusy || isContextGuardMutationBlocked"
                  :loading="
                    syncRecoveryStore.loading && syncRecoveryStore.lastAction === 'RETRY_INFLIGHT'
                  "
                  @click="handleRecovery('RETRY_INFLIGHT')"
                >
                  Coba Ulang Push
                </BaseButton>

                <BaseButton
                  v-if="recoveryPlan.availableActions.includes('CONTINUE_PENDING')"
                  id="recovery-continue-pending-btn"
                  variant="primary"
                  size="sm"
                  :disabled="isAnySyncOperationBusy || isContextGuardMutationBlocked"
                  :loading="
                    syncRecoveryStore.loading && syncRecoveryStore.lastAction === 'CONTINUE_PENDING'
                  "
                  @click="handleRecovery('CONTINUE_PENDING')"
                >
                  Lanjutkan Sinkronisasi
                </BaseButton>

                <BaseButton
                  v-if="recoveryPlan.availableActions.includes('PREPARE_BOOTSTRAP')"
                  id="recovery-prepare-bootstrap-btn"
                  variant="primary"
                  size="sm"
                  :disabled="isAnySyncOperationBusy || isContextGuardMutationBlocked"
                  :loading="
                    syncRecoveryStore.loading &&
                    syncRecoveryStore.lastAction === 'PREPARE_BOOTSTRAP'
                  "
                  @click="handleRecovery('PREPARE_BOOTSTRAP')"
                >
                  Siapkan Data Lokal
                </BaseButton>

                <BaseButton
                  v-if="recoveryPlan.availableActions.includes('CONTINUE_BOOTSTRAP')"
                  id="recovery-continue-bootstrap-btn"
                  variant="primary"
                  size="sm"
                  :disabled="isAnySyncOperationBusy || isContextGuardMutationBlocked"
                  :loading="
                    syncRecoveryStore.loading &&
                    syncRecoveryStore.lastAction === 'CONTINUE_BOOTSTRAP'
                  "
                  @click="handleRecovery('CONTINUE_BOOTSTRAP')"
                >
                  Lanjutkan Data Bootstrap
                </BaseButton>
              </div>

              <p
                v-if="recoveryMessage"
                id="recovery-result-message"
                class="rounded-xl px-3 py-2 text-xs font-medium"
                :class="
                  recoverySuccess ? 'bg-emerald-50 text-emerald-700' : 'bg-danger/10 text-danger'
                "
              >
                {{ recoveryMessage }}
              </p>
            </div>

            <!-- INT-04: Sync Request Reconciliation -->
            <div
              v-if="reconciliationPresentation"
              id="cloud-reconciliation-section"
              class="space-y-3 rounded-2xl border p-4"
              :class="
                reconciliationPresentation.tone === 'danger'
                  ? 'border-danger/30 bg-danger/5'
                  : 'border-amber-500/30 bg-amber-500/5'
              "
            >
              <div>
                <p class="text-sm font-semibold text-ink-primary">Rekonsiliasi Pengiriman</p>
                <p id="reconciliation-message" class="text-xs text-ink-secondary">
                  {{ reconciliationPresentation.message }}
                </p>
              </div>

              <BaseButton
                id="reconciliation-recheck-btn"
                variant="secondary"
                size="sm"
                :disabled="isAnySyncOperationBusy || isContextGuardMutationBlocked"
                :loading="syncReconciliationStore.loading"
                @click="handleReconcileRequests"
              >
                Periksa
              </BaseButton>

              <p
                v-if="reconciliationMessage"
                id="reconciliation-result-message"
                class="rounded-xl px-3 py-2 text-xs font-medium"
                :class="
                  reconciliationSuccess
                    ? 'bg-emerald-50 text-emerald-700'
                    : 'bg-danger/10 text-danger'
                "
              >
                {{ reconciliationMessage }}
              </p>
            </div>

            <!-- P16: Manual Full Sync Section -->
            <div
              v-if="canSync"
              id="cloud-sync-all-section"
              class="space-y-3 rounded-2xl border border-primary/20 bg-primary/5 p-4"
            >
              <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div class="min-w-0">
                  <p class="text-sm font-semibold text-ink-primary">Sinkronkan Semua</p>
                  <p class="text-xs text-ink-secondary">
                    Kirim data lokal tertunda lalu ambil pembaruan dari cloud
                  </p>
                </div>
                <BaseButton
                  id="sync-all-btn"
                  variant="primary"
                  size="md"
                  :disabled="
                    syncBootstrapStore.hasContextMismatch ||
                    isAnySyncOperationBusy ||
                    isContextGuardMutationBlocked ||
                    isFreshWorkspace
                  "
                  :loading="syncOrchestratorStore.loading"
                  aria-label="Sinkronkan Semua"
                  title="Sinkronkan Semua"
                  class="w-full shrink-0 sm:w-auto"
                  @click="handleSyncAll"
                >
                  <AppIcon name="sync" class="h-4 w-4" />
                  <span class="ml-1.5">Sync Semua</span>
                </BaseButton>
              </div>

              <p
                v-if="syncAllMessage"
                id="sync-all-result-message"
                class="rounded-xl px-3 py-2 text-xs font-medium"
                :class="
                  syncAllSuccess ? 'bg-emerald-50 text-emerald-700' : 'bg-danger/10 text-danger'
                "
              >
                {{ syncAllMessage }}
              </p>
            </div>

            <!-- P12: Manual Sync Section -->
            <div
              v-if="canSync"
              id="cloud-sync-section"
              class="space-y-3 rounded-2xl border border-primary/20 bg-primary/5 p-4"
            >
              <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div class="min-w-0">
                  <p class="text-sm font-semibold text-ink-primary">Sinkronisasi Cloud</p>
                  <p id="sync-pending-label" class="text-xs text-ink-secondary">
                    {{ syncPushStore.pendingCount }} data menunggu sinkronisasi
                  </p>
                </div>
                <BaseButton
                  id="sync-now-btn"
                  variant="primary"
                  size="md"
                  :disabled="
                    syncBootstrapStore.hasContextMismatch ||
                    isAnySyncOperationBusy ||
                    isContextGuardMutationBlocked
                  "
                  :loading="syncPushStore.loading"
                  aria-label="Sync Sekarang"
                  title="Sync Sekarang"
                  class="w-full shrink-0 sm:w-auto"
                  @click="handleSyncNow"
                >
                  <AppIcon name="upload" class="h-4 w-4" />
                  <span class="ml-1.5">Kirim</span>
                </BaseButton>
              </div>

              <p
                v-if="syncMessage"
                id="sync-result-message"
                class="rounded-xl px-3 py-2 text-xs font-medium"
                :class="syncSuccess ? 'bg-emerald-50 text-emerald-700' : 'bg-danger/10 text-danger'"
              >
                {{ syncMessage }}
              </p>
            </div>

            <!-- P15: Manual Conflict Resolution Section -->
            <div
              v-if="canSync && syncConflictStore.openConflictCount > 0"
              id="cloud-conflict-section"
              class="space-y-3 rounded-2xl border border-danger/20 bg-danger/5 p-4"
            >
              <div>
                <p class="text-sm font-semibold text-danger">Konflik Sinkronisasi</p>
                <p class="text-xs text-ink-secondary">
                  Ada {{ syncConflictStore.openConflictCount }} data konflik yang memerlukan
                  keputusan manual Anda
                </p>
              </div>

              <div class="space-y-2">
                <div
                  v-for="conflict in syncConflictStore.openConflicts"
                  :key="conflict.id"
                  :id="`conflict-item-${conflict.id}`"
                  class="flex flex-col gap-2 rounded-xl bg-surface p-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div class="text-xs">
                    <span class="font-semibold text-ink-primary uppercase">{{
                      conflict.serverEntity || conflict.entityType
                    }}</span>
                    <span class="text-ink-secondary"> • ID: {{ conflict.entityId }}</span>
                    <span class="text-ink-secondary">
                      • Server Version: {{ conflict.serverSyncVersion }}</span
                    >
                  </div>
                  <div class="flex items-center gap-2">
                    <BaseButton
                      :id="`use-server-btn-${conflict.id}`"
                      variant="secondary"
                      size="sm"
                      :disabled="isAnySyncOperationBusy || isContextGuardMutationBlocked"
                      :loading="syncConflictStore.loading"
                      @click="handleUseServer(conflict.id)"
                    >
                      Cloud
                    </BaseButton>
                    <BaseButton
                      :id="`keep-local-btn-${conflict.id}`"
                      variant="primary"
                      size="sm"
                      :disabled="isAnySyncOperationBusy || isContextGuardMutationBlocked"
                      :loading="syncConflictStore.loading"
                      @click="handleKeepLocal(conflict.id)"
                    >
                      Lokal
                    </BaseButton>
                  </div>
                </div>
              </div>

              <p
                v-if="conflictMessage"
                id="conflict-result-message"
                class="rounded-xl px-3 py-2 text-xs font-medium"
                :class="
                  conflictSuccess ? 'bg-emerald-50 text-emerald-700' : 'bg-danger/10 text-danger'
                "
              >
                {{ conflictMessage }}
              </p>
            </div>

            <!-- P20: Safe Foreground Auto Sync Section -->
            <div
              v-if="canSync"
              id="auto-sync-section"
              class="space-y-3 rounded-2xl border border-primary/20 bg-primary/5 p-4"
            >
              <div class="flex items-center justify-between">
                <div class="space-y-0.5">
                  <p class="text-sm font-semibold text-ink-primary">Sinkronisasi Otomatis</p>
                  <p class="text-xs text-ink-secondary">
                    Berjalan hanya saat aplikasi aktif ketika koneksi kembali online atau aplikasi
                    dibuka kembali.
                  </p>
                </div>
                <label class="relative inline-flex cursor-pointer items-center">
                  <input
                    id="auto-sync-toggle"
                    type="checkbox"
                    class="peer sr-only"
                    :checked="syncAutoSyncStore.enabled"
                    :disabled="
                      isAnySyncOperationBusy ||
                      syncAutoSyncStore.loadingPreference ||
                      isContextGuardMutationBlocked ||
                      (!syncAutoSyncStore.enabled && syncContextGuardStore.status !== 'safe')
                    "
                    @change="handleToggleAutoSync"
                  />
                  <div
                    class="peer h-6 w-11 rounded-full bg-surface-muted transition-colors after:absolute after:left-[2px] after:top-[2px] after:h-5 after:w-5 after:rounded-full after:bg-white after:shadow-sm after:transition-all after:content-[''] peer-checked:bg-primary peer-checked:after:translate-x-full peer-disabled:cursor-not-allowed peer-disabled:opacity-50"
                  ></div>
                </label>
              </div>

              <p
                v-if="autoSyncMessage"
                id="auto-sync-status-message"
                class="rounded-xl px-3 py-2 text-xs font-medium"
                :class="
                  autoSyncSuccess ? 'bg-emerald-50 text-emerald-700' : 'bg-danger/10 text-danger'
                "
              >
                {{ autoSyncMessage }}
              </p>

              <p
                v-else-if="syncAutoSyncStore.lastTriggeredAt"
                id="auto-sync-last-status"
                class="text-[11px] text-ink-secondary"
              >
                Auto Sync terakhir: {{ formatActivityTime(syncAutoSyncStore.lastTriggeredAt) }}
                <span v-if="syncAutoSyncStore.lastResult?.code" class="font-mono text-[10px]">
                  ({{ syncAutoSyncStore.lastResult.code }})
                </span>
              </p>
            </div>

            <!-- P19: Sync Activity Log Section -->
            <div
              v-if="canSync"
              id="sync-activity-section"
              class="space-y-3 rounded-2xl border border-primary/20 bg-primary/5 p-4"
            >
              <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div class="min-w-0">
                  <p class="text-sm font-semibold text-ink-primary">Riwayat Sinkronisasi</p>
                  <p class="text-xs text-ink-secondary">
                    Aktivitas dan audit trail sinkronisasi lokal (10 operasi terbaru)
                  </p>
                </div>
                <div class="flex w-full flex-wrap gap-2 sm:w-auto sm:flex-nowrap">
                  <BaseButton
                    id="sync-activity-refresh-btn"
                    variant="secondary"
                    size="md"
                    :disabled="isAnySyncOperationBusy"
                    :loading="syncActivityLogStore.loading"
                    aria-label="Muat Ulang Riwayat"
                    title="Muat Ulang Riwayat"
                    class="min-w-0 flex-1 sm:flex-none"
                    @click="handleRefreshActivityLog"
                  >
                    <AppIcon name="refresh" class="h-4 w-4" />
                    <span class="ml-1.5">Refresh</span>
                  </BaseButton>
                  <BaseButton
                    v-if="syncActivityLogStore.entries.length > 0"
                    id="sync-activity-clear-btn"
                    variant="danger"
                    size="md"
                    :disabled="isAnySyncOperationBusy"
                    :loading="syncActivityLogStore.loading"
                    aria-label="Hapus Riwayat"
                    title="Hapus Riwayat"
                    class="min-w-0 flex-1 sm:flex-none"
                    @click="showClearConfirm = true"
                  >
                    <AppIcon name="trash" class="h-4 w-4" />
                    <span class="ml-1.5">Hapus</span>
                  </BaseButton>
                </div>
              </div>

              <!-- Inline clear confirmation -->
              <div
                v-if="showClearConfirm"
                id="sync-activity-clear-confirm"
                class="rounded-xl border border-danger/20 bg-danger/5 p-3 space-y-2 text-xs"
              >
                <p class="font-medium text-danger">
                  Hanya riwayat aktivitas sinkronisasi yang dihapus. Data POS dan antrean
                  sinkronisasi tidak terpengaruh.
                </p>
                <div class="flex items-center gap-2">
                  <BaseButton
                    id="sync-activity-confirm-clear-btn"
                    variant="danger"
                    size="sm"
                    :disabled="isAnySyncOperationBusy"
                    @click="handleConfirmClearActivityLog"
                  >
                    Hapus
                  </BaseButton>
                  <BaseButton
                    id="sync-activity-cancel-clear-btn"
                    variant="secondary"
                    size="sm"
                    @click="showClearConfirm = false"
                  >
                    Batal
                  </BaseButton>
                </div>
              </div>

              <!-- Activity list error or empty -->
              <p
                v-if="syncActivityLogStore.error"
                id="sync-activity-error"
                class="rounded-xl bg-danger/10 px-3 py-2 text-xs font-medium text-danger"
              >
                Gagal memuat riwayat sinkronisasi.
              </p>

              <div
                v-else-if="visibleActivityEntries.length === 0"
                class="text-xs text-ink-secondary italic py-2"
              >
                Belum ada riwayat aktivitas sinkronisasi.
              </div>

              <div v-else class="space-y-2">
                <div
                  v-for="entry in visibleActivityEntries"
                  :key="entry.id"
                  :id="`activity-entry-${entry.id}`"
                  class="flex flex-col gap-1 rounded-xl bg-surface p-3 text-xs sm:flex-row sm:items-center sm:justify-between"
                >
                  <div class="space-y-0.5">
                    <div class="flex items-center gap-2">
                      <span class="font-semibold text-ink-primary">{{
                        formatActivityAction(entry.action)
                      }}</span>
                      <span
                        class="rounded px-1.5 py-0.5 font-mono text-[10px] uppercase font-semibold"
                        :class="{
                          'bg-emerald-50 text-emerald-700': entry.status === 'success',
                          'bg-amber-50 text-amber-700': entry.status === 'attention',
                          'bg-danger/10 text-danger':
                            entry.status === 'blocked' || entry.status === 'failed',
                        }"
                      >
                        {{ entry.status }}
                      </span>
                      <span v-if="entry.code" class="text-[10px] text-ink-secondary font-mono">{{
                        entry.code
                      }}</span>
                    </div>
                    <p class="text-[11px] text-ink-secondary">
                      {{ formatActivitySummary(entry) }}
                    </p>
                  </div>
                  <div class="text-[10px] text-ink-secondary whitespace-nowrap">
                    {{ formatActivityTime(entry.finishedAt || entry.startedAt) }}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </details>

        <!-- Langganan Cloud Row -->
        <button
          id="cloud-manage-subscription"
          type="button"
          class="flex min-h-14 w-full items-center justify-between gap-3 rounded-2xl border border-zinc-200/80 px-4 py-3 text-left text-sm font-semibold text-ink-primary transition hover:bg-surface/60 cursor-pointer dark:border-slate-800 dark:text-white"
          @click="goToSubscription"
        >
          <span class="flex items-center gap-3">
            <AppIcon name="crown" class="size-4 text-ink-secondary" />
            <span>Langganan Cloud</span>
          </span>
          <AppIcon name="chevron-right" class="size-4 text-ink-secondary" />
        </button>

        <!-- Cloud access warning -->
        <p
          v-if="!cloudStore.cloudAccess"
          id="cloud-no-access-notice"
          class="rounded-2xl border border-amber-200/80 bg-amber-50 px-4 py-3 text-xs leading-relaxed text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-300"
        >
          Paket bisnis ini belum mengaktifkan Cloud Sync. Anda tetap bisa langsung berjualan di POS lokal, atau aktifkan paket Cloud untuk sinkronisasi antar perangkat.
        </p>

        <!-- Device registration error -->
        <p
          v-if="cloudStore.error && step === 'done'"
          id="cloud-device-error"
          class="rounded-2xl bg-danger/10 px-4 py-3 text-sm text-danger"
        >
          {{ cloudStore.error }}
        </p>

        <div class="flex justify-end pt-2 border-t border-zinc-100 dark:border-slate-800">
          <button
            id="cloud-logout-btn"
            type="button"
            class="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-rose-600 transition hover:bg-rose-50 hover:text-rose-700 disabled:opacity-50 cursor-pointer dark:text-rose-400 dark:hover:bg-rose-950/40"
            :disabled="isAnySyncOperationBusy || cloudStore.loading"
            @click="requestDisconnect"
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
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
              <polyline points="16 17 21 12 16 7" />
              <line x1="21" y1="12" x2="9" y2="12" />
            </svg>
            <span>Keluar / Putuskan Akun</span>
          </button>
        </div>
      </BaseCard>

      <!-- SELECT BUSINESS -->
      <BaseCard v-else-if="step === 'select-business'" id="cloud-select-business" class="space-y-4">
        <div class="flex items-center justify-between gap-3">
          <h2 class="text-base font-semibold text-ink-primary">Bisnis Anda</h2>
          <span class="text-xs text-ink-secondary">{{ cloudStore.businesses.length }} bisnis</span>
        </div>
        <button
          v-for="biz in cloudStore.businesses"
          :key="biz.id"
          type="button"
          class="flex min-h-20 w-full items-center gap-3 rounded-2xl border border-zinc-200/80 bg-white p-4 text-left transition hover:border-primary/40 hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:opacity-50"
          :id="`cloud-business-${biz.id}`"
          :disabled="cloudStore.loading"
          @click="handleSelectBusiness(biz.id)"
        >
          <span
            class="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"
            ><AppIcon name="store"
          /></span>
          <span class="min-w-0 flex-1">
            <span class="block break-words text-sm font-semibold text-ink-primary">{{
              biz.name
            }}</span>
            <span class="mt-1 block text-xs text-ink-secondary"
              >{{
                (biz.outlets ?? []).filter((outlet) => outlet.status === 'active').length
              }}
              outlet aktif</span
            >
          </span>
          <AppIcon name="chevron-right" class="size-4 text-ink-secondary" />
        </button>

        <p v-if="cloudStore.error" class="rounded-2xl bg-danger/10 px-4 py-3 text-sm text-danger">
          {{ cloudStore.error }}
        </p>

        <div class="pt-1">
          <BaseButton
            id="cloud-cancel-select-business-btn"
            variant="ghost"
            size="sm"
            @click="confirmDisconnect"
          >
            Kembali
          </BaseButton>
        </div>
      </BaseCard>

      <!-- SELECT OUTLET -->
      <BaseCard v-else-if="step === 'select-outlet'" id="cloud-select-outlet" class="space-y-3">
        <div class="flex items-center justify-between gap-2">
          <h2 class="text-base font-semibold text-ink-primary">
            {{ cloudStore.selectedBusiness?.name || 'Outlet Anda' }}
          </h2>
          <button
            type="button"
            class="inline-flex items-center gap-1 rounded-xl border border-zinc-200 px-2.5 py-1 text-xs font-medium text-ink-secondary hover:bg-zinc-50 active:scale-95 disabled:opacity-50"
            :disabled="cloudStore.loading"
            @click="refreshOutletList"
          >
            <AppIcon name="refresh" class="h-3.5 w-3.5" />
            <span>Muat Ulang</span>
          </button>
        </div>

        <p
          v-if="zeroActiveOutlets"
          id="cloud-no-active-outlet"
          class="rounded-2xl bg-danger/10 px-4 py-3 text-sm text-danger"
        >
          Tidak ada outlet aktif untuk business ini. Aktifkan outlet terlebih dahulu di dashboard
          web atau selesaikan pembayaran cabang.
        </p>

        <div
          v-if="(isOwnerRole ? allBusinessOutlets : activeBusinessOutlets).length > 0"
          class="space-y-2.5"
        >
          <div
            v-for="outlet in isOwnerRole ? allBusinessOutlets : activeBusinessOutlets"
            :key="outlet.id"
            class="rounded-2xl border border-zinc-200/80 bg-white overflow-hidden transition"
            :class="
              cloudStore.selectedOutlet?.id === outlet.id
                ? 'border-primary/50 ring-1 ring-primary/20'
                : ''
            "
          >
            <button
              type="button"
              class="flex min-h-16 w-full items-center gap-3 p-4 text-left transition hover:bg-primary/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-60"
              :id="`cloud-outlet-${outlet.id}`"
              :disabled="
                cloudStore.loading || outlet.status !== 'active' || outlet.cloud_access === false
              "
              @click="handleSelectOutlet(outlet.id)"
            >
              <AppIcon name="store" class="shrink-0 text-primary" />
              <span class="min-w-0 flex-1 space-y-1">
                <span class="flex flex-wrap items-center gap-1.5 text-sm font-medium text-ink-primary">
                  <span class="break-words font-semibold">{{ outlet.name }}</span>
                  <span
                    v-if="outlet.is_primary"
                    class="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-bold uppercase text-primary"
                  >
                    Utama
                  </span>
                  <span
                    v-if="outlet.code"
                    class="rounded bg-zinc-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink-secondary"
                  >
                    {{ outlet.code }}
                  </span>
                  <span
                    v-if="cloudStore.selectedOutlet?.id === outlet.id"
                    class="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold uppercase text-emerald-700"
                  >
                    Aktif Dipakai
                  </span>
                </span>
                <span
                  class="block text-[11px] font-medium"
                  :class="
                    outlet.status === 'active' && outlet.cloud_access !== false
                      ? 'text-emerald-700'
                      : 'text-amber-700'
                  "
                >
                  {{ formatOutletSubscriptionLabel(outlet) }}
                </span>
              </span>
              <AppIcon
                v-if="outlet.status === 'active' && outlet.cloud_access !== false"
                name="chevron-right"
                class="size-4 shrink-0 text-ink-secondary"
              />
            </button>

            <div
              v-if="
                isOwnerRole && (outlet.status === 'pending_payment' || outlet.cloud_access === false)
              "
              class="flex items-center justify-between gap-2 border-t border-amber-100 bg-amber-50/70 px-4 py-2.5"
            >
              <span class="text-[11px] text-amber-800">
                {{
                  outlet.status === 'pending_payment'
                    ? 'Cabang baru menunggu aktivasi paket Cloud.'
                    : 'Langganan cabang sudah kedaluwarsa.'
                }}
              </span>
              <BaseButton
                :id="`cloud-pay-outlet-${outlet.id}`"
                :data-testid="`cloud-pay-outlet-${outlet.id}`"
                size="sm"
                variant="primary"
                class="shrink-0"
                @click="handlePayOutletSubscription(outlet)"
              >
                Bayar Langganan Cabang
              </BaseButton>
            </div>
          </div>
        </div>

        <p v-if="cloudStore.error" class="rounded-2xl bg-danger/10 px-4 py-3 text-sm text-danger">
          {{ cloudStore.error }}
        </p>

        <div class="pt-1">
          <BaseButton
            id="cloud-cancel-select-outlet-btn"
            variant="ghost"
            size="sm"
            @click="handleCancelSelectOutlet"
          >
            Kembali
          </BaseButton>
        </div>
      </BaseCard>

      <!-- CONFIRM LINK (PREM-M03) -->
      <BaseCard v-else-if="step === 'confirm-link'" id="cloud-confirm-link" class="space-y-4">
        <div>
          <h2 class="text-base font-semibold text-ink-primary">Gunakan bisnis ini?</h2>
          <p class="mt-1 text-xs text-ink-secondary">
            Bisnis berikut akan digunakan di perangkat ini.
          </p>
        </div>

        <div class="flex items-center gap-3 rounded-2xl border border-primary/15 bg-primary/5 p-4">
          <span
            class="flex size-12 shrink-0 items-center justify-center rounded-xl bg-white text-primary"
            ><AppIcon name="store" class="size-6"
          /></span>
          <div class="min-w-0">
            <p
              class="break-words text-base font-semibold text-ink-primary"
              data-testid="link-cloud-business"
            >
              {{ pendingBusiness?.name ?? '-' }}
            </p>
            <p class="mt-1 text-xs text-ink-secondary">
              {{
                (pendingBusiness?.outlets ?? []).filter((outlet) => outlet.status === 'active')
                  .length
              }}
              outlet aktif
            </p>
          </div>
        </div>
        <p class="text-xs leading-relaxed text-ink-secondary">
          Ruang kerja lokal: <span data-testid="link-local-business">{{ localBusinessName }}</span>
        </p>

        <p v-if="cloudStore.error" class="rounded-2xl bg-danger/10 px-4 py-3 text-sm text-danger">
          {{ cloudStore.error }}
        </p>

        <div class="flex flex-col gap-2 sm:flex-row">
          <BaseButton
            id="cloud-confirm-link-btn"
            class="w-full sm:flex-1"
            :loading="cloudStore.loading"
            :disabled="cloudStore.loading"
            @click="handleConfirmLink"
          >
            Hubungkan bisnis
          </BaseButton>
          <BaseButton
            id="cloud-cancel-link-btn"
            variant="ghost"
            :disabled="cloudStore.loading"
            @click="handleCancelLink"
          >
            Batal
          </BaseButton>
        </div>
      </BaseCard>

      <!-- UNLINKED (authenticated but no Cloud business linked yet) -->
      <BaseCard v-else-if="isUnlinkedBusiness" id="cloud-unlinked" class="space-y-3">
        <div
          class="flex size-12 items-center justify-center rounded-2xl bg-primary/10 text-primary"
        >
          <AppIcon name="store" class="size-6" />
        </div>
        <h2 class="text-lg font-semibold text-ink-primary">Pilih bisnis Anda</h2>
        <p class="text-sm leading-relaxed text-ink-secondary">
          Hubungkan bisnis Cloud untuk memuat katalog toko Anda.
        </p>
        <p
          v-if="loginErrorMessage"
          class="rounded-2xl bg-danger/10 px-4 py-3 text-sm text-danger"
          role="status"
        >
          {{ loginErrorMessage }}
        </p>
        <div class="flex flex-wrap gap-2">
          <BaseButton
            id="cloud-relink-btn"
            :loading="cloudStore.loading"
            :disabled="cloudStore.loading"
            @click="handleRelink"
          >
            Pilih bisnis
          </BaseButton>
          <BaseButton
            id="cloud-unlinked-disconnect"
            variant="danger"
            :disabled="isAnySyncOperationBusy"
            @click="requestDisconnect"
          >
            Putuskan
          </BaseButton>
        </div>
      </BaseCard>

      <!-- PENDING EMAIL VERIFICATION: this is not an authenticated session. -->
      <BaseCard
        v-else-if="pendingRegistration"
        id="cloud-otp-form"
        class="flex justify-center p-6 sm:p-8"
      >
        <CloudEmailOtpView
          :registration-id="pendingRegistration.registrationId"
          :email="pendingRegistration.email || pendingRegistration.maskedEmail"
          :otp-expires-at="pendingRegistration.otpExpiresAt"
          :resend-available-at="pendingRegistration.resendAvailableAt"
          :loading="cloudStore.loading"
          :error-message="otpErrorMessage"
          @verify="handleOtpVerify"
          @resend="handleOtpResend"
          @back="handleOtpBack"
          @offline="handleOtpOffline"
        />
      </BaseCard>

      <!-- AUTH FORM: reusable AUTH-M02 UI wired to real v2 requests. -->
      <div v-else id="cloud-login-form" class="flex w-full justify-center">
        <div class="w-full max-w-md mx-auto">
          <p
            v-if="otpVerifiedMessage"
            id="cloud-verified-message"
            class="mb-4 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700"
            role="status"
          >
            {{ otpVerifiedMessage }}
          </p>
          <div
            v-if="googleLinkCollision"
            class="mb-4 space-y-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3"
            data-testid="google-link-manual-handoff"
          >
            <p class="text-sm text-amber-800">
              Akun Google sudah memiliki akun Cloud. Masuk ke akun lama untuk melanjutkan
              penghubungan Google secara aman.
            </p>
            <BaseButton
              data-testid="google-link-manual-login"
              variant="secondary"
              size="sm"
              @click="authMode = 'login'"
            >
              Masuk ke Akun Lama
            </BaseButton>
          </div>
          <CloudAuthCard
            v-model="authMode"
            :initial-login-role="loginRole"
            :loading="cloudStore.loading || googleLoading || recoveryLoading"
            :error-message="
              authMode === 'login'
                ? loginErrorMessage
                : authMode === 'register'
                  ? registerErrorMessage
                  : authMode === 'forgot'
                    ? forgotErrorMessage
                    : resetErrorMessage
            "
            :success-message="
              authMode === 'forgot'
                ? forgotSuccessMessage
                : authMode === 'reset'
                  ? resetSuccessMessage
                  : ''
            "
            :initial-email="
              authMode === 'login'
                ? email
                : authMode === 'register'
                  ? registerEmail
                  : recoveryEmail || email
            "
            :initial-name="registerName"
            :initial-business-name="registerBusinessName"
            :disabled="cloudStore.loading || googleLoading || recoveryLoading"
            @login-submit="handleAuthLogin"
            @cashier-code-submit="handleCashierCodeLogin"
            @login-role-change="handleLoginRoleChange"
            @register-submit="handleAuthRegister"
            @forgot-submit="handleForgotSubmit"
            @reset-submit="handleResetSubmit"
            @google-click="handleGoogleClick"
            @forgot-password="handleForgotPassword"
            @go-to-reset="handleGoToReset"
            @back-to-forgot="handleBackToForgot"
            @back-to-login="handleBackToLogin"
            @offline="handleRecoveryOffline"
          />
        </div>
      </div>

      <details
        v-if="cloudStore.isAuthenticated || accountSettingsMounted"
        id="cloud-account-settings"
        data-testid="cloud-account-settings"
        class="group rounded-2xl border border-zinc-200/80 bg-white"
        :open="accountSettingsOpen"
        @toggle="toggleAccountSettings"
      >
        <summary
          class="flex min-h-16 cursor-pointer list-none items-center gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden"
        >
          <span
            class="flex size-9 shrink-0 items-center justify-center rounded-xl bg-zinc-100 text-ink-secondary"
            ><AppIcon name="settings" class="size-4"
          /></span>
          <span class="min-w-0 flex-1 text-sm font-medium text-ink-primary">Pengaturan akun</span>
          <AppIcon
            name="chevron-right"
            class="size-4 text-ink-secondary transition-transform group-open:rotate-90"
          />
        </summary>
        <div v-if="accountSettingsMounted" class="space-y-3 border-t border-zinc-100 p-3">
          <CloudGoogleLinkCard
            v-if="cloudStore.isAuthenticated"
            :collision-detected="googleLinkCollision"
          />
          <CloudEmailChangeCard
            @session-revoked="handleEmailChangeSessionRevoked"
            @login-again="emailChangeCompleted = false"
          />
        </div>
      </details>

      <!-- Legacy auth markup retained below only as a compatibility reference. -->
      <!-- AUTH FORM (LOGIN & IN-APP REGISTER) -->
      <BaseCard v-if="false" class="space-y-4" id="cloud-login-form-legacy">
        <!-- Tab Switcher -->
        <div class="grid grid-cols-2 rounded-2xl bg-surface p-1">
          <button
            id="cloud-tab-login"
            type="button"
            class="rounded-xl py-2 text-xs font-semibold transition"
            :class="
              authMode === 'login'
                ? 'bg-white text-ink-primary shadow-sm'
                : 'text-ink-secondary hover:text-ink-primary'
            "
            @click="authMode = 'login'"
          >
            Masuk
          </button>
          <button
            id="cloud-tab-register"
            type="button"
            class="rounded-xl py-2 text-xs font-semibold transition"
            :class="
              authMode === 'register'
                ? 'bg-white text-ink-primary shadow-sm'
                : 'text-ink-secondary hover:text-ink-primary'
            "
            @click="authMode = 'register'"
          >
            Daftar
          </button>
        </div>

        <!-- LOGIN MODE -->
        <template v-if="authMode === 'login'">
          <p class="rounded-2xl bg-surface px-4 py-3 text-xs leading-relaxed text-ink-secondary">
            Cloud Login menghubungkan POS ini dengan akun Cloud dan Dashboard. POS tetap dapat
            digunakan tanpa Cloud Login.
          </p>

          <BaseInput
            id="cloud-email"
            v-model="email"
            label="Email"
            type="email"
            placeholder="email@domain.com"
            :disabled="cloudStore.loading"
          />

          <div class="space-y-2">
            <BaseInput
              id="cloud-password"
              v-model="password"
              label="Password"
              :type="showPassword ? 'text' : 'password'"
              placeholder="••••••••"
              :disabled="cloudStore.loading"
            />
            <button
              id="cloud-toggle-password"
              type="button"
              class="text-xs font-medium text-primary underline-offset-2 hover:underline"
              @click="showPassword = !showPassword"
            >
              {{ showPassword ? 'Sembunyikan password' : 'Tampilkan password' }}
            </button>
          </div>

          <p
            v-if="loginErrorMessage"
            id="cloud-login-error"
            class="rounded-2xl bg-danger/10 px-4 py-3 text-sm text-danger"
            role="status"
          >
            {{ loginErrorMessage }}
          </p>

          <BaseButton
            id="cloud-login-btn"
            block
            :loading="cloudStore.loading"
            :disabled="!email || !password || cloudStore.loading"
            @click="handleLogin"
          >
            Masuk
          </BaseButton>

          <div class="pt-2 text-center">
            <p class="text-xs text-ink-secondary">
              Belum punya akun Cloud?
              <button
                id="cloud-register-link-btn"
                type="button"
                class="font-semibold text-primary underline-offset-2 hover:underline ml-1 cursor-pointer"
                @click="authMode = 'register'"
              >
                Daftar Sekarang
              </button>
            </p>
          </div>
        </template>

        <!-- REGISTER MODE -->
        <template v-else>
          <p class="rounded-2xl bg-surface px-4 py-3 text-xs leading-relaxed text-ink-secondary">
            Daftarkan akun Cloud baru langsung dari aplikasi untuk sinkronisasi data multi-device,
            cadangan online, dan integrasi pembayaran.
          </p>

          <BaseInput
            id="cloud-register-name"
            v-model="registerName"
            label="Nama Lengkap"
            type="text"
            placeholder="Nama Anda"
            :disabled="cloudStore.loading"
          />

          <BaseInput
            id="cloud-register-business"
            v-model="registerBusinessName"
            label="Nama Toko / Usaha (Opsional)"
            type="text"
            placeholder="Misal: Toko Berkah"
            :disabled="cloudStore.loading"
          />

          <BaseInput
            id="cloud-register-email"
            v-model="registerEmail"
            label="Email"
            type="email"
            placeholder="email@domain.com"
            :disabled="cloudStore.loading"
          />

          <div class="space-y-2">
            <BaseInput
              id="cloud-register-password"
              v-model="registerPassword"
              label="Password"
              :type="showRegisterPassword ? 'text' : 'password'"
              placeholder="Minimal 8 karakter"
              :disabled="cloudStore.loading"
            />
            <button
              id="cloud-toggle-register-password"
              type="button"
              class="text-xs font-medium text-primary underline-offset-2 hover:underline"
              @click="showRegisterPassword = !showRegisterPassword"
            >
              {{ showRegisterPassword ? 'Sembunyikan password' : 'Tampilkan password' }}
            </button>
          </div>

          <BaseInput
            id="cloud-register-password-confirmation"
            v-model="registerPasswordConfirmation"
            label="Konfirmasi Password"
            :type="showRegisterPassword ? 'text' : 'password'"
            placeholder="Ulangi password"
            :disabled="cloudStore.loading"
          />

          <p
            v-if="registerErrorMessage"
            id="cloud-register-error"
            class="rounded-2xl bg-danger/10 px-4 py-3 text-sm text-danger"
            role="status"
          >
            {{ registerErrorMessage }}
          </p>

          <BaseButton
            id="cloud-register-submit-btn"
            block
            :loading="cloudStore.loading"
            :disabled="
              !registerName ||
              !registerEmail ||
              !registerPassword ||
              !registerPasswordConfirmation ||
              cloudStore.loading
            "
            @click="handleRegister"
          >
            Daftar
          </BaseButton>

          <div class="pt-2 text-center">
            <p class="text-xs text-ink-secondary">
              Sudah punya akun Cloud?
              <button
                id="cloud-login-link-btn"
                type="button"
                class="font-semibold text-primary underline-offset-2 hover:underline ml-1 cursor-pointer"
                @click="authMode = 'login'"
              >
                Masuk di sini
              </button>
            </p>
          </div>
        </template>
      </BaseCard>

      <!-- DISCONNECT CONFIRMATION (PREM-M03) -->
      <BaseModal
        :open="showDisconnectConfirm"
        title="Putuskan Cloud"
        @close="showDisconnectConfirm = false"
      >
        <div class="space-y-4" data-testid="cloud-disconnect-modal">
          <div
            v-if="syncPushStore.pendingCount > 0"
            class="rounded-2xl border border-rose-300 bg-rose-50 p-3 text-xs text-rose-800 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200"
          >
            ⚠️ <strong>Perhatian:</strong> Masih ada <strong>{{ syncPushStore.pendingCount }} data transaksi offline</strong> yang belum tersinkron ke Cloud.
          </div>
          <p class="text-sm text-ink-secondary">
            Apakah Anda yakin ingin memutuskan akun Cloud? Anda dapat tetap logout sambil menyimpan data lokal di HP.
          </p>
          <div v-if="syncPushStore.pendingCount > 0" class="flex flex-col gap-2 pt-1">
            <BaseButton
              variant="primary"
              :loading="cloudStore.loading"
              @click="confirmDisconnect({ preserveLocalData: true })"
            >
              Tetap Logout (Simpan Data di HP)
            </BaseButton>
            <div class="flex items-center justify-between pt-1">
              <BaseButton
                id="cloud-disconnect-confirm"
                variant="ghost"
                size="sm"
                class="text-xs text-danger hover:bg-danger/10"
                :loading="cloudStore.loading"
                @click="confirmDisconnect({ preserveLocalData: false })"
              >
                Putuskan & Hapus Data
              </BaseButton>
              <BaseButton
                id="cloud-disconnect-cancel"
                variant="ghost"
                size="sm"
                @click="showDisconnectConfirm = false"
              >
                Batal
              </BaseButton>
            </div>
          </div>
          <div v-else class="flex flex-wrap gap-2">
            <BaseButton
              id="cloud-disconnect-confirm"
              variant="danger"
              :loading="cloudStore.loading"
              @click="confirmDisconnect({ preserveLocalData: false })"
            >
              Putuskan
            </BaseButton>
            <BaseButton
              id="cloud-disconnect-cancel"
              variant="ghost"
              @click="showDisconnectConfirm = false"
            >
              Batal
            </BaseButton>
          </div>
        </div>
      </BaseModal>

      <!-- ADMIN OFFLINE DATA ADOPTION MODAL -->
      <BaseModal
        :open="showAdminOfflineDataModal && Boolean(offlineBackupFootprint)"
        title="Ditemukan Data Offline Kasir / Perangkat"
        @close="showAdminOfflineDataModal = false"
      >
        <div class="space-y-4" data-testid="admin-offline-adoption-modal">
          <div class="rounded-xl border border-blue-200 bg-blue-50 p-3.5 text-blue-950 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-200">
            <p class="text-xs leading-relaxed">
              Perangkat ini memiliki <strong>{{ offlineBackupFootprint?.products || 0 }} produk</strong> dan <strong>{{ offlineBackupFootprint?.transactions || 0 }} transaksi</strong> yang tersimpan dari sesi kasir sebelumnya atau mode offline.
            </p>
            <p class="mt-2 text-xs leading-relaxed text-blue-900 dark:text-blue-300">
              Sebagai Admin, Anda dapat menggabungkan data transaksi ini ke Cloud sekarang, atau membersihkannya untuk menggunakan data murni dari server.
            </p>
          </div>

          <div class="flex flex-col gap-2 pt-1">
            <BaseButton
              variant="primary"
              :loading="isHandlingAdminOfflineData"
              data-testid="admin-offline-merge-confirm"
              @click="handleAdminMergeAndPush"
            >
              Gabung & Kirim ke Server
            </BaseButton>
            <BaseButton
              variant="ghost"
              :disabled="isHandlingAdminOfflineData"
              class="text-xs text-danger hover:bg-danger/10"
              data-testid="admin-offline-wipe-confirm"
              @click="handleAdminWipeOfflineData"
            >
              Bersihkan Data
            </BaseButton>
          </div>
        </div>
      </BaseModal>

      <!-- BUSINESS SWITCH CONFIRMATION -->
      <BaseModal
        :open="showSwitchModal && Boolean(switchPrompt)"
        :title="switchPrompt?.title ?? 'Beralih Bisnis?'"
        @close="handleCancelBusinessSwitch"
      >
        <div class="space-y-4" data-testid="business-switch-modal">
          <p id="business-switch-message" class="whitespace-pre-line text-sm text-ink-secondary">
            {{ switchPrompt?.message }}
          </p>
          <p
            v-if="switchErrorMessage"
            class="rounded-2xl bg-danger/10 px-4 py-3 text-sm text-danger"
            role="status"
          >
            {{ switchErrorMessage }}
          </p>
          <div class="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            <BaseButton
              id="business-switch-confirm"
              :loading="cloudStore.loading"
              :disabled="isAnySyncOperationBusy"
              @click="handleConfirmBusinessSwitch({ migrateFromSource: Boolean(switchPrompt?.hasOfflineData) })"
            >
              {{ switchPrompt?.confirmLabel ?? 'Beralih' }}
            </BaseButton>
            <BaseButton
              v-if="switchPrompt?.altConfirmLabel"
              id="business-switch-alt-confirm"
              variant="secondary"
              :disabled="isAnySyncOperationBusy"
              @click="handleConfirmBusinessSwitch({ migrateFromSource: false })"
            >
              {{ switchPrompt.altConfirmLabel }}
            </BaseButton>
            <BaseButton
              id="business-switch-cancel"
              variant="ghost"
              :disabled="isAnySyncOperationBusy"
              @click="handleCancelBusinessSwitch"
            >
              {{ switchPrompt?.cancelLabel ?? 'Batal' }}
            </BaseButton>
          </div>
        </div>
      </BaseModal>
      <!-- CASHIER DEVICE PAIRING MODAL -->
      <DevicePairingModal
        :open="showCashierPairingModal"
        :business-name="cloudStore.selectedBusiness?.name || ''"
        @close="showCashierPairingModal = false"
        @paired="handleCashierPaired"
      />
    </div>
  </div>
</template>
