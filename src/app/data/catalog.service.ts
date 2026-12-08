import { DOCUMENT } from '@angular/common';
import { Injectable, inject, signal } from '@angular/core';
import type { SqlJsConfig, SqlJsDatabase, SqlJsStatic } from 'sql.js';
import { buildBrazilianChaveTree } from '../domain/chave-engine';
import type {
  ExpectedChaveTree,
  FeedbackDefinition,
  LevelDefinition,
  QuestionDefinition,
  QuestionMode,
  ReferenceVector
} from '../domain/models';

export interface CatalogSnapshot {
  levels: LevelDefinition[];
  questions: QuestionDefinition[];
  feedbackCatalog: FeedbackDefinition[];
  treesByQuestionId: Map<string, ExpectedChaveTree>;
  metadata: Record<string, string>;
}

function rowsToObjects<T>(result: { columns: string[]; values: unknown[][] } | undefined): T[] {
  if (!result) return [];
  return result.values.map((row) => {
    const obj: Record<string, unknown> = {};
    result.columns.forEach((col, i) => {
      obj[col] = row[i];
    });
    return obj as T;
  });
}

export type InitSqlJsFn = (config?: SqlJsConfig) => Promise<SqlJsStatic>;

let browserSqlJsPromise: Promise<InitSqlJsFn> | null = null;

function loadBrowserSqlJs(doc: Document, scriptUrl: string): Promise<InitSqlJsFn> {
  const g = globalThis as unknown as { initSqlJs?: InitSqlJsFn };
  if (typeof g.initSqlJs === 'function') {
    return Promise.resolve(g.initSqlJs);
  }
  if (!browserSqlJsPromise) {
    browserSqlJsPromise = new Promise<InitSqlJsFn>((resolve, reject) => {
      const script = doc.createElement('script');
      script.src = scriptUrl;
      script.async = true;
      script.onload = () => {
        if (typeof g.initSqlJs === 'function') {
          resolve(g.initSqlJs);
        } else {
          browserSqlJsPromise = null;
          reject(new Error('Runtime SQLite WASM carregado sem símbolo global initSqlJs.'));
        }
      };
      script.onerror = () => {
        browserSqlJsPromise = null;
        reject(new Error(`Falha ao carregar runtime SQLite local (${scriptUrl}).`));
      };
      doc.head.appendChild(script);
    });
  }
  return browserSqlJsPromise;
}

/**
 * Decodifica o banco SQLite WASM (`caderno_chave.db`) a partir de bytes em memória,
 * mantendo paridade determinística com `content/catalog.json` e `scripts/seed-db.mjs`.
 */
