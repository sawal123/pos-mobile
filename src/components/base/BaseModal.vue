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
          class="shrink-0 rounded-lg px-2 py-1 text-xs sm:text-sm font-semibold text-ink-secondary hover:bg-zinc-100 hover:text-ink-primary active:scale-95 transition cursor-pointer dark:hover:bg-slate-800 dark:hover:text-white"
          @click="$emit('close')"
        >
          Tutup
        </button>
      </div>

      <slot />
    </div>
  </div>
</template>
