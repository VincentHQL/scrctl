import { onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import type { DeviceApp } from '@shared/types'
import { appendPage, firstPageRequest, hasMore, nextPageRequest } from '@/services/appPaging'

const SEARCH_DEBOUNCE_MS = 250

/**
 * The apps of one device, fetched a page at a time over the control channel: a new search or filter
 * starts again with the first page, `loadMore` adds the page after the ones already shown. Icons
 * arrive after the names; an icon that has not come keeps its placeholder.
 */
export function useAppList(serial: string) {
  const apps = shallowRef<DeviceApp[]>([])
  const icons = ref<Record<string, string>>({})
  const total = ref(0)
  const loading = ref(false)
  const failed = ref(false)
  const query = ref('')
  const includeSystem = ref(false)

  /** bumped by every new search: answers that belong to an older one are dropped */
  let generation = 0
  let debounce: ReturnType<typeof setTimeout> | null = null
  /** false while the list is closed: changes of the search or the filter must not fetch anything then */
  let active = false

  const offIcon = window.scrctl.devices.onAppIcon((event) => {
    if (event.serial === serial && event.icon) icons.value[event.packageName] = event.icon
  })

  async function load(first: boolean): Promise<void> {
    if (!first && (loading.value || failed.value || !hasMore(apps.value.length, total.value))) return
    const mine = first ? ++generation : generation
    loading.value = true
    failed.value = false
    const request = first
      ? firstPageRequest(query.value.trim(), includeSystem.value)
      : nextPageRequest(apps.value.length, query.value.trim(), includeSystem.value)
    try {
      const page = await window.scrctl.devices.listApps(serial, request)
      if (mine !== generation) return
      apps.value = first ? page.apps : appendPage(apps.value, page)
      total.value = page.total
    } catch {
      // a request that was replaced by a newer search is not an error
      if (mine === generation) failed.value = true
    } finally {
      if (mine === generation) loading.value = false
    }
  }

  /** (Re)starts from the first page, e.g. when the list is opened. */
  function reload(): void {
    active = true
    if (debounce) clearTimeout(debounce)
    debounce = null
    apps.value = []
    total.value = 0
    void load(true)
  }

  /** Closes the list: drops what was fetched and ignores any answer still on its way. */
  function reset(): void {
    active = false
    generation++
    if (debounce) clearTimeout(debounce)
    debounce = null
    apps.value = []
    total.value = 0
    loading.value = false
    failed.value = false
    query.value = ''
    includeSystem.value = false
  }

  function loadMore(): void {
    void load(false)
  }

  watch(
    includeSystem,
    () => {
      if (active) reload()
    },
    { flush: 'sync' }
  )
  watch(
    query,
    () => {
      if (!active) return
      if (debounce) clearTimeout(debounce)
      debounce = setTimeout(reload, SEARCH_DEBOUNCE_MS)
    },
    { flush: 'sync' }
  )

  onBeforeUnmount(() => {
    offIcon()
    generation++
    if (debounce) clearTimeout(debounce)
  })

  return { apps, icons, total, loading, failed, query, includeSystem, reload, reset, loadMore }
}
