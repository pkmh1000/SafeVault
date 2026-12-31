import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.safevault.offline',
  appName: 'SafeVault 極密私鑰庫',
  webDir: 'dist',
  server: {
    // 確保 Android WebView 運行在 https://localhost 安全上下文，Web Crypto API 與剪貼簿 API 才能正常運作
    androidScheme: 'https',
  },
  android: {
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: false,
  },
};

export default config;
