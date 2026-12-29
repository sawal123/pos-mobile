<script setup>
import AppIcon from '@/components/base/AppIcon.vue'

defineProps({
  sectionId: { type: String, required: true },
  title: { type: String, required: true },
  summary: { type: String, default: '' },
  icon: { type: String, default: 'settings' },
  open: { type: Boolean, default: false },
  badgeLabel: { type: String, default: '' },
  badgeClass: { type: String, default: '' },
  badgeTestid: { type: String, default: '' },
  iconBoxClass: { type: String, default: '' },
})

defineEmits(['toggle'])
</script>

<template>
  <section>
    <h3>
      <button
        :id="`settings-${sectionId}-heading`"
        type="button"
        :data-testid="`settings-section-${sectionId}`"
        :aria-expanded="open"
        :aria-controls="`settings-${sectionId}-panel`"
        class="flex min-h-20 w-full items-center gap-3 px-4 py-4 text-left transition hover:bg-surface/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary/50 md:px-5 cursor-pointer"
        @click="$emit('toggle')"
      >
        <span
          class="flex size-10 shrink-0 items-center justify-center rounded-xl"
          :class="iconBoxClass || 'bg-surface text-ink-secondary'"
        >
          <slot name="icon">
            <AppIcon :name="icon" />
          </slot>
        </span>
        <span class="min-w-0 flex-1">
          <span class="flex flex-wrap items-center gap-2">
            <span class="text-sm font-bold text-ink-primary dark:text-white">{{ title }}</span>
            <span
              v-if="badgeLabel"
              :data-testid="badgeTestid || undefined"
              class="inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
              :class="badgeClass || 'bg-zinc-100 text-zinc-700'"
            >
              {{ badgeLabel }}
            </span>
          </span>
          <span class="mt-0.5 block truncate text-xs font-normal text-ink-secondary">
            <slot name="summary">{{ summary }}</slot>
          </span>
        </span>
        <AppIcon
          name="chevron-right"
          class="size-4 text-ink-secondary transition-transform duration-200 motion-reduce:transition-none"
          :class="{ 'rotate-90': open }"
        />
      </button>
    </h3>
    <div
      v-show="open"
      :id="`settings-${sectionId}-panel`"
      role="region"
      :aria-labelledby="`settings-${sectionId}-heading`"
      class="border-t border-zinc-100 px-4 py-5 dark:border-slate-700/45 md:px-5"
    >
      <slot />
    </div>
  </section>
</template>
