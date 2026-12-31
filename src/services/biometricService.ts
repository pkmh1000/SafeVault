/**
 * 生物辨識 (原生 Android Keystore / iOS Keychain + 瀏覽器 WebAuthn) 與 Email 救援服務
 * 100% 離線運作，免雲端伺服器
 */

import { Capacitor } from '@capacitor/core';
import {
  NativeBiometric,
  AccessControl,
  BiometricAuthError,
} from '@capgo/capacitor-native-biometric';
import {
  bufferToHex,
  hexToBuffer,
  generateSalt,
  deriveKeyFromPassword,
  encryptAESGCM,
  decryptAESGCM,
  sha256,
  DEFAULT_PBKDF2_ITERATIONS,
  LEGACY_PBKDF2_ITERATIONS,
} from './cryptoService';

const NATIVE_BIO_SERVER = 'com.safevault.offline.master';

const STORAGE_KEYS = {
  BIO_NATIVE_ENABLED: 'safevault_bio_native_enabled_v1',
  BIO_CREDENTIAL_ID: 'safevault_bio_cred_id_v1',
  BIO_ENCRYPTED_MASTER: 'safevault_bio_encrypted_master_v1',
  BIO_SALT: 'safevault_bio_salt_v1',
  EMAIL_RECOVERY_CONTAINER: 'safevault_email_recovery_v1',
};

export interface BiometricsSupportStatus {
  supported: boolean;
  native: boolean;
  reason?: string;
}