export async function readCatalogFromSqliteBytes(
  dbBytes: Uint8Array,
  wasmUrl?: string,
  initSqlJsOverride?: InitSqlJsFn
): Promise<CatalogSnapshot> {
  const loader =
    initSqlJsOverride ??
    ((globalThis as unknown as { initSqlJs?: InitSqlJsFn }).initSqlJs as InitSqlJsFn | undefined);
  if (typeof loader !== 'function') {
    throw new Error('Função initSqlJs indisponível para inicializar SQLite WASM.');
  }
  const SQL = await loader(
    wasmUrl ? { locateFile: () => wasmUrl } : undefined
  );
  const db: SqlJsDatabase = new SQL.Database(dbBytes);
  try {
    const levels = rowsToObjects<LevelDefinition>(
      db.exec('SELECT id, slug, title, description, pedagogical_focus, order_index FROM levels ORDER BY order_index ASC')[0]
    );

    const feedbackCatalog = rowsToObjects<FeedbackDefinition>(
      db.exec('SELECT code, severity, title, guidance_template FROM feedback_catalog ORDER BY code ASC')[0]
    );

    const rawQuestions = rowsToObjects<{
      id: string;
      level_id: number;
      mode: QuestionMode;
      dividend_display: string;
      divisor_display: string;
      expected_quotient: string;
      expected_remainder: string;
      is_exact: number;
      expected_chave_tree_json: string;
      reference_vector_json: string;
      trap_tags_json: string;
    }>(
      db.exec(
        'SELECT id, level_id, mode, dividend_display, divisor_display, expected_quotient, expected_remainder, is_exact, expected_chave_tree_json, reference_vector_json, trap_tags_json FROM questions ORDER BY id ASC'
      )[0]
    );

    const metadataRows = rowsToObjects<{ key: string; value: string }>(
      db.exec('SELECT key, value FROM db_metadata')[0]
    );
    const metadata: Record<string, string> = {};
    for (const row of metadataRows) {
      metadata[row.key] = row.value;
    }

    const questions: QuestionDefinition[] = [];
    const treesByQuestionId = new Map<string, ExpectedChaveTree>();

    for (const row of rawQuestions) {
      const traps = JSON.parse(row.trap_tags_json) as string[];
      const referenceVector = JSON.parse(row.reference_vector_json) as ReferenceVector;
      const computedTree = buildBrazilianChaveTree(
        row.dividend_display,
        row.divisor_display,
        row.mode
      );
      computedTree.referenceVector = referenceVector;

      questions.push({
        id: row.id,
        level_id: row.level_id,
        mode: row.mode,
        dividend: row.dividend_display,
        divisor: row.divisor_display,
        traps,
        expectedQuotient: row.expected_quotient,
        expectedRemainder: row.expected_remainder,
        isExact: row.is_exact === 1
      });
      treesByQuestionId.set(row.id, computedTree);
    }

    return {
      levels,
      questions,
      feedbackCatalog,
      treesByQuestionId,
      metadata
    };
  } finally {
    db.close();
  }
}

@Injectable({ providedIn: 'root' })
export class CatalogService {
  private readonly doc = inject(DOCUMENT);
  private loadPromise: Promise<void> | null = null;

  readonly loaded = signal(false);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  readonly levels = signal<LevelDefinition[]>([]);
  readonly questions = signal<QuestionDefinition[]>([]);
  readonly feedbackCatalog = signal<FeedbackDefinition[]>([]);
  readonly metadata = signal<Record<string, string>>({});

  private treesByQuestionId = new Map<string, ExpectedChaveTree>();

  ensureLoaded(): Promise<void> {
    if (this.loaded()) return Promise.resolve();
    if (this.loadPromise) return this.loadPromise;

    this.loading.set(true);
    this.error.set(null);

    this.loadPromise = (async () => {
      const baseUri = this.doc.baseURI || '/';
      const dbUrl = new URL('data/caderno_chave.db', baseUri).toString();
      const wasmUrl = new URL('wasm/sql-wasm.wasm', baseUri).toString();
      const scriptUrl = new URL('wasm/sql-wasm.js', baseUri).toString();

      const [response, initFn] = await Promise.all([
        fetch(dbUrl, { cache: 'no-store' }),
        loadBrowserSqlJs(this.doc, scriptUrl)
      ]);
      if (!response.ok) {
        throw new Error(`Falha ao carregar catálogo SQLite (HTTP ${response.status}).`);
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      const snapshot = await readCatalogFromSqliteBytes(bytes, wasmUrl, initFn);

      this.levels.set(snapshot.levels);
      this.questions.set(snapshot.questions);
      this.feedbackCatalog.set(snapshot.feedbackCatalog);
      this.metadata.set(snapshot.metadata);
      this.treesByQuestionId = snapshot.treesByQuestionId;
      this.loaded.set(true);
    })()
      .catch((err: unknown) => {
        this.loadPromise = null;
        this.error.set(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        this.loading.set(false);
      });

    return this.loadPromise;
  }

  getQuestionById(id: string): QuestionDefinition | undefined {
    return this.questions().find((q) => q.id === id);
  }

  getTreeForQuestion(question: QuestionDefinition): ExpectedChaveTree {
    return (
      this.treesByQuestionId.get(question.id) ??
      buildBrazilianChaveTree(question.dividend, question.divisor, question.mode)
    );
  }
}
