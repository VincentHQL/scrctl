import { onUnmounted, ref, type Ref } from 'vue'

/** A clock that ticks, so durations of running work keep counting. */
export function useNow(intervalMs = 1000): Ref<Date> {
  const now = ref(new Date())
  const timer = setInterval(() => {
    now.value = new Date()
  }, intervalMs)
  onUnmounted(() => clearInterval(timer))
  return now
}
