import { Component, inject } from '@angular/core';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { RouterLink } from '@angular/router';
import { BrnSeparator } from '@spartan-ng/brain/separator';
import { HlmBadgeDirective } from '../../ui/helm/hlm-badge.directive';
import { HlmButtonDirective } from '../../ui/helm/hlm-button.directive';
import { HlmCardDirective } from '../../ui/helm/hlm-card.directive';
import { InfoDialogComponent } from '../../ui/material/info-dialog.component';

@Component({
  selector: 'ccl-catalog-page',
  standalone: true,
  imports: [
    RouterLink,
    MatDialogModule,
    BrnSeparator,
    HlmButtonDirective,
    HlmCardDirective,
    HlmBadgeDirective
  ],
  template: `
    <section class="space-y-5" aria-labelledby="catalog-heading">
      <div hlmCard class="space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <span hlmBadge variant="accent">ETAPA 1 · BASE ANGULAR</span>
            <h2 id="catalog-heading" class="text-lg font-bold mt-2">
              Catálogo de Exercícios — Método da Chave
            </h2>
            <p class="text-xs text-[var(--ink-muted)] mt-1">
              Estrutura modular Angular 22 com processamento local-first, roteamento por hash e acessibilidade em português.
            </p>
          </div>
          <button
            type="button"
            hlmBtn
            variant="outline"
            data-testid="open-architecture-dialog"
            (click)="openInfo()"
          >
            Sobre o processamento local
          </button>
        </div>

        <brn-separator class="block h-px bg-[var(--border-tech)] my-3" />

        <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <article hlmCard padding="sm" class="flex flex-col justify-between gap-3">
            <div>
              <span hlmBadge variant="success">N1-Q01</span>
              <p class="text-base font-bold mt-2">84 ÷ 2</p>
              <p class="text-xs text-[var(--ink-muted)]">Divisão exata direta (caso de calibração 001/002).</p>
            </div>
            <a hlmBtn variant="default" [routerLink]="['/exercicios', 'N1-Q01']">
              Abrir N1-Q01
            </a>
          </article>

          <article hlmCard padding="sm" class="flex flex-col justify-between gap-3">
            <div>
              <span hlmBadge variant="success">N1-Q02</span>
              <p class="text-base font-bold mt-2">96 ÷ 3</p>
              <p class="text-xs text-[var(--ink-muted)]">Divisão exata direta (folha 3 de referência).</p>
            </div>
            <a hlmBtn variant="default" [routerLink]="['/exercicios', 'N1-Q02']" data-testid="link-n1-q02">
              Abrir N1-Q02
            </a>
          </article>

          <article hlmCard padding="sm" class="flex flex-col justify-between gap-3">
            <div>
              <span hlmBadge variant="neutral">N3-Q01</span>
              <p class="text-base font-bold mt-2">612 ÷ 6</p>
              <p class="text-xs text-[var(--ink-muted)]">Zero intercalado no quociente.</p>
            </div>
            <a hlmBtn variant="outline" [routerLink]="['/exercicios', 'N3-Q01']">
              Abrir N3-Q01
            </a>
          </article>
        </div>
      </div>
    </section>
  `
})
export class CatalogPageComponent {
  private readonly dialog = inject(MatDialog);

  openInfo(): void {
    this.dialog.open(InfoDialogComponent, {
      data: {
        title: 'Processamento local e privacidade',
        body: 'Todas as imagens, matrizes OpenCV/WASM e inferências ONNX permanecem no navegador, sem envio para servidores externos.',
        confirmLabel: 'Fechar'
      }
    });
  }
}
