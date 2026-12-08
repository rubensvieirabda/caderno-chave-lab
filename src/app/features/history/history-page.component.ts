import { Clipboard } from '@angular/cdk/clipboard';
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { RouterLink } from '@angular/router';
import { DateTime } from 'luxon';
import { CatalogService, SessionStoreService } from '../../data';
import type { AttemptRecord, AuditableStatus } from '../../domain/models';
import { HlmBadgeDirective } from '../../ui/helm/hlm-badge.directive';
import { HlmButtonDirective } from '../../ui/helm/hlm-button.directive';
import { HlmCardDirective } from '../../ui/helm/hlm-card.directive';
import { getStatusMeta } from '../../ui/status-meta';

type HistoryFilter = 'all' | AuditableStatus;

@Component({
  selector: 'ccl-history-page',
  standalone: true,
  imports: [RouterLink, MatSnackBarModule, HlmBadgeDirective, HlmButtonDirective, HlmCardDirective],
  template: `
    <section class="space-y-5" aria-labelledby="history-heading">
      <div hlmCard class="space-y-4">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div>
            <span hlmBadge variant="neutral">HISTÓRICO LOCAL · CHAVE_LAB::V1::SESSION</span>
            <h1 id="history-heading" class="text-lg font-bold mt-2">Tentativas da Sessão</h1>
            <p class="text-xs text-[var(--ink-muted)] mt-1">
              Token da sessão: <code>{{ sessionToken() }}</code> · Somente auditorias concluídas entram no histórico (leituras inconclusivas são descartadas).
            </p>
          </div>
          <div class="flex flex-wrap gap-2">
            <button
              type="button"
              hlmBtn
              variant="outline"
              size="sm"
              data-testid="history-copy-json"
              (click)="copyJson()"
            >
              Copiar JSON
            </button>
            <button
              type="button"
              hlmBtn
              variant="outline"
              size="sm"
              data-testid="history-export-json"
              (click)="exportJson()"
            >
              Exportar JSON
            </button>
            <a hlmBtn variant="default" size="sm" routerLink="/">Catálogo</a>
          </div>
        </div>

        <div class="grid gap-3 sm:grid-cols-3">
          <div hlmCard padding="sm" class="space-y-1">
            <span class="text-[11px] text-[var(--ink-muted)]">Total auditado</span>
            <p class="text-xl font-bold" data-testid="history-total-count">{{ attempts().length }}</p>
          </div>
          <div hlmCard padding="sm" class="space-y-1">
            <span class="text-[11px] text-[var(--ink-muted)]">Chaves completas</span>
            <p class="text-xl font-bold">{{ completeCount() }}</p>
          </div>
          <div hlmCard padding="sm" class="space-y-1">
            <span class="text-[11px] text-[var(--ink-muted)]">Similaridade estrutural média</span>
            <p class="text-xl font-bold">{{ avgSimilarityPct() }}%</p>
          </div>
        </div>

        <div class="flex flex-wrap items-end justify-between gap-3">
          <div class="space-y-1">
            <label for="history-status-filter" class="block text-xs font-bold">
              Filtrar por resultado
            </label>
            <select
              id="history-status-filter"
              class="rounded border border-[var(--input)] bg-[var(--surface)] px-3 py-1.5 text-xs text-[var(--ink-main)]"
              [value]="statusFilter()"
              (change)="onFilterChange($event)"
            >
              <option value="all">Todos ({{ attempts().length }})</option>
              <option value="CHAVE_COMPLETA">Chave completa</option>
              <option value="APROXIMACAO_METODO">Aproximação no método</option>
              <option value="RESULTADO_SEM_CHAVE">Resultado sem chave</option>
              <option value="ERRO_NO_ALGORITMO">Erro no algoritmo</option>
            </select>
          </div>

          @if (exportMessage()) {
            <p role="status" class="text-xs text-[var(--ink-muted)]">
              {{ exportMessage() }}
            </p>
          }
        </div>

        @if (filteredAttempts().length === 0) {
          <div class="p-6 text-center rounded border border-[var(--border-tech)] text-xs text-[var(--ink-muted)] space-y-2">
            <p>Nenhuma tentativa auditada registrada com esse filtro.</p>
            <a hlmBtn variant="outline" size="sm" routerLink="/">Escolher um exercício no catálogo</a>
          </div>
        } @else {
          <div class="space-y-3" data-testid="history-list">
            @for (attempt of filteredAttempts(); track attempt.attemptId) {
              <article
                hlmCard
                padding="sm"
                class="flex flex-wrap items-center justify-between gap-3"
                [attr.data-testid]="'history-item-' + attempt.attemptId"
              >
                <div class="space-y-1.5">
                  <div class="flex flex-wrap items-center gap-2">
                    <span hlmBadge variant="accent">{{ attempt.questionId }}</span>
                    <span hlmBadge [variant]="statusMeta(attempt.status).badgeVariant">
                      {{ statusMeta(attempt.status).label }}
                    </span>
                    <span class="text-[11px] text-[var(--ink-muted)]">
                      {{ formatTimestamp(attempt.createdAt) }}
                    </span>
                  </div>
                  <p class="text-xs font-bold">
                    Esperado: {{ questionExpr(attempt.questionId) }} · Lido:
                    {{ attempt.extractedMath.dividend || '?' }} ÷ {{ attempt.extractedMath.divisor || '?' }}
                    = {{ attempt.extractedMath.quotient || '?' }}
                    (resto {{ attempt.extractedMath.finalRemainder || '?' }})
                  </p>
                  <p class="text-[11px] text-[var(--ink-muted)]">
                    Cascata lida: [{{ formatCascade(attempt) }}] · Similaridade estrutural:
                    {{ Math.round(attempt.structuralSimilarity * 100) }}%
                  </p>
                </div>

                <a
                  hlmBtn
                  variant="outline"
                  size="sm"
                  [routerLink]="['/exercicios', attempt.questionId]"
                >
                  Reabrir {{ attempt.questionId }}
                </a>
              </article>
            }
          </div>
        }
      </div>
    </section>
  `
})
export class HistoryPageComponent implements OnInit {
  protected readonly Math = Math;
  private readonly sessionStore = inject(SessionStoreService);
  private readonly catalog = inject(CatalogService);
  private readonly clipboard = inject(Clipboard);
  private readonly snackBar = inject(MatSnackBar);

