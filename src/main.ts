import { bootstrapApplication } from '@angular/platform-browser';
import { AppComponent } from './app/app';
import { appConfig } from './app/app.config';
import { prepareCleanAppStartup } from './app/core/startup-cleanup';

function updateSplashStatus(message: string): void {
  const el = typeof document !== 'undefined' ? document.getElementById('ccl-splash-status') : null;
  if (el) {
    el.textContent = message;
  }
}

async function startApp(): Promise<void> {
  const report = await prepareCleanAppStartup({
    onStatus: updateSplashStatus
  });
  if (report.reloadedForCleanState) {
    return;
  }
  await bootstrapApplication(AppComponent, appConfig);
}

startApp().catch((err) => {
  console.error('Erro ao inicializar Caderno Chave Lab:', err);
  updateSplashStatus('Falha ao inicializar aplicação local. Recarregue a página.');
});