// 判斷目前是否運行在 Capacitor 原生 App（獨立 APK / iOS App）
export function isNativeBiometricsMode(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

function clearLegacyWebBioStorage(): void {
  localStorage.removeItem(STORAGE_KEYS.BIO_CREDENTIAL_ID);
  localStorage.removeItem(STORAGE_KEYS.BIO_SALT);
  localStorage.removeItem(STORAGE_KEYS.BIO_ENCRYPTED_MASTER);
}

// 詳細檢查此裝置是否支援生物辨識，並回傳不支援的具體原因
export async function getBiometricsSupportStatus(): Promise<BiometricsSupportStatus> {
  if (isNativeBiometricsMode()) {
    try {
      const result = await NativeBiometric.isAvailable({ useFallback: false });
      if (result.isAvailable && result.strongBiometryIsAvailable) {
        return { supported: true, native: true };
      }
      if (result.isAvailable && !result.strongBiometryIsAvailable) {
        return {
          supported: false,
          native: true,
          reason: '硬體金鑰保護需要「指紋」等強等級生物辨識；請先至手機系統設定新增指紋。',
        };
      }
      switch (result.errorCode) {
        case BiometricAuthError.BIOMETRICS_NOT_ENROLLED:
          return {
            supported: false,
            native: true,
            reason: '尚未在手機系統設定中註冊指紋或生物辨識，請先新增後再啟用。',
          };
        case BiometricAuthError.PASSCODE_NOT_SET:
          return {
            supported: false,
            native: true,
            reason: '尚未設定手機螢幕鎖定（PIN／圖形／密碼），請先設定後再啟用。',
          };
        default:
          return {
            supported: false,
            native: true,
            reason: '此裝置目前不支援或無法使用硬體生物辨識。',
          };
      }
    } catch {
      return {
        supported: false,
        native: true,
        reason: '無法偵測原生生物辨識模組，請確認安裝的是最新版本 APK。',
      };
    }
  }

  if (
    typeof window === 'undefined' ||
    !window.PublicKeyCredential ||
    !PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable
  ) {
    return {
      supported: false,
      native: false,
      reason: '目前瀏覽器環境不支援 WebAuthn 生物辨識（若在內嵌預覽視窗，請改用正式網址開啟）。',
    };
  }
  try {
    const ok = await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
    return ok
      ? { supported: true, native: false }
      : {
          supported: false,
          native: false,
          reason: '裝置未啟用本機生物辨識或目前環境（如內嵌預覽／無痕模式）不支援。',
        };
  } catch {
    return {
      supported: false,
      native: false,
      reason: '無法偵測瀏覽器生物辨識功能。',
    };
  }
}

// 檢查此裝置是否支援生物辨識 (原生 Android Keystore 或瀏覽器 WebAuthn)
export async function isBiometricsSupported(): Promise<boolean> {
  const status = await getBiometricsSupportStatus();
  return status.supported;
}

// 同步檢查是否已設定並啟用生物辨識（原生模式僅檢查布林旗標，主密碼絕不存於 localStorage）
export function isBiometricsConfigured(): boolean {
  if (isNativeBiometricsMode()) {
    return localStorage.getItem(STORAGE_KEYS.BIO_NATIVE_ENABLED) === '1';
  }
  return (
    !!localStorage.getItem(STORAGE_KEYS.BIO_CREDENTIAL_ID) &&
    !!localStorage.getItem(STORAGE_KEYS.BIO_ENCRYPTED_MASTER)
  );
}

// 非同步確認生物辨識憑證是否仍有效（原生模式會向 Android Keystore 核對）
export async function isBiometricsConfiguredAsync(): Promise<boolean> {
  if (isNativeBiometricsMode()) {
    try {
      const { isSaved } = await NativeBiometric.isCredentialsSaved({
        server: NATIVE_BIO_SERVER,
      });
      if (isSaved) {
        localStorage.setItem(STORAGE_KEYS.BIO_NATIVE_ENABLED, '1');
      } else {
        localStorage.removeItem(STORAGE_KEYS.BIO_NATIVE_ENABLED);
      }
      return isSaved;
    } catch {
      return localStorage.getItem(STORAGE_KEYS.BIO_NATIVE_ENABLED) === '1';
    }
  }
  return isBiometricsConfigured();
}

// 註冊生物辨識並加密儲存主密碼
export async function registerBiometrics(masterPassword: string): Promise<boolean> {
  try {
    const supported = await isBiometricsSupported();
    if (!supported) return false;

    // Capacitor 獨立 APK：使用 Android Keystore + BiometricPrompt 硬體級 CryptoObject 綁定
    if (isNativeBiometricsMode()) {
      await NativeBiometric.setCredentials({
        username: 'safevault-owner',
        password: masterPassword,
        server: NATIVE_BIO_SERVER,
        accessControl: AccessControl.BIOMETRY_CURRENT_SET,
        authValidityDuration: 0,
        title: '綁定 SafeVault 生物辨識',
        negativeButtonText: '取消',
        maxAttempts: 3,
      });
      localStorage.setItem(STORAGE_KEYS.BIO_NATIVE_ENABLED, '1');
      clearLegacyWebBioStorage();
      return true;
    }

    const challenge = crypto.getRandomValues(new Uint8Array(32));
    const userId = crypto.getRandomValues(new Uint8Array(16));

    const credential = (await navigator.credentials.create({
      publicKey: {
        challenge,
        rp: {
          name: 'SafeVault 極密私鑰庫',
          id: window.location.hostname || 'localhost',
        },
        user: {
          id: userId,
          name: 'safevault-owner',
          displayName: 'SafeVault Owner',
        },
        pubKeyCredParams: [
          { alg: -7, type: 'public-key' },  // ES256
          { alg: -257, type: 'public-key' }, // RS256
        ],
        authenticatorSelection: {
          authenticatorAttachment: 'platform', // 限制為本機生物辨識 (TouchID / FaceID)
          userVerification: 'required',
        },
        timeout: 60000,
      },
    })) as PublicKeyCredential | null;

    if (!credential) return false;

    const credIdHex = bufferToHex(credential.rawId);
    const salt = generateSalt();
    // 使用憑證 ID 結合本機 Salt 衍生儲存金鑰
    const bioKey = await deriveKeyFromPassword(credIdHex, salt);

    const { ciphertext, iv } = await encryptAESGCM(masterPassword, bioKey);

    localStorage.setItem(STORAGE_KEYS.BIO_CREDENTIAL_ID, credIdHex);
    localStorage.setItem(STORAGE_KEYS.BIO_SALT, bufferToHex(salt));
    localStorage.setItem(
      STORAGE_KEYS.BIO_ENCRYPTED_MASTER,
      JSON.stringify({ ciphertext, iv })
    );

    return true;
  } catch (err) {
    console.warn('Biometrics registration failed or cancelled', err);
    return false;
  }
}

// 透過生物辨識快速解鎖主密碼
export async function authenticateWithBiometrics(): Promise<string | null> {
  try {
    // Capacitor 獨立 APK：每次解鎖皆強制進行即時硬體生物辨識驗證
    if (isNativeBiometricsMode()) {
      const credentials = await NativeBiometric.getSecureCredentials({
        server: NATIVE_BIO_SERVER,
        title: '解鎖 SafeVault 極密私鑰庫',
        subtitle: '請使用指紋驗證身分',
        negativeButtonText: '改用主密碼',
        maxAttempts: 3,
      });
      return credentials?.password || null;
    }

    const credIdHex = localStorage.getItem(STORAGE_KEYS.BIO_CREDENTIAL_ID);
    const bioSaltHex = localStorage.getItem(STORAGE_KEYS.BIO_SALT);
    const encDataStr = localStorage.getItem(STORAGE_KEYS.BIO_ENCRYPTED_MASTER);

    if (!credIdHex || !bioSaltHex || !encDataStr) return null;

    const credIdBuffer = hexToBuffer(credIdHex);
    const challenge = crypto.getRandomValues(new Uint8Array(32));

    const assertion = (await navigator.credentials.get({
      publicKey: {
        challenge,
        rpId: window.location.hostname || 'localhost',
        allowCredentials: [
          {
            id: credIdBuffer as unknown as BufferSource,
            type: 'public-key',
          },
        ],
        userVerification: 'required',
        timeout: 60000,
      },
    })) as PublicKeyCredential | null;

    if (!assertion) return null;

    // 生物辨識通過，使用憑證 ID 解密出主密碼
    const salt = hexToBuffer(bioSaltHex);
    const bioKey = await deriveKeyFromPassword(credIdHex, salt);
    const { ciphertext, iv } = JSON.parse(encDataStr);
    const masterPassword = await decryptAESGCM(ciphertext, iv, bioKey);

    return masterPassword;
  } catch (err: any) {
    // 若系統生物辨識清單有異動導致 Keystore 金鑰失效，自動清除旗標以改用主密碼登入
    const code = Number(err?.code ?? err?.errorCode);
    if (
      isNativeBiometricsMode() &&
      code === BiometricAuthError.NO_PROTECTED_CREDENTIALS_FOUND
    ) {
      localStorage.removeItem(STORAGE_KEYS.BIO_NATIVE_ENABLED);
    }
    console.warn('Biometrics unlock cancelled or failed', err);
    return null;
  }
}

// 清除生物辨識設定
export function disableBiometrics(): void {
  localStorage.removeItem(STORAGE_KEYS.BIO_NATIVE_ENABLED);
  clearLegacyWebBioStorage();
  if (isNativeBiometricsMode()) {
    NativeBiometric.deleteCredentials({ server: NATIVE_BIO_SERVER }).catch(() => {});
  }
}

// 產生隨機 16 碼緊急救援金鑰 (例如: SAFE-8B2F-9C1D-4K7M)
export function generateEmergencyRescueCode(): string {
  const chars = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const segments = [];
  for (let i = 0; i < 3; i++) {
    let seg = '';
    const rand = new Uint8Array(4);
    crypto.getRandomValues(rand);
    for (let j = 0; j < 4; j++) {
      seg += chars[rand[j] % chars.length];
    }
    segments.push(seg);
  }
  return `SAFE-${segments.join('-')}`;
}

// 綁定救援 Email 與生成救援容器
export async function setupEmailRecovery(
  email: string,
  masterPassword: string,
  rescueCode: string
): Promise<void> {
  const normalizedEmail = email.trim().toLowerCase();
  const salt = generateSalt();
  // 救援金鑰結合 email 衍生解密密鑰
  const recoveryPass = `${normalizedEmail}:${rescueCode.trim().toUpperCase()}`;
  const iterations = DEFAULT_PBKDF2_ITERATIONS; // 300,000
  const recoveryKey = await deriveKeyFromPassword(recoveryPass, salt, iterations);

  const { ciphertext, iv } = await encryptAESGCM(masterPassword, recoveryKey);
  const emailHash = await sha256(normalizedEmail);

  const container = {
    emailHash,
    salt: bufferToHex(salt),
    iv,
    ciphertext,
    iterations,
    createdAt: Date.now(),
  };

  localStorage.setItem(STORAGE_KEYS.EMAIL_RECOVERY_CONTAINER, JSON.stringify(container));
}

// 檢查是否已設定 Email 救援
export function isEmailRecoveryConfigured(): boolean {
  return !!localStorage.getItem(STORAGE_KEYS.EMAIL_RECOVERY_CONTAINER);
}

// 使用綁定的 Email 與救援金鑰解鎖並取出主密碼（相容舊版 100,000 次與新版 300,000 次 PBKDF2）
export async function recoverMasterPasswordWithEmail(
  email: string,
  rescueCode: string
): Promise<string | null> {
  const raw = localStorage.getItem(STORAGE_KEYS.EMAIL_RECOVERY_CONTAINER);
  if (!raw) return null;

  try {
    const container = JSON.parse(raw);
    const normalizedEmail = email.trim().toLowerCase();
    const inputEmailHash = await sha256(normalizedEmail);

    if (inputEmailHash !== container.emailHash) {
      return null; // Email 與當初綁定不符
    }

    const salt = hexToBuffer(container.salt);
    const recoveryPass = `${normalizedEmail}:${rescueCode.trim().toUpperCase()}`;
    const candidateIterations = Array.from(
      new Set([
        typeof container.iterations === 'number' ? container.iterations : LEGACY_PBKDF2_ITERATIONS,
        DEFAULT_PBKDF2_ITERATIONS,
        LEGACY_PBKDF2_ITERATIONS,
      ])
    );

    for (const iter of candidateIterations) {
      try {
        const recoveryKey = await deriveKeyFromPassword(recoveryPass, salt, iter);
        const masterPassword = await decryptAESGCM(container.ciphertext, container.iv, recoveryKey);
        return masterPassword;
      } catch {
        // try next iteration candidate
      }
    }

    return null;
  } catch (err) {
    console.error('Email recovery decryption failed', err);
    return null;
  }
}
