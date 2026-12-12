<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { buildArgFields, EMPTY_ARGS_SPEC, parseArgsText, undeclaredKeys, type ArgsSpec } from '@shared/argsForm'
import { formatAt, upcomingRuns } from '@shared/schedule'
import type { ScriptNode, ScriptProject, TaskDeviceArgs, TaskInput, TaskSchedule, TaskScheduleKind } from '@shared/types'
import { whenText } from '@/services/taskFormat'
import ArgsForm from '@/components/tasks/ArgsForm.vue'
import { useDevicesStore } from '@/stores/devices'
import { useTasksStore } from '@/stores/tasks'
import { useUiStore } from '@/stores/ui'

const props = defineProps<{ taskId: string | null }>()
const emit = defineEmits<{ close: []; saved: [id: string] }>()

const { t } = useI18n()
const tasks = useTasksStore()
const devices = useDevicesStore()
const ui = useUiStore()

const inputClass =
  'w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-white placeholder-slate-500 outline-none focus:ring-1 focus:ring-primary'
const segClass = (on: boolean): string =>
  `flex items-center justify-center gap-1 rounded-md px-2 py-1.5 transition-colors ${on ? 'bg-primary text-white shadow' : 'text-slate-400 hover:bg-white/10 hover:text-white'}`

interface Draft {
  name: string
  project: string
  entry: string
  args: string
  /** JSON object text: per-device overrides keyed by serial */
  deviceArgs: string
  targetKind: 'group' | 'devices'
  groupId: string
  serials: string[]
  kind: TaskScheduleKind
  enabled: boolean
  at: string
  every: number
  time: string
  timeout: number
  retries: number
  nextTaskId: string
}

function tomorrowAt10(): string {
  const d = new Date()
  d.setDate(d.getDate() + 1)
  d.setHours(10, 0, 0, 0)
  return formatAt(d)
}

function initialDraft(): Draft {
  const existing = props.taskId ? tasks.tasksById.get(props.taskId) : undefined
  const firstGroup = Object.keys(tasks.groups)[0] ?? ''
  const base: Draft = {
    name: '',
    project: '',
    entry: '',
    args: '{}',
    deviceArgs: '{}',
    targetKind: firstGroup ? 'group' : 'devices',
    groupId: firstGroup,
    serials: [],
    kind: 'manual',
    enabled: false,
    at: tomorrowAt10(),
    every: 60,
    time: '09:00',
    timeout: 1800,
    retries: 0,
    nextTaskId: ''
  }
  if (!existing) return base
  const s = existing.schedule
  return {
    ...base,
    name: existing.name,
    project: existing.project,
    entry: existing.entry,
    args: existing.args,
    deviceArgs: Object.keys(existing.deviceArgs).length ? JSON.stringify(existing.deviceArgs, null, 2) : '{}',
    targetKind: existing.target.kind,
    groupId: existing.target.kind === 'group' ? existing.target.groupId : base.groupId,
    serials: existing.target.kind === 'devices' ? [...existing.target.serials] : [],
    kind: s.kind,
    enabled: s.enabled,
    at: s.at ?? base.at,
    every: s.everyMinutes ?? base.every,
    time: s.time ?? base.time,
    timeout: existing.timeoutSeconds,
    retries: existing.retries,
    nextTaskId: existing.nextTaskId
  }
}

const draft = reactive<Draft>(initialDraft())
const error = ref('')
const saving = ref(false)
const projects = ref<ScriptProject[]>([])
const entries = ref<string[]>([])
const deviceQuery = ref('')
const open = ref(false)

/* ---- scripts ---- */

function jsFiles(nodes: ScriptNode[]): string[] {
  const out: string[] = []
  for (const node of nodes) {
    if (node.kind === 'file' && node.path.endsWith('.js')) out.push(node.path)
    else if (node.children) out.push(...jsFiles(node.children))
  }
  return out
}

const PREFERRED_ENTRIES = ['main.js', 'src/main.js', 'src/main_flow.js', 'index.js']

async function loadEntries(project: string, keepEntry: boolean): Promise<void> {
  let files: string[] = []
  try {
    files = project ? jsFiles(await window.scrctl.scripts.tree(project)) : []
  } catch {
    files = []
  }
  if (project !== draft.project) return
  entries.value = files
  if (!keepEntry || !draft.entry) {
    draft.entry = PREFERRED_ENTRIES.find((e) => files.includes(e)) ?? files[0] ?? ''
  }
}

const projectOptions = computed(() => {
  const names = projects.value.map((p) => p.name)
  return draft.project && !names.includes(draft.project) ? [...names, draft.project] : names
})
const entryOptions = computed(() => (draft.entry && !entries.value.includes(draft.entry) ? [...entries.value, draft.entry] : entries.value))

/* ---- argument form ---- */

