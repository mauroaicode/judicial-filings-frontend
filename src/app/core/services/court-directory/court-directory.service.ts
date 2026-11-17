import { HttpClient, HttpParams, HttpResponse } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { map, Observable } from 'rxjs';
import { environment } from '@app/core/config/environment.config';
import {
  compareDeskEmails,
  CourtDirectoryEntry,
  CourtDirectoryPage,
  CourtDirectoryQuery,
  CourtDirectoryRun,
  CourtDirectoryRunsResponse,
  readCourtDirectoryEntries,
} from '@app/core/models/court-directory/court-directory.model';

/**
 * Endpoints de admin (`/api/admin/court-directory/...`).
 * No usar `/api/app-user/court-directory`.
 */
@Injectable({
  providedIn: 'root',
})
export class CourtDirectoryService {
  private _http = inject(HttpClient);

  private _baseUrl(): string {
    return `${environment.apiBaseUrl}/court-directory`;
  }

  /**
   * Activos, 20 por página. `q` de al menos 2 caracteres o un filtro.
   */
  search(query: CourtDirectoryQuery = {}): Observable<CourtDirectoryPage> {
    let params = new HttpParams();

    const q = query.q?.trim();
    const department = query.department?.trim();
    const city = query.city?.trim();
    const specialty = query.specialty?.trim();

    if (q) {
      params = params.set('q', q);
    }
    if (department) {
      params = params.set('department', department);
    }
    if (city) {
      params = params.set('city', city);
    }
    if (specialty) {
      params = params.set('specialty', specialty);
    }
    if (query.page) {
      params = params.set('page', String(query.page));
    }

    return this._http.get<unknown>(this._baseUrl(), { params }).pipe(map((body) => this._normalizePage(body)));
  }

  /**
   * Todos los correos de un código de 12 dígitos (activos e inactivos).
   * Lista vacía con 200: el despacho no está en el directorio.
   */
  byDeskCode(deskCode: string): Observable<CourtDirectoryEntry[]> {
    const code = deskCode.replace(/\D/g, '');
    return this._http.get<unknown>(`${this._baseUrl()}/by-desk-code/${encodeURIComponent(code)}`).pipe(
      map((body) => {
        const entries = readCourtDirectoryEntries(body);
        if (!entries) {
          throw new Error('court-directory response has no entry list');
        }
        return entries.sort(compareDeskEmails);
      }),
    );
  }

  /**
   * POST /court-directory/sync — sin cuerpo.
   * 202 running (encolada), 200 succeeded (terminó en esta respuesta), 502 failed.
   */
  sync(): Observable<HttpResponse<CourtDirectoryRun>> {
    return this._http.post<CourtDirectoryRun>(`${this._baseUrl()}/sync`, null, {
      observe: 'response',
    });
  }

  getRuns(page = 1): Observable<CourtDirectoryRunsResponse> {
    const params = new HttpParams().set('page', String(page));
    return this._http.get<CourtDirectoryRunsResponse>(`${this._baseUrl()}/runs`, { params });
  }

  private _normalizePage(body: unknown): CourtDirectoryPage {
    const entries = readCourtDirectoryEntries(body);
    if (!entries || !body || typeof body !== 'object') {
      throw new Error('court-directory response has no entry list');
    }

    const page = body as Record<string, unknown>;
    const current = toNumber(page['current_page'], 1);
    const perPage = toNumber(page['per_page'], 20);
    const total = toNumber(page['total'], entries.length);
    const last = toNumber(page['last_page'], Math.max(1, Math.ceil(total / Math.max(perPage, 1))));

    return {
      data: entries
        .filter((entry) => entry.is_active)
        .sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' })),
      current_page: current,
      last_page: last,
      per_page: perPage,
      total,
      from: page['from'] == null ? null : toNumber(page['from'], 0),
      to: page['to'] == null ? null : toNumber(page['to'], 0),
    };
  }
}

function toNumber(value: unknown, fallback: number): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}
