<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import apiEn from '@/components/studio/docs/jsrunner-api-en.md?raw'
import apiZh from '@/components/studio/docs/jsrunner-api-zh-CN.md?raw'
import { apiSections } from '@/components/studio/ai/apiDoc'
import { renderDocsMarkdown, sectionId } from '@/components/studio/ai/docsMarkdown'

type DocsLang = 'en' | 'zh-CN'

const { t, locale } = useI18n()
const query = ref('')
const scroller = ref<HTMLElement | null>(null)
/** Panel language; defaults to the app locale, can be toggled independently. */
const docsLang = ref<DocsLang>(locale.value === 'zh-CN' ? 'zh-CN' : 'en')
const selected = ref('')

/** Shorter labels for the narrow sidebar; full name stays on hover. */
const SHORT: Record<string, string> = {
  'promise and flow': 'promise / flow',
  'automator and selector': 'automator',
  'images and screen capture': 'images',
  'storages, sysprops, memory': 'storages',
  'engines and threads': 'engines',
  'util, base64, crypto, nanoid, fmt, mime, cvt, s13n, text helpers': 'util / helpers',
  'events and keys': 'events',
  'writing guidelines': 'guidelines'
}

const markdown = computed(() => (docsLang.value === 'zh-CN' ? apiZh : apiEn))

const sections = computed(() => {
  const q = query.value.trim().toLowerCase()
  const all = apiSections(markdown.value)
  if (!q) return all
  return all.filter((section) => section.name.toLowerCase().includes(q) || section.body.toLowerCase().includes(q))
})

const active = computed(() => sections.value.find((section) => section.name === selected.value) ?? sections.value[0] ?? null)

const html = computed(() => {
  if (!active.value) return ''
  return renderDocsMarkdown(active.value.body)
})

watch(
  sections,
  (list) => {
    if (!list.length) {
      selected.value = ''
      return
    }
    if (!list.some((section) => section.name === selected.value)) selected.value = list[0].name
  },
  { immediate: true }
)

watch(locale, (value) => {
  docsLang.value = value === 'zh-CN' ? 'zh-CN' : 'en'
})

async function open(name: string): Promise<void> {
  selected.value = name
  await nextTick()
  scroller.value?.scrollTo({ top: 0 })
}

function setLang(lang: DocsLang): void {
  if (docsLang.value === lang) return
  docsLang.value = lang
  scroller.value?.scrollTo({ top: 0 })
}

function label(name: string): string {
  return SHORT[name] ?? name
}
</script>

<template>
  <aside class="flex min-w-0 flex-1 flex-col border-r border-white/5 bg-[#080B14]">
    <div class="flex h-9 shrink-0 items-center justify-between gap-2 px-3">
      <span class="text-[11px] font-bold tracking-wider text-slate-500 uppercase">{{ t('studio.docs.title') }}</span>
      <div class="flex items-center gap-1">
        <div class="flex overflow-hidden rounded-md border border-white/10 text-[10px] font-bold">
          <button
            type="button"
            class="px-1.5 py-0.5 transition-colors"
            :class="docsLang === 'zh-CN' ? 'bg-primary/20 text-blue-300' : 'text-slate-500 hover:bg-white/5 hover:text-slate-300'"
            :title="t('studio.docs.langZh')"
            @click="setLang('zh-CN')"
          >
            中
          </button>
          <button
            type="button"
            class="px-1.5 py-0.5 transition-colors"
            :class="docsLang === 'en' ? 'bg-primary/20 text-blue-300' : 'text-slate-500 hover:bg-white/5 hover:text-slate-300'"
            :title="t('studio.docs.langEn')"
            @click="setLang('en')"
          >
            EN
          </button>
        </div>
        <span class="material-symbols-outlined text-[14px] text-slate-600" :title="t('studio.docs.notice')">info</span>
      </div>
    </div>

    <div class="px-3 pb-2">
      <input
        v-model="query"
        class="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-white placeholder-slate-500 outline-none focus:ring-1 focus:ring-primary"
        :placeholder="t('studio.docs.search')"
        type="search"
      />
    </div>

    <div class="custom-scrollbar max-h-[38%] shrink-0 space-y-0.5 overflow-y-auto border-b border-white/5 px-2 pb-2">
      <button
        v-for="section in sections"
        :key="section.name"
        type="button"
        class="flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left transition-colors"
        :class="
          active?.name === section.name
            ? 'bg-primary/15 text-blue-300'
            : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'
        "
        :title="section.name"
        @click="open(section.name)"
      >
        <span class="material-symbols-outlined shrink-0 text-[14px] opacity-70">
          {{ active?.name === section.name ? 'article' : 'description' }}
        </span>
        <span class="min-w-0 truncate font-code text-[11px]">{{ label(section.name) }}</span>
      </button>
      <p v-if="!sections.length" class="px-2 py-2 text-xs text-slate-600">{{ t('studio.docs.noMatch') }}</p>
    </div>

    <div ref="scroller" class="custom-scrollbar min-h-0 flex-1 overflow-y-auto px-3 py-3">
      <template v-if="active">
        <div class="mb-2.5 flex items-baseline gap-2 border-b border-white/10 pb-2">
          <h2 class="min-w-0 font-code text-[12px] font-semibold text-slate-100" :id="sectionId(active.name)">
            {{ active.name }}
          </h2>
        </div>
        <article v-if="html" class="docs-md select-text" v-html="html" />
      </template>
      <p v-else class="text-xs text-slate-600">{{ t('studio.docs.noMatch') }}</p>
    </div>
  </aside>
