import {
  AppSettings,
  EncryptedContainer,
  ThemeId,
  VaultPayload,
} from '../types/vault';
import {
  DEFAULT_PBKDF2_ITERATIONS,
  LEGACY_PBKDF2_ITERATIONS,
  decryptAESGCM,
  deriveKeyFromPassword,
  hexToBuffer,
} from '../services/cryptoService';
import { DEFAULT_SNIPPETS, DEFAULT_TEMPLATES } from '../services/storageService';
import { CURRENT_APP_VERSION } from './version';

export interface SafeVaultEncryptedBackup {
  format: 'safevault-encrypted-backup';
  formatVersion: 1;
  appVersion: string;
  exportedAt: number;
  exportedAtISO: string;
  container: EncryptedContainer;
  preferences?: {
    theme?: ThemeId;
    autoLockMinutes?: number;
    clearClipboardSeconds?: number;
    maskPasswordsByDefault?: boolean;
  };
}

export interface BackupDownloadResult {
  success: boolean;
  method: 'download' | 'share' | 'error';
  filename: string;
  message: string;
}

export function generateEncryptedBackupFilename(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const y = date.getFullYear();
  const m = pad(date.getMonth() + 1);
  const d = pad(date.getDate());
  const hh = pad(date.getHours());
  const mm = pad(date.getMinutes());
  return `SafeVault-Backup-${y}-${m}-${d}-${hh}${mm}.safevault.json`;
}

/**
 * 建置加密備份檔 JSON（內容僅包含 AES-256-GCM 密文與非機敏介面偏好，絕不包含明文密碼與生物辨識金鑰）
 */
export function buildEncryptedBackupJson(
  container: EncryptedContainer,
  settings?: AppSettings
): string {
  const now = new Date();
  const backup: SafeVaultEncryptedBackup = {
    format: 'safevault-encrypted-backup',
    formatVersion: 1,
    appVersion: CURRENT_APP_VERSION,
    exportedAt: now.getTime(),
    exportedAtISO: now.toISOString(),
    container: {
      version: container.version || 1,
      salt: container.salt,
      iv: container.iv,
      ciphertext: container.ciphertext,
      timestamp: container.timestamp || now.getTime(),
      iterations: container.iterations || DEFAULT_PBKDF2_ITERATIONS,
    },
    ...(settings
      ? {
          preferences: {
            theme: settings.theme,
            autoLockMinutes: settings.autoLockMinutes,
            clearClipboardSeconds: settings.clearClipboardSeconds,
            maskPasswordsByDefault: settings.maskPasswordsByDefault,
          },
        }
      : {}),
  };

  return JSON.stringify(backup, null, 2);
}

/**
 * 檢查是否支援透過系統分享選單直接選擇儲存位置（如 Google Drive / 檔案 / iCloud）
 */
export function canShareBackupFile(): boolean {
  if (typeof navigator === 'undefined' || typeof navigator.canShare !== 'function') {
    return false;
  }
  try {
    const testFile = new File(['{}'], 'test.json', { type: 'application/json' });
    return navigator.canShare({ files: [testFile] });
  } catch {
    return false;
  }
}

/**
 * 直接下載加密備份檔至裝置預設的「下載 (Downloads)」資料夾
 */
export function triggerEncryptedBackupDownload(
  jsonContent: string,
  filename: string
): BackupDownloadResult {
  try {
    const blob = new Blob([jsonContent], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1500);

    return {
      success: true,
      method: 'download',
      filename,
      message: `已下載加密備份檔「${filename}」至裝置的「下載（Downloads）」資料夾`,
    };
  } catch {
    return {
      success: false,
      method: 'error',
      filename,
      message: '匯出失敗，請嘗試改用「分享 / 選擇儲存位置」按鈕',
    };
  }
}

/**
 * 透過系統分享面板儲存備份檔（可自行選擇 Google Drive / 檔案資料夾 / AirDrop / USB）
 */
export async function shareEncryptedBackupFile(
  jsonContent: string,
  filename: string
): Promise<BackupDownloadResult> {
  try {
    const file = new File([jsonContent], filename, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({
        title: 'SafeVault 加密備份檔',
        text: '此檔案已採用 AES-256-GCM 加密，需要主密碼才能還原。',
        files: [file],
      });
      return {
        success: true,
        method: 'share',
        filename,
        message: `已開啟系統分享，請確認已將「${filename}」存至您選擇的位置`,
      };
    }
    return triggerEncryptedBackupDownload(jsonContent, filename);
  } catch (err: unknown) {
    if (err instanceof Error && err.name === 'AbortError') {
      return {
        success: false,
        method: 'error',
        filename,
        message: '已取消分享／儲存',
      };
    }
    return {
      success: false,
      method: 'error',
      filename,
      message: '分享失敗，請改用直接下載至「下載（Downloads）」資料夾',
    };
  }
}

