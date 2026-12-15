<script setup>
import { computed, nextTick, ref, watch } from 'vue'
import { useCustomerStore } from '@/stores/customerStore'
import { resolveTransactionCustomer } from '@/utils/customerDisplay'
import { formatCurrency } from '@/utils/formatters'

const props = defineProps({
  open: {
    type: Boolean,
    default: false,
  },
  orders: {
    type: Array,
    default: () => [],
  },
})

const emit = defineEmits(['close', 'select'])

let customerStore = null
try {
  customerStore = useCustomerStore()
} catch {
  // outside Pinia scope fallback
}

const searchQuery = ref('')
const searchInputRef = ref(null)

watch(
  () => props.open,
  (isOpen) => {
    if (isOpen) {
      searchQuery.value = ''
      nextTick(() => {
        searchInputRef.value?.focus()
      })
    }
  },
)

function getCustomer(order) {
  return resolveTransactionCustomer(order, customerStore, 'Walk-in')
}

const filteredOrders = computed(() => {
  const q = searchQuery.value.trim().toLowerCase()
  if (!q) return props.orders

  return props.orders.filter((order) => {
    const inv = String(order.invoiceNumber || order.id || '').toLowerCase()
    const cust = getCustomer(order)
    const name = String(cust.name || '').toLowerCase()
    const phone = String(cust.phone || '').toLowerCase()
    const table = String(order.tableNumber || order.table_number || '').toLowerCase()
    return inv.includes(q) || name.includes(q) || phone.includes(q) || table.includes(q)
  })
})

function handleSelect(order) {
  emit('select', order)
  emit('close')
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-[9999] flex items-start justify-center overflow-y-auto bg-black/60 p-4 pt-[calc(env(safe-area-inset-top)+1rem)] pb-[calc(env(safe-area-inset-bottom)+1rem)] backdrop-blur-xs"
      data-testid="attach-order-modal"
      @click.self="emit('close')"
    >
      <div
        class="flex max-h-[calc(100dvh-2rem)] w-full max-w-md flex-col overflow-hidden rounded-3xl border border-zinc-200/90 bg-white shadow-2xl dark:border-slate-800 dark:bg-[#161B2A]"
      >
        <!-- Header -->
        <div class="flex items-center justify-between border-b border-zinc-100 px-4 py-3.5 dark:border-slate-800">
          <div>
            <h3 class="text-base font-bold text-ink-primary dark:text-white">
              Tambah ke Pesanan Berjalan
            </h3>
            <p class="text-xs text-ink-secondary">
              Pilih pesanan aktif untuk menggabungkan item di keranjang
            </p>
          </div>
          <button
            type="button"
            class="flex h-8 w-8 items-center justify-center rounded-xl text-zinc-400 hover:bg-zinc-100 hover:text-ink-primary dark:hover:bg-slate-800 cursor-pointer"
            aria-label="Tutup modal pesanan berjalan"
            data-testid="btn-close-attach-order-modal"
            @click="emit('close')"
          >
            <svg class="h-5 w-5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <!-- Search -->
        <div v-if="orders.length > 3" class="border-b border-zinc-100 p-3.5 dark:border-slate-800">
          <input
            ref="searchInputRef"
            v-model="searchQuery"
            type="text"
            autocomplete="off"
            placeholder="Cari invoice, nama pelanggan, atau meja..."
            data-testid="attach-order-search"
            class="h-10 w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 text-xs text-ink-primary outline-none transition placeholder:text-zinc-400 focus:border-primary focus:bg-white focus:ring-2 focus:ring-primary/15 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
          />
        </div>

        <!-- Orders List -->
        <div class="flex-1 overflow-y-auto p-3 space-y-2">
          <button
            v-for="order in filteredOrders"
            :key="order.id"
            type="button"
            :data-testid="`attach-order-option-${order.id}`"
            class="flex w-full items-center justify-between gap-3 rounded-2xl border border-zinc-200/80 bg-white px-3.5 py-3 text-left transition hover:border-sky-400 hover:bg-sky-50/60 active:scale-[0.99] cursor-pointer dark:border-slate-800 dark:bg-slate-900/60 dark:hover:border-sky-600 dark:hover:bg-sky-950/30"
            @click="handleSelect(order)"
          >
            <div class="min-w-0 flex-1 space-y-0.5">
              <div class="flex flex-wrap items-center gap-1.5">
                <span class="truncate font-mono text-xs font-bold text-ink-primary dark:text-white">
                  {{ order.invoiceNumber || order.id }}
                </span>
                <span
                  v-if="order.tableNumber || order.table_number"
                  class="shrink-0 rounded-md bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:bg-amber-950 dark:text-amber-300"
                >
                  Meja {{ order.tableNumber || order.table_number }}
                </span>
              </div>
              <p class="truncate text-xs font-medium text-ink-secondary">
                {{ getCustomer(order).name }}
                <span v-if="getCustomer(order).displayPhone" class="font-mono text-[11px]">
                  • {{ getCustomer(order).displayPhone }}
                </span>
              </p>
              <p class="text-[11px] text-ink-secondary">
                {{ Array.isArray(order.items) ? order.items.length : 0 }} item
                <span v-if="order.total != null"> • {{ formatCurrency(order.total) }}</span>
              </p>
            </div>
            <span class="shrink-0 rounded-lg bg-sky-500/12 px-2.5 py-1 text-xs font-bold text-sky-700 dark:bg-sky-500/20 dark:text-sky-300">
              Gabungkan
            </span>
          </button>

          <div
            v-if="!filteredOrders.length"
            class="rounded-2xl border border-dashed border-zinc-200 bg-zinc-50/70 px-4 py-6 text-center dark:border-slate-800 dark:bg-slate-900/40"
          >
            <p class="text-xs font-medium text-ink-secondary">
              Tidak ada pesanan berjalan yang cocok.
            </p>
          </div>
        </div>

        <!-- Footer -->
        <div class="flex justify-end border-t border-zinc-100 bg-zinc-50/60 p-3.5 dark:border-slate-800 dark:bg-slate-900/50">
          <button
            type="button"
            class="rounded-xl border border-zinc-200 bg-white px-4 py-2 text-xs font-semibold text-ink-secondary hover:bg-zinc-50 cursor-pointer dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            @click="emit('close')"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
