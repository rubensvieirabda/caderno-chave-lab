import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { RouterLink } from '@angular/router';
import { BrnSeparator } from '@spartan-ng/brain/separator';
import { CatalogService, SessionStoreService } from '../../data';
import type { DiagnosticStatus, LevelDefinition, QuestionDefinition } from '../../domain/models';
import { HlmBadgeDirective } from '../../ui/helm/hlm-badge.directive';
import { HlmButtonDirective } from '../../ui/helm/hlm-button.directive';
import { HlmCardDirective } from '../../ui/helm/hlm-card.directive';
import { InfoDialogComponent } from '../../ui/material/info-dialog.component';
import { getModeMeta, getStatusMeta } from '../../ui/status-meta';

type ModeFilter = 'all' | 'euclidean' | 'decimal' | 'completed' | 'pending';

@Component({
  selector: 'ccl-catalog-page',
  standalone: true,
  imports: [
    RouterLink,
    MatDialogModule,
    BrnSeparator,
    HlmButtonDirective,
    HlmCardDirective,
    HlmBadgeDirective
  ],
  template: `
    <section class="space-y-5" aria-labelledby="catalog-heading">
      <div hlmCard class="space-y-4">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div>
            <span hlmBadge variant="accent">7 NÍVEIS · 28 EXERCÍCIOS LOCAIS</span>
            <h1 id="catalog-heading" class="text-lg font-bold mt-2">
              Catálogo de Exercícios — Método da Chave
            </h1>
            <p class="text-xs text-[var(--ink-muted)] mt-1 max-w-2xl">
              Escolha um problema abaixo, resolva no papel pelo algoritmo brasileiro da divisão e envie uma foto local.
              Todo o processamento (SQLite WASM, OpenCV.js/WASM e ONNX) roda inteiramente no seu dispositivo.
            </p>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <span
              class="text-xs px-2.5 py-1.5 rounded border border-[var(--border-tech)] bg-[var(--muted)] font-semibold"
              data-testid="catalog-progress-pill"
            >
              {{ completedCount() }} de {{ questions().length }} concluídos
            </span>
            <button
              type="button"
              hlmBtn
              variant="outline"
              size="sm"
              data-testid="open-architecture-dialog"
              (click)="openInfo()"
            >
              Sobre o processamento local
            </button>
          </div>
        </div>

        <brn-separator class="block h-px bg-[var(--border-tech)]" />

        @if (catalog.error()) {
          <div
            role="alert"
            class="p-3 rounded border border-rose-600/40 bg-rose-600/10 text-xs flex flex-wrap items-center justify-between gap-2"
          >
            <span>Erro ao carregar catálogo SQLite local: {{ catalog.error() }}</span>
            <button type="button" hlmBtn variant="outline" size="sm" (click)="reloadCatalog()">
              Tentar novamente
            </button>
          </div>
        } @else if (catalog.loading() && !catalog.loaded()) {
          <p class="text-xs text-[var(--ink-muted)] py-4" role="status">
            Carregando catálogo SQLite WASM (28 questões)...
          </p>
        } @else {
          <div class="grid gap-3 md:grid-cols-2">
            <div class="space-y-1">
              <label for="catalog-search" class="block text-xs font-bold">
                Buscar por código ou número (ex.: N1-Q02, 84, 96, intercalado)
              </label>
              <input
                id="catalog-search"
                type="search"
                class="w-full rounded border border-[var(--input)] bg-[var(--surface)] px-3 py-2 text-xs text-[var(--ink-main)]"
                placeholder="Filtrar exercícios..."
                [value]="searchTerm()"
                (input)="onSearchInput($event)"
              />
            </div>

            <div class="space-y-1">
              <label for="catalog-mode-filter" class="block text-xs font-bold">
                Filtrar por modalidade ou andamento
              </label>
              <select
                id="catalog-mode-filter"
                class="w-full rounded border border-[var(--input)] bg-[var(--surface)] px-3 py-2 text-xs text-[var(--ink-main)]"
                [value]="modeFilter()"
                (change)="onModeFilterChange($event)"
              >
                <option value="all">Todos ({{ questions().length }})</option>
                <option value="euclidean">Euclidianos com OCR automático</option>
                <option value="decimal">Decimais (conferência assistida)</option>
                <option value="pending">Pendentes</option>
                <option value="completed">Com chave completa</option>
              </select>
            </div>
          </div>

          <div role="group" aria-label="Filtrar por nível pedagógico" class="flex flex-wrap gap-2">
            <button
              type="button"
              hlmBtn
              size="sm"
              [variant]="selectedLevelId() === null ? 'default' : 'outline'"
              (click)="selectLevel(null)"
            >
              Todos os níveis ({{ questions().length }})
            </button>
            @for (level of levels(); track level.id) {
              <button
                type="button"
                hlmBtn
                size="sm"
                [variant]="selectedLevelId() === level.id ? 'default' : 'outline'"
                [attr.data-testid]="'level-filter-' + level.id"
                (click)="selectLevel(level.id)"
              >
                Nível {{ level.id }}
              </button>
            }
          </div>

          @if (activeLevel(); as lvl) {
            <div class="p-3 rounded border border-[var(--border-tech)] bg-[var(--muted)]/60 text-xs space-y-1">
              <div class="font-bold">Nível {{ lvl.id }} — {{ lvl.title }}</div>
              <p class="text-[var(--ink-muted)]">{{ lvl.description }}</p>
              <p class="text-[var(--ink-muted)]">
                <strong>Foco pedagógico:</strong> {{ lvl.pedagogical_focus }}
              </p>
            </div>
          }

          @if (filteredQuestions().length === 0) {
            <div class="p-6 text-center rounded border border-[var(--border-tech)] text-xs text-[var(--ink-muted)] space-y-2">
              <p>Nenhum exercício corresponde aos filtros atuais.</p>
              <button type="button" hlmBtn variant="outline" size="sm" (click)="resetFilters()">
                Limpar filtros
              </button>
            </div>
          } @else {
            <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" data-testid="catalog-grid">
              @for (q of filteredQuestions(); track q.id) {
                <article
                  hlmCard
                  padding="sm"
                  class="flex flex-col justify-between gap-3"
                  [attr.data-testid]="'question-card-' + q.id"
                >
                  <div class="space-y-2">
                    <div class="flex flex-wrap items-center justify-between gap-1.5">
                      <span hlmBadge variant="accent">{{ q.id }}</span>
                      @if (latestStatus(q.id); as st) {
                        <span hlmBadge [variant]="statusMeta(st).badgeVariant">
                          {{ statusMeta(st).shortLabel }}
                        </span>
                      } @else {
                        <span hlmBadge variant="neutral">Novo</span>
                      }
                    </div>

                    <p class="text-base font-bold tracking-tight">
                      {{ q.dividend }} ÷ {{ q.divisor }}
                    </p>

                    <p class="text-[11px] text-[var(--ink-muted)]">
                      {{ levelTitle(q.level_id) }} · {{ modeMeta(q.mode).label }}
                    </p>

                    @if (q.traps.length > 0) {
                      <div class="flex flex-wrap gap-1">
                        @for (trap of q.traps; track trap) {
                          <span class="text-[10px] px-1.5 py-0.5 rounded bg-[var(--muted)] border border-[var(--border-tech)] text-[var(--ink-muted)]">
                            {{ trap }}
                          </span>
                        }
                      </div>
                    }
                  </div>

                  <a
                    hlmBtn
                    [variant]="q.id === 'N1-Q01' || q.id === 'N1-Q02' ? 'default' : 'outline'"
                    [routerLink]="['/exercicios', q.id]"
                    [attr.data-testid]="'link-' + q.id.toLowerCase()"
                  >
                    Abrir {{ q.id }}
                  </a>
                </article>
              }
            </div>
          }
        }
      </div>
    </section>
  `
})
export class CatalogPageComponent implements OnInit {
  protected readonly catalog = inject(CatalogService);
  private readonly sessionStore = inject(SessionStoreService);
  private readonly dialog = inject(MatDialog);

