import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { HlmBadgeDirective } from '../../ui/helm/hlm-badge.directive';
import { HlmButtonDirective } from '../../ui/helm/hlm-button.directive';
import { HlmCardDirective } from '../../ui/helm/hlm-card.directive';

@Component({
  selector: 'ccl-history-page',
  standalone: true,
  imports: [RouterLink, HlmBadgeDirective, HlmButtonDirective, HlmCardDirective],
  template: `
    <section hlmCard class="space-y-3" aria-labelledby="history-heading">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span hlmBadge variant="neutral">HISTÓRICO LOCAL</span>
          <h2 id="history-heading" class="text-lg font-bold mt-2">Tentativas da Sessão</h2>
        </div>
        <a hlmBtn variant="outline" routerLink="/">Catálogo</a>
      </div>
      <p class="text-xs text-[var(--ink-muted)]">
        A migração do histórico compatível com <code>chave_lab::v1::session</code> e exportação JSON entra na Etapa 2.
      </p>
    </section>
  `
})
export class HistoryPageComponent {}
