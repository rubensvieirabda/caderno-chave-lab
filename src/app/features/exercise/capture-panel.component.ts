import {
  Component,
  ElementRef,
  OnDestroy,
  effect,
  input,
  output,
  signal,
  viewChild
} from '@angular/core';
import type { InkBlock } from '../../vision/ink-blocks';
import { HlmBadgeDirective } from '../../ui/helm/hlm-badge.directive';
import { HlmButtonDirective } from '../../ui/helm/hlm-button.directive';
import { HlmCardDirective } from '../../ui/helm/hlm-card.directive';

export interface RoiRect {
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
}

type DragMode =
  | { kind: 'new'; anchorX: number; anchorY: number }
  | { kind: 'move'; startX: number; startY: number; origin: RoiRect }
  | { kind: 'handle'; handle: 'nw' | 'ne' | 'sw' | 'se'; origin: RoiRect };

const MIN_ROI_SIZE = 24;

function drawCornerBrackets(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  cornerLen: number,
  color: string,
  lineWidth: number
): void {
  const cl = Math.min(cornerLen, w * 0.4, h * 0.4);
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.beginPath();
  // Top-left
  ctx.moveTo(x, y + cl);
  ctx.lineTo(x, y);
  ctx.lineTo(x + cl, y);
  // Top-right
  ctx.moveTo(x + w - cl, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + cl);
  // Bottom-right
  ctx.moveTo(x + w, y + h - cl);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x + w - cl, y + h);
  // Bottom-left
  ctx.moveTo(x + cl, y + h);
  ctx.lineTo(x, y + h);
  ctx.lineTo(x, y + h - cl);
  ctx.stroke();
}

