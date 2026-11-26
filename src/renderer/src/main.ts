import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { createRouter, createWebHashHistory } from 'vue-router'
import App from './App.vue'
import './assets/main.css'
import { startAppearance } from './services/appearance'

const router = createRouter({
  // hash mode: pages are loaded from file:// in production and every window uses its own hash route
  history: createWebHashHistory(),
  routes: [
    { path: '/', component: () => import('./views/MainView.vue') },
    { path: '/popout/:serial', component: () => import('./views/PopoutView.vue'), props: true },
    { path: '/page/tasks', component: () => import('./views/TasksView.vue') },
    { path: '/page/scripts', component: () => import('./views/ScriptStudioView.vue') },
    { path: '/page/assistant', component: () => import('./views/AssistantView.vue') },
    { path: '/page/:page', component: () => import('./views/PlaceholderView.vue'), props: true },
    { path: '/bench', component: () => import('./views/BenchView.vue') }
  ]
})

const app = createApp(App).use(createPinia()).use(router)
// before mount, so the first paint already has the chosen theme
startAppearance()
app.mount('#app')
