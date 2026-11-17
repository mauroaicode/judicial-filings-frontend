import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  signal,
} from '@angular/core';
import { HttpErrorResponse, HttpResponse } from '@angular/common/http';
import { CommonModule } from '@angular/common';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import {
  CourtDirectoryRun,
  CourtDirectoryRunsResponse,
  isCourtDirectoryRun,
  isCourtDirectoryRunning,
} from '@app/core/models/court-directory/court-directory.model';
import { CourtDirectoryService } from '@app/core/services/court-directory/court-directory.service';

const POLL_MS = 5_000;

@Component({
  selector: 'app-court-directory',
  standalone: true,
  imports: [CommonModule, TranslocoPipe],
  templateUrl: './court-directory.component.html',
  styleUrls: ['./court-directory.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CourtDirectoryComponent {
  private _service = inject(CourtDirectoryService);
  private _transloco = inject(TranslocoService);
  private _destroyRef = inject(DestroyRef);

  public runs = signal<CourtDirectoryRun[]>([]);
  public currentPage = signal<number>(1);
  public lastPage = signal<number>(1);
  public perPage = signal<number>(20);
  public total = signal<number>(0);
  public from = signal<number | null>(null);
  public to = signal<number | null>(null);

  /** Corrida más reciente (siempre la de la página 1), para el resumen. */
  public latestRun = signal<CourtDirectoryRun | null>(null);

  public initialLoading = signal<boolean>(true);
  public loadError = signal<boolean>(false);
  public submitting = signal<boolean>(false);
  public toastMessage = signal<string | null>(null);
  public toastKind = signal<'success' | 'error'>('success');

  public isSyncing = computed(
    () => this.submitting() || isCourtDirectoryRunning(this.latestRun()),
  );

  public buttonDisabled = computed(() => this.isSyncing() || this.initialLoading());

  public latestSummaryKind = computed<'empty' | 'running' | 'succeeded' | 'failed'>(() => {
    const run = this.latestRun();
    if (!run) return 'empty';
    const status = String(run.status).toLowerCase();
    if (status === 'running') return 'running';
    if (status === 'failed') return 'failed';
    return 'succeeded';
  });

  private _toastTimer: ReturnType<typeof setTimeout> | null = null;
  private _pollTimer: ReturnType<typeof setInterval> | null = null;
  private _runsRequestId = 0;

  constructor() {
    this.loadRuns(1);
    this._destroyRef.onDestroy(() => {
      this._stopPolling();
      if (this._toastTimer != null) {
        clearTimeout(this._toastTimer);
      }
    });
  }

  loadRuns(page: number, options?: { silent?: boolean }): void {
    const silent = options?.silent === true;
    if (!silent) {
      this.initialLoading.set(true);
      this.loadError.set(false);
    }

    const requestId = ++this._runsRequestId;
    this._service.getRuns(page).subscribe({
      next: (response) => {
        if (requestId !== this._runsRequestId) return;
        this._applyRunsResponse(response, page);
      },
      error: (error: HttpErrorResponse) => {
        if (requestId !== this._runsRequestId) return;
        this.initialLoading.set(false);
        if (!silent) {
          this.loadError.set(true);
        }
        if (error.status === 401 || error.status === 403) {
          this._stopPolling();
        }
      },
    });
  }

  syncDirectory(): void {
    if (this.buttonDisabled()) return;

    this.submitting.set(true);
    this._service.sync().subscribe({
      next: (response) => {
        this.submitting.set(false);
        const run = response.body;
        if (!run) {
          this.showToast(this._transloco.translate('courtDirectorySync.toastError'), 'error');
          return;
        }
        this._applySyncRun(run, response);
      },
      error: (error: HttpErrorResponse) => {
        this.submitting.set(false);
        if (error.status === 401 || error.status === 403) {
          this._stopPolling();
          if (error.status === 403) {
            this.showToast(this._transloco.translate('courtDirectorySync.toastForbidden'), 'error');
          }
          return;
        }
        if (error.status === 502 && isCourtDirectoryRun(error.error)) {
          this._applySyncRun(error.error, error);
          return;
        }
        this.showToast(this._apiErrorMessage(error, 'courtDirectorySync.toastError'), 'error');
      },
    });
  }

  onPage(page: number): void {
    const last = Math.max(this.lastPage(), 1);
    const next = Math.min(Math.max(page, 1), last);
    if (next === this.currentPage() || this.initialLoading()) return;
    this.loadRuns(next);
  }

  pageNumbers(): number[] {
    const last = Math.max(this.lastPage(), 1);
    const current = Math.min(Math.max(this.currentPage(), 1), last);
    let start = Math.max(1, current - 2);
    let end = Math.min(last, current + 2);
    if (end - start < 4) {
      if (start === 1) end = Math.min(last, start + 4);
      else start = Math.max(1, end - 4);
    }
    const pages: number[] = [];
    for (let page = start; page <= end; page += 1) pages.push(page);
    return pages;
  }

  displayDate(value: string | null | undefined): string {
    if (value == null) return '—';
    const text = String(value).trim();
    return text || '—';
  }

  statusBadgeClass(status: string | null | undefined): string {
    const s = String(status ?? '').toLowerCase();
    if (s === 'succeeded') return 'badge-success';
    if (s === 'failed') return 'badge-error';
    if (s === 'running') return 'badge-warning';
    return 'badge-neutral';
  }

  showError(run: CourtDirectoryRun): boolean {
    return String(run.status).toLowerCase() === 'failed' && !!run.error?.trim();
  }

  private _applyRunsResponse(response: CourtDirectoryRunsResponse, requestedPage: number): void {
    const data = Array.isArray(response.data) ? response.data : [];
    this.runs.set(data);
    this.currentPage.set(response.current_page || requestedPage);
    this.lastPage.set(Math.max(response.last_page || 1, 1));
    this.perPage.set(response.per_page || 20);
    this.total.set(response.total ?? data.length);
    this.from.set(response.from ?? (data.length ? (requestedPage - 1) * (response.per_page || 20) + 1 : null));
    this.to.set(response.to ?? (data.length ? (requestedPage - 1) * (response.per_page || 20) + data.length : null));
    this.initialLoading.set(false);
    this.loadError.set(false);

    if ((response.current_page || requestedPage) === 1) {
      this.latestRun.set(data[0] ?? null);
    }

    this._syncPolling(this.latestRun());
  }

  private _applySyncRun(
    run: CourtDirectoryRun,
    response: HttpResponse<CourtDirectoryRun> | HttpErrorResponse,
  ): void {
    this._upsertLatest(run);
    const status = String(run.status).toLowerCase();
    const httpStatus = response.status;

    if (httpStatus === 202 || status === 'running') {
      this._startPolling();
      return;
    }

    this._stopPolling();

    if (httpStatus === 200 || status === 'succeeded') {
      this.showToast(
        this._transloco.translate('courtDirectorySync.toastSucceeded', {
          fetched: String(run.rows_fetched ?? 0),
          upserted: String(run.rows_upserted ?? 0),
          inactive: String(run.rows_marked_inactive ?? 0),
        }),
      );
      this.loadRuns(1, { silent: true });
      return;
    }

    if (httpStatus === 502 || status === 'failed') {
      this.showToast(run.error?.trim() || this._transloco.translate('courtDirectorySync.toastFailed'), 'error');
      this.loadRuns(1, { silent: true });
    }
  }

  private _upsertLatest(run: CourtDirectoryRun): void {
    this.latestRun.set(run);
    this.runs.update((rows) => {
      const index = rows.findIndex((item) => item.id === run.id);
      if (index === -1) {
        if (this.currentPage() !== 1) return rows;
        return [run, ...rows];
      }
      const next = rows.slice();
      next[index] = run;
      return next;
    });
    this._syncPolling(run);
  }

  private _syncPolling(run: CourtDirectoryRun | null): void {
    if (isCourtDirectoryRunning(run)) {
      this._startPolling();
      return;
    }
    this._stopPolling();
  }

  private _startPolling(): void {
    if (this._pollTimer != null) return;
    this._pollTimer = setInterval(() => this.loadRuns(1, { silent: true }), POLL_MS);
  }

  private _stopPolling(): void {
    if (this._pollTimer == null) return;
    clearInterval(this._pollTimer);
    this._pollTimer = null;
  }

  private _apiErrorMessage(error: HttpErrorResponse, fallbackKey: string): string {
    const body = error?.error;
    if (body && typeof body === 'object') {
      const message = (body as { message?: unknown }).message;
      if (typeof message === 'string' && message.trim()) return message.trim();
    }
    return this._transloco.translate(fallbackKey);
  }

  private showToast(message: string, kind: 'success' | 'error' = 'success'): void {
    if (this._toastTimer != null) {
      clearTimeout(this._toastTimer);
      this._toastTimer = null;
    }
    this.toastKind.set(kind);
    this.toastMessage.set(message);
    this._toastTimer = setTimeout(() => {
      this.toastMessage.set(null);
      this._toastTimer = null;
    }, 4200);
  }
}
