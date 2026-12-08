import { Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { BrnSeparator } from '@spartan-ng/brain/separator';
import { KNOWN_APP_STORAGE_KEYS, SessionStoreService } from '../../data';
import { HlmBadgeDirective } from '../../ui/helm/hlm-badge.directive';
import { HlmButtonDirective } from '../../ui/helm/hlm-button.directive';
import { HlmCardDirective } from '../../ui/helm/hlm-card.directive';
import { ThemeService } from '../../ui/tokens/theme.service';

@Component({
  selector: 'ccl-settings-page',
  standalone: true,
  imports: [RouterLink, BrnSeparator, HlmBadgeDirective, HlmButtonDirective, HlmCardDirective],
  template: `
    <section class="space-y-5" aria-labelledby="settings-heading">
      <div hlmCard class="space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <span hlmBadge variant="neutral">CONFIGURAÇÕES E PRIVACIDADE</span>
            <h1 id="settings-heading" class="text-lg font-bold mt-2">Dados locais e privacidade</h1>
          </div>
          <a hlmBtn variant="outline" size="sm" routerLink="/">Voltar ao catálogo</a>
        </div>

        <brn-separator class="block h-px bg-[var(--border-tech)]" />

        <div class="grid gap-4 md:grid-cols-2">
          <div hlmCard padding="sm" class="space-y-3">
            <h2 class="text-sm font-bold">Aparência e contraste</h2>
            <p class="text-xs text-[var(--ink-muted)]">
              Tema atual: <strong>{{ themeService.theme() === 'dark' ? 'Escuro' : 'Claro' }}</strong>.
              Armazenado exclusivamente na chave local <code>chave_lab::v1::theme</code>.
            </p>
            <div class="flex flex-wrap gap-2">
              <button
                type="button"
                hlmBtn
                size="sm"
                [variant]="themeService.theme() === 'light' ? 'default' : 'outline'"
                (click)="themeService.apply('light')"
              >
                Tema Claro
              </button>
              <button
                type="button"
                hlmBtn
                size="sm"
                [variant]="themeService.theme() === 'dark' ? 'default' : 'outline'"
                (click)="themeService.apply('dark')"
              >
                Tema Escuro
              </button>
            </div>
          </div>

          <div hlmCard padding="sm" class="space-y-3">
            <h2 class="text-sm font-bold">Retenção zero de imagens</h2>
            <p class="text-xs text-[var(--ink-muted)]">
              Nenhuma foto, recorte ou tensor intermediário é gravado em disco ou enviado para servidores externos.
              Os buffers binários são zerados na memória RAM ao concluir, cancelar ou sair do exercício.
            </p>
            <p class="text-[11px] text-[var(--ink-muted)]">
              Chaves em escopo gerenciadas neste dispositivo:
              <code>{{ appKeys.join(', ') }}</code>
            </p>
          </div>
        </div>

        <div hlmCard padding="sm" class="space-y-3 border-rose-600/30">
          <h2 class="text-sm font-bold">Exportação e limpeza em escopo estrito</h2>
          <p class="text-xs text-[var(--ink-muted)]">
            Antes de limpar a sessão atual ({{ attemptCount() }} tentativas gravadas), você pode baixar um backup JSON.
            A limpeza remove apenas as chaves conhecidas do Caderno Chave Lab, preservando dados de outros aplicativos na mesma origem.
          </p>

          <div class="flex flex-wrap items-center gap-2">
            <button
              type="button"
              hlmBtn
              variant="outline"
              size="sm"
              data-testid="settings-export-json"
              (click)="exportBackup()"
            >
              Exportar JSON antes de limpar
            </button>

            @if (!confirmingClear()) {
              <button
                type="button"
                hlmBtn
                variant="destructive"
                size="sm"
                data-testid="settings-clear-trigger"
                (click)="requestClear()"
              >
                Limpar dados deste dispositivo
              </button>
            } @else {
              <button
                type="button"
                hlmBtn
                variant="destructive"
                size="sm"
                data-testid="settings-clear-confirm"
                (click)="confirmClear()"
              >
                Confirmar limpeza definitiva
              </button>
              <button
                type="button"
                hlmBtn
                variant="outline"
                size="sm"
                (click)="cancelClear()"
              >
                Cancelar
              </button>
            }
          </div>

          @if (feedbackMessage()) {
            <p
              role="status"
              data-testid="settings-feedback"
              class="text-xs font-semibold text-[var(--ink-main)]"
            >
              {{ feedbackMessage() }}
            </p>
          }
        </div>
      </div>
    </section>
  `
})
export class SettingsPageComponent {
  protected readonly themeService = inject(ThemeService);
  private readonly sessionStore = inject(SessionStoreService);

  readonly appKeys = KNOWN_APP_STORAGE_KEYS;
  readonly attemptCount = this.sessionStore.attemptCount;
  readonly confirmingClear = signal(false);
  readonly feedbackMessage = signal<string | null>(null);

  exportBackup(): void {
    const filename = this.sessionStore.exportSessionJson();
    this.feedbackMessage.set(`Backup local exportado: ${filename}`);
  }

  requestClear(): void {
    this.confirmingClear.set(true);
  }

  cancelClear(): void {
    this.confirmingClear.set(false);
  }

  confirmClear(): void {
    const outcome = this.sessionStore.clearDeviceData();
    this.confirmingClear.set(false);
    this.feedbackMessage.set(
      `Dados da aplicação removidos em escopo estrito (${outcome.removedKeys.length} chave(s)). Novo token: ${outcome.nextSession.sessionToken.slice(0, 8)}...`
    );
  }
}
