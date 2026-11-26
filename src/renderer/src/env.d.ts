/// <reference types="vite/client" />

import type { ScrctlApi } from '@shared/api'

declare global {
  interface Window {
    scrctl: ScrctlApi
  }
}

declare module '*.vue' {
  import type { DefineComponent } from 'vue'
  const component: DefineComponent<object, object, unknown>
  export default component
}

export {}
