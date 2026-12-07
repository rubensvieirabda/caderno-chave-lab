import { type ClassValue, clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';

/** Combina classes utilitárias Tailwind sem conflitos de especificidade. */
export function hlm(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
