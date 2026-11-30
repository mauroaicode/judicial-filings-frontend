import { inject, Injectable, signal } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '@app/core/config/environment.config';
import {
  GlobalProcessExportHistoryQuery,
  OrganizationProcessExportHistoryQuery,
  ProcessExportDetailResponse,
  ProcessExportEnqueueResponse,
  ProcessExportFilters,
  ProcessExportHistoryResponse,
  ProcessExportItem,
} from '@app/core/models/process/process-export.model';

@Injectable({
  providedIn: 'root',
})
export class ProcessExportService {
  private _http = inject(HttpClient);

  /** Sube cuando llega export terminado por WS; el historial se recarga. */
  public readonly historyRevision = signal(0);
  /** Último export completado (para resaltar fila tras refresh). */
  public readonly lastFinishedExportId = signal<string | null>(null);

  notifyHistoryUpdated(exportId?: string | null): void {
    this.lastFinishedExportId.set(exportId?.trim() || null);
    this.historyRevision.update((n) => n + 1);
  }

  enqueue(organizationId: string, filters: ProcessExportFilters = {}): Observable<ProcessExportEnqueueResponse> {
    const url = `${environment.apiBaseUrl}/organizations/${organizationId}/processes/export`;
    return this._http.post<ProcessExportEnqueueResponse>(url, filters);
  }

  /** Encola un Excel de Gestión de Procesos (todos los procesos o los filtros activos). */
  enqueueAdmin(filters: ProcessExportFilters = {}): Observable<ProcessExportEnqueueResponse> {
    const url = `${environment.apiBaseUrl}/processes/export`;
    return this._http.post<ProcessExportEnqueueResponse>(url, filters);
  }

  getExport(organizationId: string, exportId: string): Observable<ProcessExportDetailResponse> {
    const url = `${environment.apiBaseUrl}/organizations/${organizationId}/processes/exports/${exportId}`;
    return this._http.get<ProcessExportDetailResponse>(url);
  }

  getOrganizationHistory(
    organizationId: string,
    query: OrganizationProcessExportHistoryQuery = {}
  ): Observable<ProcessExportHistoryResponse> {
    const params = this._buildHistoryParams(query);
    const url = `${environment.apiBaseUrl}/organizations/${organizationId}/processes/exports`;
    return this._http.get<ProcessExportHistoryResponse>(url, { params });
  }

  getGlobalHistory(query: GlobalProcessExportHistoryQuery = {}): Observable<ProcessExportHistoryResponse> {
    let params = this._buildHistoryParams(query);

    const organization = query.organization?.trim();
    if (organization) {
      params = params.set('organization', organization);
    }

    const organizationId = query.organization_id?.trim();
    if (organizationId) {
      params = params.set('organization_id', organizationId);
    }

    const url = `${environment.apiBaseUrl}/processes/export-history`;
    return this._http.get<ProcessExportHistoryResponse>(url, { params });
  }

  rerun(organizationId: string, exportId: string): Observable<ProcessExportEnqueueResponse> {
    const url = `${environment.apiBaseUrl}/organizations/${organizationId}/processes/exports/${exportId}/rerun`;
    return this._http.post<ProcessExportEnqueueResponse>(url, {});
  }

  /** Re-ejecuta un export de Gestión de Procesos con los mismos filtros. */
  rerunAdmin(exportId: string): Observable<ProcessExportEnqueueResponse> {
    const url = `${environment.apiBaseUrl}/processes/exports/${exportId}/rerun`;
    return this._http.post<ProcessExportEnqueueResponse>(url, {});
  }

  /**
   * Export global de Gestión de Procesos: scope admin o sin organización.
   * Un export filtrado por organización sigue siendo admin si `filters.scope` lo indica.
   */
  isAdminProcessesExport(item: {
    organization_id?: string | null;
    filters?: ProcessExportFilters | null;
  }): boolean {
    return item.filters?.scope === 'admin_processes' || !item.organization_id;
  }

