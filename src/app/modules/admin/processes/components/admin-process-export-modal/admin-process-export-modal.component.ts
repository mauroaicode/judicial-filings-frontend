import {
  ChangeDetectionStrategy,
  Component,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { finalize } from 'rxjs/operators';
import { ProcessExportService } from '@app/core/services/process/process-export.service';
import { ProcessExportFilters, ProcessExportItem } from '@app/core/models/process/process-export.model';

@Component({
  selector: 'app-admin-process-export-modal',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, TranslocoPipe],
  templateUrl: './admin-process-export-modal.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AdminProcessExportModalComponent {
  private _fb = inject(FormBuilder);
  private _exportService = inject(ProcessExportService);
  private _transloco = inject(TranslocoService);

  /** Filtros activos del listado de Gestión de Procesos (sin columnas de sujetos). */
  public filters = input<ProcessExportFilters>({});
  /** Resumen legible de esos filtros. Vacío = todos los procesos. */
  public filterSummary = input<string[]>([]);

  public closed = output<void>();
  public queued = output<{ item: ProcessExportItem; message: string }>();

  public submitting = signal(false);
  public submitError = signal<string | null>(null);

  public form = this._fb.group({
    include_plaintiffs: [true],
    include_defendants: [true],
    include_other_subjects: [true],
  });

  onClose(): void {
    if (this.submitting()) return;
    this.closed.emit();
  }

  onSubmit(): void {
    if (this.submitting()) return;

    this.submitError.set(null);
    this.submitting.set(true);

    const raw = this.form.getRawValue();
    const payload: ProcessExportFilters = {
      ...this.filters(),
      include_plaintiffs: !!raw.include_plaintiffs,
      include_defendants: !!raw.include_defendants,
      include_other_subjects: !!raw.include_other_subjects,
    };

    this._exportService
      .enqueueAdmin(payload)
      .pipe(finalize(() => this.submitting.set(false)))
      .subscribe({
        next: (response) => {
          const message = this._transloco.translate('historialExportaciones.toast.queued');
          this.queued.emit({ item: response.data, message });
        },
        error: (err) => {
          this.submitError.set(this._parseApiError(err));
        },
      });
  }

  private _parseApiError(err: { status?: number; error?: unknown }): string {
    const body = err?.error;
    if (body && typeof body === 'object') {
      const message = (body as { message?: unknown }).message;
      if (typeof message === 'string' && message.trim()) {
        return message.trim();
      }
      const errors = (body as { errors?: Record<string, string[]> }).errors;
      if (errors && typeof errors === 'object') {
        for (const key of Object.keys(errors)) {
          const arr = errors[key];
          if (Array.isArray(arr) && typeof arr[0] === 'string' && arr[0].trim()) {
            return arr[0].trim();
          }
        }
      }
    }
    return this._transloco.translate('historialExportaciones.errors.enqueue');
  }
}
