<script setup>
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { Share } from '@capacitor/share'
import { Capacitor } from '@capacitor/core'

import AppIcon from '@/components/base/AppIcon.vue'
import BaseBadge from '@/components/base/BaseBadge.vue'
import BaseButton from '@/components/base/BaseButton.vue'
import BaseCard from '@/components/base/BaseCard.vue'
import BaseInput from '@/components/base/BaseInput.vue'
import BaseModal from '@/components/base/BaseModal.vue'
import { useCloudSessionStore } from '@/stores/cloudSessionStore'
import {
  fetchBusinessMembers,
  generateCashierLoginCode,
  inviteBusinessMember,
  removeBusinessMember,
  updateBusinessMemberRole,
} from '@/services/cloud/businessMembersService'
import { formatDateTime } from '@/utils/formatters'

const router = useRouter()
const cloudStore = useCloudSessionStore()

const loading = ref(false)
const errorMessage = ref('')
const feedbackMessage = ref('')
const feedbackType = ref('success')

const members = ref([])
const invitations = ref([])
const outlets = ref([])

const searchQuery = ref('')
const roleFilter = ref('all')

// Login Code Modal state
const loginCodeTarget = ref(null)
const loginCodeOutletId = ref('')
const loginCodeLoading = ref(false)
const loginCodeError = ref('')
const generatedCode = ref(null)
const copiedCode = ref(false)

// Invite Modal state
const showInviteModal = ref(false)
const inviteEmail = ref('')
const inviteRole = ref('cashier')
const inviteOutletId = ref('')
const inviteLoading = ref(false)
const inviteError = ref('')

// Edit Role Modal state
const editRoleTarget = ref(null)
const editRoleValue = ref('cashier')
const editRoleOutletId = ref('')
const editRoleLoading = ref(false)
const editRoleError = ref('')

// Remove Member Modal state
const removeTarget = ref(null)
const removeLoading = ref(false)

const businessId = computed(() => cloudStore.selectedBusiness?.id ?? null)
const isOwner = computed(() => {
  const role = String(cloudStore.role ?? '').toLowerCase()
  return role === 'owner'
})

const availableOutlets = computed(() => {
  if (outlets.value.length > 0) return outlets.value
  const storeOutlets = Array.isArray(cloudStore.outlets) ? cloudStore.outlets : []
  return storeOutlets.map((o) => ({
    id: o.id,
    name: o.name || 'Outlet',
    isPrimary: Boolean(o.is_primary ?? o.isPrimary),
  }))
})

const filteredMembers = computed(() => {
  const q = searchQuery.value.trim().toLowerCase()
  return members.value.filter((member) => {
    if (roleFilter.value !== 'all' && member.role !== roleFilter.value) {
      return false
    }
    if (!q) return true
    return (
      member.name.toLowerCase().includes(q) ||
      member.email.toLowerCase().includes(q) ||
      String(member.outletName || '').toLowerCase().includes(q)
    )
  })
})

function memberInitial(name) {
  const clean = String(name ?? '').trim()
  return clean ? clean.charAt(0).toUpperCase() : '?'
}

function avatarClasses(role) {
  if (role === 'owner') {
    return 'bg-indigo-50 text-primary dark:bg-indigo-500/20 dark:text-indigo-300'
  }
  if (role === 'cashier') {
    return 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
  }
  return 'bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300'
}

function roleLabel(role) {
  if (role === 'owner') return 'Pemilik'
  if (role === 'cashier') return 'Kasir'
  return 'Anggota'
}

function roleBadgeVariant(role) {
  if (role === 'owner') return 'purple'
  if (role === 'cashier') return 'success'
  return 'info'
}

function showFeedback(message, type = 'success') {
  feedbackMessage.value = message
  feedbackType.value = type
  setTimeout(() => {
    if (feedbackMessage.value === message) {
      feedbackMessage.value = ''
    }
  }, 4000)
}

