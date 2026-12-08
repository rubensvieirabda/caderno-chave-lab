export const OPENCV_BUILD_VERSION = '4.12.0-release.1';
export const OPENCV_PREPROCESSING_VERSION = 'opencv-4.12.0-v1';
export const OCR_MODEL_VERSION = 'mnist-digits-mlp-v1';

export const REQUIRED_OPENCV_SYMBOLS = [
  'Mat',
  'MatVector',
  'Size',
  'Point',
  'Scalar',
  'cvtColor',
  'resize',
  'GaussianBlur',
  'adaptiveThreshold',
  'threshold',
  'morphologyEx',
  'getStructuringElement',
  'dilate',
  'findContours',
  'approxPolyDP',
  'connectedComponentsWithStats',
  'HoughLinesP',
  'warpAffine',
  'getRotationMatrix2D',
  'absdiff',
  'arcLength',
  'CV_8UC1',
  'CV_8UC4',
  'CV_32SC1',
  'COLOR_RGBA2GRAY',
  'INTER_AREA',
  'INTER_LINEAR',
  'INTER_NEAREST',
  'ADAPTIVE_THRESH_GAUSSIAN_C',
  'THRESH_BINARY',
  'THRESH_BINARY_INV',
  'THRESH_OTSU',
  'MORPH_RECT',
  'MORPH_CLOSE',
  'MORPH_OPEN',
  'RETR_LIST',
  'CHAIN_APPROX_SIMPLE',
  'BORDER_CONSTANT',
  'BORDER_REPLICATE'
] as const;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type OpenCvNamespace = Record<string, any>;

export function assertOpenCvModules(cv: OpenCvNamespace | null | undefined): OpenCvNamespace {
  if (!cv) {
    throw new Error('Runtime OpenCV.js indisponível.');
  }
  const missing = REQUIRED_OPENCV_SYMBOLS.filter((sym) => cv[sym] === undefined);
  if (missing.length > 0) {
    throw new Error(`Módulos ausentes no build OpenCV.js (${OPENCV_BUILD_VERSION}): ${missing.join(', ')}`);
  }
  return cv;
}

let workerCvPromise: Promise<OpenCvNamespace> | null = null;

/**
 * Inicializa o OpenCV.js/WASM local dentro de um Web Worker (inclusive Module Worker)
 * sem depender de CDN ou `importScripts`.
 */
export function loadOpenCvInWorker(assetBase: string): Promise<OpenCvNamespace> {
  if (workerCvPromise) return workerCvPromise;

  workerCvPromise = (async () => {
    const url = `${assetBase}vendor/opencv.js`;
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Falha ao carregar OpenCV.js local (HTTP ${response.status} em ${url}).`);
    }
    const scriptText = await response.text();
    const scope = globalThis as Record<string, unknown>;
    delete scope['cv'];

    // Executa o UMD com `this` apontando para globalThis e sem `window`/`module`,
    // garantindo que o WASM embutido inicialize via data URI no Module Worker.
    const evaluator = new Function(
      'rootGlobal',
      `${scriptText}\nreturn rootGlobal.cv;`
    );
    const cvCandidate = evaluator.call(scope, scope) as OpenCvNamespace | undefined;
    if (!cvCandidate) {
      throw new Error('OpenCV.js não registrou objeto global `cv` após carregamento.');
    }

    const readyCv = await new Promise<OpenCvNamespace>((resolve, reject) => {
      if (typeof cvCandidate['Mat'] === 'function') {
        resolve(cvCandidate);
        return;
      }
      const prevAbort = cvCandidate['onAbort'];
      cvCandidate['onAbort'] = (what: unknown) => {
        if (typeof prevAbort === 'function') prevAbort(what);
        reject(new Error(`Abort do runtime OpenCV.js: ${String(what)}`));
      };
      cvCandidate['onRuntimeInitialized'] = () => {
        // Evita loop de thenable caso o Module exponha `.then` do Emscripten.
        try {
          delete cvCandidate['then'];
        } catch {
          // ignore
        }
        resolve(cvCandidate);
      };
    });

    return assertOpenCvModules(readyCv);
  })().catch((err) => {
    workerCvPromise = null;
    throw err;
  });

  return workerCvPromise;
}

/**
 * Resolve o módulo OpenCV.js para scripts e testes Node.js locais.
 */
export function resolveOpenCvModule(modDefault: OpenCvNamespace): Promise<OpenCvNamespace> {
  if (typeof modDefault['Mat'] === 'function') {
    return Promise.resolve(assertOpenCvModules(modDefault));
  }
  return new Promise<OpenCvNamespace>((resolve, reject) => {
    modDefault['onAbort'] = (what: unknown) => {
      reject(new Error(`Abort do runtime OpenCV.js: ${String(what)}`));
    };
    modDefault['onRuntimeInitialized'] = () => {
      try {
        delete modDefault['then'];
      } catch {
        // ignore
      }
      try {
        resolve(assertOpenCvModules(modDefault));
      } catch (err) {
        reject(err);
      }
    };
  });
}
