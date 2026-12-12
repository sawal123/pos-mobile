<script setup>
import { computed, ref } from 'vue'
import { RouterLink, useRoute } from 'vue-router'

import AppIcon from '@/components/base/AppIcon.vue'
import NexaPosLogo from '@/components/base/NexaPosLogo.vue'
import SyncLockedModal from '@/components/sync/SyncLockedModal.vue'
import { useSyncAccess } from '@/composables/useSyncAccess'
import { APP_VERSION } from '@/constants/appInfo'
import { getOperationalMenuItems } from '@/navigation/operationalMenu'
import { useBusinessStore } from '@/stores/businessStore'
import { useCashierStore } from '@/stores/cashierStore'
import { useShiftStore } from '@/stores/shiftStore'

const props = defineProps({
  isDrawer: {
    type: Boolean,
    default: false,
  },
})

const emit = defineEmits(['close', 'open-sync-lock'])

const route = useRoute()
const businessStore = useBusinessStore()
const cashierStore = useCashierStore()
const shiftStore = useShiftStore()
const { isSyncLocked } = useSyncAccess()
const showSyncLockedModal = ref(false)

const items = computed(() => [
  { key: 'home', icon: 'home', title: 'Home', to: '/home' },
  ...getOperationalMenuItems(businessStore.normalizedType),
])

function isItemLocked(item) {
  return item.key === 'sync' && isSyncLocked.value
}

const cashierInitial = computed(() => {
  const name = cashierStore.activeCashier?.name || 'K'
  return name.trim().charAt(0).toUpperCase()
})

function isActive(path) {
  return route.path === path || route.path.startsWith(`${path}/`)
}

function handleNavClick(event, item, navigate) {
  if (isItemLocked(item)) {
    event.preventDefault()
    if (props.isDrawer) {
      emit('close')
      emit('open-sync-lock')
    } else {
      showSyncLockedModal.value = true
    }
    return
  }

  if (props.isDrawer) {
    emit('close')
  }
  navigate(event)
}
</script>