async function loadMembers() {
  if (!businessId.value) {
    errorMessage.value = 'Bisnis Cloud aktif tidak ditemukan.'
    return
  }

  loading.value = true
  errorMessage.value = ''
  try {
    const result = await fetchBusinessMembers({ businessId: businessId.value })
    if (!result.ok) {
      errorMessage.value = result.error?.message || 'Gagal memuat daftar pengguna & kasir.'
      return
    }
    members.value = result.members
    invitations.value = result.invitations
    outlets.value = result.outlets
  } finally {
    loading.value = false
  }
}

function openLoginCodeModal(member) {
  loginCodeTarget.value = member
  const defaultOutlet =
    member.outletId ??
    availableOutlets.value.find((o) => o.isPrimary)?.id ??
    availableOutlets.value[0]?.id ??
    ''
  loginCodeOutletId.value = defaultOutlet ? String(defaultOutlet) : ''
  loginCodeError.value = ''
  generatedCode.value = null
  copiedCode.value = false
  void requestLoginCode()
}

function closeLoginCodeModal() {
  loginCodeTarget.value = null
  generatedCode.value = null
  loginCodeError.value = ''
  copiedCode.value = false
}

async function requestLoginCode() {
  if (!loginCodeTarget.value || !businessId.value) return
  loginCodeLoading.value = true
  loginCodeError.value = ''
  copiedCode.value = false

  try {
    const result = await generateCashierLoginCode({
      businessId: businessId.value,
      userId: loginCodeTarget.value.id,
      outletId: loginCodeOutletId.value || null,
    })
    if (!result.ok) {
      loginCodeError.value = result.error?.message || 'Gagal membuat kode login kasir.'
      return
    }
    generatedCode.value = result.data
  } finally {
    loginCodeLoading.value = false
  }
}

async function copyLoginCode() {
  if (!generatedCode.value?.code) return
  try {
    if (navigator?.clipboard?.writeText) {
      await navigator.clipboard.writeText(generatedCode.value.code)
    }
    copiedCode.value = true
    setTimeout(() => {
      copiedCode.value = false
    }, 2500)
  } catch {
    showFeedback('Gagal menyalin kode ke clipboard.', 'error')
  }
}

async function shareLoginCode() {
  if (!generatedCode.value?.code) return
  const text = `Kode Login Kasir Net Kasir\nKasir: ${loginCodeTarget.value?.name || '-'}\nCabang: ${generatedCode.value.outletName}\nKode: ${generatedCode.value.code}\nBerlaku ${generatedCode.value.ttlMinutes} menit.`

  try {
    if (Capacitor.isNativePlatform()) {
      await Share.share({
        title: 'Kode Login Kasir Net Kasir',
        text,
      })
      return
    }
    if (navigator?.share) {
      await navigator.share({ title: 'Kode Login Kasir Net Kasir', text })
      return
    }
  } catch {
    // User cancelled or share unavailable; fallback to copy
  }
  await copyLoginCode()
}

function openInviteModal() {
  inviteEmail.value = ''
  inviteRole.value = 'cashier'
  const defaultOutlet =
    availableOutlets.value.find((o) => o.isPrimary)?.id ?? availableOutlets.value[0]?.id ?? ''
  inviteOutletId.value = defaultOutlet ? String(defaultOutlet) : ''
  inviteError.value = ''
  showInviteModal.value = true
}

async function submitInvite() {
  inviteError.value = ''
  const email = inviteEmail.value.trim()
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    inviteError.value = 'Masukkan alamat email yang valid.'
    return
  }
  if (inviteRole.value === 'cashier' && availableOutlets.value.length > 0 && !inviteOutletId.value) {
    inviteError.value = 'Pilih cabang untuk kasir.'
    return
  }

  inviteLoading.value = true
  try {
    const result = await inviteBusinessMember({
      businessId: businessId.value,
      email,
      role: inviteRole.value,
      outletId: inviteRole.value === 'cashier' ? inviteOutletId.value || null : null,
    })
    if (!result.ok) {
      inviteError.value = result.error?.message || 'Gagal mengirim undangan.'
      return
    }
    showInviteModal.value = false
    showFeedback(`Undangan dikirim ke ${email}.`)
    await loadMembers()
  } finally {
    inviteLoading.value = false
  }
}