const argsSpec = ref<ArgsSpec>(EMPTY_ARGS_SPEC)
const argsMode = ref<'form' | 'json'>('json')
const deviceMode = ref<'form' | 'json'>('json')
/** per form ('args', or 'device:<serial>'): whether it holds text that is no valid value yet */
const formInvalid = ref<Record<string, boolean>>({})
const anyFormInvalid = computed(() => Object.values(formInvalid.value).some(Boolean))

function setFormInvalid(key: string, value: boolean): void {
  formInvalid.value = { ...formInvalid.value, [key]: value }
}
const argsFields = computed(() => buildArgFields(argsSpec.value.defaults, argsSpec.value.schema))
const formActive = computed(() => argsMode.value === 'form' && argsFields.value.length > 0)
/** the arguments as an object; null while the JSON text is broken */
const argsObject = computed(() => parseArgsText(draft.args))
const extraArgKeys = computed(() => (argsObject.value ? undeclaredKeys(argsObject.value, argsFields.value) : []))

const modeClass = (on: boolean): string =>
  `rounded px-2 py-0.5 transition-colors disabled:opacity-40 ${on ? 'bg-primary text-white' : 'text-slate-400 hover:bg-white/10 hover:text-white'}`

function onArgsForm(value: Record<string, unknown>): void {
  draft.args = Object.keys(value).length ? JSON.stringify(value, null, 2) : '{}'
}

/* ---- device overrides as a form ---- */

const deviceFormActive = computed(() => deviceMode.value === 'form' && argsFields.value.length > 0)
/** the device overrides as an object as written; null while the JSON text is broken */
const deviceRaw = computed(() => parseArgsText(draft.deviceArgs))

/** the serials that have an override in the text, in the order written; keys that name no device are listed apart */
const formDevices = computed(() => {
  const serials: string[] = []
  for (const key of Object.keys(deviceRaw.value ?? {})) {
    const serial = serialOfKey(key)
    if (serial && !serials.includes(serial)) serials.push(serial)
  }
  return serials
})
const unresolvedDeviceKeys = computed(() =>
  Object.keys(deviceRaw.value ?? {}).filter((key) => serialOfKey(key) === null)
)
/** the serials a device override can be added for: the target devices, or every known device for a group */
const overrideCandidates = computed(() => {
  const serials = draft.targetKind === 'devices' ? draft.serials : devices.list.map((d) => d.serial)
  return serials.filter((serial) => !formDevices.value.includes(serial))
})

function deviceLabel(serial: string): string {
  const device = devices.bySerial.get(serial)
  return device ? `#${device.number} ${device.model || ''} · ${serial}`.trim() : serial
}

/** the override of the device with this serial, under whichever key names it */
function deviceEntry(serial: string): Record<string, unknown> {
  for (const [key, entry] of Object.entries(deviceRaw.value ?? {})) {
    if (serialOfKey(key) === serial && entry && typeof entry === 'object' && !Array.isArray(entry)) {
      return entry as Record<string, unknown>
    }
  }
  return {}
}

/** Writes the override of one device into the text; null removes it, an empty object keeps the device in the list. */
function writeDevice(serial: string, value: Record<string, unknown> | null): void {
  const raw = deviceRaw.value
  if (!raw) return
  const next: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(raw)) if (serialOfKey(key) !== serial) next[key] = entry
  if (value) next[serial] = value
  draft.deviceArgs = Object.keys(next).length ? JSON.stringify(next, null, 2) : '{}'
}

function addDevice(event: Event): void {
  const select = event.target as HTMLSelectElement
  const serial = select.value
  select.value = ''
  if (serial) writeDevice(serial, {})
}

/** Reads the project's defaults and field declarations; `reset` starts a new task's arguments afresh for the project. */
async function loadArgsSpec(project: string, reset: boolean): Promise<void> {
  let spec = EMPTY_ARGS_SPEC
  try {
    if (project) spec = await window.scrctl.scripts.argsSpec(project)
  } catch {
    spec = EMPTY_ARGS_SPEC
  }
  if (project !== draft.project) return
  argsSpec.value = spec
  formInvalid.value = {}
  if (reset && !props.taskId) draft.args = '{}'
  const hasFields = buildArgFields(spec.defaults, spec.schema).length > 0
  argsMode.value = hasFields ? 'form' : 'json'
  deviceMode.value = hasFields ? 'form' : 'json'
}

watch(
  () => draft.project,
  (project) => {
    void loadEntries(project, false)
    void loadArgsSpec(project, true)
  }
)

/* ---- targets ---- */

const groupOptions = computed(() => Object.entries(tasks.groups).map(([id, g]) => ({ id, label: t('tasks.editor.groupOption', { name: g.name, n: g.serials.length }, g.serials.length) })))
const groupMissing = computed(() => draft.targetKind === 'group' && draft.groupId !== '' && !(draft.groupId in tasks.groups))

