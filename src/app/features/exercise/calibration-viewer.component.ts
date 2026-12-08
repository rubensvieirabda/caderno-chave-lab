import { Component, computed, input, signal } from '@angular/core';
import { OCR_ACCEPT_CONFIDENCE } from '../../domain/chave-engine';
import type { SectorCalibration, VectorArtifact } from '../../domain/models';
import { HlmBadgeDirective } from '../../ui/helm/hlm-badge.directive';
import { HlmButtonDirective } from '../../ui/helm/hlm-button.directive';
import { HlmCardDirective } from '../../ui/helm/hlm-card.directive';

type SectorFilter = 'all' | 'dividend' | 'divisor' | 'quotient' | 'cascade';

@Component({
  selector: 'ccl-calibration-viewer',
  standalone: true,
  imports: [HlmBadgeDirective, HlmButtonDirective, HlmCardDirective],
  template: `
    @if (artifact(); as art) {
      <div class="space-y-4" data-testid="calibration-viewer">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 class="text-xs font-bold">
              Vetorização OpenCV.js + Leitura OCR Local ({{ art.roiLabel }})
            </h3>
            <p class="text-[11px] text-[var(--ink-muted)]">
              Polilinhas RDP: {{ art.rdpVertices }} vértices (de {{ art.rawVertices }} brutos) · Otsu={{ art.otsuThreshold }} ·
              Buffers zerados: {{ art.wipedBytesCount }} bytes · Pipeline {{ art.pipelineVersion }}
            </p>
          </div>

          <span
            hlmBadge
            [variant]="art.sectors.chaveGeometryDetected ? 'success' : 'warning'"
          >
            {{ art.sectors.chaveGeometryDetected ? 'Chave em L detectada (' + art.sectors.method + ')' : 'Chave em L incerta' }}
          </span>
        </div>

        <div role="group" aria-label="Destacar setor no diagrama vetorial" class="flex flex-wrap gap-1.5">
          @for (opt of sectorOptions; track opt.key) {
            <button
              type="button"
              hlmBtn
              size="sm"
              [variant]="activeSector() === opt.key ? 'default' : 'outline'"
              (click)="activeSector.set(opt.key)"
            >
              {{ opt.label }}
            </button>
          }
        </div>

        <div class="vector-grid-bg rounded border border-[var(--border-tech)] p-3 overflow-hidden">
          <svg
            [attr.viewBox]="'0 0 ' + art.width + ' ' + art.height"
            role="img"
            aria-label="Representação vetorial da conta e dos quatro setores detectados"
            class="w-full max-h-80 h-auto block mx-auto"
          >
            @if (sectorBoxes(); as boxes) {
              @if (activeSector() === 'all' || activeSector() === 'dividend') {
                <rect
                  [attr.x]="boxes.dividend.x"
                  [attr.y]="boxes.dividend.y"
                  [attr.width]="boxes.dividend.w"
                  [attr.height]="boxes.dividend.h"
                  fill="rgba(14, 165, 233, 0.10)"
                  stroke="#0284c7"
                  stroke-dasharray="4 3"
                  stroke-width="1.5"
                />
              }
              @if (activeSector() === 'all' || activeSector() === 'divisor') {
                <rect
                  [attr.x]="boxes.divisor.x"
                  [attr.y]="boxes.divisor.y"
                  [attr.width]="boxes.divisor.w"
                  [attr.height]="boxes.divisor.h"
                  fill="rgba(16, 185, 129, 0.10)"
                  stroke="#059669"
                  stroke-dasharray="4 3"
                  stroke-width="1.5"
                />
              }
              @if (activeSector() === 'all' || activeSector() === 'quotient') {
                <rect
                  [attr.x]="boxes.quotient.x"
                  [attr.y]="boxes.quotient.y"
                  [attr.width]="boxes.quotient.w"
                  [attr.height]="boxes.quotient.h"
                  fill="rgba(245, 158, 11, 0.10)"
                  stroke="#d97706"
                  stroke-dasharray="4 3"
                  stroke-width="1.5"
                />
              }
              @if (activeSector() === 'all' || activeSector() === 'cascade') {
                <rect
                  [attr.x]="boxes.cascade.x"
                  [attr.y]="boxes.cascade.y"
                  [attr.width]="boxes.cascade.w"
                  [attr.height]="boxes.cascade.h"
                  fill="rgba(168, 85, 247, 0.08)"
                  stroke="#7c3aed"
                  stroke-dasharray="4 3"
                  stroke-width="1.5"
                />
              }
            }

            @for (pts of polylineStrings(); track $index) {
              <polyline
                [attr.points]="pts"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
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
                stroke="#0284c7"
                stroke-width="3"
              />
            }
            @if (art.sectors.vLine; as vl) {
              <line
                [attr.x1]="vl.x"
                [attr.y1]="vl.y0"
                [attr.x2]="vl.x"
                [attr.y2]="vl.y1"
                stroke="#0284c7"
                stroke-width="3"
              />
            }

            @for (box of visibleDigitBoxes(); track $index) {
              <g>
                <rect
                  [attr.x]="box.x"
                  [attr.y]="box.y"
                  [attr.width]="box.w"
                  [attr.height]="box.h"
                  fill="none"
                  [attr.stroke]="box.confident ? '#059669' : '#d97706'"
                  stroke-width="1.5"
                />
                <text
                  [attr.x]="box.x"
                  [attr.y]="Math.max(12, box.y - 3)"
                  font-size="11"
                  font-weight="700"
                  [attr.fill]="box.confident ? '#059669' : '#b45309'"
                >
                  {{ box.digit }} ({{ Math.round(box.confidence * 100) }}%)
                </text>
              </g>
            }
          </svg>
        </div>

        <div class="grid gap-2 sm:grid-cols-2 lg:grid-cols-4 text-xs">
          @for (item of sectorSummaries(); track item.label) {
            <div hlmCard padding="sm" class="space-y-1">
              <div class="flex items-center justify-between gap-2">
                <span class="font-bold">{{ item.label }}</span>
                <span hlmBadge [variant]="item.confident ? 'success' : 'warning'">
                  {{ item.text || '—' }}
                </span>
              </div>
              <p class="text-[11px] text-[var(--ink-muted)]">
                Confiança: {{ Math.round(item.confidence * 100) }}% · {{ item.count }} cand.
              </p>
            </div>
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
  readonly activeSector = signal<SectorFilter>('all');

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

  readonly visibleDigitBoxes = computed(() => {
    const art = this.artifact();
    if (!art) return [];
    const filter = this.activeSector();
    const keys: Array<'dividend' | 'divisor' | 'quotient' | 'cascade'> =
      filter === 'all' ? ['dividend', 'divisor', 'quotient', 'cascade'] : [filter];
    const boxes: Array<{ x: number; y: number; w: number; h: number; digit: number; confidence: number; confident: boolean }> = [];
    for (const k of keys) {
      for (const d of art.ocr.sectors[k].digits) {
        boxes.push({
          ...d.bbox,
          digit: d.digit,
          confidence: d.confidence,
          confident: d.confidence >= OCR_ACCEPT_CONFIDENCE
        });
      }
    }
    return boxes;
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
      { label: 'Dividendo', text: s.dividend.text, confidence: s.dividend.confidence, count: s.dividend.candidateCount, confident: s.dividend.confidence >= OCR_ACCEPT_CONFIDENCE },
      { label: 'Divisor', text: s.divisor.text, confidence: s.divisor.confidence, count: s.divisor.candidateCount, confident: s.divisor.confidence >= OCR_ACCEPT_CONFIDENCE },
      { label: 'Quociente', text: s.quotient.text, confidence: s.quotient.confidence, count: s.quotient.candidateCount, confident: s.quotient.confidence >= OCR_ACCEPT_CONFIDENCE },
      { label: 'Cascata', text: cascadeText, confidence: cascadeConf, count: s.cascade.candidateCount, confident: rows.length > 0 && cascadeConf >= OCR_ACCEPT_CONFIDENCE }
    ];
  });
}
