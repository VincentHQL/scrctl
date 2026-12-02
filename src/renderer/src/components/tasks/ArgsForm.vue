<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { coerceValue, formatValue, groupArgFields, optionIndex, type ArgError, type ArgField } from '@shared/argsForm'

/**
 * Edits the overrides in `modelValue`. Only the overridden parameters are shown; a parameter is added from the
 * list at the top and removed with "reset", which gives it back its fallback value.
 */
const props = defineProps<{
  fields: ArgField[]
  modelValue: Record<string, unknown>
  /** what a parameter falls back to when it is not overridden here: the task's arguments for a device; empty means the project default */
  fallback?: Record<string, unknown>
}>()
const emit = defineEmits<{
  'update:modelValue': [value: Record<string, unknown>]
  /** whether some box holds text that is no valid value yet, so the arguments do not match what is shown */
  invalid: [value: boolean]
}>()

const { t } = useI18n()

const inputClass =
  'w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white placeholder-slate-500 outline-none focus:ring-1 focus:ring-primary'

/** what was typed into number and JSON boxes while it is not a valid value yet */
const drafts = ref<Record<string, string>>({})
const errors = ref<Record<string, ArgError>>({})

const active = computed(() => props.fields.filter((f) => isSet(f.key)))
const available = computed(() => props.fields.filter((f) => !isSet(f.key)))
const groups = computed(() => groupArgFields(active.value))

// the schema changed: typed leftovers no longer apply
watch(
  () => props.fields,
  () => {
    drafts.value = {}
    errors.value = {}
  }
)

watch(
  errors,
  (value) => emit('invalid', Object.keys(value).length > 0),
  { deep: true }
)

// a form that leaves the screen takes its invalid text with it
onBeforeUnmount(() => emit('invalid', false))

function isSet(key: string): boolean {
  return Object.prototype.hasOwnProperty.call(props.modelValue, key)
}

function set(key: string, value: unknown): void {
  emit('update:modelValue', { ...props.modelValue, [key]: value })
}

function unset(key: string): void {
  const { [key]: _removed, ...rest } = props.modelValue
  emit('update:modelValue', rest)
}

function reset(key: string): void {
  delete drafts.value[key]
  delete errors.value[key]
  unset(key)
}

/** the value a newly added parameter starts with: the project default, else something of its type */
function initialValue(field: ArgField): unknown {
  if (field.default !== undefined) return JSON.parse(JSON.stringify(field.default)) as unknown
  switch (field.type) {
    case 'boolean':
      return false
    case 'number':
    case 'integer':
      return Math.min(Math.max(0, field.min ?? 0), field.max ?? Infinity)
    case 'select':
      return field.options?.[0]?.value ?? ''
    case 'json':
      return null
    default:
      return ''
  }
}

function add(event: Event): void {
  const select = event.target as HTMLSelectElement
  const field = props.fields.find((f) => f.key === select.value)
  select.value = ''
  if (field) set(field.key, initialValue(field))
}

function optionText(field: ArgField): string {
  return field.label === field.key ? field.key : `${field.label} (${field.key})`
}

function typed(field: ArgField, raw: string): void {
  const result = coerceValue(field, raw)
  if (!result.ok) {
    drafts.value[field.key] = raw
    errors.value[field.key] = result.error
    return
  }
  delete drafts.value[field.key]
  delete errors.value[field.key]
  if (result.unset) unset(field.key)
  else set(field.key, result.value)
}

function shown(field: ArgField): string {
  if (field.key in drafts.value) return drafts.value[field.key] ?? ''
  return formatValue(field, props.modelValue[field.key])
}

function fallbackOf(field: ArgField): unknown {
  return props.fallback && field.key in props.fallback ? props.fallback[field.key] : field.default
}

function hint(field: ArgField): string {
  const fallback = fallbackOf(field)
  if (field.type === 'password') return typeof fallback === 'string' && fallback ? '••••••' : ''
  if (field.placeholder) return field.placeholder
  return fallback === undefined ? '' : formatValue(field, fallback)
}

function errorText(field: ArgField): string {
  const error = errors.value[field.key]
  if (!error) return ''
  switch (error.code) {
    case 'notNumber':
      return t('tasks.editor.argsFormNotNumber')
    case 'notInteger':
      return t('tasks.editor.argsFormNotInteger')
    case 'min':
      return t('tasks.editor.argsFormMin', { n: error.limit ?? 0 })
    case 'max':
      return t('tasks.editor.argsFormMax', { n: error.limit ?? 0 })
    default:
      return t('tasks.editor.argsFormInvalidJson')
  }
}

