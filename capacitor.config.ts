import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'com.zaixianyuedu.reader',
  appName: '在线阅读',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    allowNavigation: ['https://www.suduguu.com']
  },
  ios: {
    contentInsetAdjustmentBehavior: 'automatic'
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
