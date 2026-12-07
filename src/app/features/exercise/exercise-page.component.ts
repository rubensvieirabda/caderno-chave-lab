import { Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { HlmBadgeDirective } from '../../ui/helm/hlm-badge.directive';
import { HlmButtonDirective } from '../../ui/helm/hlm-button.directive';
import { HlmCardDirective } from '../../ui/helm/hlm-card.directive';

@Component({
  selector: 'ccl-exercise-page',
  standalone: true,
  imports: [RouterLink, HlmBadgeDirective, HlmButtonDirective, HlmCardDirective],
  template: `
    <section hlmCard class="space-y-4" aria-labelledby="exercise-heading">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span hlmBadge variant="accent">EXERCÍCIO SELECIONADO</span>
          <h2 id="exercise-heading" class="text-lg font-bold mt-2" data-testid="exercise-id">
            {{ questionId() }}
          </h2>
        </div>
        <a hlmBtn variant="outline" routerLink="/">Voltar ao catálogo</a>
      </div>
      <p class="text-xs text-[var(--ink-muted)]">
        Rota profunda validada com roteamento por hash para funcionamento idêntico no GitHub Pages e Apache.
        O catálogo completo de 28 questões, captura, OpenCV.js e OCR serão integrados nas Etapas 2–4.
      </p>
    </section>
  `
})
export class ExercisePageComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly paramId = toSignal(
    this.route.paramMap.pipe(map((params) => params.get('id') ?? 'N1-Q01')),
    { initialValue: 'N1-Q01' }
  );

  readonly questionId = computed(() => this.paramId());
}
