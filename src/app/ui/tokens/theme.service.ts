import { DOCUMENT } from '@angular/common';
import { Injectable, inject, signal } from '@angular/core';

export type ThemeMode = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'chave_lab::v1::theme';

@Injectable({ providedIn: 'root' })
export class ThemeService {
  private readonly doc = inject(DOCUMENT);
  readonly theme = signal<ThemeMode>('light');

  constructor() {
    this.init();
  }

  init(): void {
    let initial: ThemeMode = 'light';
    try {
      const saved = this.doc.defaultView?.localStorage?.getItem(THEME_STORAGE_KEY);
      if (saved === 'dark') {
        initial = 'dark';
      }
    } catch {
      initial = 'light';
    }
    this.apply(initial);
  }

  toggle(): void {
    this.apply(this.theme() === 'dark' ? 'light' : 'dark');
  }

  apply(mode: ThemeMode): void {
    this.theme.set(mode);
    const root = this.doc.documentElement;
    if (mode === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      this.doc.defaultView?.localStorage?.setItem(THEME_STORAGE_KEY, mode);
    } catch {
      // Ignore storage errors in restricted browser contexts.
    }
  }
}
