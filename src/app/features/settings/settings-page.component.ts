import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { HlmBadgeDirective } from '../../ui/helm/hlm-badge.directive';
import { HlmButtonDirective } from '../../ui/helm/hlm-button.directive';
import { HlmCardDirective } from '../../ui/helm/hlm-card.directive';

@Component({
  selector: 'ccl-settings-page',
  standalone: true,
  imports: [RouterLink, HlmBadgeDirective, HlmButtonDirective, HlmCardDirective],
  template: `
    <section hlmCard class="space-y-3" aria-labelledby="settings-heading">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span hlmBadge variant="neutral">CONFIGURAÇÕES</span>
          <h2 id="settings-heading" class="text-lg font-bold mt-2">Dados locais e privacidade</h2>
        </div>
        <a hlmBtn variant="outline" routerLink="/">Catálogo</a>
      </div>
      <p class="text-xs text-[var(--ink-muted)]">
        A ação “Limpar dados deste dispositivo” (em escopo estrito das chaves da aplicação) e a exportação prévia serão ligadas na Etapa 2.
      </p>
    </section>
  `
})
export class SettingsPageComponent {}
