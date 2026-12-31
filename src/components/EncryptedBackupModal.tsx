import React, { useState, useRef, useMemo } from 'react';
import {
  X,
  Download,
  Upload,
  ShieldCheck,
  FolderOpen,
  Share2,
  Eye,
  EyeOff,
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  Lock,
  HardDrive,
} from 'lucide-react';
import { AppSettings, VaultPayload } from '../types/vault';
import { getEncryptedContainer } from '../services/storageService';
import {
  SafeVaultEncryptedBackup,
  buildEncryptedBackupJson,
  canShareBackupFile,
  decryptEncryptedBackup,
  generateEncryptedBackupFilename,
  mergeVaultPayloads,
  parseEncryptedBackupFile,
  shareEncryptedBackupFile,
  triggerEncryptedBackupDownload,
} from '../utils/encryptedBackup';

interface EncryptedBackupModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** 'settings' = 已解鎖（可匯出＋匯入／合併）；'restore' = 未解鎖或全新安裝（僅從備份檔還原） */
  mode: 'settings' | 'restore';
  settings?: AppSettings;
  currentPayload?: VaultPayload;
  /** 在 'settings' 模式下完成匯入／合併後回呼 */
  onImportPayload?: (
    payload: VaultPayload,
    strategy: 'replace' | 'merge',
    summary: string
  ) => Promise<void>;
  /** 在 'restore' 模式下直接以備份檔與密碼還原並解鎖保險庫 */
  onRestoreVaultFromBackup?: (
    backup: SafeVaultEncryptedBackup,
    decryptedPayload: VaultPayload,
    backupPassword: string
  ) => Promise<boolean>;
}

