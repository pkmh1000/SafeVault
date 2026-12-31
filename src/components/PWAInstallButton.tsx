import React, { useState } from 'react';
import { Download, Smartphone, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'card' | 'compact';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  variant = 'card',
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  // 已在獨立 App / APK / PWA 模式運作時自動隱藏
  if (isInstalled) {
    return null;
  }

  // Android / Chrome / Edge 原生一鍵安裝
  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className={
          variant === 'compact'
            ? 'w-full min-h-[44px] py-2.5 px-4 bg-sky-600 hover:bg-sky-700 active:scale-[0.98] text-white text-xs font-bold rounded-xl transition flex items-center justify-center gap-2 shadow-xs cursor-pointer touch-manipulation'
            : 'w-full min-h-[44px] py-2.5 px-4 bg-emerald-600 hover:bg-emerald-700 active:scale-[0.98] text-white text-xs font-bold rounded-xl transition flex items-center justify-center gap-2 shadow-sm cursor-pointer touch-manipulation'
        }
      >
        <Download className="w-4 h-4 shrink-0" />
        <span>安裝 SafeVault 到主畫面（離線獨立 App）</span>
      </button>
    );
  }

  // iOS Safari 引導教學 (WebKit 不支援 beforeinstallprompt)
  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="w-full min-h-[44px] py-2.5 px-4 bg-white hover:bg-slate-50 active:scale-[0.98] text-slate-800 border border-slate-300 text-xs font-semibold rounded-xl transition flex items-center justify-center gap-2 shadow-2xs cursor-pointer touch-manipulation"
        >
          <Smartphone className="w-4 h-4 text-sky-600 shrink-0" />
          <span>iPhone / iPad 加入主畫面教學</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-[130] flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
            <div className="w-full max-w-sm rounded-3xl bg-white p-6 shadow-2xl border border-slate-200 space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-2xl bg-sky-50 text-sky-600 border border-sky-100 flex items-center justify-center shrink-0">
                    <Smartphone className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">在 iPhone / iPad 安裝</h3>
                    <p className="text-[11px] text-slate-500">使用 Safari 離線啟動</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="關閉教學視窗"
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-xl transition cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <ol className="text-xs text-slate-700 space-y-2.5 leading-relaxed bg-slate-50 p-3.5 rounded-2xl border border-slate-200/80">
                <li className="flex items-start gap-2">
                  <span className="font-bold text-sky-600 shrink-0">1.</span>
                  <span>
                    點擊 Safari 工具列的 <strong className="inline-flex items-center gap-1 text-slate-900"><Share className="w-3.5 h-3.5" /> 分享</strong> 按鈕。
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="font-bold text-sky-600 shrink-0">2.</span>
                  <span>向下滑動並點選 <strong>「加入主畫面」</strong>。</span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="font-bold text-sky-600 shrink-0">3.</span>
                  <span>點擊右上角 <strong>「新增」</strong>，即可在桌面離線開啟！</span>
                </li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="w-full min-h-[44px] py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition cursor-pointer"
              >
                我知道了
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
