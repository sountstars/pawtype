import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

const page = (name: string) => fileURLToPath(new URL(name, import.meta.url))

// 两个页面:index.html = 桌上的猫,settings.html = 设置窗口
export default defineConfig({
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  envPrefix: ['VITE_', 'TAURI_ENV_'],
  build: {
    // macOS 11 自带的 WebKit ≈ Safari 14;Windows 的 WebView2 是新版 Chromium
    target: ['safari14', 'chrome105'],
    rollupOptions: {
      input: { main: page('index.html'), settings: page('settings.html') },
    },
  },
})
