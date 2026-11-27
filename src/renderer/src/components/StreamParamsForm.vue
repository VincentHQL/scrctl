<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { canDecode, VIDEO_CODEC_LABEL, VIDEO_CODECS, type VideoCodec } from '@shared/encoders'
import {
  BITRATE_RANGE_MBPS,
  FPS_RANGE,
  MAX_SIZE_OPTIONS,
  ORIENTATION_OPTIONS,
  type StreamSettings
} from '@shared/stream'

/**
 * The stream parameters: codec type, picture size, frame rate, bit rate and device behaviour.
 * Shared by the default parameters (settings page) and the parameters of a single device.
 */
const props = defineProps<{
  /** codec types the device can encode; leave out when no device is involved */
  supportedCodecs?: readonly VideoCodec[]
}>()

const model = defineModel<StreamSettings>({ required: true })

const { t } = useI18n()

function bind<K extends keyof StreamSettings>(key: K) {
  return computed<StreamSettings[K]>({
    get: () => model.value[key],
    set: (value) => {
      model.value = { ...model.value, [key]: value }
    }
  })
}

const maxSize = bind('maxSize')
const lockOrientation = bind('lockOrientation')
const maxFps = bind('maxFps')
const bitrateMbps = bind('bitrateMbps')
const stayAwake = bind('stayAwake')
const screenOff = bind('screenOff')

const codecs = computed(() =>
  VIDEO_CODECS.map((codec) => {
    const client = canDecode(codec)
    const device = !props.supportedCodecs || props.supportedCodecs.includes(codec)
    return {
      codec,
      label: VIDEO_CODEC_LABEL[codec],
      enabled: client && device,
      // the client limit is the more basic one, so it is the one reported when both apply
      reason: !client ? t('settings.codecClientUnsupported') : !device ? t('settings.codecDeviceUnsupported') : ''
    }
  })
)

function pickCodec(codec: VideoCodec): void {
  model.value = { ...model.value, videoCodec: codec }
}

const maxSizeLabel = (size: number): string => (size === 0 ? t('settings.maxSizeOriginal') : `${size} px`)
const orientationLabel = (deg: number): string =>
  deg < 0 ? t('settings.orientationFollow') : t('settings.orientationLock', { deg })
</script>

