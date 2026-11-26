<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  DEFAULT_SETTINGS,
  EDITOR_FONT_SIZE_RANGE,
  UI_ZOOM_OPTIONS,
  useSettingsStore,
  type AppSettings,
  type Encoder,
  type ThemeMode
} from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import { EDITOR_FONTS } from '@/services/appearance'

type TabId = 'general' | 'stream' | 'adb' | 'automation' | 'network' | 'storage'

const ui = useUiStore()
const store = useSettingsStore()

const tab = ref<TabId>('stream')
const draft = ref<AppSettings>({ ...store.settings })

const tabs: { id: TabId; icon: string; label: string }[] = [
  { id: 'general', icon: 'settings', label: '通用设置' },
  { id: 'stream', icon: 'cast', label: '投屏与编码' },
  { id: 'adb', icon: 'cable', label: 'ADB 与底层连接' },
  { id: 'automation', icon: 'security', label: '自动化与防封策略' },
  { id: 'network', icon: 'hub', label: '网络与代理池' },
  { id: 'storage', icon: 'database', label: '存储与备份' }
]

const themes: { id: ThemeMode; name: string; icon: string; desc: string }[] = [
  { id: 'dark', name: '深色', icon: 'dark_mode', desc: '默认外观，长时间盯屏操控更舒适。' },
  { id: 'light', name: '浅色', icon: 'light_mode', desc: '白底深字，适合明亮的办公环境。' },
  { id: 'system', name: '跟随系统', icon: 'contrast', desc: '随系统的外观设置自动切换。' }
]

const uiFonts: { id: AppSettings['uiFont']; label: string }[] = [
  { id: 'default', label: '默认（Manrope + 中文黑体）' },
  { id: 'system', label: '系统字体' }
]

const editorFonts: { id: AppSettings['editorFont']; label: string }[] = [
  { id: 'mono', label: 'JetBrains Mono（等宽）' },
  { id: 'system', label: '系统等宽字体' }
]

const encoders: { id: Encoder; name: string; badge: string; badgeClass: string; desc: string; supported: boolean }[] = [
  {
    id: 'h264',
    name: 'H.264 (AVC)',
    badge: '推荐',
    badgeClass: 'border-emerald-500/30 bg-emerald-500/20 text-emerald-400',
    desc: '极低延迟与最高的真机兼容性,适合大规模批量同屏操控。',
    supported: true
  },
  {
    id: 'h265',
    name: 'H.265 (HEVC)',
    badge: '省流30%',
    badgeClass: 'border-blue-500/20 bg-blue-500/10 text-blue-400',
    desc: '带宽占用降低,需要手机与客户端显卡同时支持硬解。',
    supported: false
  },
  {
    id: 'av1',
    name: 'AV1 (实验)',
    badge: 'Beta',
    badgeClass: 'bg-white/10 text-slate-400',
    desc: '下一代免版税开源编码,仅限 Android 14+ 及较新 GPU 环境。',
    supported: false
  }
]

// each time the dialog opens, edit a fresh copy of the saved settings
watch(
  () => ui.settingsOpen,
  (open) => {
    if (open) draft.value = { ...store.settings }
  }
)

function close(): void {
  ui.settingsOpen = false
}

function save(): void {
  store.save(draft.value)
  close()
  ui.notify('设置已保存', 'success')
}

function reset(): void {
  draft.value = { ...DEFAULT_SETTINGS }
}

