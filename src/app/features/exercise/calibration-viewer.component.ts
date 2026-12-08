import { Component, ElementRef, computed, effect, input, signal, viewChild } from '@angular/core';
import { MatTooltipModule } from '@angular/material/tooltip';
import { OCR_ACCEPT_CONFIDENCE } from '../../domain/chave-engine';
import type { SectorCalibration, VectorArtifact } from '../../domain/models';
import { HlmBadgeDirective } from '../../ui/helm/hlm-badge.directive';
import { HlmButtonDirective } from '../../ui/helm/hlm-button.directive';
import { HlmCardDirective } from '../../ui/helm/hlm-card.directive';
import { enhanceNotebookRgbaFast } from '../../vision/notebook-enhancer';

type SectorFilter = 'all' | 'dividend' | 'divisor' | 'quotient' | 'cascade';
type LensLayer = 'lens' | 'enhanced' | 'vector' | 'photo';

interface InspectedDigitBox {
  x: number;
  y: number;
  w: number;
  h: number;
  digit: number;
  confidence: number;
  confident: boolean;
  sectorLabel: string;
}

const SECTOR_LABELS: Record<'dividend' | 'divisor' | 'quotient' | 'cascade', string> = {
  dividend: 'Dividendo',
  divisor: 'Divisor',
  quotient: 'Quociente',
  cascade: 'Cascata'
};