<template>
  <div class="space-y-6">
    <!-- codec type -->
    <div class="space-y-2">
      <label class="flex items-center gap-1.5 text-xs font-bold text-slate-300">
        <span class="material-symbols-outlined text-sm text-primary">videocam</span>{{ t('settings.codec') }}
      </label>
      <div class="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <button
          v-for="c in codecs"
          :key="c.codec"
          type="button"
          class="flex items-center justify-between gap-2 rounded-lg border p-2.5 text-left whitespace-normal! transition-all"
          :class="[
            model.videoCodec === c.codec ? 'border-2 border-primary bg-primary/10' : 'border-white/10 bg-white/5',
            c.enabled ? 'cursor-pointer hover:border-white/20' : 'cursor-not-allowed opacity-50'
          ]"
          :disabled="!c.enabled"
          @click="pickCodec(c.codec)"
        >
          <span class="min-w-0">
            <span class="block text-xs font-bold" :class="model.videoCodec === c.codec ? 'text-white' : 'text-slate-200'">
              {{ c.label }}
            </span>
            <span v-if="c.reason" class="block text-[10px] text-slate-500">{{ c.reason }}</span>
          </span>
          <span
            v-if="c.codec === 'h264'"
            class="shrink-0 rounded border border-emerald-500/30 bg-emerald-500/20 px-1.5 text-[10px] text-emerald-400"
            >{{ t('settings.recommended') }}</span
          >
        </button>
      </div>
      <p class="text-[11px] text-slate-500">{{ t('settings.codecDesc') }}</p>
    </div>

    <!-- picture -->
    <div class="space-y-3">
      <label class="flex items-center gap-1.5 text-xs font-bold text-slate-300">
        <span class="material-symbols-outlined text-sm text-primary">aspect_ratio</span>{{ t('settings.picture') }}
      </label>
      <div class="grid grid-cols-2 gap-3">
        <div class="space-y-1.5 rounded-lg border border-white/10 bg-white/5 p-3">
          <label class="text-xs font-bold text-slate-300">{{ t('settings.maxSize') }}</label>
          <select
            v-model.number="maxSize"
            class="w-full rounded border border-white/10 bg-[#131929] px-2.5 py-1.5 text-xs text-white outline-none focus:border-primary"
          >
            <option v-for="size in MAX_SIZE_OPTIONS" :key="size" :value="size">{{ maxSizeLabel(size) }}</option>
          </select>
          <p class="text-[11px] text-slate-500">{{ t('settings.maxSizeDesc') }}</p>
        </div>
        <div class="space-y-1.5 rounded-lg border border-white/10 bg-white/5 p-3">
          <label class="text-xs font-bold text-slate-300">{{ t('settings.orientation') }}</label>
          <select
            v-model.number="lockOrientation"
            class="w-full rounded border border-white/10 bg-[#131929] px-2.5 py-1.5 text-xs text-white outline-none focus:border-primary"
          >
            <option v-for="deg in ORIENTATION_OPTIONS" :key="deg" :value="deg">{{ orientationLabel(deg) }}</option>
          </select>
          <p class="text-[11px] text-slate-500">{{ t('settings.orientationDesc') }}</p>
        </div>
      </div>
    </div>

    <div class="space-y-4">
      <div class="space-y-2">
        <div class="flex items-center justify-between">
          <label class="text-xs font-bold text-slate-300">{{ t('settings.frameRate') }}</label>
          <span class="rounded border border-primary/20 bg-primary/10 px-2 py-0.5 font-mono text-xs font-bold text-primary">
            {{ model.maxFps }} FPS
          </span>
        </div>
        <input
          v-model.number="maxFps"
          type="range"
          :min="FPS_RANGE.min"
          :max="FPS_RANGE.max"
          step="5"
          class="h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-slate-800 accent-primary"
        />
        <div class="flex justify-between font-mono text-[10px] text-slate-500">
          <span>{{ t('settings.fps15') }}</span><span>30 FPS</span><span>{{ t('settings.fps45') }}</span><span>{{ t('settings.fps60') }}</span>
        </div>
      </div>

      <div class="space-y-2">
        <div class="flex items-center justify-between">
          <label class="text-xs font-bold text-slate-300">{{ t('settings.bitrate') }}</label>
          <span class="rounded border border-emerald-500/20 bg-emerald-500/10 px-2 py-0.5 font-mono text-xs font-bold text-emerald-400">
            {{ model.bitrateMbps }} Mbps
          </span>
        </div>
        <input
          v-model.number="bitrateMbps"
          type="range"
          :min="BITRATE_RANGE_MBPS.min"
          :max="BITRATE_RANGE_MBPS.max"
          step="1"
          class="h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-slate-800 accent-primary"
        />
        <div class="flex justify-between font-mono text-[10px] text-slate-500">
          <span>{{ t('settings.bitrate1') }}</span><span>{{ t('settings.bitrate8') }}</span><span>12 Mbps</span><span>{{ t('settings.bitrate20') }}</span>
        </div>
      </div>
    </div>

    <!-- device behaviour -->
    <div class="space-y-3">
      <label class="flex items-center gap-1.5 text-xs font-bold text-slate-300">
        <span class="material-symbols-outlined text-sm text-primary">tune</span>{{ t('settings.deviceOptions') }}
      </label>
      <div class="grid grid-cols-2 gap-3">
        <label class="flex cursor-pointer items-start gap-2.5 rounded-lg border border-white/10 bg-white/5 p-3">
          <input v-model="stayAwake" type="checkbox" class="mt-0.5 h-4 w-4 rounded border-white/20 bg-white/10 accent-primary" />
          <span class="space-y-0.5 whitespace-normal!">
            <span class="block text-xs font-bold text-slate-200">{{ t('settings.stayAwake') }}</span>
            <span class="block text-[11px] text-slate-500">{{ t('settings.stayAwakeDesc') }}</span>
          </span>
        </label>
        <label class="flex cursor-pointer items-start gap-2.5 rounded-lg border border-white/10 bg-white/5 p-3">
          <input v-model="screenOff" type="checkbox" class="mt-0.5 h-4 w-4 rounded border-white/20 bg-white/10 accent-primary" />
          <span class="space-y-0.5 whitespace-normal!">
            <span class="block text-xs font-bold text-slate-200">{{ t('settings.screenOff') }}</span>
            <span class="block text-[11px] text-slate-500">{{ t('settings.screenOffDesc') }}</span>
          </span>
        </label>
      </div>
    </div>

    <div class="space-y-1 text-[11px] text-slate-500">
      <p>{{ t('settings.streamNote1') }}</p>
      <p>{{ t('settings.streamNote2') }}</p>
    </div>
  </div>
</template>