export const EncryptedBackupModal: React.FC<EncryptedBackupModalProps> = ({
  isOpen,
  onClose,
  mode,
  settings,
  currentPayload,
  onImportPayload,
  onRestoreVaultFromBackup,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [activeTab, setActiveTab] = useState<'export' | 'import'>(
    mode === 'restore' ? 'import' : 'export'
  );

  // Export state
  const [exportStatus, setExportStatus] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const [lastExportedFilename, setLastExportedFilename] = useState<string>('');
  const canShare = useMemo(() => canShareBackupFile(), []);

  // Import state
  const [selectedFileName, setSelectedFileName] = useState<string>('');
  const [parsedBackup, setParsedBackup] = useState<SafeVaultEncryptedBackup | null>(null);
  const [importError, setImportError] = useState<string>('');
  const [backupPassword, setBackupPassword] = useState<string>('');
  const [showBackupPw, setShowBackupPw] = useState(false);
  const [isDecrypting, setIsDecrypting] = useState(false);
  const [decryptedPreview, setDecryptedPreview] = useState<VaultPayload | null>(null);
  const [importStrategy, setImportStrategy] = useState<'merge' | 'replace'>(
    mode === 'restore' ? 'replace' : 'merge'
  );
  const [isApplying, setIsApplying] = useState(false);
  const [importSuccess, setImportSuccess] = useState<string>('');

  if (!isOpen) return null;

  const resetImportState = () => {
    setSelectedFileName('');
    setParsedBackup(null);
    setImportError('');
    setBackupPassword('');
    setDecryptedPreview(null);
    setImportSuccess('');
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleClose = () => {
    setExportStatus(null);
    resetImportState();
    onClose();
  };

  const handleExportDownload = () => {
    setExportStatus(null);
    const container = getEncryptedContainer();
    if (!container) {
      setExportStatus({
        type: 'error',
        message: '找不到本機加密容器，請確認保險庫已初始化。',
      });
      return;
    }
    const jsonStr = buildEncryptedBackupJson(container, settings);
    const filename = generateEncryptedBackupFilename();
    const res = triggerEncryptedBackupDownload(jsonStr, filename);
    setLastExportedFilename(filename);
    setExportStatus({
      type: res.success ? 'success' : 'error',
      message: res.message,
    });
  };

  const handleExportShare = async () => {
    setExportStatus(null);
    const container = getEncryptedContainer();
    if (!container) {
      setExportStatus({
        type: 'error',
        message: '找不到本機加密容器，請確認保險庫已初始化。',
      });
      return;
    }
    const jsonStr = buildEncryptedBackupJson(container, settings);
    const filename = generateEncryptedBackupFilename();
    const res = await shareEncryptedBackupFile(jsonStr, filename);
    if (res.success) setLastExportedFilename(filename);
    setExportStatus({
      type: res.success ? 'success' : 'error',
      message: res.message,
    });
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setImportError('');
    setImportSuccess('');
    setDecryptedPreview(null);
    setBackupPassword('');

    const file = e.target.files?.[0];
    if (!file) return;

    setSelectedFileName(file.name);
    try {
      const text = await file.text();
      const { backup, error } = parseEncryptedBackupFile(text);
      if (!backup) {
        setParsedBackup(null);
        setImportError(error || '備份檔解析失敗');
        return;
      }
      setParsedBackup(backup);
    } catch {
      setParsedBackup(null);
      setImportError('讀取檔案失敗，請確認檔案權限或重新選取');
    }
  };

  const handleVerifyDecrypt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!parsedBackup) return;
    if (!backupPassword) {
      setImportError('請輸入建立這份備份檔當時使用的「主密碼」');
      return;
    }
    setImportError('');
    setIsDecrypting(true);
    try {
      const result = await decryptEncryptedBackup(parsedBackup, backupPassword);
      if (!result) {
        setImportError('主密碼錯誤，或此加密備份檔已損毀，無法解密驗證');
        return;
      }
      setDecryptedPreview(result.payload);
    } catch {
      setImportError('解密過程發生錯誤');
    } finally {
      setIsDecrypting(false);
    }
  };

  const handleConfirmImport = async () => {
    if (!parsedBackup || !decryptedPreview) return;
    setIsApplying(true);
    setImportError('');

    try {
      if (mode === 'restore' && onRestoreVaultFromBackup) {
        const ok = await onRestoreVaultFromBackup(
          parsedBackup,
          decryptedPreview,
          backupPassword
        );
        if (ok) {
          handleClose();
        } else {
          setImportError('寫入還原資料失敗，請再試一次');
        }
        return;
      }

      if (mode === 'settings' && onImportPayload && currentPayload) {
        if (importStrategy === 'merge') {
          const { merged, addedItems, updatedItems } = mergeVaultPayloads(
            currentPayload,
            decryptedPreview
          );
          const summary = `安全合併完成：新增 ${addedItems} 筆、更新 ${updatedItems} 筆（總計 ${merged.items.length} 筆）`;
          await onImportPayload(merged, 'merge', summary);
          setImportSuccess(summary);
        } else {
          const summary = `已完整覆蓋還原備份（共 ${decryptedPreview.items.length} 筆帳密）`;
          await onImportPayload(decryptedPreview, 'replace', summary);
          setImportSuccess(summary);
        }
        setDecryptedPreview(null);
        setParsedBackup(null);
        setBackupPassword('');
        setSelectedFileName('');
        if (fileInputRef.current) fileInputRef.current.value = '';
      }
    } catch {
      setImportError('匯入寫入失敗，原資料未受影響');
    } finally {
      setIsApplying(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/65 backdrop-blur-xs p-3 sm:p-4 animate-in fade-in duration-150">
      <div className="w-full max-w-lg max-h-[90vh] bg-white rounded-3xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden text-slate-900">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-100 bg-slate-50/80 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-indigo-600 text-white flex items-center justify-center shrink-0 shadow-xs">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-bold text-slate-900 truncate">
                {mode === 'restore'
                  ? '從加密備份檔還原保險庫'
                  : 'AES-256 加密備份匯出／匯入'}
              </h3>
              <p className="text-[11px] text-slate-500 truncate">
                全程密文傳輸儲存（.safevault.json），無明文外洩風險
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="關閉備份視窗"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Mode Tabs (only in settings mode) */}
        {mode === 'settings' && (
          <div className="px-5 pt-3 flex gap-2">
            <button
              type="button"
              onClick={() => {
                setActiveTab('export');
                setImportError('');
              }}
              className={`flex-1 min-h-[44px] rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer border ${
                activeTab === 'export'
                  ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                  : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
              }`}
            >
              <Download className="w-4 h-4" />
              <span>匯出加密備份</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('import');
                setExportStatus(null);
              }}
              className={`flex-1 min-h-[44px] rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer border ${
                activeTab === 'import'
                  ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                  : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
              }`}
            >
              <Upload className="w-4 h-4" />
              <span>匯入加密備份</span>
            </button>
          </div>
        )}

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4">
          {/* Clear Location Guide Box */}
          <div className="p-3.5 rounded-2xl bg-sky-50/80 border border-sky-200/80 text-xs space-y-2">
            <div className="flex items-center gap-1.5 font-bold text-sky-900">
              <FolderOpen className="w-4 h-4 text-sky-600 shrink-0" />
              <span>
                {activeTab === 'export' ? '備份檔會匯出到哪裡？' : '要從哪裡選取匯入？'}
              </span>
            </div>
            <ul className="space-y-1 text-[11px] text-sky-900/90 leading-relaxed pl-1">
              <li>
                • <strong>Android / Chrome / APK</strong>：檔案管理 App ➔{' '}
                <code className="px-1 py-0.5 bg-white/80 rounded border border-sky-200 font-mono text-[10px]">
                  下載項目 (Downloads)
                </code>
              </li>
              <li>
                • <strong>iPhone / iPad (Safari)</strong>：「檔案」App ➔{' '}
                <code className="px-1 py-0.5 bg-white/80 rounded border border-sky-200 font-mono text-[10px]">
                  下載項目 (Downloads)
                </code>
              </li>
              <li>
                • <strong>電腦 (Win / Mac)</strong>：系統預設{' '}
                <code className="px-1 py-0.5 bg-white/80 rounded border border-sky-200 font-mono text-[10px]">
                  下載 (Downloads)
                </code>{' '}
                資料夾
              </li>
              <li className="text-sky-700">
                • 檔名格式：
                <code className="font-mono text-[10px] font-semibold">
                  SafeVault-Backup-日期-時間.safevault.json
                </code>
              </li>
            </ul>
          </div>

          {/* EXPORT TAB */}
          {activeTab === 'export' && mode === 'settings' && (
            <div className="space-y-3">
              <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200/80 text-xs text-slate-600 space-y-1.5 leading-relaxed">
                <div className="flex items-center gap-1.5 font-bold text-slate-800">
                  <Lock className="w-3.5 h-3.5 text-emerald-600" />
                  <span>為什麼推薦用「加密備份檔」而不是 CSV？</span>
                </div>
                <p className="text-[11px]">
                  此檔案直接打包您本機的 <strong>AES-256-GCM 密文容器</strong>（目前共{' '}
                  <strong>{currentPayload?.items.length || 0}</strong> 筆帳密、範本與常用資料），
                  <strong>不含任何明文密碼或生物辨識金鑰</strong>。就算存到 Google Drive、Email 或隨身碟，沒有主密碼也完全無法打開。
                </p>
              </div>

              <div className="flex flex-col gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={handleExportDownload}
                  className="w-full min-h-[46px] px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 active:scale-[0.99] text-white text-xs sm:text-sm font-bold rounded-xl transition flex items-center justify-center gap-2 shadow-xs cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  <span>下載加密備份檔至「下載」資料夾</span>
                </button>

                {canShare && (
                  <button
                    type="button"
                    onClick={handleExportShare}
                    className="w-full min-h-[44px] px-4 py-2.5 bg-white hover:bg-slate-50 active:scale-[0.99] text-slate-800 border border-slate-300 text-xs font-semibold rounded-xl transition flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Share2 className="w-4 h-4 text-indigo-600" />
                    <span>分享／手動選擇儲存位置（如雲端、檔案 App）</span>
                  </button>
                )}
              </div>

              {exportStatus && (
                <div
                  className={`p-3 rounded-xl text-xs flex items-start gap-2 border ${
                    exportStatus.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-rose-50 border-rose-200 text-rose-800'
                  }`}
                >
                  {exportStatus.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  )}
                  <div className="space-y-1 min-w-0">
                    <p className="leading-snug">{exportStatus.message}</p>
                    {exportStatus.type === 'success' && lastExportedFilename && (
                      <p className="font-mono text-[10px] text-emerald-700 break-all">
                        檔案：{lastExportedFilename}
                      </p>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* IMPORT TAB */}
          {activeTab === 'import' && (
            <div className="space-y-3.5">
              {/* Step 1: File Picker */}
              <div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json,.safevault.json,application/json"
                  onChange={handleFileChange}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full min-h-[72px] p-4 rounded-2xl border-2 border-dashed border-slate-300 hover:border-indigo-400 hover:bg-indigo-50/40 bg-slate-50 transition flex flex-col items-center justify-center gap-1.5 cursor-pointer"
                >
                  <HardDrive className="w-5 h-5 text-indigo-600" />
                  <span className="text-xs font-bold text-slate-800">
                    {selectedFileName
                      ? `已選取：${selectedFileName}`
                      : '點擊選擇 .safevault.json 加密備份檔'}
                  </span>
                  <span className="text-[10px] text-slate-500">
                    可從「下載項目」或 Google Drive / USB 選取
                  </span>
                </button>
              </div>

              {/* Parsed backup metadata + password verification */}
              {parsedBackup && !decryptedPreview && (
                <form
                  onSubmit={handleVerifyDecrypt}
                  className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3"
                >
                  <div className="text-[11px] text-slate-600 space-y-0.5">
                    <p className="font-bold text-slate-800">
                      已驗證檔案格式（版本：{parsedBackup.appVersion}）
                    </p>
                    <p>
                      備份時間：{new Date(parsedBackup.exportedAt).toLocaleString('zh-TW')}
                    </p>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      請輸入建立此備份檔的「主密碼」以解密預覽
                    </label>
                    <div className="relative">
                      <input
                        type={showBackupPw ? 'text' : 'password'}
                        value={backupPassword}
                        onChange={e => setBackupPassword(e.target.value)}
                        placeholder="輸入備份檔對應的主密碼..."
                        className="w-full pl-3.5 pr-10 py-2.5 bg-white border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                        autoFocus
                      />
                      <button
                        type="button"
                        onClick={() => setShowBackupPw(!showBackupPw)}
                        className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-600 cursor-pointer"
                        tabIndex={-1}
                      >
                        {showBackupPw ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={isDecrypting}
                    className="w-full min-h-[44px] py-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold rounded-xl transition flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                  >
                    {isDecrypting ? (
                      <>
                        <RefreshCw className="w-4 h-4 animate-spin text-sky-400" />
                        <span>解密驗證中...</span>
                      </>
                    ) : (
                      <span>解密並預覽備份內容</span>
                    )}
                  </button>
                </form>
              )}

              {/* Step 3: Decrypted preview & strategy choice */}
              {decryptedPreview && (
                <div className="p-4 rounded-2xl bg-emerald-50/80 border border-emerald-200 space-y-3">
                  <div className="flex items-start gap-2">
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                    <div className="text-xs text-emerald-950 space-y-0.5">
                      <p className="font-bold">備份檔解密成功！</p>
                      <p>
                        內含 <strong>{decryptedPreview.items.length}</strong> 筆帳密單元、
                        <strong>{decryptedPreview.templates?.length || 0}</strong> 個範本、
                        <strong>{decryptedPreview.snippets?.length || 0}</strong> 筆常用資料。
                      </p>
                    </div>
                  </div>

                  {mode === 'settings' && (
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => setImportStrategy('merge')}
                        className={`p-2.5 rounded-xl border text-left transition cursor-pointer ${
                          importStrategy === 'merge'
                            ? 'bg-white border-emerald-600 ring-2 ring-emerald-500/20'
                            : 'bg-white/60 border-emerald-200 text-slate-600'
                        }`}
                      >
                        <p className="text-xs font-bold text-slate-900">安全合併（推薦）</p>
                        <p className="text-[10px] text-slate-500 mt-0.5">
                          保留現有資料，補入缺失與較新單元
                        </p>
                      </button>
                      <button
                        type="button"
                        onClick={() => setImportStrategy('replace')}
                        className={`p-2.5 rounded-xl border text-left transition cursor-pointer ${
                          importStrategy === 'replace'
                            ? 'bg-white border-rose-500 ring-2 ring-rose-500/20'
                            : 'bg-white/60 border-emerald-200 text-slate-600'
                        }`}
                      >
                        <p className="text-xs font-bold text-rose-700">完全覆蓋還原</p>
                        <p className="text-[10px] text-slate-500 mt-0.5">
                          以備份內容取代目前本機資料
                        </p>
                      </button>
                    </div>
                  )}

                  {mode === 'restore' && (
                    <p className="text-[11px] text-emerald-900 leading-relaxed">
                      確認後將直接以此備份檔還原並解鎖保險庫，未來請使用<strong>這份備份檔的主密碼</strong>登入。
                    </p>
                  )}

                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={resetImportState}
                      className="px-4 min-h-[44px] rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 cursor-pointer"
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      disabled={isApplying}
                      onClick={handleConfirmImport}
                      className={`flex-1 min-h-[44px] px-4 rounded-xl text-white text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                        importStrategy === 'replace' && mode === 'settings'
                          ? 'bg-rose-600 hover:bg-rose-700'
                          : 'bg-emerald-600 hover:bg-emerald-700'
                      }`}
                    >
                      {isApplying ? (
                        <>
                          <RefreshCw className="w-4 h-4 animate-spin" />
                          <span>寫入還原中...</span>
                        </>
                      ) : mode === 'restore' ? (
                        <span>確認還原並解鎖</span>
                      ) : importStrategy === 'merge' ? (
                        <span>確認安全合併</span>
                      ) : (
                        <span>確認覆蓋還原</span>
                      )}
                    </button>
                  </div>
                </div>
              )}

              {importError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{importError}</span>
                </div>
              )}

              {importSuccess && (
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <span>{importSuccess}</span>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
