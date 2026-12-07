import { TestBed } from '@angular/core/testing';
import type { AttemptRecord } from '../domain/models';
import { THEME_STORAGE_KEY } from '../ui/tokens/theme.service';
import { SESSION_STORAGE_KEY, SessionStoreService } from './session-store.service';

function makeAttempt(id: string): AttemptRecord {
  return {
    attemptId: id,
    sessionToken: 'legacy-token-123',
    questionId: 'N1-Q02',
    status: 'CHAVE_COMPLETA',
    structuralSimilarity: 1,
    divergenceStep: null,
    feedbackCode: 'CHAVE_EXACT_MATCH',
    quadrantSelected: 'Bloco #1',
    extractedMath: {
      hasChaveGeometry: true,
      dividend: '96',
      divisor: '3',
      quotient: '32',
      finalRemainder: '0',
      cascadeSteps: [
        { partialDividend: '9', subtractedProduct: '9', partialRemainder: '0' },
        { partialDividend: '06', subtractedProduct: '6', partialRemainder: '0' }
      ]
    },
    vectorPaths: [],
    createdAt: '2026-12-07T19:00:00.000Z'
  };
}

describe('SessionStoreService (Etapa 2)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('importa e preserva sessão legada v1 e exporta JSON compatível', () => {
    const legacy = {
      schemaVersion: 1,
      sessionToken: 'legacy-token-123',
      createdAt: '2026-12-07T18:00:00.000Z',
      attempts: [makeAttempt('att-1')]
    };
    localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(legacy));

    const store = TestBed.runInInjectionContext(() => new SessionStoreService());
    expect(store.sessionToken()).toBe('legacy-token-123');
    expect(store.attemptCount()).toBe(1);
    expect(store.getLatestAttemptForQuestion('N1-Q02')?.extractedMath.cascadeSteps[1].partialDividend).toBe('06');

    const exported = JSON.parse(store.buildExportPayload());
    expect(exported.attempts).toHaveLength(1);
    expect(exported.sessionToken).toBe('legacy-token-123');
  });

  it('grava tentativa auditada no máximo uma vez (idempotência) e trata falha de armazenamento', () => {
    const store = TestBed.runInInjectionContext(() => new SessionStoreService());
    const att = makeAttempt('att-dup');

    const first = store.recordAuditedAttempt(att);
    expect(first.saved).toBe(true);
    expect(first.duplicate).toBe(false);
    expect(store.attemptCount()).toBe(1);

    // Clique repetido / resposta duplicada de worker não duplica
    const second = store.recordAuditedAttempt(att);
    expect(second.saved).toBe(true);
    expect(second.duplicate).toBe(true);
    expect(store.attemptCount()).toBe(1);

    // Falha de gravação no localStorage não entra no histórico em memória
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    const failed = store.recordAuditedAttempt(makeAttempt('att-fail'));
    expect(failed.saved).toBe(false);
    expect(store.attemptCount()).toBe(1);
    setItemSpy.mockRestore();
  });

  it('limpa apenas as chaves conhecidas do app e preserva dados de outros projetos na origem', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    localStorage.setItem('other_project::token', 'keep-me-safe');

    const store = TestBed.runInInjectionContext(() => new SessionStoreService());
    store.recordAuditedAttempt(makeAttempt('att-clear'));
    expect(store.attemptCount()).toBe(1);

    const { removedKeys, nextSession } = store.clearDeviceData();
    expect(removedKeys).toContain(SESSION_STORAGE_KEY);
    expect(removedKeys).toContain(THEME_STORAGE_KEY);
    expect(nextSession.attempts).toEqual([]);
    expect(localStorage.getItem('other_project::token')).toBe('keep-me-safe');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
  });
});