</template>

<style scoped>
/* Colours come from the theme tokens so light mode (inverted slate / white) stays readable. */
.docs-md {
  color: var(--color-slate-400);
  font-size: 12px;
  line-height: 1.65;
  word-break: break-word;
}
.docs-md :deep(h1),
.docs-md :deep(h2),
.docs-md :deep(h3) {
  margin: 0.9rem 0 0.4rem;
  font-size: 12px;
  font-weight: 600;
  color: var(--color-slate-100);
}
.docs-md :deep(h1:first-child),
.docs-md :deep(h2:first-child),
.docs-md :deep(h3:first-child) {
  margin-top: 0;
}
.docs-md :deep(p) {
  margin: 0.45rem 0;
}
.docs-md :deep(ul),
.docs-md :deep(ol) {
  margin: 0.4rem 0;
  padding-left: 1rem;
}
.docs-md :deep(li) {
  margin: 0.35rem 0;
  padding-left: 0.15rem;
}
.docs-md :deep(li::marker) {
  color: var(--color-slate-500);
}
.docs-md :deep(li > ul),
.docs-md :deep(li > ol) {
  margin: 0.2rem 0;
}
.docs-md :deep(strong) {
  color: var(--color-slate-100);
  font-weight: 600;
}
.docs-md :deep(em) {
  color: var(--color-slate-300);
}
.docs-md :deep(code) {
  border-radius: 0.25rem;
  background: color-mix(in srgb, var(--color-white) 8%, transparent);
  padding: 0.1rem 0.3rem;
  font-family: var(--font-code);
  font-size: 11px;
  color: var(--color-blue-300);
}
.docs-md :deep(pre) {
  margin: 0.65rem 0;
  overflow-x: auto;
  border: 1px solid color-mix(in srgb, var(--color-white) 12%, transparent);
  border-radius: 0.5rem;
  background: var(--color-slate-900);
  padding: 0.65rem 0.75rem;
}
.docs-md :deep(pre code) {
  display: block;
  background: transparent;
  padding: 0;
  color: var(--color-slate-200);
  font-size: 11px;
  line-height: 1.55;
  white-space: pre;
}
.docs-md :deep(.docs-md-link) {
  color: var(--color-blue-300);
  text-decoration: underline;
  text-decoration-color: color-mix(in srgb, var(--color-blue-300) 35%, transparent);
  cursor: help;
}
.docs-md :deep(hr) {
  margin: 0.85rem 0;
  border: 0;
  border-top: 1px solid color-mix(in srgb, var(--color-white) 12%, transparent);
}
.docs-md :deep(blockquote) {
  margin: 0.5rem 0;
  border-left: 2px solid color-mix(in srgb, var(--color-primary) 55%, transparent);
  padding-left: 0.65rem;
  color: var(--color-slate-400);
}
</style>
