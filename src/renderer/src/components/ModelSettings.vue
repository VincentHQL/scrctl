<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { toAiInput, type AiConfigView, type AiForm } from '@shared/ai'
import { scriptError } from '@/stores/scripts'

/** The "AI model" tab of the settings: the model of the script assistant. Saving is done by the dialog. */
const form = defineModel<AiForm>({ required: true })
defineProps<{ view: AiConfigView | null }>()

const { t } = useI18n()

const busy = ref(false)
const result = ref<{ ok: boolean; text: string } | null>(null)

function patch(change: Partial<AiForm>): void {
  form.value = { ...form.value, ...change }
  result.value = null
}

async function test(): Promise<void> {
  busy.value = true
  result.value = null
  try {
    const outcome = await window.scrctl.ai.test(toAiInput(form.value))
    result.value = outcome.ok ? { ok: true, text: t('settings.model.testOk') } : { ok: false, text: outcome.message }
  } catch (error) {
    result.value = { ok: false, text: scriptError(error) }
  } finally {
    busy.value = false
  }
}

const inputClass =
  'w-full rounded border border-white/10 bg-[#131929] px-2.5 py-1.5 font-mono text-xs text-white outline-none focus:border-primary'
</script>

<template>
  <div class="space-y-6">
    <div class="flex items-center justify-between border-b border-white/5 pb-3">
      <div class="space-y-0.5">
        <h4 class="text-xs font-bold tracking-wider text-white uppercase">{{ t('settings.model.title') }}</h4>
        <p class="text-xs leading-relaxed whitespace-normal text-slate-400">{{ t('settings.model.desc') }}</p>
      </div>
    </div>

    <div class="space-y-1.5 rounded-lg border border-white/10 bg-white/5 p-3">
      <label class="text-xs font-bold text-slate-300">{{ t('settings.model.baseUrl') }}</label>
      <input
        :value="form.baseUrl"
        type="text"
        spellcheck="false"
        autocomplete="off"
        placeholder="https://api.openai.com/v1"
        :class="inputClass"
        @input="patch({ baseUrl: ($event.target as HTMLInputElement).value })"
      />
      <p class="text-[11px] whitespace-normal text-slate-500">{{ t('settings.model.baseUrlHint') }}</p>
    </div>

    <div class="grid grid-cols-[1fr_9rem] gap-3">
      <div class="space-y-1.5 rounded-lg border border-white/10 bg-white/5 p-3">
        <label class="text-xs font-bold text-slate-300">{{ t('settings.model.model') }}</label>
        <input
          :value="form.model"
          type="text"
          spellcheck="false"
          autocomplete="off"
          placeholder="gpt-4o-mini"
          :class="inputClass"
          @input="patch({ model: ($event.target as HTMLInputElement).value })"
        />
      </div>
      <div class="space-y-1.5 rounded-lg border border-white/10 bg-white/5 p-3">
        <label class="text-xs font-bold text-slate-300">{{ t('settings.model.temperature') }}</label>
        <input
          :value="form.temperature"
          type="number"
          min="0"
          max="2"
          step="0.1"
          :class="inputClass"
          @input="patch({ temperature: Number(($event.target as HTMLInputElement).value) })"
        />
      </div>
    </div>

    <div class="space-y-1.5 rounded-lg border border-white/10 bg-white/5 p-3">
      <label class="text-xs font-bold text-slate-300">{{ t('settings.model.apiKey') }}</label>
      <input
        :value="form.apiKey"
        type="password"
        autocomplete="off"
        spellcheck="false"
        :disabled="form.clearKey"
        :placeholder="view?.hasKey ? t('settings.model.keySaved') : 'sk-...'"
        :class="inputClass"
        class="disabled:opacity-50"
        @input="patch({ apiKey: ($event.target as HTMLInputElement).value })"
      />
      <p class="text-[11px] whitespace-normal text-slate-500">
        {{ view && !view.persisted ? t('settings.model.keyMemoryOnly') : t('settings.model.keyHint') }}
      </p>
      <label v-if="view?.hasKey" class="flex cursor-pointer items-center gap-1.5 pt-1 text-[11px] text-slate-400">
        <input
          :checked="form.clearKey"
          type="checkbox"
          class="h-3.5 w-3.5 rounded border-white/20 bg-white/10 accent-primary"
          @change="patch({ clearKey: ($event.target as HTMLInputElement).checked })"
        />
        {{ t('settings.model.clearKey') }}
      </label>
    </div>

    <div class="space-y-2">
      <button
        type="button"
        class="flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs text-slate-200 transition-colors hover:bg-white/5 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
        :disabled="busy"
        @click="test"
      >
        <span class="material-symbols-outlined text-sm" :class="{ 'animate-spin': busy }">{{
          busy ? 'progress_activity' : 'network_check'
        }}</span>
        {{ busy ? t('settings.model.testing') : t('settings.model.test') }}
      </button>
      <p
        v-if="result"
        class="rounded-lg border p-3 text-[11px] leading-relaxed break-words whitespace-normal"
        :class="
          result.ok
            ? 'border-accent-success/30 bg-accent-success/10 text-accent-success'
            : 'border-red-500/30 bg-red-500/10 text-red-300'
        "
      >
        {{ result.text }}
      </p>
    </div>
  </div>
</template>