function isValidHex(str: unknown): str is string {
  return typeof str === 'string' && str.length >= 16 && str.length % 2 === 0 && /^[0-9a-fA-F]+$/.test(str);
}

function isValidContainer(obj: unknown): obj is EncryptedContainer {
  if (!obj || typeof obj !== 'object') return false;
  const c = obj as Record<string, unknown>;
  if (!isValidHex(c.salt) || !isValidHex(c.iv)) return false;
  if (typeof c.ciphertext !== 'string' || c.ciphertext.trim().length < 16) return false;
  if (c.iterations !== undefined) {
    if (typeof c.iterations !== 'number' || !Number.isInteger(c.iterations) || c.iterations < 1000 || c.iterations > 5000000) {
      return false;
    }
  }
  return true;
}

/**
 * 嚴格解析與驗證匯入的加密備份檔（支援 .safevault.json 與原始容器 JSON）
 */
export function parseEncryptedBackupFile(rawText: string): {
  backup: SafeVaultEncryptedBackup | null;
  error?: string;
} {
  if (!rawText || rawText.trim().length === 0) {
    return { backup: null, error: '檔案內容是空的' };
  }
  if (rawText.length > 50 * 1024 * 1024) {
    return { backup: null, error: '備份檔過大（超過 50MB 安全上限）' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { backup: null, error: '檔案不是有效的 JSON 格式，請確認是否選錯檔案' };
  }

  if (!parsed || typeof parsed !== 'object') {
    return { backup: null, error: '備份檔格式不正確' };
  }

  const obj = parsed as Record<string, unknown>;

  if (obj.format === 'safevault-encrypted-backup') {
    if (!isValidContainer(obj.container)) {
      return { backup: null, error: '加密容器欄位缺損或已遭到竄改' };
    }
    const ALLOWED_THEMES: ThemeId[] = [
      'sakura',
      'milktea',
      'matcha',
      'sky',
      'classic',
      'obsidian',
      'titanium',
      'midnight',
    ];
    let prefs: SafeVaultEncryptedBackup['preferences'] | undefined;
    if (obj.preferences && typeof obj.preferences === 'object') {
      const rawPrefs = obj.preferences as Record<string, unknown>;
      prefs = {};
      if (typeof rawPrefs.theme === 'string' && ALLOWED_THEMES.includes(rawPrefs.theme as ThemeId)) {
        prefs.theme = rawPrefs.theme as ThemeId;
      }
      if (typeof rawPrefs.autoLockMinutes === 'number' && Number.isFinite(rawPrefs.autoLockMinutes) && rawPrefs.autoLockMinutes >= 0 && rawPrefs.autoLockMinutes <= 120) {
        prefs.autoLockMinutes = Math.round(rawPrefs.autoLockMinutes);
      }
      if (typeof rawPrefs.clearClipboardSeconds === 'number' && Number.isFinite(rawPrefs.clearClipboardSeconds) && rawPrefs.clearClipboardSeconds >= 0 && rawPrefs.clearClipboardSeconds <= 600) {
        prefs.clearClipboardSeconds = Math.round(rawPrefs.clearClipboardSeconds);
      }
      if (typeof rawPrefs.maskPasswordsByDefault === 'boolean') {
        prefs.maskPasswordsByDefault = rawPrefs.maskPasswordsByDefault;
      }
    }

    return {
      backup: {
        format: 'safevault-encrypted-backup',
        formatVersion: 1,
        appVersion: typeof obj.appVersion === 'string' ? obj.appVersion : '未知版本',
        exportedAt: typeof obj.exportedAt === 'number' ? obj.exportedAt : Date.now(),
        exportedAtISO: typeof obj.exportedAtISO === 'string' ? obj.exportedAtISO : '',
        container: obj.container,
        preferences: prefs,
      },
    };
  }

  // 相容直接備份的原始 EncryptedContainer JSON
  if (isValidContainer(obj)) {
    return {
      backup: {
        format: 'safevault-encrypted-backup',
        formatVersion: 1,
        appVersion: '相容容器',
        exportedAt: typeof obj.timestamp === 'number' ? obj.timestamp : Date.now(),
        exportedAtISO: '',
        container: obj,
      },
    };
  }

  return {
    backup: null,
    error: '這不是 SafeVault 加密備份檔（請選擇副檔名為 .safevault.json 的檔案）',
  };
}

/**
 * 使用使用者輸入的備份主密碼解密驗證備份容器
 */
export async function decryptEncryptedBackup(
  backup: SafeVaultEncryptedBackup,
  backupPassword: string
): Promise<{ key: CryptoKey; payload: VaultPayload } | null> {
  const { container } = backup;
  const candidates = Array.from(
    new Set([
      container.iterations || DEFAULT_PBKDF2_ITERATIONS,
      DEFAULT_PBKDF2_ITERATIONS,
      LEGACY_PBKDF2_ITERATIONS,
    ])
  );

  for (const iter of candidates) {
    try {
      const salt = hexToBuffer(container.salt);
      const key = await deriveKeyFromPassword(backupPassword, salt, iter);
      const plaintext = await decryptAESGCM(container.ciphertext, container.iv, key);
      const parsed = JSON.parse(plaintext) as Partial<VaultPayload>;

      if (!parsed || !Array.isArray(parsed.items)) {
        return null;
      }

      const payload: VaultPayload = {
        items: parsed.items
          .filter(item => item && typeof item === 'object' && typeof item.id === 'string' && item.id.trim().length > 0)
          .map(item => ({
            ...item,
            id: item.id.trim(),
            title: typeof item.title === 'string' ? item.title : '未命名單元',
            category: typeof item.category === 'string' ? item.category : '未分類',
            account: typeof item.account === 'string' ? item.account : '',
            password: typeof item.password === 'string' ? item.password : '',
            fields: Array.isArray(item.fields) ? item.fields : [],
            notes: typeof item.notes === 'string' ? item.notes : '',
            createdAt: typeof item.createdAt === 'number' && Number.isFinite(item.createdAt) ? item.createdAt : Date.now(),
            updatedAt: typeof item.updatedAt === 'number' && Number.isFinite(item.updatedAt) ? item.updatedAt : Date.now(),
          })),
        templates: Array.isArray(parsed.templates) && parsed.templates.length > 0
          ? parsed.templates
          : DEFAULT_TEMPLATES,
        snippets: Array.isArray(parsed.snippets) && parsed.snippets.length > 0
          ? parsed.snippets
          : DEFAULT_SNIPPETS,
        recentlyDeleted: Array.isArray(parsed.recentlyDeleted) ? parsed.recentlyDeleted : [],
      };

      return { key, payload };
    } catch {
      // try next iteration candidate
    }
  }

  return null;
}

/**
 * 安全合併兩份 VaultPayload（相同 ID 保留 updatedAt 較新者，不會遺失現有資料）
 */
export function mergeVaultPayloads(
  local: VaultPayload,
  incoming: VaultPayload
): {
  merged: VaultPayload;
  addedItems: number;
  updatedItems: number;
} {
  const itemMap = new Map(local.items.map(item => [item.id, item]));
  let addedItems = 0;
  let updatedItems = 0;

  for (const item of incoming.items) {
    const existing = itemMap.get(item.id);
    if (!existing) {
      itemMap.set(item.id, item);
      addedItems += 1;
    } else if ((item.updatedAt || 0) > (existing.updatedAt || 0)) {
      itemMap.set(item.id, item);
      updatedItems += 1;
    }
  }

  const templateMap = new Map((local.templates || []).map(t => [t.id, t]));
  for (const t of incoming.templates || []) {
    if (!templateMap.has(t.id)) templateMap.set(t.id, t);
  }

  const snippetMap = new Map((local.snippets || []).map(s => [s.id, s]));
  for (const s of incoming.snippets || []) {
    if (!snippetMap.has(s.id)) snippetMap.set(s.id, s);
  }

  const deletedMap = new Map((local.recentlyDeleted || []).map(d => [d.item.id, d]));
  for (const d of incoming.recentlyDeleted || []) {
    if (!deletedMap.has(d.item.id) && !itemMap.has(d.item.id)) {
      deletedMap.set(d.item.id, d);
    }
  }

  return {
    merged: {
      items: Array.from(itemMap.values()),
      templates: Array.from(templateMap.values()),
      snippets: Array.from(snippetMap.values()),
      recentlyDeleted: Array.from(deletedMap.values()),
    },
    addedItems,
    updatedItems,
  };
}