function exportJson(): void {
  const blob = new Blob([JSON.stringify(draft.value, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = 'scrctl-config.json'
  a.click()
  URL.revokeObjectURL(url)
}

function onKeydown(e: KeyboardEvent): void {
  if (e.key === 'Escape' && ui.settingsOpen && !ui.prompt) close()
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <div
    v-if="ui.settingsOpen"
    class="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
    @click.self="close"
  >
    <div
      class="relative flex h-[640px] max-h-[92vh] w-[95vw] max-w-3xl flex-col overflow-hidden rounded-xl border border-white/10 bg-[#0f1422] shadow-2xl [&_.material-symbols-outlined]:shrink-0 [&_.material-symbols-outlined]:whitespace-nowrap [&_button]:whitespace-nowrap"
    >
      <!-- header -->
      <div class="flex shrink-0 items-center justify-between border-b border-white/10 bg-[#131929] px-6 py-4">
        <div class="flex items-center gap-3">
          <div class="flex h-8 w-8 items-center justify-center rounded-lg border border-primary/30 bg-primary/20 text-primary">
            <span class="material-symbols-outlined text-lg">tune</span>
          </div>
          <div>
            <div class="flex items-center gap-2">
              <h3 class="text-sm font-bold tracking-wide text-white">系统与群控配置</h3>
              <span class="font-mono text-[11px] text-slate-400">/ Preferences</span>
            </div>
            <p class="mt-0.5 text-[11px] text-slate-400">全局视频编码、ADB 连接通道与批量任务运行策略配置</p>
          </div>
        </div>
        <div class="flex items-center gap-2">
          <button
            class="flex items-center gap-1 rounded border border-white/10 px-2.5 py-1 text-xs text-slate-400 transition-colors hover:bg-white/5 hover:text-white"
            @click="reset"
          >
            <span class="material-symbols-outlined text-sm">restart_alt</span>恢复默认
          </button>
          <button
            class="flex h-7 w-7 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-white/10 hover:text-white"
            title="关闭"
            @click="close"
          >
            <span class="material-symbols-outlined text-lg">close</span>
          </button>
        </div>
      </div>

      <div class="flex min-h-0 flex-1 overflow-hidden">
        <!-- tabs -->
        <div class="flex w-48 shrink-0 flex-col gap-1 border-r border-white/5 bg-[#0c101c] p-3">
          <button
            v-for="t in tabs"
            :key="t.id"
            class="flex items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs transition-colors"
            :class="
              tab === t.id
                ? 'bg-primary font-bold text-white shadow-sm shadow-primary/30'
                : 'font-medium text-slate-400 hover:bg-white/5 hover:text-white'
            "
            @click="tab = t.id"
          >
            <span class="material-symbols-outlined text-base">{{ t.icon }}</span>{{ t.label }}
          </button>
        </div>

        <!-- content -->
        <div class="custom-scrollbar flex-1 space-y-6 overflow-y-auto p-6">
          <template v-if="tab === 'general'">
            <div class="flex items-center justify-between border-b border-white/5 pb-3">
              <div class="space-y-0.5">
                <h4 class="text-xs font-bold tracking-wider text-white uppercase">外观与字体</h4>
                <p class="text-xs text-slate-400">颜色主题、界面缩放与字体，保存后作用于所有窗口</p>
              </div>
            </div>

            <div class="space-y-2">
              <label class="flex items-center gap-1.5 text-xs font-bold text-slate-300">
                <span class="material-symbols-outlined text-sm text-primary">palette</span>颜色主题
              </label>
              <div class="grid grid-cols-3 gap-3">
                <button
                  v-for="t in themes"
                  :key="t.id"
                  type="button"
                  class="flex cursor-pointer flex-col gap-2 rounded-lg border p-3 text-left whitespace-normal! transition-all hover:border-white/20"
                  :class="draft.theme === t.id ? 'border-2 border-primary bg-primary/10' : 'border-white/10 bg-white/5'"
                  @click="draft.theme = t.id"
                >
                  <div class="flex items-center gap-2">
                    <span
                      class="material-symbols-outlined text-base"
                      :class="draft.theme === t.id ? 'text-primary' : 'text-slate-400'"
                      >{{ t.icon }}</span
                    >
                    <span class="text-xs font-bold" :class="draft.theme === t.id ? 'text-white' : 'text-slate-200'">
                      {{ t.name }}
                    </span>
                  </div>
                  <p class="text-[11px] leading-relaxed text-slate-400">{{ t.desc }}</p>
                </button>
              </div>
            </div>

            <div class="grid grid-cols-2 gap-3">
              <div class="space-y-1.5 rounded-lg border border-white/10 bg-white/5 p-3">
                <label class="text-xs font-bold text-slate-300">界面缩放</label>
                <select
                  v-model.number="draft.uiZoom"
                  class="w-full rounded border border-white/10 bg-[#131929] px-2.5 py-1.5 text-xs text-white outline-none focus:border-primary"
                >
                  <option v-for="z in UI_ZOOM_OPTIONS" :key="z" :value="z">{{ Math.round(z * 100) }}%</option>
                </select>
              </div>
              <div class="space-y-1.5 rounded-lg border border-white/10 bg-white/5 p-3">
                <label class="text-xs font-bold text-slate-300">界面字体</label>
                <select
                  v-model="draft.uiFont"
                  class="w-full rounded border border-white/10 bg-[#131929] px-2.5 py-1.5 text-xs text-white outline-none focus:border-primary"
                >
                  <option v-for="f in uiFonts" :key="f.id" :value="f.id">{{ f.label }}</option>
                </select>
              </div>
            </div>

            <div class="space-y-3">
              <label class="flex items-center gap-1.5 text-xs font-bold text-slate-300">
                <span class="material-symbols-outlined text-sm text-primary">code</span>脚本编辑器字体
              </label>
              <div class="grid grid-cols-2 gap-3">
                <div class="space-y-1.5 rounded-lg border border-white/10 bg-white/5 p-3">
                  <span class="text-[11px] text-slate-400">字体族</span>
                  <select
                    v-model="draft.editorFont"
                    class="w-full rounded border border-white/10 bg-[#131929] px-2.5 py-1.5 text-xs text-white outline-none focus:border-primary"
                  >
                    <option v-for="f in editorFonts" :key="f.id" :value="f.id">{{ f.label }}</option>
                  </select>
                </div>
                <div class="space-y-1.5 rounded-lg border border-white/10 bg-white/5 p-3">
                  <div class="flex items-center justify-between">
                    <span class="text-[11px] text-slate-400">字号</span>
                    <span class="rounded border border-primary/20 bg-primary/10 px-2 py-0.5 font-mono text-xs font-bold text-primary">
                      {{ draft.editorFontSize }} px
                    </span>
                  </div>
                  <input
                    v-model.number="draft.editorFontSize"
                    type="range"
                    :min="EDITOR_FONT_SIZE_RANGE.min"
                    :max="EDITOR_FONT_SIZE_RANGE.max"
                    step="1"
                    class="h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-slate-800 accent-primary"
                  />
                </div>
              </div>
              <div
                class="rounded-lg border border-white/10 bg-[#080B14] px-4 py-3 leading-relaxed text-slate-200"
                :style="{ fontFamily: EDITOR_FONTS[draft.editorFont], fontSize: draft.editorFontSize + 'px' }"
              >
                <div><span class="text-blue-400">function</span> <span class="text-slate-100">tap</span>(x, y) {</div>
                <div>&nbsp;&nbsp;<span class="text-emerald-400">'hello'</span>; <span class="text-amber-300">420</span>; <span class="text-slate-500">// 预览</span></div>
                <div>}</div>
              </div>
            </div>

            <div class="space-y-1 text-[11px] text-slate-500">
              <p>界面字体只影响界面文字，缩放会整体放大或缩小窗口内容。</p>
            </div>
          </template>

          <template v-if="tab === 'stream'">
            <div class="flex items-center justify-between border-b border-white/5 pb-3">
              <div class="space-y-0.5">
                <h4 class="flex items-center gap-2 text-xs font-bold tracking-wider text-white uppercase">
                  投屏渲染与视频编码策略
                  <span class="rounded border border-primary/30 bg-primary/20 px-2 py-0.5 text-[10px] font-normal text-blue-300">
                    实时低延迟模式
                  </span>
                </h4>
                <p class="text-xs text-slate-400">控制设备阵列画面推送的视频流压缩格式与显示流畅度指标</p>
              </div>
              <label class="flex cursor-pointer items-center gap-2">
                <span class="text-xs text-slate-300">后台自动降帧</span>
                <input
                  v-model="draft.autoThrottle"
                  type="checkbox"
                  class="h-4 w-4 rounded border-white/20 bg-white/10 accent-primary"
                />
              </label>
            </div>

            <div class="space-y-2">
              <label class="flex items-center gap-1.5 text-xs font-bold text-slate-300">
                <span class="material-symbols-outlined text-sm text-primary">videocam</span>视频传输编码器 (Encoder)
              </label>
              <div class="grid grid-cols-3 gap-3">
                <button
                  v-for="e in encoders"
                  :key="e.id"
                  type="button"
                  :disabled="!e.supported"
                  class="flex flex-col justify-between rounded-lg border p-3 text-left transition-all"
                  :class="[
                    draft.encoder === e.id ? 'border-2 border-primary bg-primary/10' : 'border-white/10 bg-white/5',
                    e.supported ? 'cursor-pointer hover:border-white/20' : 'cursor-not-allowed opacity-50'
                  ]"
                  :title="e.supported ? '' : '当前版本暂不支持'"
                  @click="e.supported && (draft.encoder = e.id)"
                >
                  <div class="flex w-full items-center justify-between">
                    <span class="text-xs font-bold" :class="draft.encoder === e.id ? 'text-white' : 'text-slate-200'">
                      {{ e.name }}
                    </span>
                    <span class="rounded border px-1.5 text-[10px]" :class="e.badgeClass">{{ e.badge }}</span>
                  </div>
                  <p class="mt-1.5 text-[11px] leading-relaxed text-slate-400">{{ e.desc }}</p>
                </button>
              </div>
            </div>

            <div class="space-y-4 pt-1">
              <div class="space-y-2">
                <div class="flex items-center justify-between">
                  <label class="text-xs font-bold text-slate-300">最大投屏刷新率 (Frame Rate)</label>
                  <span class="rounded border border-primary/20 bg-primary/10 px-2 py-0.5 font-mono text-xs font-bold text-primary">
                    {{ draft.maxFps }} FPS
                  </span>
                </div>
                <input
                  v-model.number="draft.maxFps"
                  type="range"
                  min="15"
                  max="60"
                  step="5"
                  class="h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-slate-800 accent-primary"
                />
                <div class="flex justify-between font-mono text-[10px] text-slate-500">
                  <span>15 FPS (省CPU)</span><span>30 FPS</span><span>45 FPS (平衡)</span><span>60 FPS (流畅)</span>
                </div>
              </div>

              <div class="space-y-2">
                <div class="flex items-center justify-between">
                  <label class="text-xs font-bold text-slate-300">单个设备视频推流码率限制 (Bitrate Limit)</label>
                  <span class="rounded border border-emerald-500/20 bg-emerald-500/10 px-2 py-0.5 font-mono text-xs font-bold text-emerald-400">
                    {{ draft.bitrateMbps }} Mbps
                  </span>
                </div>
                <input
                  v-model.number="draft.bitrateMbps"
                  type="range"
                  min="1"
                  max="16"
                  step="1"
                  class="h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-slate-800 accent-primary"
                />
                <div class="flex justify-between font-mono text-[10px] text-slate-500">
                  <span>1 Mbps (极速百台)</span><span>4 Mbps (推荐默认)</span><span>8 Mbps</span><span>16 Mbps (超清画质)</span>
                </div>
              </div>
            </div>
          </template>

          <div
            v-else
            class="flex h-full min-h-60 flex-col items-center justify-center gap-2 text-slate-600"
          >
            <span class="material-symbols-outlined text-4xl">construction</span>
            <span class="text-xs">「{{ tabs.find((t) => t.id === tab)?.label }}」暂未实现</span>
          </div>
        </div>
      </div>

      <!-- footer -->
      <div class="flex shrink-0 items-center justify-between border-t border-white/10 bg-[#131929] px-6 py-3">
        <button
          class="flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1.5 text-xs text-slate-300 transition-colors hover:bg-white/5 hover:text-white"
          @click="exportJson"
        >
          <span class="material-symbols-outlined text-sm">file_download</span>导出配置 JSON
        </button>
        <div class="flex items-center gap-3">
          <button
            class="rounded-lg px-4 py-1.5 text-xs font-medium text-slate-400 transition-colors hover:bg-white/5 hover:text-white"
            @click="close"
          >
            取消
          </button>
          <button
            class="flex shrink-0 items-center gap-1.5 rounded-lg bg-primary px-5 py-1.5 text-xs font-bold text-white shadow-lg shadow-primary/30 transition-all hover:bg-blue-700"
            @click="save"
          >
            <span class="material-symbols-outlined text-sm">check_circle</span>保存
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