@Component({
  selector: 'ccl-calibration-viewer',
  standalone: true,
  imports: [MatTooltipModule, HlmBadgeDirective, HlmButtonDirective, HlmCardDirective],
  template: `
    @if (artifact(); as art) {
      <div class="space-y-4" data-testid="calibration-viewer">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 class="text-xs font-bold">
              Inspeção Google Lens Local — Foto + Vetor OpenCV + OCR ({{ art.roiLabel }})
            </h3>
            <p class="text-[11px] text-[var(--ink-muted)]">
              Polilinhas RDP: {{ art.rdpVertices }} vértices (de {{ art.rawVertices }} brutos) · Limiar={{ art.otsuThreshold }} ·
              Buffers zerados: {{ art.wipedBytesCount }} bytes
            </p>
          </div>

          <div class="flex flex-wrap items-center gap-1.5">
            @if (art.enhancement?.applied) {
              <span
                hlmBadge
                variant="accent"
                data-testid="notebook-enhancement-badge"
                [matTooltip]="'Pré-tratamento automático: ' + art.enhancement!.stepsApplied.join(', ')"
              >
                Filtro Caderno Ativo
              </span>
            }
            <span
              hlmBadge
              [variant]="art.sectors.chaveGeometryDetected ? 'success' : 'warning'"
            >
              {{ art.sectors.chaveGeometryDetected ? 'Chave em L detectada (' + art.sectors.method + ')' : 'Chave em L incerta' }}
            </span>
          </div>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-2">
          <div role="group" aria-label="Camada de visualização Lens" class="flex flex-wrap gap-1.5" data-testid="lens-layer-switcher">
            @if (hasBackdrop()) {
              <button
                type="button"
                hlmBtn
                size="sm"
                matTooltip="Sobrepõe vetores OpenCV e dígitos OCR na foto original"
                [variant]="effectiveLayer() === 'lens' ? 'default' : 'outline'"
                (click)="layerMode.set('lens')"
              >
                Lente (Foto + OCR)
              </button>
              <button
                type="button"
                hlmBtn
                size="sm"
                matTooltip="Mostra a folha após equilíbrio de iluminação e atenuação de pautas coloridas"
                [variant]="effectiveLayer() === 'enhanced' ? 'default' : 'outline'"
                (click)="layerMode.set('enhanced')"
              >
                Foto Tratada
              </button>
            }
            <button
              type="button"
              hlmBtn
              size="sm"
              matTooltip="Exibe somente os contornos e caixas vetoriais extraídos"
              [variant]="effectiveLayer() === 'vector' ? 'default' : 'outline'"
              (click)="layerMode.set('vector')"
            >
              Vetor OpenCV
            </button>
            @if (hasBackdrop()) {
              <button
                type="button"
                hlmBtn
                size="sm"
                [variant]="effectiveLayer() === 'photo' ? 'default' : 'outline'"
                (click)="layerMode.set('photo')"
              >
                Somente Foto
              </button>
            }
          </div>

          <div role="group" aria-label="Filtrar setor na Lente" class="flex flex-wrap gap-1.5">
            @for (opt of sectorOptions; track opt.key) {
              <button
                type="button"
                hlmBtn
                size="sm"
                [variant]="activeSector() === opt.key ? 'default' : 'outline'"
                (click)="selectSectorFilter(opt.key)"
              >
                {{ opt.label }}
              </button>
            }
          </div>
        </div>

        <div
          class="rounded-lg border border-[var(--border-tech)] p-2 sm:p-3 overflow-hidden flex justify-center"
          [class.vector-grid-bg]="effectiveLayer() === 'vector'"
          [class.bg-slate-950]="effectiveLayer() !== 'vector'"
        >
          <div class="relative inline-block max-w-full">
            @if (hasBackdrop() && effectiveLayer() !== 'vector') {
              <canvas
                #photoBackdrop
                class="max-w-full max-h-96 w-auto h-auto block rounded transition-opacity"
                [class.opacity-80]="effectiveLayer() === 'lens'"
                [class.opacity-100]="effectiveLayer() === 'photo'"
              ></canvas>
            }

            <svg
              [attr.viewBox]="'0 0 ' + art.width + ' ' + art.height"
              role="img"
              aria-label="Representação Lens dos quatro setores e dígitos identificados"
              [class]="hasBackdrop() && effectiveLayer() !== 'vector'
                ? 'absolute inset-0 w-full h-full block'
                : 'w-full max-h-96 h-auto block mx-auto'"
            >
              @if (sectorBoxes(); as boxes) {
                @if (activeSector() === 'all' || activeSector() === 'dividend') {
                  <rect
                    [attr.x]="boxes.dividend.x"
                    [attr.y]="boxes.dividend.y"
                    [attr.width]="boxes.dividend.w"
                    [attr.height]="boxes.dividend.h"
                    fill="rgba(14, 165, 233, 0.08)"
                    stroke="#38bdf8"
                    stroke-dasharray="5 4"
                    stroke-width="1.8"
                  />
                }
                @if (activeSector() === 'all' || activeSector() === 'divisor') {
                  <rect
                    [attr.x]="boxes.divisor.x"
                    [attr.y]="boxes.divisor.y"
                    [attr.width]="boxes.divisor.w"
                    [attr.height]="boxes.divisor.h"
                    fill="rgba(16, 185, 129, 0.08)"
                    stroke="#10b981"
                    stroke-dasharray="5 4"
                    stroke-width="1.8"
                  />
                }
                @if (activeSector() === 'all' || activeSector() === 'quotient') {
                  <rect
                    [attr.x]="boxes.quotient.x"
                    [attr.y]="boxes.quotient.y"
                    [attr.width]="boxes.quotient.w"
                    [attr.height]="boxes.quotient.h"
                    fill="rgba(245, 158, 11, 0.08)"
                    stroke="#f59e0b"
                    stroke-dasharray="5 4"
                    stroke-width="1.8"
                  />
                }
                @if (activeSector() === 'all' || activeSector() === 'cascade') {
                  <rect
                    [attr.x]="boxes.cascade.x"
                    [attr.y]="boxes.cascade.y"
                    [attr.width]="boxes.cascade.w"
                    [attr.height]="boxes.cascade.h"
                    fill="rgba(168, 85, 247, 0.08)"
                    stroke="#a855f7"
                    stroke-dasharray="5 4"
                    stroke-width="1.8"
                  />
                }
              }

              @if (effectiveLayer() !== 'photo') {
                @for (pts of polylineStrings(); track $index) {
                  <polyline
                    [attr.points]="pts"
                    fill="none"
                    [attr.stroke]="effectiveLayer() === 'lens' ? 'rgba(56, 189, 248, 0.72)' : 'currentColor'"
                    [attr.stroke-width]="effectiveLayer() === 'lens' ? '1.6' : '2'"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    class="text-[var(--ink-main)]"
                  />
                }

                @if (art.sectors.hLine; as hl) {
                  <line
                    [attr.x1]="hl.x0"
                    [attr.y1]="hl.y"
                    [attr.x2]="hl.x1"
                    [attr.y2]="hl.y"
                    stroke="#38bdf8"
                    stroke-width="3.2"
                  />
                }
                @if (art.sectors.vLine; as vl) {
                  <line
                    [attr.x1]="vl.x"
                    [attr.y1]="vl.y0"
                    [attr.x2]="vl.x"
                    [attr.y2]="vl.y1"
                    stroke="#38bdf8"
                    stroke-width="3.2"
                  />
                }

                @for (box of visibleDigitBoxes(); track $index) {
                  <g
                    class="cursor-pointer"
                    (click)="selectedDigitIndex.set($index)"
                  >
                    <rect
                      [attr.x]="box.x"
                      [attr.y]="box.y"
                      [attr.width]="box.w"
                      [attr.height]="box.h"
                      [attr.fill]="selectedDigitIndex() === $index ? 'rgba(56, 189, 248, 0.22)' : 'rgba(15, 23, 42, 0.08)'"
                      [attr.stroke]="selectedDigitIndex() === $index ? '#38bdf8' : (box.confident ? '#10b981' : '#f59e0b')"
                      [attr.stroke-width]="selectedDigitIndex() === $index ? '3' : '1.8'"
                      rx="3"
                    />
                    <rect
                      [attr.x]="box.x"
                      [attr.y]="Math.max(2, box.y - 16)"
                      width="46"
                      height="15"
                      rx="3"
                      [attr.fill]="box.confident ? '#065f46' : '#92400e'"
                    />
                    <text
                      [attr.x]="box.x + 4"
                      [attr.y]="Math.max(13, box.y - 5)"
                      font-size="10"
                      font-weight="700"
                      fill="#ffffff"
                    >
                      {{ box.digit }} · {{ Math.round(box.confidence * 100) }}%
                    </text>
                  </g>
                }
              }
            </svg>
          </div>
        </div>

        @if (selectedDigit(); as sel) {
          <div hlmCard padding="sm" class="flex flex-wrap items-center justify-between gap-2 text-xs" data-testid="lens-selected-digit">
            <div>
              <strong>Dígito inspecionado ({{ sel.sectorLabel }}):</strong>
              "{{ sel.digit }}" com {{ Math.round(sel.confidence * 100) }}% de confiança
              <span class="text-[var(--ink-muted)] font-mono">
                · Recorte {{ sel.w }}×{{ sel.h }} px em ({{ sel.x }},{{ sel.y }})
              </span>
            </div>
            <span hlmBadge [variant]="sel.confident ? 'success' : 'warning'">
              {{ sel.confident ? 'Acima do limiar (78%)' : 'Abaixo do limiar (revisar traço)' }}
            </span>
          </div>
        }

        <div class="grid gap-2 sm:grid-cols-2 lg:grid-cols-4 text-xs">
          @for (item of sectorSummaries(); track item.key) {
            <button
              type="button"
              hlmCard
              padding="sm"
              class="text-left space-y-1 transition-colors hover:border-[var(--accent)] cursor-pointer"
              [class.ring-2]="activeSector() === item.key"
              [class.ring-[var(--accent)]]="activeSector() === item.key"
              (click)="selectSectorFilter(activeSector() === item.key ? 'all' : item.key)"
            >
              <div class="flex items-center justify-between gap-2">
                <span class="font-bold">{{ item.label }}</span>
                <span hlmBadge [variant]="item.confident ? 'success' : 'warning'">
                  {{ item.text || '—' }}
                </span>
              </div>
              <p class="text-[11px] text-[var(--ink-muted)]">
                Confiança: {{ Math.round(item.confidence * 100) }}% · {{ item.count }} cand.
              </p>
            </button>
          }
        </div>

        @if (art.ocr.cascadeRows.length > 0) {
          <div hlmCard padding="sm" class="space-y-2">
            <span class="text-xs font-bold block">Linhas lidas na cascata</span>
            <div class="flex flex-wrap gap-2">
              @for (row of art.ocr.cascadeRows; track $index) {
                <span hlmBadge [variant]="row.confidence >= threshold ? 'success' : 'warning'">
                  Linha {{ $index + 1 }}: {{ row.text }} ({{ Math.round(row.confidence * 100) }}%)
                </span>
              }
            </div>
          </div>
        }
      </div>
    }
  `
})
export class CalibrationViewerComponent {
  protected readonly Math = Math;
  protected readonly threshold = OCR_ACCEPT_CONFIDENCE;

