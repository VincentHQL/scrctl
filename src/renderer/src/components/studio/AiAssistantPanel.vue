<script setup lang="ts">
import { nextTick, ref } from 'vue'

interface ChatMessage {
  role: 'user' | 'assistant'
  text: string
}

const draft = ref('')
const messages = ref<ChatMessage[]>([])
const scroller = ref<HTMLElement | null>(null)

const prompts = ['生成一段滑动', '加上等待', '解释当前文件', '检查语法问题']

async function send(text = draft.value): Promise<void> {
  const content = text.trim()
  if (!content) return
  messages.value.push({ role: 'user', text: content })
  draft.value = ''
  messages.value.push({ role: 'assistant', text: 'AI 助手尚未接入,这条消息没有发送。' })
  await nextTick()
  if (scroller.value) scroller.value.scrollTop = scroller.value.scrollHeight
}
</script>

<template>
  <aside class="flex w-[280px] shrink-0 flex-col border-l border-white/5 bg-[#080B14]">
    <div class="flex h-9 shrink-0 items-center justify-between border-b border-white/5 px-3">
      <div class="flex min-w-0 items-center gap-1.5">
        <span class="material-symbols-outlined text-[15px] text-blue-400">auto_awesome</span>
        <span class="truncate text-[11px] font-bold tracking-wider text-slate-300 uppercase">AI 脚本助手</span>
      </div>
      <span class="shrink-0 rounded border border-white/10 bg-white/5 px-1.5 py-0.5 font-code text-[9px] whitespace-nowrap text-slate-400">尚未接入</span>
    </div>
    <div ref="scroller" class="custom-scrollbar min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
      <p v-if="!messages.length" class="text-xs leading-relaxed text-slate-500">
        描述想编写或调整的脚本。助手还没有接上模型,发送后只会留下提示。
      </p>
      <div v-for="(message, index) in messages" :key="index" class="flex" :class="message.role === 'user' ? 'justify-end' : 'justify-start'">
        <div
          class="max-w-[92%] rounded-lg px-3 py-2 text-xs leading-relaxed select-text"
          :class="message.role === 'user' ? 'border border-primary/30 bg-primary/15 text-slate-100' : 'bg-white/5 text-slate-300'"
        >
          {{ message.text }}
        </div>
      </div>
    </div>
    <div class="border-t border-white/5 px-3 pt-2">
      <div class="flex flex-wrap gap-1.5">
        <button
          v-for="prompt in prompts"
          :key="prompt"
          class="rounded-md border border-white/10 bg-white/5 px-2 py-1 text-[10px] text-slate-400 hover:bg-white/10 hover:text-slate-200"
          @click="draft = prompt"
        >
          {{ prompt }}
        </button>
      </div>
    </div>
    <form class="p-3 pt-2" @submit.prevent="send()">
      <div class="rounded-lg border border-white/10 bg-background-dark p-2 focus-within:border-primary/60">
        <textarea
          v-model="draft"
          class="custom-scrollbar h-16 w-full resize-none bg-transparent text-xs text-slate-100 outline-none placeholder:text-slate-600"
          placeholder="描述想编写或调整的脚本..."
          @keydown.enter.exact.prevent="send()"
        ></textarea>
        <div class="flex justify-end">
          <button class="flex items-center gap-1 rounded-md bg-primary px-2.5 py-1 text-[11px] font-bold text-white hover:bg-blue-700" type="submit">
            <span class="material-symbols-outlined text-[13px]">send</span>
            发送
          </button>
        </div>
      </div>
    </form>
  </aside>
</template>