<template>
  <aside
    :class="[
      isDrawer
        ? 'safe-area-top flex h-full w-full flex-col bg-card'
        : 'safe-area-top hidden w-64 shrink-0 border-r border-zinc-200/80 bg-card md:sticky md:top-0 md:flex md:h-screen md:flex-col md:self-start shadow-[1px_0_12px_rgba(0,0,0,0.03)] dark:border-slate-700/60 z-20',
    ]"
  >
    <!-- Brand Header -->
    <div class="border-b border-zinc-100 bg-gradient-to-b from-zinc-50/80 to-white px-5 py-5 dark:border-slate-700/50 dark:from-[#131826] dark:to-[#171C2B]">
      <div class="flex items-center justify-between gap-3">
        <div class="flex min-w-0 flex-1 items-center gap-3">
          <NexaPosLogo size="sm" />
          <div class="min-w-0 flex-1">
            <h2 class="truncate text-base font-bold tracking-tight text-ink-primary">
              {{ businessStore.name || 'Net Kasir' }}
            </h2>
            <p class="truncate text-xs text-ink-secondary">
              {{ businessStore.outlet || 'Outlet Utama' }}
            </p>
          </div>
        </div>

        <!-- Close button if rendered in drawer mode -->
        <button
          v-if="isDrawer"
          type="button"
          @click="emit('close')"
          class="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-zinc-200 bg-white text-zinc-500 hover:bg-zinc-100 hover:text-ink-primary active:scale-95 transition-all cursor-pointer"
          title="Tutup Menu"
          aria-label="Tutup Menu"
        >
          <svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      </div>

      <div class="mt-3 flex items-center justify-between rounded-xl bg-zinc-100/80 px-2.5 py-1.5 text-xs">
        <span class="font-medium text-ink-secondary">Tipe Bisnis</span>
        <span class="inline-flex items-center rounded-lg bg-primary/10 px-2 py-0.5 font-semibold text-primary">
          {{ businessStore.normalizedType }}
        </span>
      </div>
    </div>

    <!-- Navigation items (internal scroll only if needed) -->
    <nav class="no-scrollbar flex flex-1 flex-col gap-1.5 overflow-y-auto px-3 py-4">
      <p class="px-3 pb-1 text-[10px] font-bold uppercase tracking-[0.16em] text-zinc-400">
        Menu Operasional
      </p>

      <RouterLink
        v-for="item in items"
        :key="item.to"
        :to="item.to"
        custom
        v-slot="{ href, navigate }"
      >
        <a
          :href="href"
          :data-testid="`rail-menu-${item.key}`"
          :aria-haspopup="isItemLocked(item) ? 'dialog' : undefined"
          class="group relative flex items-center gap-3 rounded-2xl px-3.5 py-2.5 text-sm font-semibold transition-all duration-200"
          :class="
            isActive(item.to) && !isItemLocked(item)
              ? 'nav-item-active bg-gradient-to-r from-primary to-indigo-600 !text-white text-white shadow-[0_6px_18px_rgba(73,69,214,0.28)]'
              : 'text-zinc-600 hover:bg-zinc-100/90 hover:text-ink-primary hover:translate-x-1'
          "
          :style="isActive(item.to) && !isItemLocked(item) ? 'color: #ffffff !important;' : ''"
          @click="handleNavClick($event, item, navigate)"
        >
          <span
            class="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl transition-colors"
            :class="
              isItemLocked(item)
                ? 'bg-amber-100 text-amber-600 dark:bg-amber-500/20 dark:text-amber-300'
                : isActive(item.to)
                  ? 'bg-white/20 !text-white text-white'
                  : 'bg-zinc-100 text-zinc-500 group-hover:bg-primary/10 group-hover:text-primary'
            "
          >
            <AppIcon :name="item.icon" class="h-4 w-4" />
          </span>
          <span
            class="truncate font-semibold"
            :class="
              isActive(item.to) && !isItemLocked(item)
                ? '!text-white text-white'
                : 'text-zinc-600 group-hover:text-ink-primary'
            "
            :style="isActive(item.to) && !isItemLocked(item) ? 'color: #ffffff !important;' : ''"
          >
            {{ item.title }}
          </span>
          <span
            v-if="isItemLocked(item)"
            data-testid="rail-menu-sync-lock"
            class="ml-auto inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold uppercase text-amber-700 dark:bg-amber-500/25 dark:text-amber-200"
          >
            <AppIcon name="lock" class="h-3 w-3" />
          </span>
          <span
            v-else-if="isActive(item.to)"
            class="ml-auto h-2 w-2 rounded-full bg-white shadow-[0_0_8px_rgba(255,255,255,0.9)]"
          />
        </a>
      </RouterLink>
    </nav>

    <!-- Cashier / Shift Footer -->
    <div class="border-t border-zinc-100 bg-zinc-50/60 p-3 space-y-2">
      <div class="flex items-center gap-2.5 rounded-2xl border border-zinc-200/70 bg-white p-2.5 shadow-sm">
        <div class="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-xs font-bold text-primary">
          <span>{{ cashierInitial }}</span>
          <span
            class="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-white"
            :class="shiftStore.isOpen ? 'bg-success' : 'bg-amber-400'"
          />
        </div>
        <div class="min-w-0 flex-1 text-xs">
          <p class="truncate font-semibold text-ink-primary">{{ cashierStore.activeCashier?.name || 'Kasir' }}</p>
          <p class="truncate text-[11px] text-ink-secondary">
            {{ shiftStore.isOpen ? 'Shift Aktif' : 'Shift Belum Buka' }}
          </p>
        </div>
      </div>

      <div class="flex items-center justify-between px-1.5 text-[10px] font-medium text-zinc-400">
        <span class="font-bold text-[#4945D6] dark:text-white">Net Kasir</span>
        <span class="font-mono">v{{ APP_VERSION }}</span>
      </div>
    </div>

    <SyncLockedModal :open="showSyncLockedModal" @close="showSyncLockedModal = false" />
  </aside>
</template>

<style scoped>
.nav-item-active,
.nav-item-active span,
.nav-item-active :deep(span),
.nav-item-active :deep(svg) {
  color: #ffffff !important;
  fill: currentColor;
}
</style>
