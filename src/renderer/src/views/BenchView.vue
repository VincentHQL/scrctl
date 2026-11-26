<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { encodeTestStream, runBench, type BenchRun, type Packet } from '@/services/bench'

const route = useRoute()
const running = ref(false)
const log = ref<string[]>([])
const results = ref<BenchRun[]>([])

function say(line: string): void {
  log.value.push(line)
  console.log(`BENCH ${line}`)
}

async function run(counts: number[], seconds = Number(route.query.seconds ?? 8)): Promise<void> {
  if (running.value) return
  running.value = true
  results.value = []
  try {
    say(`WebCodecs: VideoDecoder=${'VideoDecoder' in window} VideoEncoder=${'VideoEncoder' in window}`)
    say('encoding the synthetic 360x640 / 15fps test stream …')
    const packets: Packet[] = await encodeTestStream()
    say(`test stream ready: ${packets.length - 1} frames`)
    for (const hardware of [false, true]) {
      for (const count of counts) {
        say(`running ${count} ${hardware ? 'hardware' : 'software'} decoders for ${seconds}s …`)
        const result = await runBench(packets, count, hardware, seconds)
        results.value.push(result)
        console.log(`BENCH_RESULT ${JSON.stringify(result)}`)
      }
    }
  } catch (error) {
    say(`failed: ${(error as Error).message}`)
    console.log(`BENCH_ERROR ${(error as Error).message}`)
  } finally {
    running.value = false
    console.log('BENCH_DONE')
  }
}

onMounted(() => {
  const auto = route.query.auto
  if (typeof auto === 'string' && auto) {
    void run(auto.split(',').map(Number).filter(Boolean))
  }
})
</script>

<template>
  <div class="h-full overflow-auto p-6 text-sm">
    <h1 class="mb-1 text-lg font-bold text-white">解码并发测试</h1>
    <p class="mb-4 text-xs text-slate-400">
      用合成的 360x640 / 15fps H.264 流回放给 N 个 WebCodecs 解码器,不需要真机。画面按设备墙策略 5fps 重绘。
    </p>
    <div class="mb-4 flex gap-2">
      <button
        v-for="n in [20, 50, 100]"
        :key="n"
        :disabled="running"
        class="rounded-md bg-primary px-3 py-1.5 text-xs font-bold text-white disabled:opacity-40"
        @click="run([n])"
      >
        {{ n }} 路
      </button>
    </div>
    <table v-if="results.length" class="mb-4 w-full text-left font-mono text-xs">
      <thead class="text-slate-500">
        <tr>
          <th class="py-1">解码器</th>
          <th>路数</th>
          <th>平均 fps</th>
          <th>最低 fps</th>
          <th>错误</th>
          <th>丢帧</th>
          <th>卡顿帧(>50ms)</th>
          <th>rAF 平均 ms</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="(r, i) in results" :key="i" class="border-t border-white/5">
          <td class="py-1">{{ r.hardware ? '硬件' : '软件' }}</td>
          <td>{{ r.decoders }}</td>
          <td>{{ r.avgFps }}</td>
          <td>{{ r.minFps }}</td>
          <td>{{ r.errors }}</td>
          <td>{{ r.droppedFrames }}</td>
          <td>{{ r.longFrames }}</td>
          <td>{{ r.avgRafMs }}</td>
        </tr>
      </tbody>
    </table>
    <pre class="text-[11px] text-slate-500">{{ log.join('\n') }}</pre>
  </div>
</template>
