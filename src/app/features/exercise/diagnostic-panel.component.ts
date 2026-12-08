import { Clipboard } from '@angular/cdk/clipboard';
import { Component, effect, inject, input, output, signal } from '@angular/core';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { RouterLink } from '@angular/router';

export interface AssistedAuditConfirmation {
  dividend: string;
  divisor: string;
  quotient: string;
  cascadeLines: string[];
}
import type { RecordAttemptOutcome } from '../../data/session-store.service';
import type {
  DiagnosticResult,
  ExpectedChaveTree,
  ExtractedChaveAttempt,
  VectorArtifact
} from '../../domain/models';
import { HlmBadgeDirective } from '../../ui/helm/hlm-badge.directive';
import { HlmButtonDirective } from '../../ui/helm/hlm-button.directive';
import { HlmCardDirective } from '../../ui/helm/hlm-card.directive';
import { getStatusMeta } from '../../ui/status-meta';

@Component({
  selector: 'ccl-diagnostic-panel',
  standalone: true,
  imports: [RouterLink, MatSnackBarModule, HlmBadgeDirective, HlmButtonDirective, HlmCardDirective],
  template: `
    @if (diagnostic(); as diag) {
      <div class="space-y-4" data-testid="diagnostic-panel">
        <div hlmCard padding="sm" class="space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex flex-wrap items-center gap-2">
              <span
                hlmBadge
                [variant]="statusMeta(diag.status).badgeVariant"
                data-testid="diagnostic-status-badge"
              >
                {{ diag.status }}
              </span>
              <h3 class="text-sm font-bold">{{ diag.title }}</h3>
            </div>

            @if (diag.structuralSimilarity !== undefined) {
              <span class="text-xs font-bold text-[var(--ink-muted)]">
                Similaridade estrutural: {{ Math.round(diag.structuralSimilarity * 100) }}%
              </span>
            }
          </div>

          <p class="text-xs leading-relaxed" data-testid="diagnostic-guidance">
            {{ diag.guidance }}
          </p>

          @if (saveOutcome(); as outcome) {
            <p
              role="status"
              data-testid="diagnostic-saved-badge"
              class="text-[11px] px-2.5 py-1.5 rounded border border-[var(--border-tech)] bg-[var(--muted)] font-semibold"
            >
              @if (outcome.saved && !outcome.duplicate) {
                Salvo localmente no histórico da sessão (chave_lab::v1::session).
              } @else if (outcome.duplicate) {
                Tentativa já registrada na sessão atual.
              } @else {
                Falha ou bloqueio de gravação no histórico: {{ outcome.error }}
              }
            </p>
          } @else {
            <p
              role="status"
              data-testid="diagnostic-not-saved-badge"
              class="text-[11px] px-2.5 py-1.5 rounded border border-[var(--border-tech)] bg-[var(--muted)] text-[var(--ink-muted)]"
            >
              Não gravado no histórico: somente leituras auditáveis e conclusivas são persistidas.
            </p>
          }
        </div>

        <div class="grid gap-4 md:grid-cols-2">
          @if (tree(); as t) {
            <div hlmCard padding="sm" class="space-y-2">
              <h4 class="text-xs font-bold">Chave esperada (gabarito algorítmico)</h4>
              <div class="text-xs space-y-1 font-mono bg-[var(--muted)]/50 p-3 rounded border border-[var(--border-tech)]">
                <p><strong>Operação:</strong> {{ t.originalDividend }} ÷ {{ t.originalDivisor }}</p>
                <p><strong>Quociente:</strong> {{ t.expectedQuotient }} · <strong>Resto:</strong> {{ t.expectedRemainder }}</p>
                <p><strong>Cascata esperada:</strong></p>
                <ul class="list-disc pl-4 space-y-0.5">
                  @for (s of t.steps; track s.stepIndex) {
                    <li>
                      Passo {{ s.stepIndex }}: parcial {{ s.partialDividend }} · subtraído {{ s.subtractedProduct }} · resto {{ s.partialRemainder }} (q={{ s.quotientDigit }})
                    </li>
                  }
                </ul>
                <p class="text-[11px] text-[var(--ink-muted)] pt-1">{{ t.proof }}</p>
              </div>
            </div>
          }

          @if (extracted(); as ext) {
            <div hlmCard padding="sm" class="space-y-2">
              <h4 class="text-xs font-bold">Leitura extraída da folha</h4>
              <div class="text-xs space-y-1 font-mono bg-[var(--muted)]/50 p-3 rounded border border-[var(--border-tech)]">
                <p>
                  <strong>Operação lida:</strong> {{ ext.dividend || '?' }} ÷ {{ ext.divisor || '?' }}
                </p>
                <p>
                  <strong>Quociente lido:</strong> {{ ext.quotient || '?' }} ·
                  <strong>Resto final:</strong> {{ ext.finalRemainder || '?' }}
                </p>
                <p><strong>Passos extraídos:</strong></p>
                @if (ext.cascadeSteps.length > 0) {
                  <ul class="list-disc pl-4 space-y-0.5">
                    @for (cs of ext.cascadeSteps; track $index) {
                      <li>
                        Passo {{ $index + 1 }}: parcial {{ cs.partialDividend }} · subtraído {{ cs.subtractedProduct || '—' }} · resto {{ cs.partialRemainder }}
                      </li>
                    }
                  </ul>
                } @else {
                  <p class="text-[var(--ink-muted)]">Nenhuma linha completa de cascata extraída.</p>
                }
              </div>
            </div>
          } @else {
            <div hlmCard padding="sm" class="space-y-2">
              <h4 class="text-xs font-bold">Leitura técnica capturada (OpenCV + OCR local)</h4>
              @if (diag.status === 'ESTRUTURA_SEM_SUPORTE' && tree(); as t) {
                <p class="text-xs text-[var(--ink-muted)]">
                  Confira manualmente sua folha com o gabarito algorítmico ao lado ({{ t.expectedQuotient }}, resto {{ t.expectedRemainder }}).
                </p>
              } @else if (artifact(); as art) {
                <div
                  class="text-[11px] font-mono space-y-1 bg-[var(--muted)]/50 p-2.5 rounded border border-[var(--border-tech)]"
                  data-testid="inconclusive-telemetry"
                >
                  <p>
                    <strong>Recorte:</strong> {{ art.roiLabel }} ({{ art.width }}×{{ art.height }} px) · Limiar={{ art.otsuThreshold }}
                    @if (art.enhancement?.applied) {
                      · <strong>Pré-tratamento:</strong> {{ art.enhancement!.stepsApplied.join(', ') }}
                    }
                  </p>
                  <p>
                    <strong>Geometria:</strong>
                    {{ art.sectors.chaveGeometryDetected ? 'Chave em L (' + art.sectors.method + ', split=' + art.sectors.splitX + ',' + art.sectors.splitY + ')' : 'Incerta (' + art.sectors.method + ')' }}
                  </p>
                  <p>
                    <strong>Dividendo:</strong> "{{ art.ocr.sectors.dividend.text || '—' }}" ({{ Math.round(art.ocr.sectors.dividend.confidence * 100) }}%, {{ art.ocr.sectors.dividend.candidateCount }} cand.) ·
                    <strong>Divisor:</strong> "{{ art.ocr.sectors.divisor.text || '—' }}" ({{ Math.round(art.ocr.sectors.divisor.confidence * 100) }}%, {{ art.ocr.sectors.divisor.candidateCount }} cand.)
                  </p>
                  <p>
                    <strong>Quociente:</strong> "{{ art.ocr.sectors.quotient.text || '—' }}" ({{ Math.round(art.ocr.sectors.quotient.confidence * 100) }}%, {{ art.ocr.sectors.quotient.candidateCount }} cand.) ·
                    <strong>Cascata:</strong> [{{ cascadeSummary(art) }}]
                  </p>
                </div>

                @if (provisionalDiagnostic(); as pDiag) {
                  <div
                    class="mt-2 p-2.5 rounded border border-amber-500/40 bg-amber-500/5 space-y-1 text-xs"
                    data-testid="provisional-diagnostic-card"
                  >
                    <div class="flex flex-wrap items-center justify-between gap-2">
                      <div class="flex flex-wrap items-center gap-1.5">
                        <span hlmBadge [variant]="statusMeta(pDiag.status).badgeVariant">
                          Provisório: {{ pDiag.status }}
                        </span>
                        <span class="font-bold">{{ pDiag.title }}</span>
                      </div>
                      @if (pDiag.structuralSimilarity !== undefined) {
                        <span class="text-[11px] font-semibold text-[var(--ink-muted)]">
                          Similaridade: {{ Math.round(pDiag.structuralSimilarity * 100) }}%
                        </span>
                      }
                    </div>
                    @if (provisionalExtracted(); as pExt) {
                      <p class="font-mono text-[11px]">
                        {{ pExt.dividend || '?' }} ÷ {{ pExt.divisor || '?' }} → quociente {{ pExt.quotient || '?' }}, resto {{ pExt.finalRemainder || '?' }}
                      </p>
                    }
                    <p class="text-[11px] text-[var(--ink-muted)] leading-relaxed">{{ pDiag.guidance }}</p>
                  </div>
                }
              } @else {
                <p class="text-xs text-[var(--ink-muted)]">
                  Volte para a captura para ajustar o recorte ROI, melhorar a iluminação da foto ou tentar novamente o processamento.
                </p>
              }
            </div>
          }
        </div>

        @if (diag.status === 'LEITURA_INCONCLUSIVA' && artifact(); as art) {
          @if (art.sectors.inkTotal > 20) {
            <div hlmCard padding="sm" class="space-y-3 border-sky-500/40" data-testid="assisted-confirm-panel">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 class="text-xs font-bold">
                    Confirmar ou corrigir leitura da Lente (auditoria assistida)
                  </h4>
                  <p class="text-[11px] text-[var(--ink-muted)]">
                    Revise os dígitos capturados da sua foto e execute a auditoria determinística completa da chave (a intervenção manual fica registrada no histórico).
                  </p>
                </div>
                <span hlmBadge variant="accent">REVISÃO LENS</span>
              </div>

              <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                <div>
                  <label for="assist-div" class="block text-[11px] text-[var(--ink-muted)]">Dividendo</label>
                  <input
                    id="assist-div"
                    type="text"
                    inputmode="numeric"
                    class="w-full rounded border border-[var(--input)] bg-[var(--surface)] px-2 py-1 font-mono"
                    [value]="editDividend()"
                    (input)="editDividend.set(readInput($event))"
                  />
                </div>
                <div>
                  <label for="assist-dvr" class="block text-[11px] text-[var(--ink-muted)]">Divisor</label>
                  <input
                    id="assist-dvr"
                    type="text"
                    inputmode="numeric"
                    class="w-full rounded border border-[var(--input)] bg-[var(--surface)] px-2 py-1 font-mono"
                    [value]="editDivisor()"
                    (input)="editDivisor.set(readInput($event))"
                  />
                </div>
                <div>
                  <label for="assist-quo" class="block text-[11px] text-[var(--ink-muted)]">Quociente</label>
                  <input
                    id="assist-quo"
                    type="text"
                    inputmode="numeric"
                    class="w-full rounded border border-[var(--input)] bg-[var(--surface)] px-2 py-1 font-mono"
                    [value]="editQuotient()"
                    (input)="editQuotient.set(readInput($event))"
                  />
                </div>
                <div>
                  <label for="assist-cas" class="block text-[11px] text-[var(--ink-muted)]">Linhas cascata (vírgula)</label>
                  <input
                    id="assist-cas"
                    type="text"
                    placeholder="ex.: 10, 45, 45, 0"
                    class="w-full rounded border border-[var(--input)] bg-[var(--surface)] px-2 py-1 font-mono"
                    [value]="editCascade()"
                    (input)="editCascade.set(readInput($event))"
                  />
                </div>
              </div>

              <div class="flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  hlmBtn
                  variant="default"
                  size="sm"
                  data-testid="assisted-audit-submit"
                  [disabled]="!editDividend().trim() || !editDivisor().trim() || !editQuotient().trim()"
                  (click)="submitAssisted()"
                >
                  Auditar com leitura confirmada
                </button>
              </div>
            </div>
          }
        }

        @if (handwritingPlan().length > 0 && diag.status === 'LEITURA_INCONCLUSIVA') {
          <div hlmCard padding="sm" class="space-y-2" data-testid="handwriting-plan">
            <h4 class="text-xs font-bold">Plano prático para melhorar a escrita e a leitura</h4>
            <ul class="list-disc pl-4 space-y-1 text-xs text-[var(--ink-muted)]">
              @for (tip of handwritingPlan(); track $index) {
                <li>{{ tip }}</li>
              }
            </ul>
          </div>
        }

        @if (effectiveDiffs(diag).length > 0) {
          <div hlmCard padding="sm" class="space-y-2">
            <h4 class="text-xs font-bold">
              {{ diag.stepDiffs.length > 0 ? 'Comparação passo a passo na cascata' : 'Comparação provisória passo a passo na cascata (baixa confiança)' }}
            </h4>
            <div class="overflow-x-auto">
              <table class="w-full text-left text-xs border-collapse">
                <thead>
                  <tr class="border-b border-[var(--border-tech)] text-[11px] text-[var(--ink-muted)]">
                    <th class="py-1.5 pr-3">Passo</th>
                    <th class="py-1.5 pr-3">Estado</th>
                    <th class="py-1.5 pr-3">Esperado</th>
                    <th class="py-1.5 pr-3">Lido</th>
                    <th class="py-1.5">Observação</th>
                  </tr>
                </thead>
                <tbody>
                  @for (diff of effectiveDiffs(diag); track diff.stepIndex) {
                    <tr class="border-b border-[var(--border-tech)]/50">
                      <td class="py-1.5 pr-3 font-bold">#{{ diff.stepIndex }}</td>
                      <td class="py-1.5 pr-3">
                        <span
                          hlmBadge
                          [variant]="diff.state === 'OK' ? 'success' : diff.state === 'WARN' ? 'warning' : 'danger'"
                        >
                          {{ diff.state }}
                        </span>
                      </td>
                      <td class="py-1.5 pr-3">
                        {{ diff.expected.partialDividend }} / -{{ diff.expected.subtractedProduct }} / r={{ diff.expected.partialRemainder }}
                      </td>
                      <td class="py-1.5 pr-3">
                        @if (diff.got) {
                          {{ diff.got.partialDividend }} / r={{ diff.got.partialRemainder }}
                        } @else {
                          —
                        }
                      </td>
                      <td class="py-1.5 text-[var(--ink-muted)]">{{ diff.note }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          </div>
        }

        <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div class="flex flex-wrap gap-2">
            <button type="button" hlmBtn variant="outline" size="sm" (click)="retryCapture.emit()">
              Reenviar ou ajustar recorte
            </button>
            @if (artifact()) {
              <button type="button" hlmBtn variant="outline" size="sm" (click)="inspectCalibration.emit()">
                Inspecionar na Lente (Foto + OCR)
              </button>
              <button
                type="button"
                hlmBtn
                variant="outline"
                size="sm"
                data-testid="copy-diagnostic-btn"
                (click)="copySummary(diag)"
              >
                Copiar leitura
              </button>
            }
            @if (diag.status === 'FALHA_TECNICA') {
              <button type="button" hlmBtn variant="default" size="sm" (click)="retryWorker.emit()">
                Tentar novamente
              </button>
            }
          </div>

          <div class="flex flex-wrap gap-2">
            <a hlmBtn variant="outline" size="sm" routerLink="/historico">
              Ver histórico
            </a>
            @if (nextQuestionId(); as nextId) {
              <a hlmBtn variant="default" size="sm" [routerLink]="['/exercicios', nextId]">
                Próximo exercício ({{ nextId }})
              </a>
            }
          </div>
        </div>
      </div>
    }
  `
})
export class DiagnosticPanelComponent {
  protected readonly Math = Math;
  private readonly clipboard = inject(Clipboard);
  private readonly snackBar = inject(MatSnackBar);

