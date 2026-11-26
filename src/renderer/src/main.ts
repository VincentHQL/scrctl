import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { createRouter, createWebHashHistory } from 'vue-router'
import App from './App.vue'
import './assets/main.css'

const router = createRouter({
  // hash mode: pages are loaded from file:// in production and every window uses its own hash route
  history: createWebHashHistory(),
  routes: [
    { path: '/', component: () => import('./views/MainView.vue') },
    { path: '/popout/:serial', component: () => import('./views/PopoutView.vue'), props: true },
    { path: '/page/scripts', component: () => import('./views/ScriptStudioView.vue') },
    { path: '/page/:page', component: () => import('./views/PlaceholderView.vue'), props: true },
    { path: '/bench', component: () => import('./views/BenchView.vue') }
  ]
})

createApp(App).use(createPinia()).use(router).mount('#app')
