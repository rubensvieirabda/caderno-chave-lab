import type { NotebookEnhancementReport, OcrReading, SectorCalibration } from '../domain/models';

export type WorkerStage = 'CDR' | 'ENH' | 'CV' | 'ROI' | 'VEC' | 'OCR' | 'EVAL';

export interface VisionWorkerRunRequest {
  type: 'run';
  runId: string;
  rawBytesBuffer: ArrayBuffer;
  rgbaBuffer: ArrayBuffer;
  width: number;
  height: number;
  roiLabel: string;
  assetBase: string;
}

export interface VisionWorkerCancelRequest {
  type: 'cancel';
  runId: string;
}

export type VisionWorkerRequest = VisionWorkerRunRequest | VisionWorkerCancelRequest;

export interface VisionWorkerDonePayload {
  polylines: number[][][];
  width: number;
  height: number;
  sectors: SectorCalibration;
  ocr: OcrReading;
  wipedBytesCount: number;
  otsuThreshold: number;
  rawVertices: number;
  rdpVertices: number;
  pipelineVersion: string;
  opencvVersion: string;
  enhancement?: NotebookEnhancementReport;
  /** Máscara binária deskewed e sem pautas (0/1), enviada apenas quando o conjunto Tesseract.js precisa refinar setores incertos e zerada logo após o OCR. */
  cleanedMaskBuffer?: ArrayBuffer;
}

export type VisionWorkerResponse =
  | {
      type: 'progress';
      runId: string;
      percent: number;
      stage: WorkerStage;
      log: string;
    }
  | {
      type: 'log';
      runId: string;
      log: string;
    }
  | {
      type: 'done';
      runId: string;
      payload: VisionWorkerDonePayload;
    }
  | {
      type: 'cancelled';
      runId: string;
      wipedBytesCount: number;
      log: string;
    }
  | {
      type: 'error';
      runId: string;
      wipedBytesCount: number;
      log: string;
      errorMessage: string;
    };
