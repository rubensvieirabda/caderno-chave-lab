import { Directive, computed, input } from '@angular/core';
import { cva, type VariantProps } from 'class-variance-authority';
import type { ClassValue } from 'clsx';
import { hlm } from './hlm';

export const badgeVariants = cva(
  'inline-flex items-center rounded px-2 py-0.5 text-[11px] font-bold tracking-wide border',
  {
    variants: {
      variant: {
        neutral: 'border-[var(--border-tech)] bg-[var(--muted)] text-[var(--ink-main)]',
        accent: 'border-sky-600/40 bg-sky-600/10 text-sky-800 dark:text-sky-300',
        success: 'border-emerald-600/40 bg-emerald-600/10 text-emerald-800 dark:text-emerald-300',
        warning: 'border-amber-600/40 bg-amber-600/10 text-amber-800 dark:text-amber-300',
        danger: 'border-rose-600/40 bg-rose-600/10 text-rose-800 dark:text-rose-300'
      }
    },
    defaultVariants: {
      variant: 'neutral'
    }
  }
);

export type BadgeVariants = VariantProps<typeof badgeVariants>;

@Directive({
  selector: '[hlmBadge]',
  host: {
    '[class]': '_computedClass()'
  }
})
export class HlmBadgeDirective {
  readonly variant = input<BadgeVariants['variant']>('neutral');
  readonly userClass = input<ClassValue>('', { alias: 'class' });

  protected readonly _computedClass = computed(() =>
    hlm(badgeVariants({ variant: this.variant() }), this.userClass())
  );
}