const deviceChoices = computed(() => {
  const q = deviceQuery.value.trim().toLowerCase()
  return devices.list.filter((d) => !q || `${d.model} ${d.serial} ${d.number}`.toLowerCase().includes(q))
})

function toggleDevice(serial: string, on: boolean): void {
  draft.serials = on ? [...new Set([...draft.serials, serial])] : draft.serials.filter((s) => s !== serial)
}

/** true when every device currently shown (the search narrows the list) is already selected */
const allVisibleSelected = computed(() => deviceChoices.value.length > 0 && deviceChoices.value.every((d) => draft.serials.includes(d.serial)))

/** Selects every device shown, or clears them when they are all selected already. Devices hidden by the search stay as they are. */
function toggleAllDevices(): void {
  const visible = deviceChoices.value.map((d) => d.serial)
  draft.serials = allVisibleSelected.value
    ? draft.serials.filter((s) => !visible.includes(s))
    : [...new Set([...draft.serials, ...visible])]
}

/* ---- arguments ---- */

const argsError = computed(() => {
  try {
    const value: unknown = JSON.parse(draft.args.trim() === '' ? '{}' : draft.args)
    return value && typeof value === 'object' && !Array.isArray(value) ? '' : t('tasks.editor.argsNotObject')
  } catch {
    return t('tasks.editor.argsInvalid')
  }
})

/* ---- per-device arguments ---- */

/**
 * A key of the overrides is a device number as the list shows it (`1001` or `#1001`) or a serial.
 * Returns the serial, or null when no device has that number. Keys that are neither are passed on as they are,
 * and the task check tells that they are not target devices.
 */
function serialOfKey(key: string): string | null {
  if (devices.bySerial.has(key)) return key
  const match = /^#?(\d+)$/.exec(key.trim())
  if (!match) return key
  const device = devices.list.find((d) => d.number === Number(match[1]))
  return device ? device.serial : null
}

/** The overrides keyed by serial, or an error message. Keys must be selected devices when the task targets devices. */
function parseDeviceArgs(text: string): { value: TaskDeviceArgs } | { error: string } {
  let parsed: unknown
  try {
    parsed = JSON.parse(text.trim() === '' ? '{}' : text)
  } catch {
    return { error: t('tasks.editor.deviceArgsInvalid') }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { error: t('tasks.editor.deviceArgsNotObject') }
  const value: TaskDeviceArgs = {}
  for (const [key, entry] of Object.entries(parsed)) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return { error: t('tasks.editor.deviceArgsEntryNotObject', { key }) }
    const serial = serialOfKey(key)
    if (serial === null) return { error: t('tasks.editor.deviceArgsNoNumber', { key }) }
    if (draft.targetKind === 'devices' && !draft.serials.includes(serial)) return { error: t('tasks.editor.deviceArgsNotSelected', { key }) }
    if (Object.prototype.hasOwnProperty.call(value, serial)) return { error: t('tasks.editor.deviceArgsDuplicate', { key }) }
    value[serial] = entry as Record<string, unknown>
  }
  return { value }
}

const deviceArgsResult = computed(() => parseDeviceArgs(draft.deviceArgs))
const deviceArgsError = computed(() => ('error' in deviceArgsResult.value ? deviceArgsResult.value.error : ''))

/** The number to write for a selected device; a placeholder when none is picked at that position. */
function numberAt(index: number, placeholder: string): string {
  const serial = draft.serials[index]
  const device = serial ? devices.bySerial.get(serial) : undefined
  return device ? String(device.number) : placeholder
}

/** an example for the placeholder, built from the first selected device when one is picked */
const deviceArgsPlaceholder = computed(() => {
  const key = numberAt(0, '1001')
  return `{\n  "${key}": {\n    "resourcePlan": "full"\n  }\n}`
})

/* ---- schedule ---- */

const kinds = computed<{ key: TaskScheduleKind; label: string; icon: string }[]>(() => [
  { key: 'manual', label: t('tasks.editor.kindManual'), icon: 'touch_app' },
  { key: 'once', label: t('tasks.editor.kindOnce'), icon: 'event' },
  { key: 'interval', label: t('tasks.editor.kindInterval'), icon: 'update' },
  { key: 'daily', label: t('tasks.editor.kindDaily'), icon: 'today' }
])

function scheduleOf(): TaskSchedule {
  switch (draft.kind) {
    case 'once':
      return { kind: 'once', enabled: draft.enabled, at: draft.at }
    case 'interval':
      return { kind: 'interval', enabled: draft.enabled, everyMinutes: Math.floor(Number(draft.every)) }
    case 'daily':
      return { kind: 'daily', enabled: draft.enabled, time: draft.time }
    default:
      return { kind: 'manual', enabled: false }
  }
}