  readonly artifact = input<VectorArtifact | null>(null);
  readonly roiRgba = input<Uint8ClampedArray | null>(null);

  readonly photoBackdrop = viewChild<ElementRef<HTMLCanvasElement>>('photoBackdrop');

  readonly activeSector = signal<SectorFilter>('all');
  readonly layerMode = signal<LensLayer>('lens');
  readonly selectedDigitIndex = signal<number | null>(null);

  readonly hasBackdrop = computed(() => {
    const art = this.artifact();
    const rgba = this.roiRgba();
    return !!(art && rgba && art.width > 0 && art.height > 0 && rgba.length === art.width * art.height * 4);
  });

  readonly effectiveLayer = computed<LensLayer>(() => {
    if (!this.hasBackdrop()) return 'vector';
    return this.layerMode();
  });

  constructor() {
    effect(() => {
      const art = this.artifact();
      const rgba = this.roiRgba();
      const canvasRef = this.photoBackdrop();
      const layer = this.effectiveLayer();
      if (!art || !rgba || !canvasRef || layer === 'vector') return;
      if (rgba.length !== art.width * art.height * 4) return;
      const canvas = canvasRef.nativeElement;
      canvas.width = art.width;
      canvas.height = art.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const pixels =
        layer === 'enhanced'
          ? enhanceNotebookRgbaFast(rgba, art.width, art.height).rgba
          : rgba;
      ctx.putImageData(new ImageData(new Uint8ClampedArray(pixels), art.width, art.height), 0, 0);
    });
  }