@Component({
  selector: 'ccl-capture-panel',
  standalone: true,
  imports: [HlmBadgeDirective, HlmButtonDirective, HlmCardDirective],
  styles: [
    `
      @keyframes cclLensScanSweep {
        0% {
          top: 4%;
          opacity: 0.25;
        }
        50% {
          top: 90%;
          opacity: 0.95;
        }
        100% {
          top: 4%;
          opacity: 0.25;
        }
      }
      .ccl-lens-beam {
        animation: cclLensScanSweep 2.1s ease-in-out infinite;
      }
    `
  ],
  template: `
    <div class="space-y-4">
      <div
        class="rounded-xl border-2 border-dashed p-5 text-center transition-colors space-y-3"
        [class.border-[var(--accent)]]="dragOver()"
        [class.bg-[var(--muted)]]="dragOver()"
        [class.border-[var(--border-tech)]]="!dragOver()"
        (dragover)="onDragOver($event)"
        (dragleave)="onDragLeave()"
        (drop)="onDrop($event)"
      >
        <div class="flex flex-wrap items-center justify-center gap-2">
          <span hlmBadge variant="accent">MODO LENTE LOCAL</span>
          <p class="text-xs font-bold">
            Envie a foto ou aponte a câmera para a conta no caderno
          </p>
        </div>
        <p class="text-[11px] text-[var(--ink-muted)]">
          Detectamos automaticamente os blocos de escrita como no Google Lens. Toque em um bloco destacado, ajuste as alças de canto ou desenhe uma região.
        </p>

        <div class="flex flex-wrap items-center justify-center gap-2 pt-1">
          <label
            hlmBtn
            variant="default"
            size="sm"
            class="cursor-pointer"
            for="exercise-photo-input"
          >
            Selecionar foto (JPEG/PNG)
          </label>
          <input
            id="exercise-photo-input"
            data-testid="file-input"
            type="file"
            accept="image/png,image/jpeg,.png,.jpg,.jpeg"
            class="sr-only"
            (change)="onFileInputChange($event)"
          />

          <button
            type="button"
            hlmBtn
            variant="outline"
            size="sm"
            data-testid="camera-toggle-btn"
            (click)="toggleCamera()"
          >
            {{ cameraActive() ? 'Fechar câmera' : 'Abrir Lente (câmera)' }}
          </button>

          @if (canSimulate()) {
            <button
              type="button"
              hlmBtn
              variant="outline"
              size="sm"
              data-testid="simulate-sheet-btn"
              (click)="simulateRequested.emit()"
            >
              Gerar folha simulada (teste rápido)
            </button>
          }
        </div>

        @if (cameraError()) {
          <p role="alert" class="text-xs text-rose-700 dark:text-rose-300 font-semibold pt-1">
            {{ cameraError() }}
          </p>
        }
      </div>

      @if (cameraActive()) {
        <div hlmCard padding="sm" class="space-y-3" data-testid="lens-camera-viewfinder">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span hlmBadge variant="accent">VISOR DA LENTE AO VIVO (LOCAL)</span>
            <button type="button" hlmBtn variant="outline" size="sm" (click)="stopCamera()">
              Encerrar câmera
            </button>
          </div>

          <div class="relative rounded-lg overflow-hidden border border-[var(--border-tech)] bg-black">
            <video
              #videoEl
              autoplay
              playsinline
              muted
              class="w-full max-h-96 object-contain block mx-auto"
            ></video>
            <!-- Mira estilo Google Lens -->
            <div class="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
              <div class="relative w-full max-w-sm aspect-[4/3] border border-white/30 rounded-lg">
                <span class="absolute -top-0.5 -left-0.5 w-6 h-6 border-t-4 border-l-4 border-sky-400 rounded-tl-md"></span>
                <span class="absolute -top-0.5 -right-0.5 w-6 h-6 border-t-4 border-r-4 border-sky-400 rounded-tr-md"></span>
                <span class="absolute -bottom-0.5 -left-0.5 w-6 h-6 border-b-4 border-l-4 border-sky-400 rounded-bl-md"></span>
                <span class="absolute -bottom-0.5 -right-0.5 w-6 h-6 border-b-4 border-r-4 border-sky-400 rounded-br-md"></span>
                <div class="absolute inset-x-4 top-1/2 border-t border-dashed border-white/25"></div>
                <span class="absolute bottom-2 left-1/2 -translate-x-1/2 px-2.5 py-0.5 rounded-full bg-slate-950/85 text-white text-[11px] font-semibold whitespace-nowrap">
                  Alinhe a chave em L dentro da moldura
                </span>
              </div>
            </div>
          </div>

          <div class="flex justify-center">
            <button
              type="button"
              hlmBtn
              variant="default"
              size="sm"
              (click)="captureCameraFrame()"
            >
              Capturar e enquadrar na Lente
            </button>
          </div>
        </div>
      }

      @if (hasImage()) {
        <div hlmCard padding="sm" class="space-y-3" data-testid="roi-editor">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 class="text-xs font-bold">
                Enquadramento Inteligente (Lens) — {{ workingWidth() }}×{{ workingHeight() }} px
              </h3>
              <p class="text-[11px] text-[var(--ink-muted)]">
                Clique em um bloco pontilhado na foto, arraste os cantos para ajustar ou mova a área selecionada.
              </p>
            </div>
            <button
              type="button"
              hlmBtn
              variant="ghost"
              size="sm"
              (click)="clearImageRequested.emit()"
            >
              Descartar imagem
            </button>
          </div>

          <div role="group" aria-label="Blocos de tinta detectados" class="flex flex-wrap gap-2">
            <button
              type="button"
              hlmBtn
              size="sm"
              [variant]="roi().label === 'Folha inteira' ? 'default' : 'outline'"
              (click)="selectFullSheet()"
            >
              Folha inteira
            </button>
            @for (blk of blocks(); track blk.label) {
              <button
                type="button"
                hlmBtn
                size="sm"
                [variant]="roi().label === blk.label ? 'default' : 'outline'"
                (click)="selectBlock(blk)"
              >
                {{ blk.label }} ({{ blk.w }}×{{ blk.h }})
              </button>
            }
          </div>

          <div class="relative overflow-x-auto rounded-lg border border-[var(--border-tech)] bg-slate-950/5">
            <canvas
              #roiCanvas
              tabindex="0"
              role="application"
              aria-label="Área interativa da Lente. Clique em um bloco detectado, arraste os cantos ou use as setas e Shift mais setas."
              class="max-w-full h-auto block mx-auto touch-none"
              [style.cursor]="canvasCursor()"
              (pointerdown)="onPointerDown($event)"
              (pointermove)="onPointerMove($event)"
              (pointerup)="onPointerUp($event)"
              (pointercancel)="onPointerUp($event)"
              (keydown)="onCanvasKeyDown($event)"
            ></canvas>

            @if (disabled()) {
              <div
                aria-hidden="true"
                class="pointer-events-none absolute inset-x-0 h-1 bg-gradient-to-r from-transparent via-sky-400 to-transparent shadow-[0_0_16px_rgba(56,189,248,0.9)] ccl-lens-beam"
              ></div>
            }
          </div>

          <details class="rounded border border-[var(--border-tech)] bg-[var(--muted)]/35 px-3 py-2">
            <summary class="cursor-pointer text-[11px] font-semibold text-[var(--ink-muted)]">
              Ajuste numérico fino ({{ roi().w }}×{{ roi().h }} px em {{ roi().x }},{{ roi().y }})
            </summary>
            <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs pt-2">
              <div>
                <label for="roi-x" class="block text-[11px] text-[var(--ink-muted)]">X (px)</label>
                <input
                  id="roi-x"
                  type="number"
                  class="w-full rounded border border-[var(--input)] bg-[var(--surface)] px-2 py-1"
                  [value]="roi().x"
                  (change)="updateNumericField('x', $event)"
                />
              </div>
              <div>
                <label for="roi-y" class="block text-[11px] text-[var(--ink-muted)]">Y (px)</label>
                <input
                  id="roi-y"
                  type="number"
                  class="w-full rounded border border-[var(--input)] bg-[var(--surface)] px-2 py-1"
                  [value]="roi().y"
                  (change)="updateNumericField('y', $event)"
                />
              </div>
              <div>
                <label for="roi-w" class="block text-[11px] text-[var(--ink-muted)]">Largura (px)</label>
                <input
                  id="roi-w"
                  type="number"
                  class="w-full rounded border border-[var(--input)] bg-[var(--surface)] px-2 py-1"
                  [value]="roi().w"
                  (change)="updateNumericField('w', $event)"
                />
              </div>
              <div>
                <label for="roi-h" class="block text-[11px] text-[var(--ink-muted)]">Altura (px)</label>
                <input
                  id="roi-h"
                  type="number"
                  class="w-full rounded border border-[var(--input)] bg-[var(--surface)] px-2 py-1"
                  [value]="roi().h"
                  (change)="updateNumericField('h', $event)"
                />
              </div>
            </div>
          </details>

          <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
            <span class="text-[11px] text-[var(--ink-muted)]">
              Região ativa: <strong>{{ roi().label }}</strong> ({{ roi().w }}×{{ roi().h }} px)
            </span>
            <button
              type="button"
              hlmBtn
              variant="default"
              data-testid="audit-submit-btn"
              [disabled]="disabled()"
              (click)="auditRequested.emit()"
            >
              {{ disabled() ? 'Lente analisando...' : 'Auditar cálculo no caderno' }}
            </button>
          </div>
        </div>
      }
    </div>
  `
})
export class CapturePanelComponent implements OnDestroy {
  readonly hasImage = input(false);
  readonly workingRgba = input<Uint8ClampedArray | null>(null);
  readonly workingWidth = input(0);
  readonly workingHeight = input(0);
  readonly blocks = input<InkBlock[]>([]);
  readonly roi = input<RoiRect>({ x: 0, y: 0, w: 0, h: 0, label: 'Folha inteira' });
  readonly disabled = input(false);
  readonly canSimulate = input(true);

