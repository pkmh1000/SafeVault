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
    // 必須保持 false：若設為 true 會以簡易 BaseInputConnection 接管輸入，導致 Android 注音／倉頡／拼音等中文輸入法無法組字
    captureInput: false,
    webContentsDebuggingEnabled: false,
  },
};

export default config;
