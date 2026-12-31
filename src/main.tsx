import { createRoot } from 'react-dom/client';
import { Capacitor } from '@capacitor/core';
import App from './App.tsx';
import './index.css';

// 在 Capacitor 獨立 APK 內，網頁資源已直接打包於本機，不需要 Service Worker；
// 主動解除舊版 SW 註冊並清除 Workbox 快取，避免覆蓋安裝新版 APK 時仍載入舊畫面（絕不影響 localStorage 保險庫資料）。
if (typeof window !== 'undefined' && Capacitor.isNativePlatform()) {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.getRegistrations().then((registrations) => {
      registrations.forEach((reg) => reg.unregister());
    }).catch(() => {});
  }
  if ('caches' in window) {
    caches.keys().then((keys) => {
      keys.forEach((key) => caches.delete(key));
    }).catch(() => {});
  }
}

createRoot(document.getElementById('root')!).render(<App />);