  readonly fileSelected = output<File>();
  readonly roiChanged = output<RoiRect>();
  readonly auditRequested = output<void>();
  readonly simulateRequested = output<void>();
  readonly clearImageRequested = output<void>();

  readonly videoEl = viewChild<ElementRef<HTMLVideoElement>>('videoEl');
  readonly roiCanvas = viewChild<ElementRef<HTMLCanvasElement>>('roiCanvas');

  readonly dragOver = signal(false);
  readonly cameraActive = signal(false);
  readonly cameraError = signal<string | null>(null);
  readonly canvasCursor = signal<string>('crosshair');

  private stream: MediaStream | null = null;
  private dragMode: DragMode | null = null;
  private dragMoved = false;

  constructor() {
    effect(() => {
      const rgba = this.workingRgba();
      const w = this.workingWidth();
      const h = this.workingHeight();
      const activeRoi = this.roi();
      const detectedBlocks = this.blocks();
      const canvasRef = this.roiCanvas();
      if (!rgba || !w || !h || !canvasRef) return;
      this.drawPreview(canvasRef.nativeElement, rgba, w, h, activeRoi, detectedBlocks);
    });
  }

  ngOnDestroy(): void {
    this.stopCamera();
  }

  stopCamera(): void {
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }
    const vid = this.videoEl()?.nativeElement;
    if (vid) {
      vid.srcObject = null;
    }
    this.cameraActive.set(false);
  }

  async toggleCamera(): Promise<void> {
    if (this.cameraActive()) {
      this.stopCamera();
      return;
    }
    this.cameraError.set(null);
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      this.cameraError.set(
        'Câmera indisponível neste navegador ou contexto sem HTTPS. Envie uma foto JPEG/PNG.'
      );
      return;
    }
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false
      });
      this.cameraActive.set(true);
      queueMicrotask(() => {
        const vid = this.videoEl()?.nativeElement;
        if (vid && this.stream) {
          vid.srcObject = this.stream;
        }
      });
    } catch (err) {
      this.stopCamera();
      this.cameraError.set(
        err instanceof Error
          ? `Não foi possível acessar a câmera (${err.message}).`
          : 'Permissão de câmera negada ou indisponível.'
      );
    }
  }

  captureCameraFrame(): void {
    const vid = this.videoEl()?.nativeElement;
    if (!vid || !vid.videoWidth || !vid.videoHeight) {
      this.cameraError.set('Aguarde a imagem da câmera estabilizar antes de capturar.');
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = vid.videoWidth;
    canvas.height = vid.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(vid, 0, 0);
    this.stopCamera();
    canvas.toBlob((blob) => {
      if (!blob) return;
      const file = new File([blob], 'captura-camera.jpg', { type: 'image/jpeg' });
      this.fileSelected.emit(file);
    }, 'image/jpeg', 0.92);
  }

  onFileInputChange(event: Event): void {
    const inputEl = event.target as HTMLInputElement;
    const file = inputEl.files?.[0];
    if (file) {
      this.fileSelected.emit(file);
    }
    inputEl.value = '';
  }

  onDragOver(event: DragEvent): void {
    event.preventDefault();
    this.dragOver.set(true);
  }

  onDragLeave(): void {
    this.dragOver.set(false);
  }

  onDrop(event: DragEvent): void {
    event.preventDefault();
    this.dragOver.set(false);
    const file = event.dataTransfer?.files?.[0];
    if (file) {
      this.fileSelected.emit(file);
    }
  }

  selectFullSheet(): void {
    const w = this.workingWidth();
    const h = this.workingHeight();
    if (!w || !h) return;
    this.roiChanged.emit({ x: 0, y: 0, w, h, label: 'Folha inteira' });
  }

  selectBlock(blk: InkBlock): void {
    this.roiChanged.emit({ x: blk.x, y: blk.y, w: blk.w, h: blk.h, label: blk.label });
  }

  updateNumericField(field: 'x' | 'y' | 'w' | 'h', event: Event): void {
    const val = Math.round(Number((event.target as HTMLInputElement).value) || 0);
    const next = { ...this.roi(), [field]: val, label: 'Recorte manual' };
    this.roiChanged.emit(this.clampRoi(next));
  }

  onPointerDown(event: PointerEvent): void {
    const pt = this.canvasPoint(event);
    if (!pt) return;
    (event.currentTarget as HTMLCanvasElement).setPointerCapture(event.pointerId);
    this.dragMoved = false;

    const active = this.roi();
    const handle = this.hitTestHandle(pt, active);
    if (handle) {
      this.dragMode = { kind: 'handle', handle, origin: { ...active } };
      return;
    }
    if (this.pointInsideRect(pt, active) && active.label !== 'Folha inteira') {
      this.dragMode = { kind: 'move', startX: pt.x, startY: pt.y, origin: { ...active } };
      return;
    }
    this.dragMode = { kind: 'new', anchorX: pt.x, anchorY: pt.y };
  }

  onPointerMove(event: PointerEvent): void {
    const pt = this.canvasPoint(event);
    if (!pt) return;

    if (!this.dragMode) {
      const handle = this.hitTestHandle(pt, this.roi());
      if (handle === 'nw' || handle === 'se') this.canvasCursor.set('nwse-resize');
      else if (handle === 'ne' || handle === 'sw') this.canvasCursor.set('nesw-resize');
      else if (this.pointInsideRect(pt, this.roi()) && this.roi().label !== 'Folha inteira') {
        this.canvasCursor.set('move');
      } else if (this.findBlockAtPoint(pt)) {
        this.canvasCursor.set('pointer');
      } else {
        this.canvasCursor.set('crosshair');
      }
      return;
    }

    const mode = this.dragMode;
    if (mode.kind === 'handle') {
      this.dragMoved = true;
      const o = mode.origin;
      let left = o.x;
      let top = o.y;
      let right = o.x + o.w;
      let bottom = o.y + o.h;
      if (mode.handle === 'nw' || mode.handle === 'sw') left = Math.min(pt.x, right - MIN_ROI_SIZE);
      if (mode.handle === 'ne' || mode.handle === 'se') right = Math.max(pt.x, left + MIN_ROI_SIZE);
      if (mode.handle === 'nw' || mode.handle === 'ne') top = Math.min(pt.y, bottom - MIN_ROI_SIZE);
      if (mode.handle === 'sw' || mode.handle === 'se') bottom = Math.max(pt.y, top + MIN_ROI_SIZE);
      this.roiChanged.emit(
        this.clampRoi({ x: left, y: top, w: right - left, h: bottom - top, label: 'Recorte manual' })
      );
      return;
    }

    if (mode.kind === 'move') {
      const dx = pt.x - mode.startX;
      const dy = pt.y - mode.startY;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) this.dragMoved = true;
      this.roiChanged.emit(
        this.clampRoi({
          x: mode.origin.x + dx,
          y: mode.origin.y + dy,
          w: mode.origin.w,
          h: mode.origin.h,
          label: 'Recorte manual'
        })
      );
      return;
    }

    const dist = Math.hypot(pt.x - mode.anchorX, pt.y - mode.anchorY);
    if (dist > 6) {
      this.dragMoved = true;
      const x = Math.min(mode.anchorX, pt.x);
      const y = Math.min(mode.anchorY, pt.y);
      const w = Math.max(MIN_ROI_SIZE, Math.abs(pt.x - mode.anchorX));
      const h = Math.max(MIN_ROI_SIZE, Math.abs(pt.y - mode.anchorY));
      this.roiChanged.emit(this.clampRoi({ x, y, w, h, label: 'Recorte manual' }));
    }
  }

  onPointerUp(event: PointerEvent): void {
    const mode = this.dragMode;
    this.dragMode = null;
    const canvas = event.currentTarget as HTMLCanvasElement;
    if (canvas.hasPointerCapture(event.pointerId)) {
      canvas.releasePointerCapture(event.pointerId);
    }

    if (!mode || this.dragMoved) return;
    const pt = this.canvasPoint(event);
    if (!pt) return;
    const clickedBlock = this.findBlockAtPoint(pt);
    if (clickedBlock) {
      this.selectBlock(clickedBlock);
    }
  }

  onCanvasKeyDown(event: KeyboardEvent): void {
    const step = event.ctrlKey || event.metaKey ? 20 : 8;
    const cur = { ...this.roi(), label: 'Recorte manual' };
    let handled = true;
    if (event.key === 'ArrowLeft') {
      if (event.shiftKey) cur.w -= step;
      else cur.x -= step;
    } else if (event.key === 'ArrowRight') {
      if (event.shiftKey) cur.w += step;
      else cur.x += step;
    } else if (event.key === 'ArrowUp') {
      if (event.shiftKey) cur.h -= step;
      else cur.y -= step;
    } else if (event.key === 'ArrowDown') {
      if (event.shiftKey) cur.h += step;
      else cur.y += step;
    } else {
      handled = false;
    }
    if (handled) {
      event.preventDefault();
      this.roiChanged.emit(this.clampRoi(cur));
    }
  }

  private hitTestHandle(
    pt: { x: number; y: number },
    r: RoiRect
  ): 'nw' | 'ne' | 'sw' | 'se' | null {
    const radius = Math.max(14, Math.round(Math.min(this.workingWidth(), this.workingHeight()) * 0.035));
    const corners: Array<{ key: 'nw' | 'ne' | 'sw' | 'se'; cx: number; cy: number }> = [
      { key: 'nw', cx: r.x, cy: r.y },
      { key: 'ne', cx: r.x + r.w, cy: r.y },
      { key: 'sw', cx: r.x, cy: r.y + r.h },
      { key: 'se', cx: r.x + r.w, cy: r.y + r.h }
    ];
    for (const c of corners) {
      if (Math.hypot(pt.x - c.cx, pt.y - c.cy) <= radius) {
        return c.key;
      }
    }
    return null;
  }

  private pointInsideRect(pt: { x: number; y: number }, r: RoiRect): boolean {
    return pt.x >= r.x && pt.x <= r.x + r.w && pt.y >= r.y && pt.y <= r.y + r.h;
  }

  private findBlockAtPoint(pt: { x: number; y: number }): InkBlock | undefined {
    return this.blocks().find(
      (b) => pt.x >= b.x && pt.x <= b.x + b.w && pt.y >= b.y && pt.y <= b.y + b.h
    );
  }

  private canvasPoint(event: PointerEvent): { x: number; y: number } | null {
    const canvas = this.roiCanvas()?.nativeElement;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const sx = canvas.width / rect.width;
    const sy = canvas.height / rect.height;
    return {
      x: Math.round((event.clientX - rect.left) * sx),
      y: Math.round((event.clientY - rect.top) * sy)
    };
  }

  private clampRoi(r: RoiRect): RoiRect {
    const maxW = this.workingWidth();
    const maxH = this.workingHeight();
    const w = Math.max(MIN_ROI_SIZE, Math.min(maxW, Math.round(r.w)));
    const h = Math.max(MIN_ROI_SIZE, Math.min(maxH, Math.round(r.h)));
    const x = Math.max(0, Math.min(maxW - w, Math.round(r.x)));
    const y = Math.max(0, Math.min(maxH - h, Math.round(r.y)));
    return { x, y, w, h, label: r.label };
  }

  private drawPreview(
    canvas: HTMLCanvasElement,
    rgba: Uint8ClampedArray,
    w: number,
    h: number,
    activeRoi: RoiRect,
    detectedBlocks: InkBlock[]
  ): void {
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const img = new ImageData(new Uint8ClampedArray(rgba), w, h);
    ctx.putImageData(img, 0, 0);

    // Máscara externa sutil para destacar a região ativa na Lente
    ctx.save();
    ctx.fillStyle = 'rgba(15, 23, 42, 0.40)';
    ctx.fillRect(0, 0, w, activeRoi.y);
    ctx.fillRect(0, activeRoi.y + activeRoi.h, w, h - (activeRoi.y + activeRoi.h));
    ctx.fillRect(0, activeRoi.y, activeRoi.x, activeRoi.h);
    ctx.fillRect(activeRoi.x + activeRoi.w, activeRoi.y, w - (activeRoi.x + activeRoi.w), activeRoi.h);

    // Blocos candidatos secundários em pontilhado clicável estilo Google Lens
    for (const blk of detectedBlocks) {
      if (blk.label === activeRoi.label) continue;
      ctx.setLineDash([6, 4]);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
      ctx.lineWidth = 2;
      ctx.strokeRect(blk.x, blk.y, blk.w, blk.h);
      ctx.setLineDash([]);
      drawCornerBrackets(ctx, blk.x, blk.y, blk.w, blk.h, 14, '#38bdf8', 2.5);
    }

    // Moldura principal estilo Google Lens com cantos iluminados e alças
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.88)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(activeRoi.x, activeRoi.y, activeRoi.w, activeRoi.h);

    const cornerSize = Math.max(18, Math.round(Math.min(activeRoi.w, activeRoi.h) * 0.14));
    drawCornerBrackets(ctx, activeRoi.x, activeRoi.y, activeRoi.w, activeRoi.h, cornerSize, '#38bdf8', 4);

    const handleRadius = Math.max(5, Math.round(Math.min(w, h) * 0.009));
    const handles: Array<[number, number]> = [
      [activeRoi.x, activeRoi.y],
      [activeRoi.x + activeRoi.w, activeRoi.y],
      [activeRoi.x, activeRoi.y + activeRoi.h],
      [activeRoi.x + activeRoi.w, activeRoi.y + activeRoi.h]
    ];
    for (const [hx, hy] of handles) {
      ctx.beginPath();
      ctx.arc(hx, hy, handleRadius, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#0284c7';
      ctx.stroke();
    }

    // Etiqueta discreta no topo do recorte ativo
    const tagText = `${activeRoi.label} · ${activeRoi.w}×${activeRoi.h}`;
    ctx.font = 'bold 12px system-ui, sans-serif';
    const tagW = Math.min(activeRoi.w, ctx.measureText(tagText).width + 16);
    const tagY = Math.max(22, activeRoi.y - 6);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
    ctx.fillRect(activeRoi.x, tagY - 18, tagW, 20);
    ctx.fillStyle = '#f8fafc';
    ctx.fillText(tagText, activeRoi.x + 8, tagY - 4);
    ctx.restore();
  }
}