  readonly selectedLevelId = signal<number | null>(null);
  readonly modeFilter = signal<ModeFilter>('all');
  readonly searchTerm = signal('');

  readonly levels = this.catalog.levels;
  readonly questions = this.catalog.questions;

  readonly completedCount = computed(() => {
    const passed = new Set(
      this.sessionStore
        .attempts()
        .filter((a) => a.status === 'CHAVE_COMPLETA')
        .map((a) => a.questionId)
    );
    return passed.size;
  });

  readonly activeLevel = computed<LevelDefinition | null>(() => {
    const id = this.selectedLevelId();
    if (id === null) return null;
    return this.levels().find((l) => l.id === id) ?? null;
  });

  readonly filteredQuestions = computed<QuestionDefinition[]>(() => {
    const levelId = this.selectedLevelId();
    const filter = this.modeFilter();
    const qLower = this.searchTerm().trim().toLowerCase();

    return this.questions().filter((q) => {
      if (levelId !== null && q.level_id !== levelId) return false;
      if (filter === 'euclidean' && q.mode !== 'euclidean') return false;
      if (filter === 'decimal' && q.mode === 'euclidean') return false;
      const latest = this.sessionStore.getLatestAttemptForQuestion(q.id);
      if (filter === 'completed' && latest?.status !== 'CHAVE_COMPLETA') return false;
      if (filter === 'pending' && latest?.status === 'CHAVE_COMPLETA') return false;
      if (!qLower) return true;
      const lvl = this.levelTitle(q.level_id).toLowerCase();
      return (
        q.id.toLowerCase().includes(qLower) ||
        `${q.dividend} ÷ ${q.divisor}`.toLowerCase().includes(qLower) ||
        `${q.dividend}/${q.divisor}`.toLowerCase().includes(qLower) ||
        lvl.includes(qLower) ||
        q.traps.some((t) => t.toLowerCase().includes(qLower))
      );
    });
  });

