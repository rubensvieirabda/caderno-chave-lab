import { Component, inject } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { HlmButtonDirective } from '../helm/hlm-button.directive';

export interface InfoDialogData {
  title: string;
  body: string;
  confirmLabel?: string;
}

@Component({
  selector: 'ccl-info-dialog',
  standalone: true,
  imports: [MatDialogModule, HlmButtonDirective],
  template: `
    <div class="p-5 bg-[var(--surface)] text-[var(--ink-main)] border border-[var(--border-tech)] rounded-lg max-w-md">
      <h2 mat-dialog-title class="text-base font-bold mb-2">{{ data.title }}</h2>
      <mat-dialog-content class="text-xs leading-relaxed text-[var(--ink-muted)] mb-4">
        {{ data.body }}
      </mat-dialog-content>
      <mat-dialog-actions align="end" class="flex justify-end gap-2">
        <button type="button" hlmBtn variant="default" (click)="dialogRef.close(true)">
          {{ data.confirmLabel || 'Entendi' }}
        </button>
      </mat-dialog-actions>
    </div>
  `
})
export class InfoDialogComponent {
  readonly dialogRef = inject(MatDialogRef<InfoDialogComponent>);
  readonly data = inject<InfoDialogData>(MAT_DIALOG_DATA);
}
