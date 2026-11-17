export interface CourtDirectoryEntry {
  id: string;
  email: string;
  name: string;
  corporation: string | null;
  specialty: string | null;
  department: string | null;
  city: string | null;
  account_type: string | null;
  desk_code: string | null;
  is_active: boolean;
}

export interface CourtDirectoryPage {
  data: CourtDirectoryEntry[];
  current_page: number;
  last_page: number;
  per_page: number;
  total: number;
  from: number | null;
  to: number | null;
}

export interface CourtDirectoryQuery {
  q?: string;
  department?: string;
  city?: string;
  specialty?: string;
  page?: number;
}

/** Bloque `court_directory` de GET /processes/{id}. */
export interface ProcessCourtDirectory {
  desk_code: string | null;
  entries: CourtDirectoryEntry[];
}

/** POST /court-directory/sync y cada ítem de GET /court-directory/runs. Objeto plano, sin `data`. */
export type CourtDirectoryRunStatus = 'running' | 'succeeded' | 'failed';

export type CourtDirectoryTrigger = 'admin' | 'command';

export interface CourtDirectoryRun {
  id: string;
  /** Fecha ya localizada en español. Mostrar tal cual; no parsear como ISO. */
  started_at: string;
  finished_at: string | null;
  trigger: CourtDirectoryTrigger | string;
  trigger_label: string;
  status: CourtDirectoryRunStatus | string;
  status_label: string;
  rows_fetched: number;
  rows_upserted: number;
  rows_marked_inactive: number;
  error: string | null;
  created_at: string;
  updated_at: string;
}

/** Paginador de Laravel (20 por página). */
export interface CourtDirectoryRunsResponse {
  data: CourtDirectoryRun[];
  current_page: number;
  last_page: number;
  per_page: number;
  total: number;
  from?: number | null;
  to?: number | null;
}

export function isCourtDirectoryRun(value: unknown): value is CourtDirectoryRun {
  if (!value || typeof value !== 'object') return false;
  const run = value as Record<string, unknown>;
  return typeof run['id'] === 'string' && typeof run['status'] === 'string';
}

export function isCourtDirectoryRunning(run: CourtDirectoryRun | null | undefined): boolean {
  return String(run?.status ?? '').toLowerCase() === 'running';
}

/** Activos primero. Un mismo código puede tener varios correos. */
export function compareDeskEmails(a: CourtDirectoryEntry, b: CourtDirectoryEntry): number {
  if (a.is_active !== b.is_active) {
    return a.is_active ? -1 : 1;
  }
  return a.email.localeCompare(b.email, 'es', { sensitivity: 'base' });
}

export function normalizeCourtDirectoryEntry(value: unknown): CourtDirectoryEntry | null {
  if (!value || typeof value !== 'object') {
    return null;
  }

  const row = value as Record<string, unknown>;
  const email = asDirectoryText(row['email']);
  const name = asDirectoryText(row['name']);
  if (!email || !name) {
    return null;
  }

  const deskCode = asDirectoryText(row['desk_code'])?.replace(/\D/g, '') || null;

  return {
    id: asDirectoryText(row['id']) || `${deskCode ?? 'desk'}:${email}`,
    email,
    name,
    corporation: asDirectoryText(row['corporation']),
    specialty: asDirectoryText(row['specialty']),
    department: asDirectoryText(row['department']),
    city: asDirectoryText(row['city']),
    account_type: asDirectoryText(row['account_type']),
    desk_code: deskCode,
    is_active: row['is_active'] !== false && row['is_active'] !== 0 && row['is_active'] !== '0',
  };
}

export function readCourtDirectoryEntries(body: unknown): CourtDirectoryEntry[] | null {
  const raw = Array.isArray(body)
    ? body
    : body && typeof body === 'object' && Array.isArray((body as { data?: unknown }).data)
      ? (body as { data: unknown[] }).data
      : null;

  if (!raw) {
    return null;
  }

  return raw
    .map(normalizeCourtDirectoryEntry)
    .filter((entry): entry is CourtDirectoryEntry => entry !== null);
}

export function normalizeProcessCourtDirectory(value: unknown): ProcessCourtDirectory {
  if (!value || typeof value !== 'object') {
    return { desk_code: null, entries: [] };
  }

  const row = value as Record<string, unknown>;
  const deskCode = asDirectoryText(row['desk_code'])?.replace(/\D/g, '') || null;
  const entries = Array.isArray(row['entries'])
    ? row['entries']
        .map(normalizeCourtDirectoryEntry)
        .filter((entry): entry is CourtDirectoryEntry => entry !== null)
        .sort(compareDeskEmails)
    : [];

  return { desk_code: deskCode, entries };
}

function asDirectoryText(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return null;
}