  readonly diagnostic = input<DiagnosticResult | null>(null);
  readonly tree = input<ExpectedChaveTree | null>(null);
  readonly extracted = input<ExtractedChaveAttempt | null>(null);
  readonly provisionalExtracted = input<ExtractedChaveAttempt | null>(null);
  readonly provisionalDiagnostic = input<DiagnosticResult | null>(null);
  readonly handwritingPlan = input<string[]>([]);
  readonly artifact = input<VectorArtifact | null>(null);
  readonly saveOutcome = input<RecordAttemptOutcome | null>(null);
  readonly nextQuestionId = input<string | null>(null);

  readonly retryCapture = output<void>();
  readonly retryWorker = output<void>();
  readonly inspectCalibration = output<void>();
  readonly assistedAuditRequested = output<AssistedAuditConfirmation>();

  readonly editDividend = signal('');
  readonly editDivisor = signal('');
  readonly editQuotient = signal('');
  readonly editCascade = signal('');

  constructor() {
    effect(() => {
      const art = this.artifact();
      if (!art) return;
      this.editDividend.set(art.ocr.sectors.dividend.text || '');
      this.editDivisor.set(art.ocr.sectors.divisor.text || '');
      this.editQuotient.set(art.ocr.sectors.quotient.text || '');
      this.editCascade.set(art.ocr.cascadeRows.map((r) => r.text).join(', '));
    });
  }

