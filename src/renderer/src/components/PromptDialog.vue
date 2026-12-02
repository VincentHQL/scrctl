<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useUiStore } from '@/stores/ui'

const { t } = useI18n()
const ui = useUiStore()
const value = ref('')
const input = ref<HTMLInputElement | null>(null)

watch(
  () => ui.prompt,
  async (prompt) => {
    if (!prompt) return
    value.value = prompt.initial ?? ''
    await nextTick()
    input.value?.focus()
    input.value?.select()
  }
)

function submit(): void {
  if (ui.prompt?.confirmOnly) ui.answer('')
  else ui.answer(value.value)
}
</script>

<template>
  <div
    v-if="ui.prompt"
    class="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
    @click.self="ui.answer(null)"
    @keydown.esc="ui.answer(null)"
  >
    <form
      class="w-96 space-y-4 rounded-xl border border-white/10 bg-[#0d1220] p-5 shadow-2xl"
      @submit.prevent="submit"
    >
      <h2 class="text-sm font-bold text-white">{{ ui.prompt.title }}</h2>
      <p v-if="ui.prompt.message" class="text-xs leading-relaxed text-slate-400">{{ ui.prompt.message }}</p>
      <input
        v-if="!ui.prompt.confirmOnly"
        ref="input"
        v-model="value"
        :placeholder="ui.prompt.placeholder"
        class="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white placeholder-slate-500 outline-none focus:ring-1 focus:ring-primary"
        type="text"
      />
      <div class="flex justify-end gap-2">
        <button
          type="button"
          class="rounded-md px-3 py-1.5 text-xs font-bold text-slate-300 hover:bg-white/10"
          @click="ui.answer(null)"
        >
          {{ t('common.cancel') }}
        </button>
        <button type="submit" class="rounded-md bg-primary px-3 py-1.5 text-xs font-bold text-white hover:bg-blue-700">
          {{ ui.prompt.confirmLabel ?? t('common.ok') }}
        </button>
      </div>
    </form>
  </div>
</template>
