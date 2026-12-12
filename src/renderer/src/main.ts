import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { createRouter, createWebHashHistory } from 'vue-router'
import App from '@/App.vue'
import '@/assets/main.css'
import { i18n } from '@/i18n'
import { startAppearance } from '@/services/appearance'
import { startLocale } from '@/services/locale'

const router = createRouter({
  // hash mode: pages are loaded from file:// in production and every window uses its own hash route
  history: createWebHashHistory(),
  routes: [
    { path: '/', component: () => import('@/views/MainView.vue') },
    { path: '/popout/:serial', component: () => import('@/views/PopoutView.vue'), props: true },
    { path: '/page/tasks', component: () => import('@/views/TasksView.vue') },
    { path: '/page/scripts', component: () => import('@/views/ScriptStudioView.vue') },
    { path: '/page/:page', component: () => import('@/views/PlaceholderView.vue'), props: true },
    { path: '/bench', component: () => import('@/views/BenchView.vue') }
  ]
})

const app = createApp(App).use(createPinia()).use(router).use(i18n)
// before mount, so the first paint already has the chosen theme and language
startAppearance()
startLocale()
app.mount('#app')