  readonly sectorOptions: ReadonlyArray<{ key: SectorFilter; label: string }> = [
    { key: 'all', label: 'Todos os setores' },
    { key: 'dividend', label: 'Dividendo' },
    { key: 'divisor', label: 'Divisor' },
    { key: 'quotient', label: 'Quociente' },
    { key: 'cascade', label: 'Cascata' }
  ];

  readonly polylineStrings = computed<string[]>(() => {
    const art = this.artifact();
    if (!art) return [];
    return art.polylines.map((poly) => poly.map(([x, y]) => `${x},${y}`).join(' '));
  });

  readonly sectorBoxes = computed(() => {
    const art = this.artifact();
    if (!art) return null;
    const sec: SectorCalibration = art.sectors;
    const sx = sec.splitX;
    const sy = sec.splitY;
    return {
      dividend: { x: 0, y: 0, w: sx, h: sy },
      divisor: { x: sx, y: 0, w: Math.max(1, art.width - sx), h: sy },
      quotient: { x: sx, y: sy, w: Math.max(1, art.width - sx), h: Math.max(1, art.height - sy) },
      cascade: { x: 0, y: sy, w: sx, h: Math.max(1, art.height - sy) }
    };
  });

  readonly visibleDigitBoxes = computed<InspectedDigitBox[]>(() => {
    const art = this.artifact();
    if (!art) return [];
    const filter = this.activeSector();
    const keys: Array<'dividend' | 'divisor' | 'quotient' | 'cascade'> =
      filter === 'all' ? ['dividend', 'divisor', 'quotient', 'cascade'] : [filter];
    const boxes: InspectedDigitBox[] = [];
    for (const k of keys) {
      for (const d of art.ocr.sectors[k].digits) {
        boxes.push({
          ...d.bbox,
          digit: d.digit,
          confidence: d.confidence,
          confident: d.confidence >= OCR_ACCEPT_CONFIDENCE,
          sectorLabel: SECTOR_LABELS[k]
        });
      }
    }
    return boxes;
  });

  readonly selectedDigit = computed<InspectedDigitBox | null>(() => {
    const idx = this.selectedDigitIndex();
    if (idx === null) return null;
    return this.visibleDigitBoxes()[idx] ?? null;
  });

  readonly sectorSummaries = computed(() => {
    const art = this.artifact();
    if (!art) return [];
    const s = art.ocr.sectors;
    const rows = art.ocr.cascadeRows;
    const cascadeText = rows.length > 0 ? rows.map((r) => r.text).join(' · ') : s.cascade.text;
    const cascadeConf =
      rows.length > 0 ? Math.min(...rows.map((r) => r.confidence)) : s.cascade.confidence;
    return [
      { key: 'dividend' as const, label: 'Dividendo', text: s.dividend.text, confidence: s.dividend.confidence, count: s.dividend.candidateCount, confident: s.dividend.confidence >= OCR_ACCEPT_CONFIDENCE },
      { key: 'divisor' as const, label: 'Divisor', text: s.divisor.text, confidence: s.divisor.confidence, count: s.divisor.candidateCount, confident: s.divisor.confidence >= OCR_ACCEPT_CONFIDENCE },
      { key: 'quotient' as const, label: 'Quociente', text: s.quotient.text, confidence: s.quotient.confidence, count: s.quotient.candidateCount, confident: s.quotient.confidence >= OCR_ACCEPT_CONFIDENCE },
      { key: 'cascade' as const, label: 'Cascata', text: cascadeText, confidence: cascadeConf, count: s.cascade.candidateCount, confident: rows.length > 0 && cascadeConf >= OCR_ACCEPT_CONFIDENCE }
    ];
  });

  selectSectorFilter(filter: SectorFilter): void {
    this.activeSector.set(filter);
    this.selectedDigitIndex.set(null);
  }
}