function pickKind(kind: TaskScheduleKind): void {
  draft.kind = kind
  if (kind !== 'manual') draft.enabled = true
}

const preview = computed(() => upcomingRuns(scheduleOf(), new Date(), 3))
const previewNote = computed(() =>
  draft.kind === 'interval' && draft.enabled ? t('tasks.editor.intervalNote') : ''
)

/* ---- saving ---- */

const nextTaskOptions = computed(() =>
  tasks.tasks.filter((task) => task.id !== props.taskId).map((task) => ({ id: task.id, name: task.name }))
)

function toInput(): TaskInput {
  return {
    id: props.taskId ?? undefined,
    name: draft.name,
    project: draft.project,
    entry: draft.entry,
    args: draft.args,
    deviceArgs: 'value' in deviceArgsResult.value ? deviceArgsResult.value.value : {},
    target: draft.targetKind === 'group' ? { kind: 'group', groupId: draft.groupId } : { kind: 'devices', serials: [...draft.serials] },
    schedule: scheduleOf(),
    timeoutSeconds: draft.timeout,
    retries: draft.retries,
    nextTaskId: draft.nextTaskId
  }
}

async function save(run: boolean): Promise<void> {
  error.value = ''
  if (argsError.value) {
    error.value = t('tasks.editor.argsError', { error: argsError.value })
    return
  }
  if (anyFormInvalid.value) {
    error.value = t('tasks.editor.argsFormPending')
    return
  }
  if (deviceArgsError.value) {
    error.value = t('tasks.editor.deviceArgsErrorPrefix', { error: deviceArgsError.value })
    return
  }
  saving.value = true
  try {
    const saved = await tasks.save(toInput())
    emit('saved', saved.id)
    emit('close')
    if (run) await tasks.run(saved.id)
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    saving.value = false
  }
}

async function remove(): Promise<void> {
  if (!props.taskId) return
  const name = tasks.tasksById.get(props.taskId)?.name ?? ''
  if (!(await ui.confirm(t('tasks.editor.deleteTitle'), t('tasks.editor.deleteMessage', { name })))) return
  if (await tasks.remove(props.taskId)) emit('close')
}

function openScripts(): void {
  void window.scrctl.windows.openPage('scripts')
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && !ui.prompt) emit('close')
}

onMounted(async () => {
  window.addEventListener('keydown', onKeydown)
  requestAnimationFrame(() => (open.value = true))
  try {
    projects.value = await window.scrctl.scripts.list()
  } catch {
    projects.value = []
  }
  if (!draft.project) draft.project = projects.value[0]?.name ?? ''
  else {
    await Promise.all([loadEntries(draft.project, true), loadArgsSpec(draft.project, false)])
  }
})
onUnmounted(() => window.removeEventListener('keydown', onKeydown))

const sectionTitle = 'flex items-center gap-2 text-[11px] font-bold tracking-wider text-slate-500 uppercase'
const stepBadge = 'flex h-4 w-4 items-center justify-center rounded-full bg-primary/30 text-[9px] text-blue-300'
</script>

