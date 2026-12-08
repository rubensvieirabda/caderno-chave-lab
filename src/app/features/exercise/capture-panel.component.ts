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

@Component({
  selector: 'ccl-capture-panel',
  standalone: true,
  imports: [HlmBadgeDirective, HlmButtonDirective, HlmCardDirective],
  template: `
    <div class="space-y-4">
      <div
        class="rounded border-2 border-dashed p-5 text-center transition-colors space-y-3"
        [class.border-[var(--accent)]]="dragOver()"
        [class.bg-[var(--muted)]]="dragOver()"
        [class.border-[var(--border-tech)]]="!dragOver()"
        (dragover)="onDragOver($event)"
        (dragleave)="onDragLeave()"
        (drop)="onDrop($event)"
      >
        <p class="text-xs font-bold">
          Envie uma foto da conta resolvida no caderno (JPEG ou PNG)
        </p>
        <p class="text-[11px] text-[var(--ink-muted)]">
          Arraste a imagem para esta área, escolha um arquivo ou abra a câmera do aparelho.
          Nenhuma imagem sai do navegador.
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
            {{ cameraActive() ? 'Fechar câmera' : 'Usar câmera (HTTPS)' }}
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
        <div hlmCard padding="sm" class="space-y-3">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span hlmBadge variant="accent">CÂMERA AO VIVO (LOCAL)</span>
            <button type="button" hlmBtn variant="outline" size="sm" (click)="stopCamera()">
              Encerrar câmera
            </button>
          </div>
          <video
            #videoEl
            autoplay
            playsinline
            muted
            class="w-full max-h-80 rounded border border-[var(--border-tech)] bg-black object-contain"
          ></video>
          <div class="flex justify-end">
            <button
              type="button"
              hlmBtn
              variant="default"
              size="sm"
              (click)="captureCameraFrame()"
            >
              Capturar foto da câmera
            </button>
          </div>
        </div>
      }

      @if (hasImage()) {
        <div hlmCard padding="sm" class="space-y-3" data-testid="roi-editor">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 class="text-xs font-bold">
                Prévia e ajuste de recorte (ROI) — {{ workingWidth() }}×{{ workingHeight() }} px
              </h3>
              <p class="text-[11px] text-[var(--ink-muted)]">
                Arraste sobre a imagem para enquadrar toda a chave em L e a cascata, ou use as setas no quadro focado.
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

          <div class="overflow-x-auto">
            <canvas
              #roiCanvas
              tabindex="0"
              role="application"
              aria-label="Área interativa de recorte. Use as setas para mover o quadro e Shift mais setas para redimensionar."
              class="max-w-full h-auto rounded border border-[var(--border-tech)] cursor-crosshair block mx-auto"
              (pointerdown)="onPointerDown($event)"
              (pointermove)="onPointerMove($event)"
              (pointerup)="onPointerUp($event)"
              (keydown)="onCanvasKeyDown($event)"
            ></canvas>
          </div>

          <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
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

          <div class="flex flex-wrap items-center justify-between gap-2 pt-2">
            <span class="text-[11px] text-[var(--ink-muted)]">
              Recorte ativo: <strong>{{ roi().label }}</strong> ({{ roi().w }}×{{ roi().h }} px em {{ roi().x }},{{ roi().y }})
            </span>
            <button
              type="button"
              hlmBtn
              variant="default"
              data-testid="audit-submit-btn"
              [disabled]="disabled()"
              (click)="auditRequested.emit()"
            >
              Auditar cálculo no caderno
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

  private stream: MediaStream | null = null;
  private dragAnchor: { x: number; y: number } | null = null;

  constructor() {
    effect(() => {
      const rgba = this.workingRgba();
      const w = this.workingWidth();
      const h = this.workingHeight();
      const activeRoi = this.roi();
      const canvasRef = this.roiCanvas();
      if (!rgba || !w || !h || !canvasRef) return;
      this.drawPreview(canvasRef.nativeElement, rgba, w, h, activeRoi);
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
    this.dragAnchor = pt;
  }

  onPointerMove(event: PointerEvent): void {
    if (!this.dragAnchor) return;
    const pt = this.canvasPoint(event);
    if (!pt) return;
    const x = Math.min(this.dragAnchor.x, pt.x);
    const y = Math.min(this.dragAnchor.y, pt.y);
    const w = Math.max(24, Math.abs(pt.x - this.dragAnchor.x));
    const h = Math.max(24, Math.abs(pt.y - this.dragAnchor.y));
    this.roiChanged.emit(this.clampRoi({ x, y, w, h, label: 'Recorte manual' }));
  }

  onPointerUp(event: PointerEvent): void {
    if (!this.dragAnchor) return;
    const pt = this.canvasPoint(event);
    this.dragAnchor = null;
    if (!pt) return;
    const canvas = event.currentTarget as HTMLCanvasElement;
    if (canvas.hasPointerCapture(event.pointerId)) {
      canvas.releasePointerCapture(event.pointerId);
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
    const w = Math.max(24, Math.min(maxW, Math.round(r.w)));
    const h = Math.max(24, Math.min(maxH, Math.round(r.h)));
    const x = Math.max(0, Math.min(maxW - w, Math.round(r.x)));
    const y = Math.max(0, Math.min(maxH - h, Math.round(r.y)));
    return { x, y, w, h, label: r.label };
  }

  private drawPreview(
    canvas: HTMLCanvasElement,
    rgba: Uint8ClampedArray,
    w: number,
    h: number,
    activeRoi: RoiRect
  ): void {
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const img = new ImageData(new Uint8ClampedArray(rgba), w, h);
    ctx.putImageData(img, 0, 0);

    // Máscara externa sutil para destacar o recorte ROI ativo
    ctx.save();
    ctx.fillStyle = 'rgba(15, 23, 42, 0.35)';
    ctx.fillRect(0, 0, w, activeRoi.y);
    ctx.fillRect(0, activeRoi.y + activeRoi.h, w, h - (activeRoi.y + activeRoi.h));
    ctx.fillRect(0, activeRoi.y, activeRoi.x, activeRoi.h);
    ctx.fillRect(activeRoi.x + activeRoi.w, activeRoi.y, w - (activeRoi.x + activeRoi.w), activeRoi.h);

    ctx.strokeStyle = '#0284c7';
    ctx.lineWidth = 3;
    ctx.strokeRect(activeRoi.x, activeRoi.y, activeRoi.w, activeRoi.h);
    ctx.restore();
  }
}
