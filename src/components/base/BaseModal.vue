<script setup>
defineProps({
  open: {
    type: Boolean,
    default: false,
  },
  title: {
    type: String,
    default: '',
  },
})

defineEmits(['close'])
</script>

<template>
  <div
    v-if="open"
    class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
    @click.self="$emit('close')"
  >
    <div class="w-full max-w-md rounded-3xl border border-transparent bg-card p-5 shadow-medium dark:border-slate-700/60">
      <div class="mb-4 flex items-center justify-between gap-3">
        <h3 class="text-base sm:text-lg font-bold text-ink-primary min-w-0 line-clamp-2 dark:text-white">{{ title }}</h3>
        <button
          type="button"
          aria-label="Tutup"
          class="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-zinc-400 transition hover:bg-zinc-100 hover:text-ink-primary active:scale-95 cursor-pointer dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
          @click="$emit('close')"
        >
          <span class="sr-only">Tutup</span>
          <svg class="h-5 w-5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true">
            <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      <slot />
    </div>
  </div>
</template>