  ngOnInit(): void {
    void this.catalog.ensureLoaded();
  }

  reloadCatalog(): void {
    void this.catalog.ensureLoaded();
  }

  selectLevel(levelId: number | null): void {
    this.selectedLevelId.set(levelId);
  }

  onSearchInput(event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    this.searchTerm.set(value);
  }

  onModeFilterChange(event: Event): void {
    const value = (event.target as HTMLSelectElement).value as ModeFilter;
    this.modeFilter.set(value);
  }

  resetFilters(): void {
    this.selectedLevelId.set(null);
    this.modeFilter.set('all');
    this.searchTerm.set('');
  }

  latestStatus(questionId: string): DiagnosticStatus | null {
    return this.sessionStore.getLatestAttemptForQuestion(questionId)?.status ?? null;
  }

  levelTitle(levelId: number): string {
    const found = this.levels().find((l) => l.id === levelId);
    return found ? `Nível ${found.id}: ${found.title}` : `Nível ${levelId}`;
  }

  statusMeta(status: DiagnosticStatus) {
    return getStatusMeta(status);
  }

  modeMeta(mode: QuestionDefinition['mode']) {
    return getModeMeta(mode);
  }

  openInfo(): void {
    this.dialog.open(InfoDialogComponent, {
      data: {
        title: 'Processamento local e privacidade',
        body: 'Todas as imagens, matrizes OpenCV/WASM e inferências ONNX permanecem na memória do navegador (zero retenção de pixels) e os resultados auditados são gravados apenas localmente no seu dispositivo.',
        confirmLabel: 'Fechar'
      }
    });
  }
}