<template>
  <div class="fixed inset-0 z-40 bg-black/50 transition-opacity" :class="open ? 'opacity-100' : 'opacity-0'" @click="emit('close')"></div>
  <aside
    class="fixed inset-y-0 right-0 z-50 flex w-[520px] max-w-full flex-col border-l border-white/10 bg-[#0c101c] shadow-2xl transition-transform duration-200"
    :class="open ? 'translate-x-0' : 'translate-x-full'"
  >
    <div class="flex h-14 shrink-0 items-center justify-between border-b border-white/5 px-5">
      <h2 class="truncate text-sm font-bold text-white">{{ taskId ? t('tasks.editor.editTitle', { name: tasks.tasksById.get(taskId)?.name ?? '' }) : t('tasks.editor.newTitle') }}</h2>
      <button class="rounded p-1 text-slate-400 transition-colors hover:bg-white/10 hover:text-white" @click="emit('close')">
        <span class="material-symbols-outlined text-xl">close</span>
      </button>
    </div>

    <div class="custom-scrollbar flex-1 space-y-6 overflow-y-auto p-5">
      <section class="space-y-3">
        <h3 :class="sectionTitle"><span :class="stepBadge">1</span>{{ t('tasks.editor.stepScript') }}</h3>
        <label class="block">
          <span class="mb-1 block text-xs text-slate-400">{{ t('tasks.editor.name') }}</span>
          <input v-model="draft.name" :class="inputClass" :placeholder="t('tasks.editor.namePlaceholder')" maxlength="60" type="text" />
        </label>
        <div class="grid grid-cols-[1fr_1fr] gap-3">
          <label class="block">
            <span class="mb-1 flex items-center justify-between text-xs text-slate-400">
              {{ t('tasks.editor.project') }}
              <button type="button" class="text-[11px] text-blue-400 hover:underline" @click="openScripts">{{ t('tasks.editor.openScripts') }}</button>
            </span>
            <select v-model="draft.project" :class="inputClass">
              <option v-if="!projectOptions.length" value="">{{ t('tasks.editor.noProjects') }}</option>
              <option v-for="name in projectOptions" :key="name" :value="name">
                {{ name }}{{ projects.some((p) => p.name === name) ? '' : t('tasks.editor.projectGone') }}
              </option>
            </select>
          </label>
          <label class="block">
            <span class="mb-1 block text-xs text-slate-400">{{ t('tasks.editor.entry') }}</span>
            <select v-model="draft.entry" :class="[inputClass, 'font-code text-xs']">
              <option v-if="!entryOptions.length" value="">{{ t('tasks.editor.noEntries') }}</option>
              <option v-for="file in entryOptions" :key="file" :value="file">
                {{ file }}{{ entries.includes(file) ? '' : t('tasks.editor.fileGone') }}
              </option>
            </select>
          </label>
        </div>
        <div>
          <div class="mb-1 flex items-center justify-between gap-2 text-xs text-slate-400">
            <span class="min-w-0 truncate">{{ t('tasks.editor.args') }}</span>
            <div v-if="argsFields.length" class="flex shrink-0 gap-0.5 rounded-md bg-white/5 p-0.5 text-[11px] font-bold">
              <button type="button" :class="modeClass(formActive)" @click="argsMode = 'form'" :disabled="!!argsError">
                {{ t('tasks.editor.argsModeForm') }}
              </button>
              <button type="button" :class="modeClass(!formActive)" @click="argsMode = 'json'">
                {{ t('tasks.editor.argsModeJson') }}
              </button>
            </div>
            <span v-if="argsError" class="flex shrink-0 items-center gap-1 font-bold text-red-400">
              <span class="material-symbols-outlined text-sm">error</span>{{ argsError }}
            </span>
            <span v-else class="flex shrink-0 items-center gap-1 font-bold text-emerald-400">
              <span class="material-symbols-outlined text-sm">check_circle</span>{{ t('tasks.editor.argsOk') }}
            </span>
          </div>
          <template v-if="formActive && argsObject">
            <div class="rounded-lg border border-white/5 bg-white/[0.03] p-3">
              <ArgsForm :fields="argsFields" :model-value="argsObject" @update:model-value="onArgsForm" @invalid="setFormInvalid('args', $event)" />
            </div>
            <p v-if="extraArgKeys.length" class="mt-1 text-[11px] leading-relaxed text-slate-500">
              {{ t('tasks.editor.argsFormExtra', { n: extraArgKeys.length }, extraArgKeys.length) }}
            </p>
            <p class="mt-1 text-[11px] leading-relaxed text-slate-500">{{ t('tasks.editor.argsFormNote') }}</p>
          </template>
          <p v-else-if="formActive" class="rounded-lg border border-white/5 bg-white/[0.03] p-3 text-xs text-slate-500">
            {{ t('tasks.editor.argsFormBroken') }}
          </p>
          <textarea
            v-else
            v-model="draft.args"
            rows="4"
            spellcheck="false"
            class="w-full resize-none rounded-lg border bg-[#080B14] px-3 py-2 font-code text-xs leading-5 text-slate-200 outline-none focus:ring-1 focus:ring-primary"
            :class="argsError ? 'border-red-500/40' : 'border-white/10'"
          ></textarea>
        </div>
        <div>
          <div class="mb-1 flex items-center justify-between gap-2 text-xs text-slate-400">
            <span class="min-w-0 truncate">{{ t('tasks.editor.deviceArgs') }}</span>
            <div v-if="argsFields.length" class="flex shrink-0 gap-0.5 rounded-md bg-white/5 p-0.5 text-[11px] font-bold">
              <button type="button" :class="modeClass(deviceFormActive)" @click="deviceMode = 'form'" :disabled="!deviceRaw">
                {{ t('tasks.editor.argsModeForm') }}
              </button>
              <button type="button" :class="modeClass(!deviceFormActive)" @click="deviceMode = 'json'">
                {{ t('tasks.editor.argsModeJson') }}
              </button>
            </div>
            <span v-if="deviceArgsError" class="flex shrink-0 items-center gap-1 font-bold text-red-400">
              <span class="material-symbols-outlined text-sm">error</span>{{ deviceArgsError }}
            </span>
            <span v-else class="flex shrink-0 items-center gap-1 font-bold text-emerald-400">
              <span class="material-symbols-outlined text-sm">check_circle</span>{{ t('tasks.editor.argsOk') }}
            </span>
          </div>

          <template v-if="deviceFormActive">
            <p v-if="!deviceRaw" class="rounded-lg border border-white/5 bg-white/[0.03] p-3 text-xs text-slate-500">
              {{ t('tasks.editor.deviceFormBroken') }}
            </p>
            <template v-else>
              <select :class="[inputClass, 'mb-3']" :disabled="!overrideCandidates.length" @change="addDevice">
                <option value="">{{ overrideCandidates.length ? t('tasks.editor.deviceFormAdd') : t('tasks.editor.deviceFormAllAdded') }}</option>
                <option v-for="serial in overrideCandidates" :key="serial" :value="serial">{{ deviceLabel(serial) }}</option>
              </select>
              <p v-if="!formDevices.length" class="rounded-lg border border-dashed border-white/10 px-3 py-3 text-center text-[11px] text-slate-500">
                {{ t('tasks.editor.deviceFormEmpty') }}
              </p>
              <div v-for="serial in formDevices" :key="serial" class="mb-3 space-y-2 rounded-lg border border-white/10 bg-white/[0.02] p-3">
                <div class="flex items-center justify-between gap-2">
                  <span class="min-w-0 truncate font-code text-xs font-bold text-slate-300">{{ deviceLabel(serial) }}</span>
                  <button type="button" class="shrink-0 text-[11px] text-red-400 hover:underline" @click="writeDevice(serial, null)">
                    {{ t('tasks.editor.deviceFormRemove') }}
                  </button>
                </div>
                <ArgsForm
                  :fields="argsFields"
                  :model-value="deviceEntry(serial)"
                  :fallback="argsObject ?? {}"
                  @update:model-value="writeDevice(serial, $event)"
                  @invalid="setFormInvalid(`device:${serial}`, $event)"
                />
              </div>
              <p v-if="unresolvedDeviceKeys.length" class="mb-2 text-[11px] font-bold text-amber-400">
                {{ t('tasks.editor.deviceFormUnresolved', { key: unresolvedDeviceKeys[0] ?? '' }) }}
              </p>
              <p class="text-[11px] leading-relaxed text-slate-500">{{ t('tasks.editor.deviceFormNote') }}</p>
            </template>
          </template>

          <template v-else>
          <textarea
            v-model="draft.deviceArgs"
            rows="4"
            spellcheck="false"
            :placeholder="deviceArgsPlaceholder"
            class="w-full resize-none rounded-lg border bg-[#080B14] px-3 py-2 font-code text-xs leading-5 text-slate-200 outline-none focus:ring-1 focus:ring-primary"
            :class="deviceArgsError ? 'border-red-500/40' : 'border-white/10'"
          ></textarea>
          <p class="mt-1 text-[11px] leading-relaxed text-slate-500">{{ t('tasks.editor.deviceArgsHint') }}</p>
          </template>
        </div>
      </section>

      <section class="space-y-3">
        <h3 :class="sectionTitle"><span :class="stepBadge">2</span>{{ t('tasks.editor.stepTarget') }}</h3>
        <div class="grid grid-cols-2 gap-1 rounded-lg bg-white/5 p-1 text-xs font-bold">
          <button :class="segClass(draft.targetKind === 'group')" @click="draft.targetKind = 'group'">
            <span class="material-symbols-outlined text-sm">folder</span>{{ t('tasks.editor.targetGroup') }}
          </button>
          <button :class="segClass(draft.targetKind === 'devices')" @click="draft.targetKind = 'devices'">
            <span class="material-symbols-outlined text-sm">checklist</span>{{ t('tasks.editor.targetDevices') }}
          </button>
        </div>

        <template v-if="draft.targetKind === 'group'">
          <select v-model="draft.groupId" :class="inputClass">
            <option v-if="!groupOptions.length" value="">{{ t('tasks.editor.noGroups') }}</option>
            <option v-if="groupMissing" :value="draft.groupId">{{ t('tasks.editor.groupGone') }}</option>
            <option v-for="g in groupOptions" :key="g.id" :value="g.id">{{ g.label }}</option>
          </select>
          <p class="flex items-center gap-1 text-[11px] text-slate-500">
            <span class="material-symbols-outlined text-sm text-emerald-400">check_circle</span>
            {{ t('tasks.editor.groupNote') }}
          </p>
        </template>

        <template v-else>
          <div class="overflow-hidden rounded-lg border border-white/10 bg-white/5">
            <div class="flex items-center gap-2 border-b border-white/5 px-3 py-2">
              <span class="material-symbols-outlined text-base text-slate-500">search</span>
              <input v-model="deviceQuery" class="min-w-0 flex-1 bg-transparent text-xs text-white placeholder-slate-500 outline-none" :placeholder="t('tasks.editor.deviceSearch')" />
              <button
                type="button"
                class="shrink-0 text-[11px] font-bold text-blue-400 hover:underline disabled:text-slate-600 disabled:no-underline"
                :disabled="!deviceChoices.length"
                @click="toggleAllDevices"
              >
                {{ allVisibleSelected ? t('tasks.editor.selectNone') : t('tasks.editor.selectAll') }}
              </button>
              <span class="shrink-0 font-code text-[11px] text-slate-400">{{ t('tasks.editor.selectedCount', { n: draft.serials.length }) }}</span>
            </div>
            <div class="custom-scrollbar max-h-44 overflow-y-auto">
              <label
                v-for="d in deviceChoices"
                :key="d.serial"
                class="flex cursor-pointer items-center gap-2.5 px-3 py-1.5 text-xs hover:bg-white/5"
              >
                <input
                  type="checkbox"
                  class="h-3.5 w-3.5 rounded border-white/20 bg-white/5 text-primary focus:ring-0"
                  :checked="draft.serials.includes(d.serial)"
                  @change="toggleDevice(d.serial, ($event.target as HTMLInputElement).checked)"
                />
                <span class="h-1.5 w-1.5 shrink-0 rounded-full" :class="d.state === 'online' ? 'bg-accent-success' : 'bg-slate-500'"></span>
                <span class="min-w-0 flex-1 truncate text-slate-200">{{ d.model || d.serial }}</span>
                <span class="shrink-0 font-code text-[10px] text-slate-500">#{{ d.number }}</span>
              </label>
              <p v-if="!deviceChoices.length" class="px-3 py-4 text-center text-xs text-slate-500">{{ t('tasks.editor.noMatch') }}</p>
            </div>
          </div>
        </template>
      </section>

      <section class="space-y-3">
        <h3 :class="sectionTitle"><span :class="stepBadge">3</span>{{ t('tasks.editor.stepSchedule') }}</h3>
        <div class="grid grid-cols-4 gap-1 rounded-lg bg-white/5 p-1 text-xs font-bold">
          <button v-for="k in kinds" :key="k.key" :class="segClass(draft.kind === k.key)" @click="pickKind(k.key)">
            <span class="material-symbols-outlined text-sm">{{ k.icon }}</span>{{ k.label }}
          </button>
        </div>

        <p v-if="draft.kind === 'manual'" class="text-xs text-slate-500">{{ t('tasks.editor.manualNote') }}</p>
        <template v-else>
          <label class="flex cursor-pointer items-center justify-between rounded-lg border border-white/5 bg-white/[0.03] px-3 py-2 text-xs">
            <span class="text-slate-300">{{ t('tasks.editor.enableSchedule') }}</span>
            <button
              type="button"
              class="relative h-4 w-7 shrink-0 rounded-full transition-colors"
              :class="draft.enabled ? 'bg-primary' : 'bg-white/15'"
              @click.prevent="draft.enabled = !draft.enabled"
            >
              <span class="absolute top-0.5 h-3 w-3 rounded-full transition-all" :class="draft.enabled ? 'left-3.5 bg-white' : 'left-0.5 bg-slate-300'"></span>
            </button>
          </label>
          <label v-if="draft.kind === 'once'" class="block">
            <span class="mb-1 block text-xs text-slate-400">{{ t('tasks.editor.at') }}</span>
            <input v-model="draft.at" type="datetime-local" :class="inputClass" />
          </label>
          <label v-else-if="draft.kind === 'interval'" class="block">
            <span class="mb-1 block text-xs text-slate-400">{{ t('tasks.editor.every') }}</span>
            <div class="flex items-center gap-2">
              <input v-model.number="draft.every" type="number" min="1" :class="inputClass" />
              <button
                v-for="m in [30, 60, 120]"
                :key="m"
                type="button"
                class="shrink-0 rounded-md border border-white/10 px-2 py-1.5 text-[11px] font-bold text-slate-400 hover:bg-white/10 hover:text-white"
                @click="draft.every = m"
              >
                {{ m }}
              </button>
            </div>
          </label>
          <label v-else class="block">
            <span class="mb-1 block text-xs text-slate-400">{{ t('tasks.editor.dailyTime') }}</span>
            <input v-model="draft.time" type="time" :class="inputClass" />
          </label>
        </template>

        <div class="rounded-lg border border-white/5 bg-white/[0.03] p-3">
          <p v-if="!preview.length" class="flex items-center gap-1.5 text-[11px] text-slate-500">
            <span class="material-symbols-outlined text-sm">event_busy</span>
            {{ draft.kind === 'manual' ? t('tasks.editor.previewManual') : draft.enabled ? t('tasks.editor.previewInvalid') : t('tasks.editor.previewDisabled') }}
          </p>
          <template v-else>
            <p class="mb-2 flex items-center gap-1.5 text-[11px] font-bold text-slate-400">
              <span class="material-symbols-outlined text-sm text-blue-400">event_upcoming</span>{{ t('tasks.editor.upcoming') }}
            </p>
            <div class="space-y-1">
              <div v-for="(d, i) in preview" :key="d.getTime()" class="flex items-center gap-2 font-code text-xs" :class="i ? 'text-slate-500' : 'text-slate-200'">
                <span class="h-1.5 w-1.5 rounded-full" :class="i ? 'bg-slate-600' : 'bg-blue-400'"></span>{{ whenText(d) }}
              </div>
            </div>
            <p v-if="previewNote" class="mt-2 text-[11px] text-slate-500">{{ previewNote }}</p>
          </template>
        </div>
      </section>

      <section class="space-y-3">
        <h3 :class="sectionTitle"><span :class="stepBadge">4</span>{{ t('tasks.editor.stepPolicy') }}</h3>
        <div class="grid grid-cols-2 gap-3">
          <label class="block">
            <span class="mb-1 block text-xs text-slate-400">{{ t('tasks.editor.timeout') }}</span>
            <select v-model.number="draft.timeout" :class="inputClass">
              <option :value="0">{{ t('tasks.editor.timeoutNone') }}</option>
              <option :value="300">{{ t('tasks.editor.timeoutMinutes', { n: 5 }) }}</option>
              <option :value="900">{{ t('tasks.editor.timeoutMinutes', { n: 15 }) }}</option>
              <option :value="1800">{{ t('tasks.editor.timeoutMinutes', { n: 30 }) }}</option>
              <option :value="3600">{{ t('tasks.editor.timeoutHours', { n: 1 }, 1) }}</option>
              <option :value="10800">{{ t('tasks.editor.timeoutHours', { n: 3 }, 3) }}</option>
            </select>
          </label>
          <label class="block">
            <span class="mb-1 block text-xs text-slate-400">{{ t('tasks.editor.retries') }}</span>
            <select v-model.number="draft.retries" :class="inputClass">
              <option :value="0">{{ t('tasks.editor.noRetry') }}</option>
              <option v-for="n in [1, 2, 3]" :key="n" :value="n">{{ t('tasks.editor.retryTimes', { n }, n) }}</option>
            </select>
          </label>
        </div>
        <label class="block">
          <span class="mb-1 block text-xs text-slate-400">{{ t('tasks.editor.nextTask') }}</span>
          <select v-model="draft.nextTaskId" :class="inputClass">
            <option value="">{{ t('tasks.editor.nextTaskNone') }}</option>
            <option v-for="opt in nextTaskOptions" :key="opt.id" :value="opt.id">{{ opt.name }}</option>
          </select>
          <p class="mt-1 text-[11px] leading-relaxed text-slate-500">{{ t('tasks.editor.nextTaskHint') }}</p>
        </label>
        <ul class="list-disc space-y-1 rounded-lg border border-white/5 bg-white/[0.03] py-3 pr-3 pl-7 text-[11px] leading-relaxed text-slate-500">
          <li>{{ t('tasks.editor.policy1') }}</li>
          <li>{{ t('tasks.editor.policy2') }}</li>
          <li>{{ t('tasks.editor.policy3') }}</li>
        </ul>
      </section>
    </div>

    <p v-if="error" class="flex shrink-0 items-start gap-2 border-t border-red-500/20 bg-red-500/10 px-5 py-2.5 text-xs text-red-300">
      <span class="material-symbols-outlined text-base">error</span>{{ error }}
    </p>
    <div class="flex shrink-0 items-center justify-between gap-2 border-t border-white/5 bg-[#0c101c] p-4">
      <button
        v-if="taskId"
        class="flex items-center gap-1 rounded-lg px-3 py-2 text-xs font-bold text-red-400 transition-colors hover:bg-red-500/10"
        @click="remove"
      >
        <span class="material-symbols-outlined text-base">delete</span>{{ t('common.delete') }}
      </button>
      <span v-else></span>
      <div class="flex items-center gap-2">
        <button class="rounded-lg border border-white/10 px-4 py-2 text-xs font-bold text-slate-300 transition-colors hover:bg-white/5" @click="emit('close')">
          {{ t('common.cancel') }}
        </button>
        <button
          class="rounded-lg border border-primary/40 bg-primary/10 px-4 py-2 text-xs font-bold text-blue-300 transition-colors hover:bg-primary/20 disabled:opacity-50"
          :disabled="saving"
          @click="save(false)"
        >
          {{ t('common.save') }}
        </button>
        <button
          class="flex items-center gap-1 rounded-lg bg-primary px-4 py-2 text-xs font-bold text-white shadow-lg shadow-primary/20 transition-colors hover:bg-blue-700 disabled:opacity-50"
          :disabled="saving"
          @click="save(true)"
        >
          <span class="material-symbols-outlined text-base">play_arrow</span>{{ t('tasks.editor.saveAndRun') }}
        </button>
      </div>
    </div>
  </aside>
</template>