  rerunFor(item: Pick<ProcessExportItem, 'id' | 'organization_id' | 'filters'>): Observable<ProcessExportEnqueueResponse> {
    if (this.isAdminProcessesExport(item)) {
      return this.rerunAdmin(item.id);
    }
    return this.rerun(item.organization_id as string, item.id);
  }

  /**
   * Descarga autenticada (Bearer vía interceptor). No abrir en pestaña anónima.
   */
  downloadBlob(organizationId: string, exportId: string): Observable<Blob> {
    const url = `${environment.apiBaseUrl}/organizations/${organizationId}/processes/exports/${exportId}/download`;
    return this._http.get(url, { responseType: 'blob' });
  }

  /**
   * Guarda el Excel en el disco del usuario.
   * Usa `download_url` del backend; si no viene, arma la ruta de organización o la de admin.
   */
  downloadAndSave(
    item: Pick<ProcessExportItem, 'id' | 'file_name'> &
      Partial<Pick<ProcessExportItem, 'organization_id' | 'download_url' | 'filters'>>
  ): Observable<void> {
    return new Observable<void>((subscriber) => {
      this._http.get(this._downloadUrl(item), { responseType: 'blob' }).subscribe({
        next: (blob) => {
          const fileName = item.file_name?.trim() || `procesos-export-${item.id}.xlsx`;
          const objectUrl = URL.createObjectURL(blob);
          const anchor = document.createElement('a');
          anchor.href = objectUrl;
          anchor.download = fileName;
          anchor.rel = 'noopener';
          document.body.appendChild(anchor);
          anchor.click();
          document.body.removeChild(anchor);
          URL.revokeObjectURL(objectUrl);
          subscriber.next();
          subscriber.complete();
        },
        error: (err) => subscriber.error(err),
      });
    });
  }

  private _downloadUrl(
    item: Pick<ProcessExportItem, 'id'> &
      Partial<Pick<ProcessExportItem, 'organization_id' | 'download_url' | 'filters'>>
  ): string {
    const fromApi = item.download_url?.trim();
    if (fromApi) {
      return this._resolveApiUrl(fromApi);
    }

    if (this.isAdminProcessesExport(item) || !item.organization_id) {
      return `${environment.apiBaseUrl}/processes/exports/${item.id}/download`;
    }

    return `${environment.apiBaseUrl}/organizations/${item.organization_id}/processes/exports/${item.id}/download`;
  }

  /**
   * `download_url` llega como `/api/admin/...` o URL absoluta.
   * `apiBaseUrl` ya incluye `/api/admin`, así que se evita duplicar el prefijo.
   */
  private _resolveApiUrl(downloadUrl: string): string {
    if (/^https?:\/\//i.test(downloadUrl)) {
      return downloadUrl;
    }

    const base = environment.apiBaseUrl.replace(/\/+$/, '');
    if (downloadUrl.startsWith('/api/admin/') || downloadUrl === '/api/admin') {
      const origin = base.replace(/\/api\/admin$/, '');
      return `${origin}${downloadUrl}`;
    }

    if (downloadUrl.startsWith('/')) {
      return `${base}${downloadUrl}`;
    }

    return `${base}/${downloadUrl}`;
  }

  private _buildHistoryParams(query: OrganizationProcessExportHistoryQuery): HttpParams {
    const page = query.page ?? 1;
    const perPage = query.per_page ?? 15;
    let params = new HttpParams().set('page', String(page)).set('per_page', String(perPage));

    const status = query.status?.trim();
    if (status) {
      params = params.set('status', status);
    }

    const from = query.created_at_from?.trim();
    if (from) {
      params = params.set('created_at_from', from);
    }

    const to = query.created_at_to?.trim();
    if (to) {
      params = params.set('created_at_to', to);
    }

    return params;
  }
}
