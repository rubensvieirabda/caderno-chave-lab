import { DOCUMENT } from '@angular/common';
import { Injectable, inject, signal } from '@angular/core';
import type { VectorArtifact } from '../domain/models';
import { enhanceNotebookRgbaFast } from './notebook-enhancer';
import { TesseractOcrService, needsTesseractRefinement } from './tesseract-ocr.service';
import type { VisionWorkerResponse, WorkerStage } from './worker-protocol';

export interface VisionRunInput {
  rawBytes: Uint8Array;
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
  roiLabel: string;
}

export interface VisionProgressState {
  running: boolean;
  percent: number;
  stage: WorkerStage;
  logs: string[];
  error: string | null;
}

@Injectable({ providedIn: 'root' })
export class VisionWorkerService {
  private readonly doc = inject(DOCUMENT);
  private readonly tesseractOcr = inject(TesseractOcrService);
  private worker: Worker | null = null;
  private activeRunId: string | null = null;
  private rejectActive: ((err: Error) => void) | null = null;

  readonly state = signal<VisionProgressState>({
    running: false,
    percent: 0,
    stage: 'CDR',
    logs: [],
    error: null
  });

  run(input: VisionRunInput): Promise<VectorArtifact> {
    this.cancelActive('Nova execução iniciada.');

    const runId = `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    this.activeRunId = runId;
    this.state.set({
      running: true,
      percent: 4,
      stage: 'CDR',
      logs: ['[INIT] Iniciando Web Worker local (OpenCV.js/WASM + ONNX)...'],
      error: null
    });

    const assetBase = new URL('./', this.doc.baseURI || '/').toString();
    const rawCopy = new Uint8Array(input.rawBytes);
    const rgbaCopy = new Uint8ClampedArray(input.rgba);

    return new Promise<VectorArtifact>((resolve, reject) => {
      this.rejectActive = reject;

      try {
        if (!this.worker) {
          this.worker = new Worker(new URL('./vision.worker', import.meta.url), {
            type: 'module'
          });
        }
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Web Worker indisponível neste navegador.';
        this.finishWithError(message, reject);
        return;
      }

      const worker = this.worker;
      const cleanupHandlers = () => {
        worker.onmessage = null;
        worker.onerror = null;
      };

      worker.onmessage = (event: MessageEvent<VisionWorkerResponse>) => {
        const msg = event.data;
        if (msg.runId !== this.activeRunId) {
          return; // Ignora mensagens de execuções antigas/canceladas
        }

        if (msg.type === 'progress') {
          this.state.update((s) => ({
            ...s,
            percent: msg.percent,
            stage: msg.stage,
            logs: [...s.logs, msg.log]
          }));
        } else if (msg.type === 'log') {
          this.state.update((s) => ({
            ...s,
            logs: [...s.logs, msg.log]
          }));
        } else if (msg.type === 'done') {
          cleanupHandlers();
          const baseArtifact: VectorArtifact = {
            roiLabel: input.roiLabel,
            width: msg.payload.width,
            height: msg.payload.height,
            polylines: msg.payload.polylines,
            sectors: msg.payload.sectors,
            ocr: msg.payload.ocr,
            wipedBytesCount: msg.payload.wipedBytesCount,
            otsuThreshold: msg.payload.otsuThreshold,
            rawVertices: msg.payload.rawVertices,
            rdpVertices: msg.payload.rdpVertices,
            pipelineVersion: msg.payload.pipelineVersion,
            enhancement: msg.payload.enhancement
          };
          const cleanedMask = msg.payload.cleanedMaskBuffer
            ? new Uint8Array(msg.payload.cleanedMaskBuffer)
            : null;
          const useEnhancedForTess =
            needsTesseractRefinement(baseArtifact) && baseArtifact.enhancement?.applied === true;
          const tessRgba = useEnhancedForTess
            ? enhanceNotebookRgbaFast(input.rgba, input.width, input.height).rgba
            : input.rgba;
          void this.tesseractOcr
            .enhanceArtifact(
              baseArtifact,
              tessRgba,
              assetBase,
              (logLine) => {
                this.state.update((s) => ({
                  ...s,
                  percent: Math.max(s.percent, 92),
                  stage: 'OCR',
                  logs: [...s.logs, logLine]
                }));
              },
              cleanedMask
            )
            .finally(() => {
              if (useEnhancedForTess && tessRgba !== input.rgba) {
                tessRgba.fill(0);
              }
              cleanedMask?.fill(0);
            })
            .then((finalArtifact) => {
              if (this.activeRunId !== runId) {
                return;
              }
              this.activeRunId = null;
              this.rejectActive = null;
              this.state.update((s) => ({
                ...s,
                running: false,
                percent: 100,
                stage: 'EVAL'
              }));
              resolve(finalArtifact);
            });
        } else if (msg.type === 'cancelled') {
          cleanupHandlers();
          this.activeRunId = null;
          this.rejectActive = null;
          this.state.update((s) => ({
            ...s,
            running: false,
            logs: [...s.logs, msg.log]
          }));
          reject(new Error('Processamento cancelado.'));
        } else if (msg.type === 'error') {
          cleanupHandlers();
          this.activeRunId = null;
          this.rejectActive = null;
          this.state.update((s) => ({
            ...s,
            running: false,
            error: msg.errorMessage,
            logs: [...s.logs, msg.log]
          }));
          reject(new Error(msg.errorMessage));
        }
      };

      worker.onerror = (err) => {
        cleanupHandlers();
        this.terminateWorker();
        this.finishWithError(err.message || 'Falha inesperada no Web Worker.', reject);
      };

      worker.postMessage(
        {
          type: 'run',
          runId,
          rawBytesBuffer: rawCopy.buffer,
          rgbaBuffer: rgbaCopy.buffer,
          width: input.width,
          height: input.height,
          roiLabel: input.roiLabel,
          assetBase
        },
        [rawCopy.buffer, rgbaCopy.buffer]
      );
    });
  }

  cancelActive(reason = 'Processamento cancelado pelo usuário.'): void {
    const runId = this.activeRunId;
    if (!runId) return;
    this.activeRunId = null;
    try {
      this.worker?.postMessage({ type: 'cancel', runId });
    } catch {
      this.terminateWorker();
    }
    this.state.update((s) => ({
      ...s,
      running: false,
      logs: [...s.logs, `[CANCEL] ${reason}`]
    }));
    const reject = this.rejectActive;
    this.rejectActive = null;
    reject?.(new Error(reason));
  }

  terminateWorker(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
  }

  private finishWithError(message: string, reject: (err: Error) => void): void {
    this.activeRunId = null;
    this.rejectActive = null;
    this.state.update((s) => ({
      ...s,
      running: false,
      error: message,
      logs: [...s.logs, `[ERR] ${message}`]
    }));
    reject(new Error(message));
  }
}