function openEditRoleModal(member) {
  editRoleTarget.value = member
  editRoleValue.value = member.role === 'member' ? 'member' : 'cashier'
  const defaultOutlet =
    member.outletId ??
    availableOutlets.value.find((o) => o.isPrimary)?.id ??
    availableOutlets.value[0]?.id ??
    ''
  editRoleOutletId.value = defaultOutlet ? String(defaultOutlet) : ''
  editRoleError.value = ''
}

async function submitEditRole() {
  if (!editRoleTarget.value) return
  editRoleLoading.value = true
  editRoleError.value = ''
  try {
    const result = await updateBusinessMemberRole({
      businessId: businessId.value,
      userId: editRoleTarget.value.id,
      role: editRoleValue.value,
      outletId: editRoleValue.value === 'cashier' ? editRoleOutletId.value || null : null,
    })
    if (!result.ok) {
      editRoleError.value = result.error?.message || 'Gagal mengubah peran.'
      return
    }
    editRoleTarget.value = null
    showFeedback('Peran anggota berhasil diperbarui.')
    await loadMembers()
  } finally {
    editRoleLoading.value = false
  }
}

async function confirmRemoveMember() {
  if (!removeTarget.value) return
  removeLoading.value = true
  try {
    const result = await removeBusinessMember({
      businessId: businessId.value,
      userId: removeTarget.value.id,
    })
    if (!result.ok) {
      showFeedback(result.error?.message || 'Gagal menghapus anggota.', 'error')
      return
    }
    const removedName = removeTarget.value.name
    removeTarget.value = null
    showFeedback(`${removedName} dihapus dari bisnis.`)
    await loadMembers()
  } finally {
    removeLoading.value = false
  }
}

onMounted(() => {
  if (isOwner.value && businessId.value) {
    void loadMembers()
  }
})
</script>

