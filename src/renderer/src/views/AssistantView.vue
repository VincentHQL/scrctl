<script setup lang="ts">
import { nextTick, ref } from 'vue'

interface ChatMessage {
  role: 'user' | 'assistant'
  text: string
}

const draft = ref('')
const messages = ref<ChatMessage[]>([])
const scroller = ref<HTMLElement | null>(null)

const prompts = ['查看在线设备', '批量安装应用', '编写一段滑动脚本', '解释屏幕同步']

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
  <div class="flex h-full flex-col bg-background-dark">
    <header class="flex h-12 shrink-0 items-center justify-between border-b border-white/10 px-4">
      <div class="flex min-w-0 items-center gap-2">
        <span class="material-symbols-outlined text-lg text-blue-400">auto_awesome</span>
        <span class="truncate text-sm font-bold text-slate-100">AI 助手</span>
      </div>
      <span class="shrink-0 rounded border border-white/10 bg-white/5 px-1.5 py-0.5 text-[10px] text-slate-400">尚未接入</span>
    </header>

    <div ref="scroller" class="custom-scrollbar min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
      <p v-if="!messages.length" class="text-sm leading-relaxed text-slate-500">
        可以询问设备、批量操作或脚本。助手还没有接上模型,发送后只会留下提示。
      </p>
      <div
        v-for="(message, index) in messages"
        :key="index"
        class="flex"
        :class="message.role === 'user' ? 'justify-end' : 'justify-start'"
      >
        <div
          class="max-w-[85%] rounded-lg px-3 py-2 text-sm leading-relaxed select-text"
          :class="message.role === 'user' ? 'border border-primary/30 bg-primary/15 text-slate-100' : 'bg-white/5 text-slate-300'"
        >
          {{ message.text }}
        </div>
      </div>
    </div>

    <div class="border-t border-white/5 px-4 pt-3">
      <div class="flex flex-wrap gap-1.5">
        <button
          v-for="prompt in prompts"
          :key="prompt"
          class="rounded-md border border-white/10 bg-white/5 px-2 py-1 text-[11px] text-slate-400 hover:bg-white/10 hover:text-slate-200"
          @click="draft = prompt"
        >
          {{ prompt }}
        </button>
      </div>
    </div>

    <form class="p-4 pt-2" @submit.prevent="send()">
      <div class="rounded-lg border border-white/10 bg-white/5 p-2 focus-within:border-primary/60">
        <textarea
          v-model="draft"
          class="custom-scrollbar h-20 w-full resize-none bg-transparent text-sm text-slate-100 outline-none placeholder:text-slate-600"
          placeholder="描述想做的事..."
          @keydown.enter.exact.prevent="send()"
        ></textarea>
        <div class="flex justify-end">
          <button class="flex items-center gap-1 rounded-md bg-primary px-3 py-1.5 text-xs font-bold text-white hover:bg-blue-700" type="submit">
            <span class="material-symbols-outlined text-sm">send</span>
            发送
          </button>
        </div>
      </div>
    </form>
  </div>
</template>
