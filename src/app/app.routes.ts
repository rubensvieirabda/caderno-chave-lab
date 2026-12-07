import type { Routes } from '@angular/router';

export const routes: Routes = [
  {
    path: '',
    loadComponent: () =>
      import('./features/catalog/catalog-page.component').then((m) => m.CatalogPageComponent),
    title: 'Caderno Chave Lab — Catálogo'
  },
  {
    path: 'exercicios/:id',
    loadComponent: () =>
      import('./features/exercise/exercise-page.component').then((m) => m.ExercisePageComponent),
    title: 'Caderno Chave Lab — Exercício'
  },
  {
    path: 'historico',
    loadComponent: () =>
      import('./features/history/history-page.component').then((m) => m.HistoryPageComponent),
    title: 'Caderno Chave Lab — Histórico'
  },
  {
    path: 'configuracoes',
    loadComponent: () =>
      import('./features/settings/settings-page.component').then((m) => m.SettingsPageComponent),
    title: 'Caderno Chave Lab — Configurações'
  },
  {
    path: '**',
    redirectTo: ''
  }
];
