import { Clipboard } from '@angular/cdk/clipboard';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AppComponent } from './app';
import { routes } from './app.routes';
import { CatalogPageComponent } from './features/catalog/catalog-page.component';
import { CalibrationViewerComponent } from './features/exercise/calibration-viewer.component';
import { HistoryPageComponent } from './features/history/history-page.component';
import type { VectorArtifact } from './domain/models';
import { THEME_STORAGE_KEY } from './ui/tokens/theme.service';

describe('AppComponent (Etapa 1)', () => {
  beforeEach(async () => {
    localStorage.removeItem(THEME_STORAGE_KEY);
    document.documentElement.classList.remove('dark');
    await TestBed.configureTestingModule({
      imports: [AppComponent, CatalogPageComponent],
      providers: [provideRouter(routes)]
    }).compileComponents();
  });

  it('cria o shell da aplicação com navegação acessível', () => {
    const fixture = TestBed.createComponent(AppComponent);
    fixture.detectChanges();
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('header')?.textContent).toContain('Caderno Chave Lab');
    expect(compiled.querySelector('a[href="#conteudo-principal"]')).toBeTruthy();
  });

  it('alterna tema claro/escuro persistindo em chave_lab::v1::theme', () => {
    const fixture = TestBed.createComponent(AppComponent);
    fixture.detectChanges();
    const toggle = fixture.nativeElement.querySelector('[data-testid="theme-toggle"]') as HTMLButtonElement;
    expect(toggle.textContent?.trim()).toBe('Tema Escuro');
    toggle.click();
    fixture.detectChanges();
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
  });

  it('renderiza catálogo com componentes Helm, Brain e abre diálogo Material', () => {
    const fixture = TestBed.createComponent(CatalogPageComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('brn-separator')).toBeTruthy();
    const btn = el.querySelector('[data-testid="open-architecture-dialog"]') as HTMLButtonElement;
    expect(btn).toBeTruthy();
    btn.click();
    fixture.detectChanges();
    expect(document.querySelector('ccl-info-dialog')).toBeTruthy();
  });

  it('alterna camadas Lens e inspeciona dígito clicado em CalibrationViewerComponent', () => {
    const fixture = TestBed.createComponent(CalibrationViewerComponent);
    const artifact: VectorArtifact = {
      roiLabel: 'Bloco #1',
      width: 120,
      height: 80,
      polylines: [[[10, 10], [60, 10]]],
      sectors: {
        bbox: { x: 10, y: 10, w: 100, h: 60 },
        hLine: { y: 35, x0: 60, x1: 105, len: 45 },
        vLine: { x: 60, y0: 10, y1: 35, len: 25 },
        splitX: 60,
        splitY: 35,
        splitNorm: { x: 0.5, y: 0.44 },
        method: 'L-lines',
        chaveGeometryDetected: true,
        counts: { dividend: 1, divisor: 1, quotient: 1, cascade: 0 },
        inkTotal: 400,
        sectorInk: { dividend: 120, divisor: 100, quotient: 120, cascade: 60 }
      },
      ocr: {
        available: true,
        model: 'mnist-digits.onnx',
        modelVersion: 'mnist-mlp-v1',
        preprocessingVersion: 'otsu-mild-smooth-v2',
        sectors: {
          dividend: {
            rect: { x0: 0, y0: 0, x1: 60, y1: 35 },
            candidateCount: 1,
            digits: [{ digit: 8, confidence: 0.94, bbox: { x: 20, y: 12, w: 14, h: 20 } }],
            text: '8',
            confidence: 0.94
          },
          divisor: { rect: { x0: 60, y0: 0, x1: 120, y1: 35 }, candidateCount: 0, digits: [], text: '', confidence: 0 },
          quotient: { rect: { x0: 60, y0: 35, x1: 120, y1: 80 }, candidateCount: 0, digits: [], text: '', confidence: 0 },
          cascade: { rect: { x0: 0, y0: 35, x1: 60, y1: 80 }, candidateCount: 0, digits: [], text: '', confidence: 0 }
        },
        cascadeRows: []
      },
      wipedBytesCount: 38400,
      otsuThreshold: 128,
      rawVertices: 12,
      rdpVertices: 4
    };
    fixture.componentRef.setInput('artifact', artifact);
    fixture.componentRef.setInput('roiRgba', new Uint8ClampedArray(120 * 80 * 4));
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[data-testid="lens-layer-switcher"]')?.textContent).toContain('Lente (Foto + OCR)');
    const digitGroup = el.querySelector('svg g.cursor-pointer') as SVGGElement | null;
    expect(digitGroup).toBeTruthy();
    digitGroup?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="lens-selected-digit"]')?.textContent).toContain('Dividendo');
    expect(el.querySelector('[data-testid="lens-selected-digit"]')?.textContent).toContain('94%');
  });

  it('usa Luxon para datas e CDK Clipboard para copiar JSON no histórico', () => {
    const fixture = TestBed.createComponent(HistoryPageComponent);
    const clipboard = TestBed.inject(Clipboard);
    const copySpy = vi.spyOn(clipboard, 'copy').mockReturnValue(true);

    fixture.detectChanges();
    const formatted = fixture.componentInstance.formatTimestamp('2026-12-08T12:00:00.000Z');
    expect(formatted).toMatch(/\d{2}\/\d{2}\/2026/);

    const copyBtn = fixture.nativeElement.querySelector('[data-testid="history-copy-json"]') as HTMLButtonElement | null;
    expect(copyBtn).toBeTruthy();
    copyBtn?.click();
    fixture.detectChanges();
    expect(copySpy).toHaveBeenCalledTimes(1);
    copySpy.mockRestore();
  });
});
