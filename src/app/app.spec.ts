import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AppComponent } from './app';
import { routes } from './app.routes';
import { CatalogPageComponent } from './features/catalog/catalog-page.component';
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
});
