import type { AppListPage, AppPageRequest, DeviceApp } from '@shared/types'

/** Apps fetched per request; the list asks for the next page when its end comes into view. */
export const APP_PAGE_SIZE = 30

/** The first page of a new search (or of a changed filter): the device lists its apps again. */
export function firstPageRequest(query: string, includeSystem: boolean): AppPageRequest {
  return { offset: 0, limit: APP_PAGE_SIZE, query, includeSystem, refresh: true }
}

/** The page after the `loaded` apps already shown, of the same search. */
export function nextPageRequest(loaded: number, query: string, includeSystem: boolean): AppPageRequest {
  return { offset: loaded, limit: APP_PAGE_SIZE, query, includeSystem, refresh: false }
}

export function hasMore(loaded: number, total: number): boolean {
  return loaded < total
}

/** The apps with `page` put at its own offset, so a page that arrives twice does not duplicate entries. */
export function appendPage(apps: DeviceApp[], page: AppListPage): DeviceApp[] {
  return [...apps.slice(0, page.offset), ...page.apps]
}

/** Stand-in for an icon that has not arrived (or cannot be drawn): the first letter of the name. */
export function placeholderLetter(label: string): string {
  const first = [...label.trim()][0]
  return first ? first.toUpperCase() : '?'
}
