import { createApp } from 'vue'
import App from './App.vue'
import { router } from './router'
import { bootTheme } from './composables/useTheme'
import { registerServiceWorker } from './composables/usePwaInstall'
import './assets/main.css'

bootTheme()
registerServiceWorker()
createApp(App).use(router).mount('#app')
