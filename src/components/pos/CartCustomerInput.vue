<script setup>
import { computed, nextTick, ref } from 'vue'
import AppIcon from '@/components/base/AppIcon.vue'
import { useCartStore } from '@/stores/cartStore'
import { useCustomerStore } from '@/stores/customerStore'
import { normalizeCustomerPhone } from '@/utils/customerPhone'

defineProps({ inputId: { type: String, required: true } })

const cart = useCartStore()
const customerStore = useCustomerStore()

const customer = computed(() => cart.selectedCustomer)
const lookup = computed(() => cart.customerPhoneMatch)

const isModalOpen = ref(false)
const modalQuery = ref('')
const modalSearchInput = ref(null)

// Display value shown in the POS cart field:
// filled with registered member name when matched, otherwise guest name or raw phone.
const displayInputValue = computed(() => {
  if (customer.value?.name) return customer.value.name
  if (cart.customerName?.trim()) return cart.customerName.trim()
  if (cart.customerPhone?.trim()) return cart.customerPhone.trim()
  return ''
})

const hasCustomerValue = computed(() => Boolean(displayInputValue.value || customer.value))

const matchingMembers = computed(() => {
  const raw = String(modalQuery.value || '').trim()
  const allCustomers = Array.isArray(customerStore.customers) ? customerStore.customers : []

  if (!raw) {
    return allCustomers.slice(0, 8)
  }

  const term = raw.toLowerCase()
  const normalizedQuery = normalizeCustomerPhone(raw)
  const digitsOnly = raw.replace(/\D/g, '')

  return allCustomers
    .filter((entry) => {
      const name = String(entry?.name || '').toLowerCase()
      const phone = String(entry?.phone || '').toLowerCase()
      const phoneDigits = String(entry?.phone || '').replace(/\D/g, '')
      const normalizedPhone = normalizedQuery ? normalizeCustomerPhone(entry?.phone) : ''

      return (
        name.includes(term) ||
        phone.includes(term) ||
        (Boolean(digitsOnly) && phoneDigits.includes(digitsOnly)) ||
        (Boolean(normalizedQuery) && Boolean(normalizedPhone) && normalizedPhone.includes(normalizedQuery))
      )
    })
    .slice(0, 10)
})

const trimmedModalQuery = computed(() => String(modalQuery.value || '').trim())
const isModalQueryPhone = computed(() => Boolean(normalizeCustomerPhone(trimmedModalQuery.value)))

function openModal() {
  modalQuery.value = customer.value?.phone || cart.customerPhone || cart.customerName || ''
  isModalOpen.value = true
  nextTick(() => {
    modalSearchInput.value?.focus()
    modalSearchInput.value?.select?.()
  })
}

function closeModal() {
  isModalOpen.value = false
}

function attachMember(member) {
  if (!member) return
  cart.selectCustomer(member)
  isModalOpen.value = false
}

function applyManualCustomer() {
  const q = trimmedModalQuery.value
  if (!q) {
    cart.clearCustomer()
    isModalOpen.value = false
    return
  }

  // If the typed number matches an exact unique member, attach that member automatically
  if (isModalQueryPhone.value) {
    const exact = customerStore.lookupByPhone(q)
    if (exact.status === 'found' && exact.customer) {
      cart.selectCustomer(exact.customer)
      isModalOpen.value = false
      return
    }
    cart.setCustomerName('')
    cart.setCustomerPhone(q)
  } else {
    cart.setCustomerPhone('')
    cart.setCustomerName(q)
  }
  isModalOpen.value = false
}

function handleClearCustomer() {
  cart.clearCustomer()
  modalQuery.value = ''
  isModalOpen.value = false
}

function handleDirectInput(event) {
  const val = String(event?.target?.value ?? '')
  const trimmed = val.trim()
  if (!trimmed) {
    cart.clearCustomer()
    return
  }
  if (normalizeCustomerPhone(trimmed)) {
    cart.setCustomerName('')
    cart.setCustomerPhone(val)
  } else {
    cart.setCustomerPhone('')
    cart.setCustomerName(val)
  }
}
</script>