  readInput(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  submitAssisted(): void {
    const clean = (s: string) => s.replace(/\D+/g, '');
    const cascadeLines = this.editCascade()
      .split(/[,;\n·|]+/)
      .map((item) => item.replace(/\D+/g, ''))
      .filter((item) => item.length > 0);
    this.assistedAuditRequested.emit({
      dividend: clean(this.editDividend()),
      divisor: clean(this.editDivisor()),
      quotient: clean(this.editQuotient()),
      cascadeLines
    });
  }

  effectiveDiffs(diag: DiagnosticResult) {
    return diag.stepDiffs.length > 0 ? diag.stepDiffs : (this.provisionalDiagnostic()?.stepDiffs ?? []);
  }

  cascadeSummary(art: VectorArtifact): string {
    if (!art.ocr.cascadeRows.length) return 'vazia';
    return art.ocr.cascadeRows
      .map((r) => `${r.text} (${Math.round(r.confidence * 100)}%)`)
      .join(' · ');
  }

  statusMeta(status: DiagnosticResult['status']) {
    return getStatusMeta(status);
  }

  copySummary(diag: DiagnosticResult): void {
    const ext = this.extracted() ?? this.provisionalExtracted();
    const lines: string[] = [`[${diag.status}] ${diag.title}`];
    if (ext) {
      lines.push(
        `Operação: ${ext.dividend || '?'} ÷ ${ext.divisor || '?'} = ${ext.quotient || '?'} (resto ${ext.finalRemainder || '?'})`
      );
      if (ext.cascadeSteps.length > 0) {
        lines.push(
          `Cascata: ${ext.cascadeSteps.map((s) => `${s.partialDividend}/${s.partialRemainder}`).join(' · ')}`
        );
      }
    }
    const plan = this.handwritingPlan();
    if (plan.length > 0) {
      lines.push('Plano de escrita:', ...plan.map((tip) => `- ${tip}`));
    }
    const copied = this.clipboard.copy(lines.join('\n'));
    this.snackBar.open(
      copied ? 'Leitura copiada para a área de transferência.' : 'Não foi possível copiar a leitura.',
      'Fechar',
      { duration: 2800 }
    );
  }
}
