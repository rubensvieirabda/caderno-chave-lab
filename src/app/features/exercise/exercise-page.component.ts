import { LiveAnnouncer } from '@angular/cdk/a11y';
import {
  Component,
  ElementRef,
  OnDestroy,
  OnInit,
  computed,
  effect,
  inject,
  signal,
  viewChild
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { BrnProgressImports } from '@spartan-ng/brain/progress';
import { map } from 'rxjs';
import { CatalogService, SessionStoreService, type RecordAttemptOutcome } from '../../data';
import {
  buildBrazilianChaveTree,
  decideAudit,
  evaluateChaveAttempt,
  parseCascadeRows,
  type DiagnosticResult,
  type ExtractedChaveAttempt,
  type QuestionDefinition,
  type VectorArtifact
} from '../../domain';
import {
  VisionWorkerService,
  detectInkBlocks,
  validateImageMagicBytes,
  type InkBlock
} from '../../vision';
import { HlmBadgeDirective } from '../../ui/helm/hlm-badge.directive';
import { HlmButtonDirective } from '../../ui/helm/hlm-button.directive';
import { HlmCardDirective } from '../../ui/helm/hlm-card.directive';
import { getModeMeta } from '../../ui/status-meta';
import { CalibrationViewerComponent } from './calibration-viewer.component';
import { CapturePanelComponent, type RoiRect } from './capture-panel.component';
import {
  DiagnosticPanelComponent,
  type AssistedAuditConfirmation
} from './diagnostic-panel.component';
import { generateSimulatedNotebookPng } from './simulated-sheet';

type ExerciseStage = 'captura' | 'processamento' | 'calibracao' | 'diagnostico';

function createAttemptId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `att-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

async function decodeImageFileToWorkingRgba(
  rawBytes: Uint8Array,
  mimeType: 'image/png' | 'image/jpeg',
  maxDim = 960
): Promise<{ rgba: Uint8ClampedArray; width: number; height: number }> {
  const blob = new Blob([new Uint8Array(rawBytes)], { type: mimeType });
  let sourceWidth = 0;
  let sourceHeight = 0;
  let drawable: CanvasImageSource;
  let bitmap: ImageBitmap | null = null;
  let objectUrl: string | null = null;

  try {
    if (typeof createImageBitmap === 'function') {
      bitmap = await createImageBitmap(blob);
      sourceWidth = bitmap.width;
      sourceHeight = bitmap.height;
      drawable = bitmap;
    } else {
      objectUrl = URL.createObjectURL(blob);
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Falha ao decodificar imagem no navegador.'));
        el.src = objectUrl!;
      });
      sourceWidth = img.naturalWidth;
      sourceHeight = img.naturalHeight;
      drawable = img;
    }

    const scale = Math.min(1, maxDim / Math.max(1, sourceWidth, sourceHeight));
    const targetW = Math.max(1, Math.round(sourceWidth * scale));
    const targetH = Math.max(1, Math.round(sourceHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Contexto 2D indisponível para normalizar a imagem.');
    }
    ctx.drawImage(drawable, 0, 0, targetW, targetH);
    const imgData = ctx.getImageData(0, 0, targetW, targetH);
    return { rgba: imgData.data, width: targetW, height: targetH };
  } finally {
    bitmap?.close();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}

function cropRgbaRect(
  src: Uint8ClampedArray,
  sw: number,
  roi: RoiRect
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(roi.w * roi.h * 4);
  for (let y = 0; y < roi.h; y++) {
    const srcOff = ((roi.y + y) * sw + roi.x) * 4;
    out.set(src.subarray(srcOff, srcOff + roi.w * 4), y * roi.w * 4);
  }
  return out;
}

@Component({
  selector: 'ccl-exercise-page',
  standalone: true,
  imports: [
    RouterLink,
    BrnProgressImports,
    HlmBadgeDirective,
    HlmButtonDirective,
    HlmCardDirective,
    CapturePanelComponent,
    CalibrationViewerComponent,
    DiagnosticPanelComponent
  ],
  template: `
    <section class="no-print space-y-5" aria-labelledby="exercise-heading">
      <div hlmCard class="space-y-4">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="space-y-1">
            <div class="flex flex-wrap items-center gap-2">
              <span hlmBadge variant="accent" data-testid="exercise-id">
                {{ questionId() }}
              </span>
              @if (question(); as q) {
                <span hlmBadge [variant]="modeMeta(q.mode).supportsOcr ? 'success' : 'neutral'">
                  {{ modeMeta(q.mode).label }}
                </span>
              }
            </div>
            <h1 id="exercise-heading" class="text-lg font-bold pt-1">
              @if (question(); as q) {
                Resolva no caderno: {{ q.dividend }} ÷ {{ q.divisor }}
              } @else {
                Exercício {{ questionId() }}
              }
            </h1>
            @if (question(); as q) {
              @if (q.traps.length > 0) {
                <p class="text-xs text-[var(--ink-muted)]">
                  Pontos de atenção: {{ q.traps.join(' · ') }}
                </p>
              }
            }
          </div>

          <div class="flex flex-wrap gap-2">
            <button
              type="button"
              hlmBtn
              variant="outline"
              size="sm"
              data-testid="print-a4-btn"
              (click)="printSheet()"
            >
              Imprimir folha A4
            </button>
            <a hlmBtn variant="outline" size="sm" routerLink="/">Voltar ao catálogo</a>
          </div>
        </div>

        @if (catalog.error()) {
          <div role="alert" class="p-3 rounded border border-rose-600/40 bg-rose-600/10 text-xs">
            {{ catalog.error() }}
          </div>
        } @else if (catalog.loaded() && !question()) {
          <div role="alert" class="p-4 rounded border border-rose-600/40 bg-rose-600/10 text-xs space-y-2">
            <p class="font-bold">Exercício "{{ questionId() }}" não encontrado no catálogo.</p>
            <a hlmBtn variant="default" size="sm" routerLink="/">Escolher outro exercício</a>
          </div>
        } @else if (question(); as q) {
          @if (!modeMeta(q.mode).supportsOcr) {
            <div class="p-3 rounded border border-amber-600/40 bg-amber-600/10 text-xs flex flex-wrap items-center justify-between gap-2">
              <span>
                Este exercício envolve decimais ({{ q.dividend }} ÷ {{ q.divisor }}). A leitura OCR automática inicial atende divisões euclidianas inteiras; você ainda pode conferir o gabarito algorítmico completo abaixo.
              </span>
              <button
                type="button"
                hlmBtn
                variant="outline"
                size="sm"
                data-testid="decimal-guide-btn"
                (click)="showDecimalDiagnostic(q)"
              >
                Ver gabarito algorítmico
              </button>
            </div>
          }

          <nav aria-label="Etapas do exercício" class="flex flex-wrap gap-2 border-b border-[var(--border-tech)] pb-3">
            <button
              type="button"
              hlmBtn
              size="sm"
              [variant]="stage() === 'captura' ? 'default' : 'outline'"
              (click)="stage.set('captura')"
            >
              1. Captura e Recorte
            </button>
            <button
              type="button"
              hlmBtn
              size="sm"
              [variant]="stage() === 'processamento' ? 'default' : 'outline'"
              [disabled]="!workerState().running && workerState().logs.length === 0"
              (click)="stage.set('processamento')"
            >
              2. Processamento Worker
            </button>
            <button
              type="button"
              hlmBtn
              size="sm"
              [variant]="stage() === 'calibracao' ? 'default' : 'outline'"
              [disabled]="!artifact()"
              (click)="stage.set('calibracao')"
            >
              3. Calibração e Vetor
            </button>
            <button
              type="button"
              hlmBtn
              size="sm"
              [variant]="stage() === 'diagnostico' ? 'default' : 'outline'"
              [disabled]="!diagnostic()"
              (click)="stage.set('diagnostico')"
            >
              4. Diagnóstico Pedagógico
            </button>
          </nav>

          @if (captureError()) {
            <div
              role="alert"
              data-testid="capture-error"
              class="p-3 rounded border border-rose-600/40 bg-rose-600/10 text-xs font-semibold"
            >
              {{ captureError() }}
            </div>
          }

          @if (stage() === 'captura') {
            <ccl-capture-panel
              [hasImage]="workingRgba() !== null"
              [workingRgba]="workingRgba()"
              [workingWidth]="workingWidth()"
              [workingHeight]="workingHeight()"
              [blocks]="detectedBlocks()"
              [roi]="roi()"
              [disabled]="workerState().running"
              [canSimulate]="modeMeta(q.mode).supportsOcr"
              (fileSelected)="handleFile($event)"
              (roiChanged)="roi.set($event)"
              (auditRequested)="runAudit()"
              (simulateRequested)="runSimulatedSheet()"
              (clearImageRequested)="clearWorkingBuffers()"
            />
          }

          @if (stage() === 'processamento') {
            <div hlmCard padding="sm" class="space-y-4" data-testid="processing-panel">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span hlmBadge variant="accent">
                  LENTE LOCAL · FASE {{ workerState().stage }}
                </span>
                <span class="text-xs font-bold">{{ workerState().percent }}%</span>
              </div>

              @if (workingRgba()) {
                <div class="relative rounded-lg overflow-hidden border border-[var(--border-tech)] bg-slate-950 flex justify-center">
                  <canvas #scanPreviewCanvas class="max-w-full max-h-64 h-auto block opacity-85"></canvas>
                  @if (workerState().running) {
                    <div
                      aria-hidden="true"
                      class="pointer-events-none absolute inset-x-0 h-1 bg-gradient-to-r from-transparent via-sky-400 to-transparent shadow-[0_0_14px_rgba(56,189,248,0.95)] animate-pulse"
                      [style.top.%]="Math.max(8, Math.min(92, workerState().percent))"
                    ></div>
                  }
                </div>
              }

              <brn-progress
                aria-label="Progresso do processamento local"
                [value]="workerState().percent"
                [max]="100"
                class="block w-full h-3 rounded bg-[var(--muted)] overflow-hidden border border-[var(--border-tech)]"
              >
                <brn-progress-indicator
                  class="block h-full bg-[var(--accent)] transition-all duration-200"
                ></brn-progress-indicator>
              </brn-progress>

              <div class="max-h-40 overflow-y-auto rounded bg-[var(--muted)] p-3 text-[11px] font-mono space-y-1 border border-[var(--border-tech)]">
                @for (line of workerState().logs; track $index) {
                  <div>{{ line }}</div>
                }
              </div>

              <div class="flex flex-wrap gap-2">
                @if (workerState().running) {
                  <button
                    type="button"
                    hlmBtn
                    variant="destructive"
                    size="sm"
                    data-testid="cancel-worker-btn"
                    (click)="cancelProcessing()"
                  >
                    Cancelar processamento
                  </button>
                } @else {
                  <button
                    type="button"
                    hlmBtn
                    variant="outline"
                    size="sm"
                    (click)="stage.set('captura')"
                  >
                    Voltar à captura
                  </button>
                  <button
                    type="button"
                    hlmBtn
                    variant="default"
                    size="sm"
                    [disabled]="workingRgba() === null"
                    (click)="runAudit()"
                  >
                    Tentar novamente
                  </button>
                }
              </div>
            </div>
          }

          @if (stage() === 'calibracao') {
            <div class="space-y-4">
              <ccl-calibration-viewer [artifact]="artifact()" [roiRgba]="auditedRoiRgba()" />
              <div class="flex flex-wrap justify-between gap-2">
                <button type="button" hlmBtn variant="outline" size="sm" (click)="stage.set('captura')">
                  Ajustar recorte ou enviar outra foto
                </button>
                @if (diagnostic()) {
                  <button type="button" hlmBtn variant="default" size="sm" (click)="stage.set('diagnostico')">
                    Ver diagnóstico completo
                  </button>
                }
              </div>
            </div>
          }

          @if (stage() === 'diagnostico') {
            <ccl-diagnostic-panel
              [diagnostic]="diagnostic()"
              [tree]="expectedTree()"
              [extracted]="extractedAttempt()"
              [provisionalExtracted]="provisionalExtracted()"
              [provisionalDiagnostic]="provisionalDiagnostic()"
              [handwritingPlan]="handwritingPlan()"
              [artifact]="artifact()"
              [saveOutcome]="saveOutcome()"
              [nextQuestionId]="nextQuestionId()"
              (retryCapture)="stage.set('captura')"
              (retryWorker)="runAudit()"
              (inspectCalibration)="stage.set('calibracao')"
              (assistedAuditRequested)="runAssistedAudit($event)"
            />
          }
        }
      </div>
    </section>

    <!-- Folha A4 dedicada exclusivamente à impressão -->
    <div id="print-molde-a4" aria-hidden="true">
      @if (question(); as q) {
        <div style="border: 2px solid #0f172a; padding: 16mm; min-height: 245mm;">
          <div style="display: flex; justify-content: space-between; align-items: baseline; border-bottom: 1.5px solid #334155; padding-bottom: 6mm; margin-bottom: 10mm;">
            <div>
              <strong style="font-size: 16pt;">Caderno Chave Lab — Folha de Resolução</strong>
              <div style="font-size: 11pt; margin-top: 2mm;">
                Exercício {{ q.id }} · Resolva pelo algoritmo da chave e depois fotografe bem iluminado.
              </div>
            </div>
            <div style="font-size: 18pt; font-weight: 700;">
              {{ q.dividend }} ÷ {{ q.divisor }}
            </div>
          </div>

          <div style="position: relative; border: 1px dashed #94a3b8; height: 155mm; background-image: linear-gradient(to bottom, #cbd5e1 1px, transparent 1px); background-size: 100% 12mm; padding: 12mm;">
            <div style="font-size: 20pt; font-weight: 700; display: flex; align-items: flex-start; gap: 6mm; margin-left: 35mm;">
              <span style="min-width: 35mm; text-align: right;">{{ q.dividend }}</span>
              <span style="display: inline-block; min-width: 40mm; border-left: 3px solid #0f172a; border-bottom: 3px solid #0f172a; padding: 0 4mm 2mm 4mm;">
                {{ q.divisor }}
              </span>
            </div>
          </div>

          <p style="font-size: 9pt; margin-top: 8mm; color: #334155;">
            Dica: mantenha as quatro regiões da chave visíveis dentro do enquadramento (dividendo, divisor, quociente e cascata até o resto final).
          </p>
        </div>
      }
    </div>
  `
})
export class ExercisePageComponent implements OnInit, OnDestroy {
  protected readonly catalog = inject(CatalogService);
  private readonly sessionStore = inject(SessionStoreService);
  private readonly visionWorker = inject(VisionWorkerService);
  private readonly liveAnnouncer = inject(LiveAnnouncer);
  private readonly route = inject(ActivatedRoute);

  private readonly capturePanel = viewChild(CapturePanelComponent);

  private readonly paramId = toSignal(
    this.route.paramMap.pipe(map((params) => params.get('id') ?? 'N1-Q01')),
    { initialValue: 'N1-Q01' }
  );

  readonly questionId = computed(() => this.paramId());
  readonly question = computed<QuestionDefinition | undefined>(() =>
    this.catalog.getQuestionById(this.questionId())
  );
  readonly expectedTree = computed(() => {
    const q = this.question();
    return q ? this.catalog.getTreeForQuestion(q) : null;
  });
  readonly nextQuestionId = computed(() => {
    const list = this.catalog.questions();
    const idx = list.findIndex((item) => item.id === this.questionId());
    if (idx < 0 || idx + 1 >= list.length) return null;
    return list[idx + 1].id;
  });

  protected readonly Math = Math;

  readonly scanPreviewCanvas = viewChild<ElementRef<HTMLCanvasElement>>('scanPreviewCanvas');

  readonly workerState = this.visionWorker.state;
  readonly stage = signal<ExerciseStage>('captura');
  readonly captureError = signal<string | null>(null);

  readonly workingRgba = signal<Uint8ClampedArray | null>(null);
  readonly workingWidth = signal(0);
  readonly workingHeight = signal(0);
  readonly detectedBlocks = signal<InkBlock[]>([]);
  readonly roi = signal<RoiRect>({ x: 0, y: 0, w: 0, h: 0, label: 'Folha inteira' });
  readonly auditedRoiRect = signal<RoiRect | null>(null);
  readonly auditedRoiRgba = computed<Uint8ClampedArray | null>(() => {
    const rgba = this.workingRgba();
    const sw = this.workingWidth();
    const rect = this.auditedRoiRect();
    if (!rgba || !sw || !rect || rect.w < 24 || rect.h < 24) return null;
    return cropRgbaRect(rgba, sw, rect);
  });

  readonly artifact = signal<VectorArtifact | null>(null);
  readonly extractedAttempt = signal<ExtractedChaveAttempt | null>(null);
  readonly provisionalExtracted = signal<ExtractedChaveAttempt | null>(null);
  readonly provisionalDiagnostic = signal<DiagnosticResult | null>(null);
  readonly handwritingPlan = signal<string[]>([]);
  readonly diagnostic = signal<DiagnosticResult | null>(null);
  readonly saveOutcome = signal<RecordAttemptOutcome | null>(null);

  private rawImageBytes: Uint8Array | null = null;
  private lastRouteId = '';

  constructor() {
    effect(() => {
      const currentId = this.questionId();
      if (this.lastRouteId && this.lastRouteId !== currentId) {
        this.resetForExerciseChange();
      }
      this.lastRouteId = currentId;
    });

    effect(() => {
      if (this.stage() !== 'processamento') return;
      const canvasRef = this.scanPreviewCanvas();
      const rgba = this.workingRgba();
      const sw = this.workingWidth();
      const sh = this.workingHeight();
      const rect = this.auditedRoiRect() ?? this.roi();
      if (!canvasRef || !rgba || !sw || !sh || rect.w < 24 || rect.h < 24) return;
      const cropped = cropRgbaRect(rgba, sw, rect);
      const canvas = canvasRef.nativeElement;
      canvas.width = rect.w;
      canvas.height = rect.h;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.putImageData(new ImageData(new Uint8ClampedArray(cropped), rect.w, rect.h), 0, 0);
      }
      cropped.fill(0);
    });
  }

  ngOnInit(): void {
    void this.catalog.ensureLoaded();
  }

  ngOnDestroy(): void {
    this.visionWorker.cancelActive('Saída do exercício.');
    this.capturePanel()?.stopCamera();
    this.clearWorkingBuffers();
  }

  modeMeta(mode: QuestionDefinition['mode']) {
    return getModeMeta(mode);
  }

  printSheet(): void {
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
  }

  showDecimalDiagnostic(q: QuestionDefinition): void {
    const emptyArtifact: VectorArtifact = {
      roiLabel: 'Estrutura decimal',
      width: 0,
      height: 0,
      polylines: [],
      sectors: {
        splitX: 0,
        splitY: 0,
        chaveGeometryDetected: false,
        counts: { dividend: 0, divisor: 0, quotient: 0, cascade: 0 },
        sectorInk: { dividend: 0, divisor: 0, quotient: 0, cascade: 0 },
        inkTotal: 0,
        method: 'decimal',
        bbox: null,
        hLine: null,
        vLine: null,
        splitNorm: { x: 0, y: 0 }
      },
      ocr: {
        available: false,
        reason: 'Modo decimal requer conferência manual.',
        model: 'mnist-digits.onnx',
        modelVersion: 'mnist-mlp-v1',
        preprocessingVersion: 'otsu-mild-smooth-v2',
        sectors: {
          dividend: { rect: null, candidateCount: 0, digits: [], text: '', confidence: 0 },
          divisor: { rect: null, candidateCount: 0, digits: [], text: '', confidence: 0 },
          quotient: { rect: null, candidateCount: 0, digits: [], text: '', confidence: 0 },
          cascade: { rect: null, candidateCount: 0, digits: [], text: '', confidence: 0 }
        },
        cascadeRows: []
      },
      wipedBytesCount: 0,
      otsuThreshold: 0,
      rawVertices: 0,
      rdpVertices: 0
    };
    const decision = decideAudit(emptyArtifact, q);
    if (decision.kind !== 'AUDITABLE') {
      this.diagnostic.set(decision.diagnostic);
      this.extractedAttempt.set(null);
      this.provisionalExtracted.set(decision.provisionalExtracted ?? null);
      this.provisionalDiagnostic.set(decision.provisionalDiagnostic ?? null);
      this.handwritingPlan.set(decision.handwritingPlan ?? []);
      this.saveOutcome.set(null);
      this.stage.set('diagnostico');
    }
  }

  async handleFile(file: File): Promise<void> {
    this.captureError.set(null);
    this.clearWorkingBuffers();

    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    const magic = validateImageMagicBytes(bytes);
    if (!magic.valid || !magic.format) {
      bytes.fill(0);
      this.captureError.set(
        `Arquivo inválido pelos Magic Bytes (${magic.label}; aceito apenas JPEG ou PNG real).`
      );
      return;
    }

    try {
      const decoded = await decodeImageFileToWorkingRgba(bytes, magic.format, 960);
      this.rawImageBytes = bytes;
      this.workingRgba.set(decoded.rgba);
      this.workingWidth.set(decoded.width);
      this.workingHeight.set(decoded.height);

      const blocks = detectInkBlocks(decoded.rgba, decoded.width, decoded.height);
      this.detectedBlocks.set(blocks);

      const initial = blocks[0] ?? {
        x: 0,
        y: 0,
        w: decoded.width,
        h: decoded.height,
        label: 'Folha inteira'
      };
      this.roi.set({
        x: initial.x,
        y: initial.y,
        w: initial.w,
        h: initial.h,
        label: initial.label
      });
    } catch (err) {
      bytes.fill(0);
      this.captureError.set(
        err instanceof Error ? err.message : 'Não foi possível decodificar a imagem selecionada.'
      );
    }
  }

  async runSimulatedSheet(): Promise<void> {
    const tree = this.expectedTree();
    if (!tree) return;
    this.captureError.set(null);
    try {
      const pngBytes = await generateSimulatedNotebookPng(tree);
      const blob = new Blob([new Uint8Array(pngBytes)], { type: 'image/png' });
      const file = new File([blob], `${this.questionId()}-simulada.png`, { type: 'image/png' });
      pngBytes.fill(0);
      await this.handleFile(file);
    } catch (err) {
      this.captureError.set(
        err instanceof Error ? err.message : 'Falha ao gerar folha simulada local.'
      );
    }
  }

  cancelProcessing(): void {
    this.visionWorker.cancelActive('Processamento cancelado pelo usuário.');
    this.stage.set('captura');
  }

  runAssistedAudit(confirmed: AssistedAuditConfirmation): void {
    const q = this.question();
    const art = this.artifact();
    if (!q || !art) return;

    const rows = confirmed.cascadeLines.map((text) => ({
      text,
      confidence: 1,
      digits: []
    }));
    const parsed = parseCascadeRows(confirmed.dividend, confirmed.quotient, rows);
    const extracted: ExtractedChaveAttempt = {
      hasChaveGeometry: true,
      dividend: confirmed.dividend,
      divisor: confirmed.divisor,
      quotient: confirmed.quotient,
      finalRemainder: parsed.ok ? parsed.finalRemainder : rows[rows.length - 1]?.text ?? '',
      cascadeSteps: parsed.ok ? parsed.steps : [],
      rawCascadeRows: confirmed.cascadeLines
    };

    const tree = buildBrazilianChaveTree(q.dividend, q.divisor, q.mode);
    const diag = evaluateChaveAttempt(tree, extracted);
    const assistedDiag: DiagnosticResult = {
      ...diag,
      guidance: `${diag.guidance} (Auditoria assistida com revisão manual dos dígitos na Lente.)`
    };

    this.extractedAttempt.set(extracted);
    this.provisionalExtracted.set(null);
    this.provisionalDiagnostic.set(null);
    this.handwritingPlan.set([]);
    this.diagnostic.set(assistedDiag);
    void this.liveAnnouncer.announce(`Auditoria assistida concluída: ${assistedDiag.title}`);

    if (
      assistedDiag.status === 'CHAVE_COMPLETA' ||
      assistedDiag.status === 'APROXIMACAO_METODO' ||
      assistedDiag.status === 'RESULTADO_SEM_CHAVE' ||
      assistedDiag.status === 'ERRO_NO_ALGORITMO'
    ) {
      const outcome = this.sessionStore.recordAuditedAttempt({
        attemptId: createAttemptId(),
        sessionToken: this.sessionStore.sessionToken(),
        questionId: q.id,
        status: assistedDiag.status,
        structuralSimilarity: assistedDiag.structuralSimilarity ?? 0,
        divergenceStep: assistedDiag.divergenceStep,
        feedbackCode: assistedDiag.feedbackCode,
        quadrantSelected: `${this.roi().label} (revisão Lens)`,
        extractedMath: extracted,
        vectorPaths: art.polylines,
        pipelineVersion: art.pipelineVersion,
        createdAt: new Date().toISOString()
      });
      this.saveOutcome.set(outcome);
    }
  }

  async runAudit(): Promise<void> {
    const q = this.question();
    const rgba = this.workingRgba();
    const sw = this.workingWidth();
    const activeRoi = this.roi();
    if (!q || !rgba || !sw || activeRoi.w < 24 || activeRoi.h < 24) {
      this.captureError.set('Carregue uma foto e defina um recorte válido antes de auditar.');
      return;
    }

    const activeQuestionId = q.id;
    this.captureError.set(null);
    this.artifact.set(null);
    this.auditedRoiRect.set({ ...activeRoi });
    this.extractedAttempt.set(null);
    this.provisionalExtracted.set(null);
    this.provisionalDiagnostic.set(null);
    this.handwritingPlan.set([]);
    this.diagnostic.set(null);
    this.saveOutcome.set(null);
    this.stage.set('processamento');

    const roiRgba = cropRgbaRect(rgba, sw, activeRoi);
    const rawCopy = this.rawImageBytes ? new Uint8Array(this.rawImageBytes) : new Uint8Array(0);

    try {
      const result = await this.visionWorker.run({
        rawBytes: rawCopy,
        rgba: roiRgba,
        width: activeRoi.w,
        height: activeRoi.h,
        roiLabel: activeRoi.label
      });

      // Zera buffers na memória RAM imediatamente após resposta do Worker
      rawCopy.fill(0);
      roiRgba.fill(0);

      if (this.questionId() !== activeQuestionId) {
        return; // Usuário trocou de exercício enquanto processava
      }

      this.clearRawBytesOnly();
      this.artifact.set(result);

      const decision = decideAudit(result, q);
      if (decision.kind === 'AUDITABLE') {
        const tree = buildBrazilianChaveTree(q.dividend, q.divisor, q.mode);
        const diag = evaluateChaveAttempt(tree, decision.extracted);
        this.extractedAttempt.set(decision.extracted);
        this.provisionalExtracted.set(null);
        this.provisionalDiagnostic.set(null);
        this.handwritingPlan.set([]);
        this.diagnostic.set(diag);
        void this.liveAnnouncer.announce(`Auditoria concluída: ${diag.title}`);

        if (
          diag.status === 'CHAVE_COMPLETA' ||
          diag.status === 'APROXIMACAO_METODO' ||
          diag.status === 'RESULTADO_SEM_CHAVE' ||
          diag.status === 'ERRO_NO_ALGORITMO'
        ) {
          const outcome = this.sessionStore.recordAuditedAttempt({
            attemptId: createAttemptId(),
            sessionToken: this.sessionStore.sessionToken(),
            questionId: q.id,
            status: diag.status,
            structuralSimilarity: diag.structuralSimilarity ?? 0,
            divergenceStep: diag.divergenceStep,
            feedbackCode: diag.feedbackCode,
            quadrantSelected: activeRoi.label,
            extractedMath: decision.extracted,
            vectorPaths: result.polylines,
            pipelineVersion: result.pipelineVersion,
            createdAt: new Date().toISOString()
          });
          this.saveOutcome.set(outcome);
        }
      } else {
        this.extractedAttempt.set(null);
        this.provisionalExtracted.set(decision.provisionalExtracted ?? null);
        this.provisionalDiagnostic.set(decision.provisionalDiagnostic ?? null);
        this.handwritingPlan.set(decision.handwritingPlan ?? []);
        this.diagnostic.set(decision.diagnostic);
        this.saveOutcome.set(null);
        void this.liveAnnouncer.announce(`Auditoria concluída: ${decision.diagnostic.title}`);
      }

      this.stage.set('diagnostico');
    } catch (err) {
      rawCopy.fill(0);
      roiRgba.fill(0);
      if (this.questionId() !== activeQuestionId) {
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      if (/cancelad/i.test(message)) {
        this.stage.set('captura');
        return;
      }
      this.diagnostic.set({
        status: 'FALHA_TECNICA',
        feedbackCode: 'RUNTIME_FAILURE',
        title: 'Falha técnica no processamento local',
        guidance: `O worker local não conseguiu concluir a leitura (${message}).`,
        recoveryAction: 'tentar_novamente',
        divergenceStep: null,
        stepDiffs: []
      });
      this.extractedAttempt.set(null);
      this.provisionalExtracted.set(null);
      this.provisionalDiagnostic.set(null);
      this.handwritingPlan.set([]);
      this.saveOutcome.set(null);
      this.stage.set('diagnostico');
    }
  }

  clearWorkingBuffers(): void {
    this.clearRawBytesOnly();
    const rgba = this.workingRgba();
    if (rgba) rgba.fill(0);
    this.workingRgba.set(null);
    this.workingWidth.set(0);
    this.workingHeight.set(0);
    this.detectedBlocks.set([]);
    this.auditedRoiRect.set(null);
    this.roi.set({ x: 0, y: 0, w: 0, h: 0, label: 'Folha inteira' });
  }

  private clearRawBytesOnly(): void {
    if (this.rawImageBytes) {
      this.rawImageBytes.fill(0);
      this.rawImageBytes = null;
    }
  }

  private resetForExerciseChange(): void {
    this.visionWorker.cancelActive('Mudança de exercício.');
    this.capturePanel()?.stopCamera();
    this.clearWorkingBuffers();
    this.captureError.set(null);
    this.artifact.set(null);
    this.extractedAttempt.set(null);
    this.provisionalExtracted.set(null);
    this.provisionalDiagnostic.set(null);
    this.handwritingPlan.set([]);
    this.diagnostic.set(null);
    this.saveOutcome.set(null);
    this.stage.set('captura');
  }
}
