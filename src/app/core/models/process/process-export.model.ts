/** Filtros enviados al encolar un export (y guardados en el historial). */
export interface ProcessExportFilters {
  /** `admin_processes` cuando el export sale de Gestión de Procesos. */
  scope?: string | null;
  status?: string | null;
  process_number?: string | null;
  court?: string | null;
  process_class?: string | null;
  plaintiff?: string | null;
  defendant?: string | null;
  other_subjects?: string | null;
  organization?: string | null;
  organization_id?: string | null;
  created_at?: string | null;
  created_at_from?: string | null;
  created_at_to?: string | null;
  process_date?: string | null;
  process_date_from?: string | null;
  process_date_to?: string | null;
  last_api_update_from?: string | null;
  last_api_update_to?: string | null;
  updated_at_from?: string | null;
  updated_at_to?: string | null;
  has_multiple_instances?: boolean | null;
  lawyer_role?: string | null;
  severity_color?: string | null;
  privacy?: string | null;
  alta_manual?: boolean | number | string | null;
  removed_from_judicial_branch?: boolean | null;
  include_plaintiffs?: boolean;
  include_defendants?: boolean;
  include_other_subjects?: boolean;
  /** Si true, el Excel incluye hoja de actuaciones. Default false. */
  include_actions?: boolean;
  /** Y-m-d — filtra actuaciones por action_date */
  actions_from?: string | null;
  actions_to?: string | null;
}

export type ProcessExportStatus = 'pending' | 'processing' | 'completed' | 'failed';

export interface ProcessExportItem {
  id: string;
  /** Null cuando el export no está acotado a una organización. */
  organization_id: string | null;
  organization_name?: string | null;
  requested_by?: string | null;
  requested_by_name?: string | null;
  status: ProcessExportStatus | string;
  /** Etiqueta humana del backend, p. ej. "Completado" */
  status_label?: string | null;
  filters?: ProcessExportFilters | null;
  /** Filas de la hoja Procesos */
  row_count?: number | null;
  /** Filas de la hoja Actuaciones */
  action_row_count?: number | null;
  file_name?: string | null;
  error_message?: string | null;
  started_at?: string | null;
  completed_at?: string | null;
  expires_at?: string | null;
  downloadable?: boolean;
  download_url?: string | null;
  can_rerun?: boolean;
  /** Formato humano del backend (DateFormatHelper) o ISO */
  created_at?: string | null;
}

export interface ProcessExportEnqueueResponse {
  message?: string;
  data: ProcessExportItem;
}

export interface ProcessExportDetailResponse {
  data: ProcessExportItem;
}

export interface ProcessExportHistoryResponse {
  current_page: number;
  data: ProcessExportItem[];
  first_page_url?: string;
  from: number;
  last_page: number;
  last_page_url?: string;
  links?: {
    url: string | null;
    label: string;
    active: boolean;
  }[];
  next_page_url?: string | null;
  path?: string;
  per_page: number;
  prev_page_url?: string | null;
  to: number;
  total: number;
}

export interface ProcessExportHistoryMeta {
  current_page: number;
  per_page: number;
  total: number;
  last_page: number;
  from: number;
  to: number;
}

/** Query params: historial por organización */
export interface OrganizationProcessExportHistoryQuery {
  page?: number;
  per_page?: number;
  status?: string;
  created_at_from?: string;
  created_at_to?: string;
}

/** Query params: historial global */
export interface GlobalProcessExportHistoryQuery extends OrganizationProcessExportHistoryQuery {
  organization?: string;
  organization_id?: string;
}
