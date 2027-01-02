<script setup>
import { computed, onBeforeUnmount, onMounted } from 'vue'
import { storeToRefs } from 'pinia'

import BaseButton from '@/components/base/BaseButton.vue'
import { useAppUpdateStore } from '@/stores/appUpdateStore'
import { useSyncStatusStore } from '@/stores/syncStatusStore'

const appUpdateStore = useAppUpdateStore()
const {
  isModalOpen,
  forceUpdate,
  currentVersion,
  latestVersion,
  releaseNotes,
} = storeToRefs(appUpdateStore)

let syncStatusStore = null
try {
  syncStatusStore = useSyncStatusStore()
} catch {
  syncStatusStore = null
}

const pendingSyncCount = computed(() => Number(syncStatusStore?.pendingCount ?? 0))

function handleBackdropClick() {
  if (forceUpdate.value) return
  appUpdateStore.dismissOptionalUpdate()
}

function handleKeydown(event) {
  if (event.key === 'Escape' && isModalOpen.value && !forceUpdate.value) {
    appUpdateStore.dismissOptionalUpdate()
  }
}

function handleUpdateClick() {
  void appUpdateStore.openStore()
}

function handleLaterClick() {
  appUpdateStore.dismissOptionalUpdate()
}

onMounted(() => {
  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', handleKeydown)
  }
})

onBeforeUnmount(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('keydown', handleKeydown)
  }
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="isModalOpen"
      data-testid="app-update-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="app-update-title"
      class="fixed inset-0 z-[100] flex items-center justify-center bg-zinc-950/65 p-4 backdrop-blur-xs"
      @click.self="handleBackdropClick"
    >
      <div
        class="w-full max-w-sm rounded-3xl border border-zinc-200 bg-white p-5 shadow-2xl dark:border-slate-700 dark:bg-[#151A28] space-y-4"
      >
        <div class="flex items-start gap-3">
          <div
            class="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl"
            :class="
              forceUpdate
                ? 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                : 'bg-primary/10 text-primary dark:bg-indigo-500/20 dark:text-indigo-300'
            "
          >
            <svg
              class="h-6 w-6"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="7 10 12 15 17 10" />
              <line x1="12" y1="15" x2="12" y2="3" />
            </svg>
          </div>

          <div class="min-w-0 flex-1">
            <h2
              id="app-update-title"
              class="text-base font-bold leading-snug text-ink-primary"
            >
              {{ forceUpdate ? 'Pembaruan Wajib Tersedia' : 'Versi Baru Tersedia' }}
            </h2>
            <p class="mt-0.5 font-mono text-xs text-ink-secondary">
              v{{ currentVersion }} &rarr; v{{ latestVersion }}
            </p>
          </div>
        </div>

        <p class="text-sm leading-relaxed text-ink-secondary">
          {{
            forceUpdate
              ? 'Versi aplikasi Anda sudah terlalu lama. Perbarui Net Kasir melalui Google Play Store untuk melanjutkan transaksi dengan aman.'
              : 'Pembaruan terbaru Net Kasir sudah tersedia di Google Play Store dengan perbaikan dan peningkatan performa.'
          }}
        </p>

        <div
          v-if="releaseNotes"
          data-testid="app-update-release-notes"
          class="rounded-2xl border border-zinc-200/80 bg-zinc-50 p-3 text-xs leading-relaxed text-ink-secondary dark:border-slate-700/80 dark:bg-slate-900/60"
        >
          <p class="font-semibold text-ink-primary mb-1">Catatan Rilis</p>
          <p class="whitespace-pre-line break-words">{{ releaseNotes }}</p>
        </div>

        <p
          v-if="pendingSyncCount > 0"
          data-testid="app-update-pending-note"
          class="rounded-xl bg-sky-50 px-3 py-2 text-xs text-sky-800 border border-sky-200/80 dark:bg-sky-950/50 dark:text-sky-200 dark:border-sky-800"
        >
          Terdapat {{ pendingSyncCount }} data lokal menunggu sinkronisasi. Data tetap aman saat memperbarui melalui Play Store.
        </p>

        <div class="flex flex-col gap-2 pt-1">
          <BaseButton
            block
            variant="primary"
            class="min-h-11 font-bold cursor-pointer"
            data-testid="app-update-confirm-btn"
            @click="handleUpdateClick"
          >
            Update di Play Store
          </BaseButton>

          <BaseButton
            v-if="!forceUpdate"
            block
            variant="secondary"
            class="min-h-11 font-semibold cursor-pointer"
            data-testid="app-update-later-btn"
            @click="handleLaterClick"
          >
            Nanti
          </BaseButton>
        </div>
      </div>
    </div>
  </Teleport>
</template>