function checked(field: ArgField): boolean {
  return Boolean(props.modelValue[field.key])
}

/** the index of the option that holds the value; -1 when the value is not among the options */
function selected(field: ArgField): number {
  return optionIndex(field, props.modelValue[field.key])
}

function pick(field: ArgField, event: Event): void {
  const option = field.options?.[Number((event.target as HTMLSelectElement).value)]
  if (option) set(field.key, option.value)
}
</script>

<template>
  <div class="space-y-3">
    <select :class="inputClass" :disabled="!available.length" @change="add">
      <option value="">{{ available.length ? t('tasks.editor.argsFormAdd') : t('tasks.editor.argsFormAllAdded') }}</option>
      <option v-for="field in available" :key="field.key" :value="field.key">{{ optionText(field) }}</option>
    </select>

    <p v-if="!active.length" class="rounded-lg border border-dashed border-white/10 px-3 py-3 text-center text-[11px] text-slate-500">
      {{ t('tasks.editor.argsFormEmpty') }}
    </p>

    <section v-for="group in groups" :key="group.name" class="space-y-3">
      <h4 v-if="group.name" class="text-[11px] font-bold tracking-wider text-slate-500 uppercase">{{ group.name }}</h4>
      <div v-for="field in group.fields" :key="field.key" class="rounded-lg border border-white/5 bg-white/[0.03] p-3">
        <div class="mb-1 flex items-center justify-between gap-2 text-xs text-slate-400">
          <span class="min-w-0 truncate">
            {{ field.label }}<span v-if="field.label !== field.key" class="ml-1 font-code text-[10px] text-slate-600">{{ field.key }}</span>
          </span>
          <button type="button" class="shrink-0 text-[11px] text-blue-400 hover:underline" @click="reset(field.key)">
            {{ t('tasks.editor.argsFormReset') }}
          </button>
        </div>

        <label v-if="field.type === 'boolean'" class="flex cursor-pointer items-center justify-between rounded-lg border border-white/5 bg-white/[0.03] px-3 py-2 text-xs">
          <span class="text-slate-300">{{ checked(field) ? t('tasks.editor.argsFormOn') : t('tasks.editor.argsFormOff') }}</span>
          <button
            type="button"
            class="relative h-4 w-7 shrink-0 rounded-full transition-colors"
            :class="checked(field) ? 'bg-primary' : 'bg-white/15'"
            @click.prevent="set(field.key, !checked(field))"
          >
            <span class="absolute top-0.5 h-3 w-3 rounded-full transition-all" :class="checked(field) ? 'left-3.5 bg-white' : 'left-0.5 bg-slate-300'"></span>
          </button>
        </label>

        <select v-else-if="field.type === 'select'" :value="selected(field)" :class="inputClass" @change="pick(field, $event)">
          <option v-if="selected(field) === -1" :value="-1">{{ formatValue(field, modelValue[field.key]) }}</option>
          <option v-for="(option, index) in field.options" :key="index" :value="index">{{ option.label }}</option>
        </select>

        <textarea
          v-else-if="field.type === 'text' || field.type === 'json'"
          :value="shown(field)"
          :placeholder="hint(field)"
          rows="3"
          spellcheck="false"
          class="w-full resize-none rounded-lg border bg-[#080B14] px-3 py-2 font-code text-xs leading-5 text-slate-200 outline-none focus:ring-1 focus:ring-primary"
          :class="errors[field.key] ? 'border-red-500/40' : 'border-white/10'"
          @input="typed(field, ($event.target as HTMLTextAreaElement).value)"
        ></textarea>

        <input
          v-else
          :value="shown(field)"
          :type="field.type === 'password' ? 'password' : 'text'"
          :inputmode="field.type === 'number' ? 'decimal' : field.type === 'integer' ? 'numeric' : undefined"
          :placeholder="hint(field)"
          autocomplete="off"
          :class="[inputClass, errors[field.key] ? 'border-red-500/40' : '']"
          @input="typed(field, ($event.target as HTMLInputElement).value)"
        />

        <p v-if="errors[field.key]" class="mt-1 flex items-center gap-1 text-[11px] font-bold text-red-400">
          <span class="material-symbols-outlined text-sm">error</span>{{ errorText(field) }}
        </p>
        <p v-else-if="field.description" class="mt-1 text-[11px] leading-relaxed text-slate-500">{{ field.description }}</p>
      </div>
    </section>
  </div>
</template>
