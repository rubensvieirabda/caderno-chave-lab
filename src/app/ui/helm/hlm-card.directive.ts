import { Directive, computed, input } from '@angular/core';
import { cva, type VariantProps } from 'class-variance-authority';
import type { ClassValue } from 'clsx';
import { hlm } from './hlm';

export const cardVariants = cva(
  'rounded-lg border border-[var(--border-tech)] bg-[var(--surface)] text-[var(--ink-main)] shadow-xs',
  {
    variants: {
      padding: {
        default: 'p-5',
        sm: 'p-3.5',
        none: 'p-0'
      }
    },
    defaultVariants: {
      padding: 'default'
    }
  }
);

export type CardVariants = VariantProps<typeof cardVariants>;

@Directive({
  selector: '[hlmCard]',
  host: {
    '[class]': '_computedClass()'
  }
})
export class HlmCardDirective {
  readonly padding = input<CardVariants['padding']>('default');
  readonly userClass = input<ClassValue>('', { alias: 'class' });

  protected readonly _computedClass = computed(() =>
    hlm(cardVariants({ padding: this.padding() }), this.userClass())
  );
}
