import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'com.zaixianyuedu.reader',
  appName: '读书',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    allowNavigation: ['https://www.suduguu.com']
  },
  ios: {
    // 交由 Web 端 CSS 的 env(safe-area-inset-*) 统一处理状态栏/安全区，
    // 避免 automatic 在内嵌 WebView 中把整页内容整体上推造成留白或重叠。
    contentInsetAdjustmentBehavior: 'never'
  },
  android: {
    allowMixedContent: true
  },
  plugins: {
    CapacitorHttp: {
      enabled: true
    }
  }
}

export default config