  readonly attempts = this.sessionStore.attempts;
  readonly sessionToken = this.sessionStore.sessionToken;
  readonly statusFilter = signal<HistoryFilter>('all');
  readonly exportMessage = signal<string | null>(null);

  readonly completeCount = computed(
    () => this.attempts().filter((a) => a.status === 'CHAVE_COMPLETA').length
  );

  readonly avgSimilarityPct = computed(() => {
    const list = this.attempts();
    if (list.length === 0) return 0;
    const sum = list.reduce((acc, a) => acc + (a.structuralSimilarity || 0), 0);
    return Math.round((sum / list.length) * 100);
  });

  readonly filteredAttempts = computed<AttemptRecord[]>(() => {
    const f = this.statusFilter();
    const list = this.attempts().slice().reverse();
    return f === 'all' ? list : list.filter((a) => a.status === f);
  });

  ngOnInit(): void {
    void this.catalog.ensureLoaded();
  }

  onFilterChange(event: Event): void {
    this.statusFilter.set((event.target as HTMLSelectElement).value as HistoryFilter);
  }

  questionExpr(questionId: string): string {
    const q = this.catalog.getQuestionById(questionId);
    return q ? `${q.dividend} ÷ ${q.divisor}` : questionId;
  }

  formatCascade(attempt: AttemptRecord): string {
    if (attempt.extractedMath.rawCascadeRows?.length) {
      return attempt.extractedMath.rawCascadeRows.join(' · ');
    }
    return attempt.extractedMath.cascadeSteps
      .map((s) => `${s.partialDividend}/${s.partialRemainder}`)
      .join(' · ');
  }

  formatTimestamp(iso: string): string {
    const dt = DateTime.fromISO(iso).setLocale('pt-BR');
    if (!dt.isValid) return iso;
    const formatted = dt.toLocaleString(DateTime.DATETIME_SHORT);
    const relative = dt.toRelative();
    return relative ? `${formatted} (${relative})` : formatted;
  }

  statusMeta(status: AuditableStatus) {
    return getStatusMeta(status);
  }

  copyJson(): void {
    const ok = this.clipboard.copy(this.sessionStore.buildExportPayload());
    const msg = ok
      ? 'JSON da sessão copiado para a área de transferência.'
      : 'Não foi possível copiar o JSON neste navegador.';
    this.exportMessage.set(msg);
    this.snackBar.open(msg, 'Fechar', { duration: 2800 });
  }

  exportJson(): void {
    const filename = this.sessionStore.exportSessionJson();
    const msg = `Exportação concluída: ${filename}`;
    this.exportMessage.set(msg);
    this.snackBar.open(msg, 'Fechar', { duration: 2800 });
  }
}
