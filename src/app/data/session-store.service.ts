import { DOCUMENT } from '@angular/common';
import { Injectable, computed, inject, signal } from '@angular/core';
import type { AttemptRecord, AuditableStatus, SessionData } from '../domain/models';
import { THEME_STORAGE_KEY } from '../ui/tokens/theme.service';

export const SESSION_STORAGE_KEY = 'chave_lab::v1::session';
export const PREFERENCES_STORAGE_KEY = 'chave_lab::v2::preferences';

/** Chaves exclusivas do Caderno Chave Lab; outros apps na mesma origem são preservados. */
export const KNOWN_APP_STORAGE_KEYS: readonly string[] = [
  SESSION_STORAGE_KEY,
  THEME_STORAGE_KEY,
  PREFERENCES_STORAGE_KEY
];

const AUDITABLE_STATUSES = new Set<AuditableStatus>([
  'CHAVE_COMPLETA',
  'APROXIMACAO_METODO',
  'RESULTADO_SEM_CHAVE',
  'ERRO_NO_ALGORITMO'
]);

function generateUuid(win: Window | null): string {
  if (win?.crypto && typeof win.crypto.randomUUID === 'function') {
    return win.crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function isValidAttemptRecord(raw: unknown): raw is AttemptRecord {
  if (!raw || typeof raw !== 'object') return false;
  const r = raw as Partial<AttemptRecord>;
  return (
    typeof r.attemptId === 'string' &&
    typeof r.questionId === 'string' &&
    typeof r.status === 'string' &&
    AUDITABLE_STATUSES.has(r.status as AuditableStatus) &&
    typeof r.structuralSimilarity === 'number' &&
    typeof r.createdAt === 'string' &&
    !!r.extractedMath &&
    typeof r.extractedMath === 'object'
  );
}

/**
 * Migra e valida sessões v1 do legado (`chave_lab::v1::session`), descartando
 * eventuais registros corrompidos ou não auditáveis.
 */
export function parseOrCreateSession(rawJson: string | null, win: Window | null): {
  session: SessionData;
  isNew: boolean;
} {
  if (rawJson) {
    try {
      const parsed = JSON.parse(rawJson) as Partial<SessionData>;
      if (
        parsed &&
        parsed.schemaVersion === 1 &&
        typeof parsed.sessionToken === 'string' &&
        parsed.sessionToken.length > 0 &&
        Array.isArray(parsed.attempts)
      ) {
        const migratedAttempts = parsed.attempts.filter(isValidAttemptRecord);
        return {
          session: {
            schemaVersion: 1,
            sessionToken: parsed.sessionToken,
            createdAt: typeof parsed.createdAt === 'string' ? parsed.createdAt : new Date().toISOString(),
            attempts: migratedAttempts
          },
          isNew: false
        };
      }
    } catch {
      // Fallback para sessão limpa em caso de JSON inválido.
    }
  }

  return {
    session: {
      schemaVersion: 1,
      sessionToken: generateUuid(win),
      createdAt: new Date().toISOString(),
      attempts: []
    },
    isNew: true
  };
}

export interface RecordAttemptOutcome {
  saved: boolean;
  duplicate: boolean;
  error?: string;
}

@Injectable({ providedIn: 'root' })
export class SessionStoreService {
  private readonly doc = inject(DOCUMENT);
  private readonly _session = signal<SessionData>({
    schemaVersion: 1,
    sessionToken: '',
    createdAt: '',
    attempts: []
  });

  readonly session = this._session.asReadonly();
  readonly attempts = computed(() => this._session().attempts);
  readonly attemptCount = computed(() => this._session().attempts.length);
  readonly sessionToken = computed(() => this._session().sessionToken);

  constructor() {
    this.reloadFromStorage();
  }

  reloadFromStorage(): void {
    const win = this.doc.defaultView;
    let raw: string | null = null;
    try {
      raw = win?.localStorage?.getItem(SESSION_STORAGE_KEY) ?? null;
    } catch {
      raw = null;
    }
    const { session, isNew } = parseOrCreateSession(raw, win);
    this._session.set(session);
    if (isNew) {
      this.persist(session);
    }
  }

  getLatestAttemptForQuestion(questionId: string): AttemptRecord | undefined {
    const list = this._session().attempts;
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].questionId === questionId) return list[i];
    }
    return undefined;
  }

  /**
   * Grava uma tentativa auditada no máximo uma vez por `attemptId` (idempotente
   * contra clique repetido ou resposta atrasada de worker). Nunca grava se
   * `localStorage.setItem` falhar.
   */
  recordAuditedAttempt(record: AttemptRecord): RecordAttemptOutcome {
    if (!AUDITABLE_STATUSES.has(record.status)) {
      return { saved: false, duplicate: false, error: 'Status não auditável não entra no histórico.' };
    }

    const current = this._session();
    if (current.attempts.some((a) => a.attemptId === record.attemptId)) {
      return { saved: true, duplicate: true };
    }

    const next: SessionData = {
      ...current,
      attempts: [...current.attempts, record]
    };

    if (!this.persist(next)) {
      return {
        saved: false,
        duplicate: false,
        error: 'Não foi possível gravar a tentativa no armazenamento local deste navegador.'
      };
    }

    this._session.set(next);
    return { saved: true, duplicate: false };
  }

  buildExportPayload(): string {
    return JSON.stringify(this._session(), null, 2);
  }

  exportSessionJson(): string {
    const payload = this.buildExportPayload();
    const filename = `chave_lab_session_${this._session().sessionToken.slice(0, 8) || 'local'}.json`;
    const win = this.doc.defaultView;
    if (!win || typeof URL.createObjectURL !== 'function') {
      return filename;
    }
    const blob = new Blob([payload], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = this.doc.createElement('a');
    link.href = url;
    link.download = filename;
    this.doc.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    return filename;
  }

  /**
   * Remove exclusivamente as chaves pertencentes ao Caderno Chave Lab (ADR-004),
   * preservando dados de outros aplicativos na mesma origem.
   */
  clearDeviceData(): { removedKeys: string[]; nextSession: SessionData } {
    const win = this.doc.defaultView;
    const removedKeys: string[] = [];

    try {
      const storage = win?.localStorage;
      if (storage) {
        for (const key of KNOWN_APP_STORAGE_KEYS) {
          if (storage.getItem(key) !== null) {
            storage.removeItem(key);
            removedKeys.push(key);
          }
        }
      }
    } catch {
      // Ignore storage errors while resetting in-memory session.
    }

    const fresh: SessionData = {
      schemaVersion: 1,
      sessionToken: generateUuid(win),
      createdAt: new Date().toISOString(),
      attempts: []
    };
    this.persist(fresh);
    this._session.set(fresh);

    return { removedKeys, nextSession: fresh };
  }

  private persist(sessionObj: SessionData): boolean {
    try {
      this.doc.defaultView?.localStorage?.setItem(
        SESSION_STORAGE_KEY,
        JSON.stringify(sessionObj)
      );
      return true;
    } catch {
      return false;
    }
  }
}
