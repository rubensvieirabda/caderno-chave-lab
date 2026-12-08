import { Component, inject } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { HlmButtonDirective } from './ui/helm/hlm-button.directive';
import { ThemeService } from './ui/tokens/theme.service';

@Component({
  selector: 'ccl-root',
  standalone: true,
  imports: [RouterOutlet, RouterLink, RouterLinkActive, HlmButtonDirective],
  template: `
    <div class="min-h-screen flex flex-col">
      <a
        href="#conteudo-principal"
        class="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:px-3 focus:py-2 focus:rounded focus:bg-[var(--accent)] focus:text-[var(--accent-contrast)] text-xs font-bold"
      >
        Ir para o conteúdo principal
      </a>

      <header class="no-print border-b border-[var(--border-tech)] bg-[var(--surface)]/95 backdrop-blur-xs">
        <div class="max-w-6xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div class="flex items-center gap-3">
            <a routerLink="/" class="text-sm font-bold tracking-tight text-[var(--ink-main)] no-underline">
              Caderno Chave Lab
            </a>
            <span class="text-[11px] px-2 py-0.5 rounded border border-[var(--border-tech)] text-[var(--ink-muted)]">
              Local-First
            </span>
          </div>

          <nav aria-label="Navegação principal" class="flex flex-wrap items-center gap-2">
            <a
              hlmBtn
              variant="ghost"
              size="sm"
              routerLink="/"
              routerLinkActive="bg-[var(--muted)] font-bold"
              [routerLinkActiveOptions]="{ exact: true }"
            >
              Catálogo
            </a>
            <a
              hlmBtn
              variant="ghost"
              size="sm"
              routerLink="/historico"
              routerLinkActive="bg-[var(--muted)] font-bold"
            >
              Histórico
            </a>
            <a
              hlmBtn
              variant="ghost"
              size="sm"
              routerLink="/configuracoes"
              routerLinkActive="bg-[var(--muted)] font-bold"
            >
              Configurações
            </a>
            <button
              type="button"
              hlmBtn
              variant="outline"
              size="sm"
              data-testid="theme-toggle"
              (click)="themeService.toggle()"
            >
              {{ themeService.theme() === 'dark' ? 'Tema Claro' : 'Tema Escuro' }}
            </button>
          </nav>
        </div>
      </header>

      <main id="conteudo-principal" class="flex-1 max-w-6xl w-full mx-auto px-4 py-6">
        <router-outlet />
      </main>
    </div>
  `
})
export class AppComponent {
  protected readonly themeService = inject(ThemeService);
}