<template>
  <div class="w-full space-y-4 pb-28">
    <!-- Clean Header -->
    <header class="flex items-center justify-between gap-3">
      <div class="flex items-center gap-3 min-w-0">
        <button
          type="button"
          aria-label="Kembali ke Pengaturan"
          class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-zinc-200/90 bg-white text-ink-primary shadow-2xs transition hover:bg-zinc-50 active:scale-95 cursor-pointer dark:border-slate-700 dark:bg-slate-800 dark:text-zinc-200"
          @click="router.push({ name: 'settings' })"
        >
          <svg class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true">
            <path stroke-linecap="round" stroke-linejoin="round" d="M19 12H5m6-7-7 7 7 7" />
          </svg>
        </button>
        <div class="min-w-0 flex-1">
          <h1 class="truncate text-xl font-bold tracking-tight text-ink-primary">Pengguna &amp; Kasir</h1>
          <p class="truncate text-xs text-ink-secondary">
            Kelola akun kasir dan kode login perangkat.
          </p>
        </div>
      </div>

      <div v-if="isOwner" class="flex items-center gap-2 shrink-0">
        <button
          type="button"
          aria-label="Muat Ulang"
          title="Muat Ulang"
          :disabled="loading"
          data-testid="btn-refresh-members"
          class="flex h-10 w-10 items-center justify-center rounded-2xl border border-zinc-200/90 bg-white text-ink-primary shadow-2xs transition hover:bg-zinc-50 active:scale-95 disabled:opacity-50 cursor-pointer dark:border-slate-700 dark:bg-slate-800 dark:text-zinc-200"
          @click="loadMembers"
        >
          <svg
            class="h-4 w-4"
            :class="{ 'animate-spin': loading }"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            viewBox="0 0 24 24"
            aria-hidden="true"
          >
            <path stroke-linecap="round" stroke-linejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
          </svg>
        </button>
        <button
          type="button"
          data-testid="btn-open-invite-modal"
          class="inline-flex min-h-10 items-center gap-1.5 rounded-2xl bg-primary px-4 py-2 text-xs sm:text-sm font-bold text-white shadow-xs transition hover:bg-primary-light active:scale-95 cursor-pointer"
          @click="openInviteModal"
        >
          <svg class="h-4 w-4 shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true">
            <path stroke-linecap="round" stroke-linejoin="round" d="M16 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2" />
            <circle cx="8.5" cy="7" r="4" />
            <line x1="20" y1="8" x2="20" y2="14" />
            <line x1="23" y1="11" x2="17" y2="11" />
          </svg>
          <span>Undang</span>
        </button>
      </div>
    </header>

    <!-- Non-owner guard -->
    <BaseCard v-if="!isOwner" data-testid="owner-only-guard" class="p-6 text-center space-y-2">
      <p class="text-base font-bold text-ink-primary">Akses Khusus Pemilik</p>
      <p class="text-sm text-ink-secondary">
        Menu Pengguna &amp; Kasir hanya tersedia untuk akun Pemilik (Owner) yang terhubung ke Cloud.
      </p>
    </BaseCard>

    <template v-else>
      <!-- Feedback Toast -->
      <p
        v-if="feedbackMessage"
        role="status"
        data-testid="cashier-users-feedback"
        class="rounded-2xl px-4 py-3 text-sm font-medium"
        :class="
          feedbackType === 'error'
            ? 'bg-danger/10 text-danger'
            : 'bg-emerald-50 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-200 dark:border-emerald-800'
        "
      >
        {{ feedbackMessage }}
      </p>

      <!-- Search & Segmented Filter -->
      <div class="space-y-3">
        <div class="relative">
          <span class="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-ink-secondary">
            <svg class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="11" cy="11" r="8" />
              <line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
          </span>
          <input
            v-model="searchQuery"
            type="text"
            placeholder="Cari nama, email, atau cabang..."
            aria-label="Cari pengguna atau kasir"
            data-testid="cashier-users-search"
            class="min-h-11 w-full rounded-2xl border border-zinc-200/90 bg-white pl-10 pr-4 text-sm text-ink-primary placeholder:text-zinc-400 focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15 dark:border-slate-700 dark:bg-[#171C2B] dark:text-white"
          />
        </div>

        <div class="grid grid-cols-4 gap-1 rounded-2xl bg-indigo-50/70 p-1.5 text-xs dark:bg-slate-800/80">
          <button
            v-for="tab in [
              { id: 'all', label: 'Semua' },
              { id: 'cashier', label: 'Kasir' },
              { id: 'member', label: 'Anggota' },
              { id: 'owner', label: 'Pemilik' },
            ]"
            :key="tab.id"
            type="button"
            class="min-h-9 rounded-xl px-2 py-2 text-center font-semibold transition cursor-pointer"
            :class="
              roleFilter === tab.id
                ? 'bg-white font-bold text-primary shadow-xs dark:bg-slate-900 dark:text-indigo-300'
                : 'text-ink-secondary hover:text-ink-primary'
            "
            @click="roleFilter = tab.id"
          >
            {{ tab.label }}
          </button>
        </div>
      </div>

      <!-- Loading State -->
      <BaseCard v-if="loading" data-testid="cashier-users-loading" class="p-8 text-center space-y-2">
        <p class="text-sm font-semibold text-ink-primary">Memuat daftar pengguna &amp; kasir...</p>
        <p class="text-xs text-ink-secondary">Mengambil data terbaru dari server Cloud.</p>
      </BaseCard>

      <!-- Error State -->
      <BaseCard
        v-else-if="errorMessage"
        data-testid="cashier-users-error"
        class="p-6 text-center space-y-3 border-danger/30"
      >
        <p class="text-sm font-bold text-danger">Gagal Memuat Pengguna</p>
        <p class="text-xs text-ink-secondary">{{ errorMessage }}</p>
        <BaseButton variant="secondary" size="sm" class="min-h-10 cursor-pointer" @click="loadMembers">
          Coba Lagi
        </BaseButton>
      </BaseCard>

      <!-- Empty State -->
      <BaseCard
        v-else-if="filteredMembers.length === 0"
        data-testid="cashier-users-empty"
        class="p-8 text-center space-y-3"
      >
        <p class="text-sm font-bold text-ink-primary">
          {{ members.length === 0 ? 'Belum ada pengguna kasir' : 'Pengguna tidak ditemukan' }}
        </p>
        <p class="text-xs text-ink-secondary">
          {{
            members.length === 0
              ? 'Undang kasir terlebih dahulu untuk memberikan akses dan kode login.'
              : 'Ubah kata kunci pencarian atau filter peran.'
          }}
        </p>
        <BaseButton
          v-if="members.length === 0"
          variant="primary"
          size="sm"
          class="min-h-10 cursor-pointer"
          @click="openInviteModal"
        >
          + Undang Kasir
        </BaseButton>
      </BaseCard>

      <!-- Member List -->
      <div v-else class="space-y-3.5" data-testid="cashier-users-list">
        <BaseCard
          v-for="member in filteredMembers"
          :key="member.id"
          data-testid="cashier-member-card"
          class="p-4 sm:p-5 space-y-3.5 rounded-3xl"
        >
          <!-- Member Identity Row -->
          <div class="flex items-center gap-3.5">
            <span
              class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-sm font-bold"
              :class="avatarClasses(member.role)"
              aria-hidden="true"
            >
              {{ memberInitial(member.name) }}
            </span>

            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-2">
                <h2 class="text-base font-bold text-ink-primary truncate">
                  {{ member.name }}
                </h2>
                <BaseBadge :variant="roleBadgeVariant(member.role)">
                  {{ roleLabel(member.role) }}
                </BaseBadge>
              </div>
              <p class="mt-0.5 text-xs text-ink-secondary break-all">{{ member.email }}</p>
            </div>
          </div>

          <!-- Outlet & Verification Meta Row -->
          <div class="flex flex-wrap items-center gap-2.5 border-t border-zinc-100 pt-3 text-xs dark:border-slate-800">
            <span
              class="inline-flex items-center gap-1.5 rounded-full bg-indigo-50/70 px-3 py-1 font-medium text-ink-primary dark:bg-slate-800 dark:text-slate-200"
            >
              <svg class="h-3.5 w-3.5 text-ink-secondary shrink-0" fill="none" stroke="currentColor" stroke-width="1.8" viewBox="0 0 24 24" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" d="M3 9l1.5-5h15L21 9M4 9v10a1 1 0 001 1h14a1 1 0 001-1V9M9 20v-6h6v6" />
              </svg>
              <span>{{ member.outletName || (member.role === 'owner' ? 'Semua Cabang' : 'Outlet Utama') }}</span>
            </span>

            <span
              v-if="member.emailVerified"
              class="inline-flex items-center gap-1 font-semibold text-emerald-600 dark:text-emerald-400"
            >
              <svg class="h-4 w-4 shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              <span>Terverifikasi</span>
            </span>
          </div>

          <!-- Actions (non-owner members) -->
          <div
            v-if="member.role !== 'owner'"
            class="flex flex-wrap items-center gap-2 border-t border-zinc-100 pt-3 dark:border-slate-800"
          >
            <button
              type="button"
              :data-testid="`btn-login-code-${member.id}`"
              class="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-2xl border border-primary/70 bg-indigo-50/40 px-4 py-2 text-xs sm:text-sm font-bold text-primary transition hover:bg-indigo-50 active:scale-[0.99] cursor-pointer dark:border-indigo-500/60 dark:bg-indigo-950/35 dark:text-indigo-300"
              @click="openLoginCodeModal(member)"
            >
              <svg class="h-4 w-4 shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" d="M15 7a2 2 0 012 2m4 0a6 6 0 01-7.743 5.743L11 17H9v2H7v2H4a1 1 0 01-1-1v-2.586a1 1 0 01.293-.707l5.964-5.964A6 6 0 1121 9z" />
              </svg>
              <span>Kode Login</span>
            </button>

            <button
              type="button"
              :data-testid="`btn-edit-role-${member.id}`"
              class="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-2xl border border-zinc-200/90 bg-white px-3.5 py-2 text-xs sm:text-sm font-semibold text-ink-primary transition hover:bg-zinc-50 active:scale-[0.99] cursor-pointer dark:border-slate-700 dark:bg-slate-900 dark:text-white"
              @click="openEditRoleModal(member)"
            >
              <svg class="h-4 w-4 shrink-0 text-ink-secondary" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
              </svg>
              <span>Ubah Peran</span>
            </button>

            <button
              type="button"
              :data-testid="`btn-remove-member-${member.id}`"
              class="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-2xl bg-rose-50 px-3.5 py-2 text-xs sm:text-sm font-semibold text-rose-600 transition hover:bg-rose-100 active:scale-[0.99] cursor-pointer dark:bg-rose-950/50 dark:text-rose-300"
              @click="removeTarget = member"
            >
              <svg class="h-4 w-4 shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
              </svg>
              <span>Hapus</span>
            </button>
          </div>
        </BaseCard>
      </div>

      <!-- Pending Invitations Summary -->
      <BaseCard v-if="invitations.length > 0" class="p-4 space-y-2.5">
        <h2 class="text-sm font-bold text-ink-primary">
          Undangan Menunggu ({{ invitations.length }})
        </h2>
        <div class="divide-y divide-zinc-100 dark:divide-slate-800">
          <div
            v-for="inv in invitations"
            :key="inv.id"
            class="flex items-center justify-between gap-2 py-2 text-xs"
          >
            <div class="min-w-0">
              <p class="font-semibold text-ink-primary truncate">{{ inv.email }}</p>
              <p class="text-ink-secondary">
                {{ roleLabel(inv.role) }}
                <span v-if="inv.outletName">• {{ inv.outletName }}</span>
              </p>
            </div>
            <BaseBadge variant="warning">{{ inv.status }}</BaseBadge>
          </div>
        </div>
      </BaseCard>
    </template>

    <!-- Modal: Kode Login Kasir -->
    <BaseModal
      :open="Boolean(loginCodeTarget)"
      title="Kode Login Kasir"
      @close="closeLoginCodeModal"
    >
      <div v-if="loginCodeTarget" class="space-y-4" data-testid="login-code-modal">
        <div>
          <p class="text-sm font-bold text-ink-primary">{{ loginCodeTarget.name }}</p>
          <p class="text-xs text-ink-secondary">{{ loginCodeTarget.email }}</p>
        </div>

        <div v-if="availableOutlets.length > 1" class="space-y-1">
          <label for="login-code-outlet" class="block text-xs font-semibold text-ink-secondary">
            Cabang
          </label>
          <select
            id="login-code-outlet"
            v-model="loginCodeOutletId"
            class="w-full min-h-11 rounded-xl border border-zinc-200 bg-white px-3 text-sm text-ink-primary dark:border-slate-700 dark:bg-slate-900"
            @change="requestLoginCode"
          >
            <option v-for="o in availableOutlets" :key="o.id" :value="String(o.id)">
              {{ o.name }}
            </option>
          </select>
        </div>

        <div v-if="loginCodeLoading" class="rounded-2xl bg-surface p-6 text-center text-xs text-ink-secondary">
          Membuat kode login kasir...
        </div>

        <div v-else-if="loginCodeError" class="rounded-2xl bg-danger/10 p-4 text-xs text-danger space-y-2">
          <p>{{ loginCodeError }}</p>
          <BaseButton size="sm" variant="secondary" class="cursor-pointer" @click="requestLoginCode">
            Coba Lagi
          </BaseButton>
        </div>

        <div
          v-else-if="generatedCode"
          data-testid="generated-login-code-box"
          class="rounded-2xl border border-primary/25 bg-primary/5 p-5 text-center space-y-2"
        >
          <p class="text-xs font-semibold text-ink-secondary">
            Cabang: {{ generatedCode.outletName }}
          </p>
          <p
            data-testid="generated-login-code-value"
            class="font-mono text-3xl font-black tracking-[0.25em] text-primary select-all"
          >
            {{ generatedCode.code }}
          </p>
          <p class="text-[11px] text-ink-secondary">
            Berlaku {{ generatedCode.ttlMinutes }} menit
            <span v-if="generatedCode.expiresAt">
              (hingga {{ formatDateTime(generatedCode.expiresAt) }})
            </span>
          </p>
        </div>

        <div v-if="generatedCode" class="grid grid-cols-2 gap-2">
          <BaseButton
            variant="primary"
            class="min-h-11 cursor-pointer"
            data-testid="btn-copy-login-code"
            @click="copyLoginCode"
          >
            {{ copiedCode ? 'Tersalin' : 'Salin Kode' }}
          </BaseButton>
          <BaseButton
            variant="secondary"
            class="min-h-11 cursor-pointer"
            data-testid="btn-share-login-code"
            @click="shareLoginCode"
          >
            Bagikan
          </BaseButton>
        </div>

        <div class="flex items-center justify-between gap-2 pt-1">
          <BaseButton
            variant="ghost"
            size="sm"
            class="min-h-10 cursor-pointer"
            :disabled="loginCodeLoading"
            @click="requestLoginCode"
          >
            Buat Kode Baru
          </BaseButton>
          <BaseButton
            variant="secondary"
            size="sm"
            class="min-h-10 cursor-pointer"
            @click="closeLoginCodeModal"
          >
            Tutup
          </BaseButton>
        </div>
      </div>
    </BaseModal>

    <!-- Modal: Undang Anggota / Kasir -->
    <BaseModal :open="showInviteModal" title="Undang Pengguna / Kasir" @close="showInviteModal = false">
      <form class="space-y-4" data-testid="invite-member-form" @submit.prevent="submitInvite">
        <BaseInput
          v-model="inviteEmail"
          type="email"
          label="Email Pengguna"
          placeholder="email@example.com"
          required
          data-testid="invite-email-input"
        />

        <div class="space-y-1">
          <label for="invite-role-select" class="block text-xs font-semibold text-ink-secondary">
            Peran
          </label>
          <select
            id="invite-role-select"
            v-model="inviteRole"
            class="w-full min-h-11 rounded-xl border border-zinc-200 bg-white px-3 text-sm text-ink-primary dark:border-slate-700 dark:bg-slate-900"
          >
            <option value="cashier">Kasir</option>
            <option value="member">Anggota (Admin Cabang)</option>
          </select>
        </div>

        <div v-if="inviteRole === 'cashier' && availableOutlets.length > 0" class="space-y-1">
          <label for="invite-outlet-select" class="block text-xs font-semibold text-ink-secondary">
            Cabang Penugasan
          </label>
          <select
            id="invite-outlet-select"
            v-model="inviteOutletId"
            class="w-full min-h-11 rounded-xl border border-zinc-200 bg-white px-3 text-sm text-ink-primary dark:border-slate-700 dark:bg-slate-900"
          >
            <option v-for="o in availableOutlets" :key="o.id" :value="String(o.id)">
              {{ o.name }}
            </option>
          </select>
        </div>

        <p v-if="inviteError" class="text-xs font-medium text-danger">{{ inviteError }}</p>

        <div class="flex items-center justify-end gap-2 pt-1">
          <BaseButton
            type="button"
            variant="secondary"
            class="min-h-10 cursor-pointer"
            @click="showInviteModal = false"
          >
            Batal
          </BaseButton>
          <BaseButton
            type="submit"
            variant="primary"
            class="min-h-10 cursor-pointer"
            :disabled="inviteLoading"
            data-testid="btn-submit-invite"
          >
            {{ inviteLoading ? 'Mengirim...' : 'Kirim Undangan' }}
          </BaseButton>
        </div>
      </form>
    </BaseModal>

    <!-- Modal: Ubah Peran -->
    <BaseModal
      :open="Boolean(editRoleTarget)"
      title="Ubah Peran Pengguna"
      @close="editRoleTarget = null"
    >
      <form v-if="editRoleTarget" class="space-y-4" @submit.prevent="submitEditRole">
        <p class="text-sm font-semibold text-ink-primary">{{ editRoleTarget.name }}</p>

        <div class="space-y-1">
          <label for="edit-role-select" class="block text-xs font-semibold text-ink-secondary">
            Peran Baru
          </label>
          <select
            id="edit-role-select"
            v-model="editRoleValue"
            class="w-full min-h-11 rounded-xl border border-zinc-200 bg-white px-3 text-sm text-ink-primary dark:border-slate-700 dark:bg-slate-900"
          >
            <option value="cashier">Kasir</option>
            <option value="member">Anggota</option>
          </select>
        </div>

        <div v-if="editRoleValue === 'cashier' && availableOutlets.length > 0" class="space-y-1">
          <label for="edit-outlet-select" class="block text-xs font-semibold text-ink-secondary">
            Cabang
          </label>
          <select
            id="edit-outlet-select"
            v-model="editRoleOutletId"
            class="w-full min-h-11 rounded-xl border border-zinc-200 bg-white px-3 text-sm text-ink-primary dark:border-slate-700 dark:bg-slate-900"
          >
            <option v-for="o in availableOutlets" :key="o.id" :value="String(o.id)">
              {{ o.name }}
            </option>
          </select>
        </div>

        <p v-if="editRoleError" class="text-xs font-medium text-danger">{{ editRoleError }}</p>

        <div class="flex items-center justify-end gap-2 pt-1">
          <BaseButton type="button" variant="secondary" class="min-h-10 cursor-pointer" @click="editRoleTarget = null">
            Batal
          </BaseButton>
          <BaseButton type="submit" variant="primary" class="min-h-10 cursor-pointer" :disabled="editRoleLoading">
            {{ editRoleLoading ? 'Menyimpan...' : 'Simpan' }}
          </BaseButton>
        </div>
      </form>
    </BaseModal>

    <!-- Modal: Konfirmasi Hapus Anggota -->
    <BaseModal
      :open="Boolean(removeTarget)"
      title="Hapus Anggota"
      @close="removeTarget = null"
    >
      <div v-if="removeTarget" class="space-y-4">
        <p class="text-sm text-ink-secondary">
          Hapus <strong class="text-ink-primary">{{ removeTarget.name }}</strong> dari bisnis ini?
          Akses kasir pada perangkatnya akan dicabut.
        </p>
        <div class="flex items-center justify-end gap-2">
          <BaseButton variant="secondary" class="min-h-10 cursor-pointer" @click="removeTarget = null">
            Batal
          </BaseButton>
          <BaseButton
            variant="danger"
            class="min-h-10 cursor-pointer"
            :disabled="removeLoading"
            data-testid="btn-confirm-remove-member"
            @click="confirmRemoveMember"
          >
            {{ removeLoading ? 'Menghapus...' : 'Hapus' }}
          </BaseButton>
        </div>
      </div>
    </BaseModal>
  </div>
</template>
