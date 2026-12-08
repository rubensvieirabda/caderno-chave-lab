export const APP_BUILD_VERSION = '2026-12-08-notebook-enh-v7';
export const APP_BUILD_STORAGE_KEY = 'chave_lab::v2::app_build';
const SW_RELOAD_GUARD_KEY = 'ccl::reloaded_clean';

const APP_STORAGE_PREFIXES = ['chave_lab::', 'caderno_chave', 'caderno-chave', 'ccl::'] as const;

export interface StartupCleanupReport {
  upgraded: boolean;
  previousVersion: string | null;
  removedStorageKeys: string[];
  unregisteredWorkers: number;
  deletedCaches: number;
  deletedDatabases: number;
  reloadedForCleanState: boolean;
}

/** Retorna verdadeiro apenas para chaves pertencentes ao Caderno Chave Lab. */
export function isAppOwnedStorageKey(key: string): boolean {
  const lower = key.toLowerCase();
  return APP_STORAGE_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

function purgeStorageKeys(storage: Storage | undefined, keepKeys: Set<string>): string[] {
  if (!storage) return [];
  const removed: string[] = [];
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key !== null) keys.push(key);
  }
  for (const key of keys) {
    if (!keepKeys.has(key) && isAppOwnedStorageKey(key)) {
      storage.removeItem(key);
      removed.push(key);
    }
  }
  return removed;
}

async function clearLegacyServiceWorkers(win: Window): Promise<number> {
  const nav = win.navigator as Navigator & {
    serviceWorker?: { getRegistrations?: () => Promise<readonly { unregister: () => Promise<boolean> }[]> };
  };
  if (!nav?.serviceWorker || typeof nav.serviceWorker.getRegistrations !== 'function') {
    return 0;
  }
  const regs = await nav.serviceWorker.getRegistrations();
  let count = 0;
  for (const reg of regs) {
    try {
      if (await reg.unregister()) count++;
    } catch {
      // ignore individual unregister failures
    }
  }
  return count;
}

async function clearLegacyCaches(win: Window): Promise<number> {
  const cacheStorage = win.caches;
  if (!cacheStorage || typeof cacheStorage.keys !== 'function') {
    return 0;
  }
  const names = await cacheStorage.keys();
  let count = 0;
  for (const name of names) {
    try {
      if (await cacheStorage.delete(name)) count++;
    } catch {
      // ignore cache deletion error
    }
  }
  return count;
}

async function clearLegacyIndexedDbs(win: Window): Promise<number> {
  const idb = win.indexedDB as (IDBFactory & { databases?: () => Promise<Array<{ name?: string }>> }) | undefined;
  if (!idb || typeof idb.databases !== 'function' || typeof idb.deleteDatabase !== 'function') {
    return 0;
  }
  const dbs = await idb.databases();
  let count = 0;
  for (const db of dbs) {
    const name = db.name || '';
    if (!isAppOwnedStorageKey(name) && !/chave|caderno/i.test(name)) {
      continue;
    }
    await new Promise<void>((resolve) => {
      const req = idb.deleteDatabase(name);
      req.onsuccess = () => {
        count++;
        resolve();
      };
      req.onerror = () => resolve();
      req.onblocked = () => resolve();
    });
  }
  return count;
}

function withTimeout<T>(promise: Promise<T>, fallback: T, timeoutMs = 1200): Promise<T> {
  return Promise.race([
    promise.catch(() => fallback),
    new Promise<T>((resolve) => setTimeout(() => resolve(fallback), timeoutMs))
  ]);
}

/**
 * Garante inicialização limpa entre versões:
 * - quando a versão muda (ou não existe carimbo desta versão), remove chaves antigas do app
 *   preservando dados de outros apps na mesma origem (ADR-004);
 * - sempre remove Service Workers legados e CacheStorage antigo para evitar mistura de bundles.
 */
export async function prepareCleanAppStartup(options?: {
  win?: Window | null;
  version?: string;
  onStatus?: (message: string) => void;
  minDisplayMs?: number;
}): Promise<StartupCleanupReport> {
  const win = options?.win ?? (typeof window !== 'undefined' ? window : null);
  const targetVersion = options?.version ?? APP_BUILD_VERSION;
  const onStatus = options?.onStatus;
  const startedAt = Date.now();

  if (!win) {
    return {
      upgraded: false,
      previousVersion: null,
      removedStorageKeys: [],
      unregisteredWorkers: 0,
      deletedCaches: 0,
      deletedDatabases: 0,
      reloadedForCleanState: false
    };
  }

  let previousVersion: string | null = null;
  try {
    previousVersion = win.localStorage?.getItem(APP_BUILD_STORAGE_KEY) ?? null;
  } catch {
    previousVersion = null;
  }

  const upgraded = previousVersion !== targetVersion;
  const removedStorageKeys: string[] = [];

  if (upgraded) {
    onStatus?.('Removendo estado de versões anteriores...');
    try {
      removedStorageKeys.push(
        ...purgeStorageKeys(win.localStorage, new Set([APP_BUILD_STORAGE_KEY]))
      );
      removedStorageKeys.push(
        ...purgeStorageKeys(win.sessionStorage, new Set([SW_RELOAD_GUARD_KEY]))
      );
      win.localStorage?.setItem(APP_BUILD_STORAGE_KEY, targetVersion);
    } catch {
      // ignore storage access issues
    }
  } else {
    onStatus?.('Verificando integridade dos caches locais...');
  }

  const [unregisteredWorkers, deletedCaches, deletedDatabases] = await Promise.all([
    withTimeout(clearLegacyServiceWorkers(win), 0),
    withTimeout(clearLegacyCaches(win), 0),
    upgraded ? withTimeout(clearLegacyIndexedDbs(win), 0) : Promise.resolve(0)
  ]);

  let reloadedForCleanState = false;
  if (unregisteredWorkers > 0) {
    try {
      const alreadyReloaded = win.sessionStorage?.getItem(SW_RELOAD_GUARD_KEY) === targetVersion;
      if (!alreadyReloaded && typeof win.location?.reload === 'function') {
        win.sessionStorage?.setItem(SW_RELOAD_GUARD_KEY, targetVersion);
        reloadedForCleanState = true;
        onStatus?.('Reiniciando página sem Service Worker antigo...');
        win.location.reload();
      }
    } catch {
      // ignore reload failures
    }
  } else {
    try {
      win.sessionStorage?.removeItem(SW_RELOAD_GUARD_KEY);
    } catch {
      // ignore
    }
  }

  onStatus?.(
    upgraded
      ? 'Ambiente limpo pronto. Carregando Caderno Chave Lab...'
      : 'Inicializando Caderno Chave Lab...'
  );

  const minMs = options?.minDisplayMs ?? (upgraded ? 320 : 120);
  const elapsed = Date.now() - startedAt;
  if (!reloadedForCleanState && minMs > elapsed) {
    await new Promise<void>((resolve) => setTimeout(resolve, minMs - elapsed));
  }

  return {
    upgraded,
    previousVersion,
    removedStorageKeys,
    unregisteredWorkers,
    deletedCaches,
    deletedDatabases,
    reloadedForCleanState
  };
}