<template>
  <div class="space-y-2" data-testid="cart-customer-input">
    <div class="flex items-center justify-between gap-2">
      <label :for="inputId" class="text-xs font-semibold text-ink-primary">
        Pelanggan / Member
      </label>
      <span class="text-[11px] text-ink-secondary">Opsional</span>
    </div>

    <!-- Trigger Input: shows member name if registered, opens modal on tap -->
    <div class="relative">
      <input
        :id="inputId"
        :value="displayInputValue"
        type="text"
        autocomplete="off"
        placeholder="Sentuh untuk cari member / nama tamu..."
        :aria-describedby="`${inputId}-result`"
        data-testid="cart-customer-phone"
        class="h-11 w-full rounded-xl border border-zinc-200 bg-card px-3 pr-16 text-sm text-ink-primary outline-none transition placeholder:text-zinc-400 focus:border-primary focus:ring-2 focus:ring-primary/10 dark:border-slate-700/70 cursor-pointer"
        @click="openModal"
        @input="handleDirectInput"
      />
      <button
        v-if="hasCustomerValue"
        type="button"
        class="absolute inset-y-0 right-0 min-w-14 rounded-r-xl px-3 text-xs font-medium text-ink-secondary hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary cursor-pointer"
        aria-label="Hapus pelanggan dari keranjang"
        data-testid="cart-clear-customer"
        @click.stop="handleClearCustomer"
      >
        Hapus
      </button>
      <button
        v-else
        type="button"
        aria-label="Cari pelanggan"
        title="Cari pelanggan"
        class="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-xl text-primary hover:text-primary-light transition cursor-pointer"
        data-testid="cart-open-customer-modal"
        @click="openModal"
      >
        <svg class="h-4.5 w-4.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="11" cy="11" r="7" />
          <path stroke-linecap="round" stroke-linejoin="round" d="M20 20l-3.5-3.5" />
        </svg>
      </button>
    </div>

    <!-- Selected Member / Status Summary -->
    <div :id="`${inputId}-result`" role="status" aria-live="polite" aria-atomic="true">
      <div
        v-if="customer"
        class="flex items-center gap-2.5 rounded-xl bg-primary/5 px-3 py-2 text-primary"
      >
        <AppIcon name="customers" class="size-4 shrink-0" />
        <div class="min-w-0 flex-1">
          <div class="flex items-center gap-1.5 min-w-0">
            <p
              class="min-w-0 break-words text-sm font-semibold leading-tight"
              data-testid="cart-customer-match"
            >
              {{ customer.name }}
            </p>
            <span class="shrink-0 rounded-md bg-primary/10 px-1.5 py-0.5 text-[10px] font-bold text-primary">
              Member
            </span>
          </div>
          <p
            v-if="customer.phone"
            class="min-w-0 truncate font-mono text-xs text-ink-secondary"
            data-testid="cart-customer-match-phone"
          >
            {{ customer.phone }}
          </p>
        </div>
      </div>
      <p
        v-else-if="lookup.status === 'ambiguous'"
        class="text-xs leading-relaxed text-amber-600 dark:text-amber-300"
      >
        Nomor ini dipakai beberapa pelanggan. Sentuh kolom di atas untuk memilih member.
      </p>
      <p
        v-else-if="cart.customerPhone.trim()"
        class="text-xs leading-relaxed text-ink-secondary"
        data-testid="cart-customer-not-found"
      >
        Pelanggan belum ditemukan. Transaksi tetap dapat dilanjutkan tanpa pelanggan.
      </p>
      <p v-else-if="cart.customerName.trim()" class="text-xs text-ink-secondary">
        Tamu non-member (Walk-in).
      </p>
      <p v-else class="text-[11px] text-ink-secondary">
        Sentuh untuk mencari nomor HP member atau ketik nama tamu.
      </p>
    </div>

    <!-- Modal Pilih Member / Pelanggan -->
    <Teleport to="body">
      <div
        v-if="isModalOpen"
        class="fixed inset-0 z-[9999] flex items-start justify-center overflow-y-auto bg-black/60 p-4 pt-[calc(env(safe-area-inset-top)+1rem)] pb-[calc(env(safe-area-inset-bottom)+1rem)] backdrop-blur-xs"
        data-testid="customer-picker-modal"
        @click.self="closeModal"
      >
        <div
          class="flex max-h-[calc(100dvh-2rem)] w-full max-w-md flex-col overflow-hidden rounded-3xl border border-zinc-200/90 bg-white shadow-2xl dark:border-slate-800 dark:bg-[#161B2A]"
        >
          <!-- Modal Header -->
          <div class="flex items-center justify-between border-b border-zinc-100 px-4 py-3.5 dark:border-slate-800">
            <div>
              <h3 class="text-base font-bold text-ink-primary dark:text-white">
                Pilih Pelanggan / Member
              </h3>
              <p class="text-xs text-ink-secondary">
                Ketik nomor HP atau nama untuk mencari member terdaftar
              </p>
            </div>
            <button
              type="button"
              class="flex h-8 w-8 items-center justify-center rounded-xl text-zinc-400 hover:bg-zinc-100 hover:text-ink-primary dark:hover:bg-slate-800 cursor-pointer"
              aria-label="Tutup modal pelanggan"
              data-testid="btn-close-customer-modal"
              @click="closeModal"
            >
              <svg class="h-5 w-5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          <!-- Search Input -->
          <div class="border-b border-zinc-100 p-4 dark:border-slate-800">
            <div class="relative">
              <input
                ref="modalSearchInput"
                v-model="modalQuery"
                type="text"
                autocomplete="off"
                placeholder="Ketik nomor HP (08...) atau nama..."
                data-testid="customer-modal-search"
                class="h-11 w-full rounded-xl border border-zinc-200 bg-zinc-50 px-3.5 pr-10 text-sm text-ink-primary outline-none transition placeholder:text-zinc-400 focus:border-primary focus:bg-white focus:ring-2 focus:ring-primary/15 dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                @keydown.enter.prevent="
                  matchingMembers.length === 1
                    ? attachMember(matchingMembers[0])
                    : applyManualCustomer()
                "
              />
              <button
                v-if="modalQuery"
                type="button"
                class="absolute inset-y-0 right-0 px-3 text-xs font-semibold text-zinc-400 hover:text-ink-primary cursor-pointer"
                @click="modalQuery = ''"
              >
                ×
              </button>
            </div>
          </div>

          <!-- Results List -->
          <div class="flex-1 overflow-y-auto p-3 space-y-2">
            <p class="px-1 text-[11px] font-semibold uppercase tracking-wider text-ink-secondary">
              {{ trimmedModalQuery ? 'Hasil Pencarian Member' : 'Daftar Member Terdaftar' }}
            </p>

            <div v-if="matchingMembers.length > 0" class="space-y-1.5">
              <button
                v-for="member in matchingMembers"
                :key="member.id"
                type="button"
                data-testid="customer-modal-option"
                class="flex w-full items-center justify-between gap-3 rounded-2xl border border-zinc-200/80 bg-white px-3.5 py-2.5 text-left transition hover:border-primary/50 hover:bg-primary/5 active:scale-[0.99] cursor-pointer dark:border-slate-800 dark:bg-slate-900/60 dark:hover:border-primary/50"
                @click="attachMember(member)"
              >
                <div class="min-w-0 flex-1">
                  <p class="truncate text-sm font-bold text-ink-primary dark:text-white">
                    {{ member.name }}
                  </p>
                  <p v-if="member.phone" class="truncate font-mono text-xs text-ink-secondary">
                    {{ member.phone }}
                  </p>
                </div>
                <span class="shrink-0 rounded-lg bg-primary/10 px-2.5 py-1 text-xs font-bold text-primary dark:bg-indigo-500/20 dark:text-indigo-300">
                  Lampirkan
                </span>
              </button>
            </div>

            <div
              v-else
              class="rounded-2xl border border-dashed border-zinc-200 bg-zinc-50/70 px-4 py-5 text-center dark:border-slate-800 dark:bg-slate-900/40"
              data-testid="customer-modal-empty"
            >
              <p class="text-xs font-medium text-ink-secondary">
                {{
                  trimmedModalQuery
                    ? 'Member dengan data tersebut belum terdaftar.'
                    : 'Belum ada data member tersimpan.'
                }}
              </p>
            </div>
          </div>

          <!-- Modal Footer Actions -->
          <div class="border-t border-zinc-100 bg-zinc-50/60 p-3.5 space-y-2 dark:border-slate-800 dark:bg-slate-900/50">
            <button
              v-if="trimmedModalQuery"
              type="button"
              data-testid="customer-modal-use-guest"
              class="flex w-full items-center justify-center rounded-xl bg-primary px-4 py-2.5 text-xs font-bold text-white shadow-xs transition hover:bg-primary-light active:scale-[0.99] cursor-pointer"
              @click="applyManualCustomer"
            >
              {{
                isModalQueryPhone
                  ? 'Gunakan Nomor Tanpa Member'
                  : 'Gunakan sebagai Nama Tamu'
              }}
            </button>

            <div class="flex items-center justify-between gap-2">
              <button
                v-if="hasCustomerValue"
                type="button"
                data-testid="customer-modal-clear"
                class="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-600 hover:bg-rose-100 cursor-pointer dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-300"
                @click="handleClearCustomer"
              >
                Hapus Pelanggan
              </button>
              <button
                type="button"
                class="ml-auto rounded-xl border border-zinc-200 bg-white px-4 py-2 text-xs font-semibold text-ink-secondary hover:bg-zinc-50 cursor-pointer dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                @click="closeModal"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>
