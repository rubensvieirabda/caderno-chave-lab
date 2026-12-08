import {
  APP_BUILD_STORAGE_KEY,
  APP_BUILD_VERSION,
  isAppOwnedStorageKey,
  prepareCleanAppStartup
} from './startup-cleanup';

describe('StartupCleanup (Splashscreen e limpeza de versão)', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it('identifica apenas chaves pertencentes ao Caderno Chave Lab', () => {
    expect(isAppOwnedStorageKey('chave_lab::v1::session')).toBe(true);
    expect(isAppOwnedStorageKey('chave_lab::v1::theme')).toBe(true);
    expect(isAppOwnedStorageKey('ccl::old_cache')).toBe(true);
    expect(isAppOwnedStorageKey('other_app::state')).toBe(false);
  });

  it('limpa versões anteriores e caches mantendo chaves de outros aplicativos', async () => {
    localStorage.setItem(APP_BUILD_STORAGE_KEY, '2026-12-07-old');
    localStorage.setItem('chave_lab::v1::session', '{"old":true}');
    localStorage.setItem('chave_lab::v1::theme', 'dark');
    localStorage.setItem('other_app::state', 'preservar');
    sessionStorage.setItem('ccl::stale_flag', '1');

    const deletedCaches: string[] = [];
    const unregisteredCalls: number[] = [];
    const mockWin = {
      localStorage,
      sessionStorage,
      location: { reload: vi.fn() },
      caches: {
        keys: async () => ['ccl-old-v1', 'ngsw:active'],
        delete: async (k: string) => {
          deletedCaches.push(k);
          return true;
        }
      },
      navigator: {
        serviceWorker: {
          getRegistrations: async () => [
            {
              unregister: async () => {
                unregisteredCalls.push(1);
                return true;
              }
            }
          ]
        }
      }
    } as unknown as Window;

    const statuses: string[] = [];
    const report = await prepareCleanAppStartup({
      win: mockWin,
      version: APP_BUILD_VERSION,
      onStatus: (msg) => statuses.push(msg),
      minDisplayMs: 0
    });

    expect(report.upgraded).toBe(true);
    expect(report.previousVersion).toBe('2026-12-07-old');
    expect(report.removedStorageKeys).toContain('chave_lab::v1::session');
    expect(report.removedStorageKeys).toContain('chave_lab::v1::theme');
    expect(report.removedStorageKeys).toContain('ccl::stale_flag');
    expect(report.deletedCaches).toBe(2);
    expect(deletedCaches).toEqual(['ccl-old-v1', 'ngsw:active']);
    expect(report.unregisteredWorkers).toBe(1);
    expect(report.reloadedForCleanState).toBe(true);
    expect(unregisteredCalls).toHaveLength(1);
    expect(localStorage.getItem(APP_BUILD_STORAGE_KEY)).toBe(APP_BUILD_VERSION);
    expect(localStorage.getItem('chave_lab::v1::session')).toBeNull();
    expect(localStorage.getItem('other_app::state')).toBe('preservar');
    expect(statuses.length).toBeGreaterThanOrEqual(2);
  });

  it('preserva sessão e tema atuais quando a versão já está atualizada', async () => {
    localStorage.setItem(APP_BUILD_STORAGE_KEY, APP_BUILD_VERSION);
    localStorage.setItem('chave_lab::v1::session', '{"schemaVersion":1,"sessionToken":"ok","attempts":[]}');
    localStorage.setItem('chave_lab::v1::theme', 'dark');

    const mockWin = {
      localStorage,
      sessionStorage,
      location: { reload: vi.fn() },
      navigator: {}
    } as unknown as Window;

    const report = await prepareCleanAppStartup({
      win: mockWin,
      version: APP_BUILD_VERSION,
      minDisplayMs: 0
    });

    expect(report.upgraded).toBe(false);
    expect(report.removedStorageKeys).toEqual([]);
    expect(localStorage.getItem('chave_lab::v1::session')).toContain('"ok"');
    expect(localStorage.getItem('chave_lab::v1::theme')).toBe('dark');
  });
});
