import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  Injector,
  signal,
  viewChild,
  ViewEncapsulation,
} from '@angular/core';
import { CommonModule, DOCUMENT } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Router, ActivatedRoute } from '@angular/router';
import { FormBuilder, FormGroup, ReactiveFormsModule, FormsModule } from '@angular/forms';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { ProcessService } from '@app/core/services/process/process.service';
import { OrganizationService } from '@app/core/services/organization/organization.service';
import { ManualRegistrationService } from '@app/core/services/process/manual-registration.service';
import {
  Process,
  ProcessInstance,
  ProcessFilter,
  ProcessResponseMeta,
  ProcessDashboardStats,
  TrashProcessesResponse,
} from '@app/core/models/process/process.model';
import { Organization } from '@app/core/models/organization/organization.model';
import { DataTableColumn } from '@app/shared/components/data-table/data-table.component';
import { DateRangePickerComponent, DateRange } from '@app/shared/components/date-range-picker/date-range-picker.component';
import { BottomSheetModalComponent } from '@app/shared/components/bottom-sheet-modal/bottom-sheet-modal.component';
import { ProcessNumberPipe } from '@app/shared/pipes/process-number.pipe';
import {
  ConfirmationDialogComponent,
  ConfirmationDialogDetailRow,
} from '@app/shared/components/confirmation-dialog/confirmation-dialog.component';
import { TrashProcessesModalComponent } from './components/trash-processes-modal/trash-processes-modal.component';
import { ProcessImportModalsComponent } from './components/process-import-modals/process-import-modals.component';
import { AdminProcessExportModalComponent } from './components/admin-process-export-modal/admin-process-export-modal.component';
import { ProcessExportFilters } from '@app/core/models/process/process-export.model';
import {
  FilterSelectComponent,
  FilterSelectOption,
} from '@app/shared/components/filter-select/filter-select.component';
import {
  SearchableSelectComponent,
  SearchableSelectOption,
} from '@app/shared/components/searchable-select/searchable-select.component';

const PROCESS_ORGANIZATION_ID_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

@Component({
  selector: 'app-processes',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    FormsModule,
    TranslocoPipe,
    DateRangePickerComponent,
    BottomSheetModalComponent,
    ProcessNumberPipe,
    ConfirmationDialogComponent,
    TrashProcessesModalComponent,
    ProcessImportModalsComponent,
    AdminProcessExportModalComponent,
    FilterSelectComponent,
    SearchableSelectComponent,
  ],
  templateUrl: './processes.component.html',
  styleUrls: ['./processes.component.scss'],
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProcessesComponent {
  readonly filtersSectionDomId = 'processes-search-filters';

  private _processService = inject(ProcessService);
  private _organizationService = inject(OrganizationService);
  private _manualRegistrationService = inject(ManualRegistrationService);
  private _router = inject(Router);
  private _activatedRoute = inject(ActivatedRoute);
  private _fb = inject(FormBuilder);
  private _transloco = inject(TranslocoService);
  private _document = inject(DOCUMENT);
  private _injector = inject(Injector);

  /** Toast DaisyUI (`toast-end toast-bottom`): mensaje tras copiar radicado (como cliente, sin librería npm). */
  public copyRadicadoToast = signal<{ message: string; kind: 'success' | 'error' } | null>(null);
  private _copiedRadicadoToastTimer: ReturnType<typeof setTimeout> | undefined;

  // State
  public processes = signal<Process[]>([]);
  public loading = signal<boolean>(false);
  public pagination = signal<ProcessResponseMeta | null>(null);
  public dashboardStats = signal<ProcessDashboardStats | null>(null);
  public dashboardStatsLoading = signal<boolean>(false);
  /** Organización aplicada en la última búsqueda (KPI + tabla). */
  public appliedOrganizationFilterId = signal('');
  public appliedOrganizationFilterLabel = computed(() => {
    const id = this.appliedOrganizationFilterId().trim();
    if (!id) return '';
    const org = this.importOrganizations().find((item) => item.id === id);
    return org?.name?.trim() || id;
  });
  public showFilters = signal<boolean>(false);
  /** IDs de procesos con fila expandida (múltiples instancias) */
  public expandedProcessIds = signal<Set<string>>(new Set());
  /** ID de fila bajo hover (para resaltar) */
  public hoveredRowId = signal<string | null>(null);

  /** Filas padre seleccionadas (página actual). Si tiene `instances`, implica todos sus UUID. */
  public selectedParentIds = signal<Set<string>>(new Set());
  /** Instancias sueltas (cuando el padre no está marcado completo). */
  public selectedInstanceIds = signal<Set<string>>(new Set());

  public selectedProcessIds = computed(() => this._collectSelectedProcessIds());
  public selectedCount = computed(() => this.selectedProcessIds().length);
  public hasSelection = computed(() => this.selectedCount() > 0);
  public isAllPageSelected = computed(() => {
    const list = this.processes();
    if (!list.length) return false;
    const parents = this.selectedParentIds();
    return list.every((p) => parents.has(p.id));
  });
  public isPagePartiallySelected = computed(
    () => this.hasSelection() && !this.isAllPageSelected()
  );

  public exportModalOpen = signal(false);
  public exportFilters = signal<ProcessExportFilters>({});
  public exportFilterSummary = signal<string[]>([]);

  public trashModalOpen = signal(false);
  public trashConfirmOpen = signal(false);
  public trashSubmitting = signal(false);
  public trashOrganizationId = signal('');

  /** Menú del FAB móvil (+): muestra acciones (p. ej. Importar Excel) */
  public mobileFabMenuOpen = signal<boolean>(false);

  /** Bottom sheet: lista completa de organizaciones / demandantes / demandados (tap en +N en tarjetas móvil) */
  public partyListSheetOpen = signal(false);
  public partyListSheetTitleKey = signal<string>('processes.partyList.titleOrganizations');
  public partyListSheetItems = signal<string[]>([]);
  /** Radicado asociado al listado (referencia visual en el bottom sheet). */
  public partyListSheetProcessNumber = signal<string>('');

  public importModals = viewChild(ProcessImportModalsComponent);

  /** Organizations list for trash picker (reused from import org dropdown) */
  public importOrganizations = signal<Organization[]>([]);
  public importOrganizationsLoading = signal<boolean>(false);

  public importOrganizationOptions = computed(() =>
    this.importOrganizations().map((o) => ({ id: o.id, label: o.name }))
  );

  public filterOrganizationOptions = computed((): SearchableSelectOption[] => [
    { id: '', label: this._transloco.translate('processes.filters.organizationAll') },
    ...this.importOrganizations().map((o) => ({ id: o.id, label: o.name })),
  ]);

  public statusFilterOptions = computed((): FilterSelectOption[] => [
    { id: '', label: this._transloco.translate('processes.filters.statusPlaceholder') },
    { id: 'active', label: this._transloco.translate('processes.filters.statusActive') },
    { id: 'inactive', label: this._transloco.translate('processes.filters.statusInactive') },
  ]);

  public multipleInstancesFilterOptions = computed((): FilterSelectOption[] => [
    { id: '', label: this._transloco.translate('processes.filters.all') },
    { id: 'true', label: this._transloco.translate('processes.filters.yes') },
    { id: 'false', label: this._transloco.translate('processes.filters.no') },
  ]);

  public privacyFilterOptions = computed((): FilterSelectOption[] => [
    { id: '', label: this._transloco.translate('processes.filters.privacyPlaceholder') },
    { id: 'private', label: this._transloco.translate('processes.filters.privacyPrivate') },
    { id: 'public', label: this._transloco.translate('processes.filters.privacyPublic') },
  ]);

  public altaManualFilterOptions = computed((): FilterSelectOption[] => [
    { id: '', label: this._transloco.translate('processes.filters.all') },
    { id: '1', label: this._transloco.translate('processes.filters.yes') },
  ]);

  public removedFromRamaFilterOptions = computed((): FilterSelectOption[] => [
    { id: '', label: this._transloco.translate('processes.filters.removedFromRamaAll') },
    { id: 'true', label: this._transloco.translate('processes.filters.removedFromRamaWith') },
    { id: 'false', label: this._transloco.translate('processes.filters.removedFromRamaWithout') },
  ]);

  // Filter form
  public filterForm: FormGroup = this._fb.group({
    process_number: [''],
    court: [''],
    process_class: [''],
    plaintiff: [''],
    defendant: [''],
    other_subjects: [''],
    organization_id: [''],
    organization: [''],
    status: [''],
    /** '' | 'private' | 'public' — query `privacy` */
    privacy: [''],
    alta_manual: [''],
    removed_from_judicial_branch: [''],
    /** '' | 'true' | 'false' */
    has_multiple_instances: [''],
    process_date_range: [null as DateRange | null],
    created_at_range: [null as DateRange | null],
    last_api_update_range: [null as DateRange | null],
  });

  // Table columns
  public columns: DataTableColumn[] = [
    {
      key: 'index',
      label: 'processes.table.index',
      width: '60px',
      align: 'center',
    },
    {
      key: 'process_number',
      label: 'processes.table.processNumber',
      width: '324px',
      align: 'left',
      sortable: true,
    },
    {
      key: 'court',
      label: 'processes.table.court',
      sortable: true,
    },
    {
      key: 'process_class',
      label: 'processes.table.processClass',
      width: '200px',
    },
    {
      key: 'status_label',
      label: 'processes.table.status',
      width: '120px',
      align: 'center',
    },
    {
      key: 'is_private',
      label: 'processes.table.dataOrigin',
      width: '118px',
      align: 'center',
    },
    {
      key: 'plaintiff',
      label: 'processes.table.plaintiff',
      width: '200px',
    },
    {
      key: 'defendant',
      label: 'processes.table.defendant',
      width: '200px',
    },
    {
      key: 'other_subjects',
      label: 'processes.table.otherSubjects',
      width: '200px',
    },
    {
      key: 'organization',
      label: 'processes.table.organization',
      width: '200px',
    },
    {
      key: 'has_multiple_instances',
      label: 'processes.table.multipleInstances',
      width: '150px',
      align: 'center',
      render: (value: boolean) => value ? 'Sí' : 'No',
    },
    {
      key: 'created_at',
      label: 'processes.table.createdAt',
      width: '120px',
      align: 'center',
    },
    {
      key: 'last_activity_date',
      label: 'processes.table.lastActivityDate',
      width: '120px',
      align: 'center',
    },
  ];

  constructor() {
    this._loadFiltersFromQueryParams();
    this._loadImportOrganizationsForTrash();
    this.loadProcesses();
    this._openImportFromQueryParams();
  }

  /**
   * Load KPI dashboard stats for top cards
   */
  loadDashboardStats(): void {
    const organizationId = this.filterForm.value.organization_id?.trim() || undefined;
    this.dashboardStatsLoading.set(true);
    this._processService.getDashboardStats(organizationId).subscribe({
      next: (stats) => {
        this.dashboardStats.set(stats);
        this._manualRegistrationService.setPendingCount(stats.pending_manual_registrations);
        this.dashboardStatsLoading.set(false);
      },
      error: (error) => {
        console.error('Error loading dashboard stats:', error);
        this.dashboardStats.set(null);
        this.dashboardStatsLoading.set(false);
      },
    });
  }

  /**
   * Percentage helper with zero-safe divisor
   */
  getPercentage(value: number, total: number): number {
    if (!total || total <= 0) return 0;
    return Math.round((value / total) * 100);
  }

  /**
   * Outdated ratio over total processes
   */
  getOutdatedRatio(stats: ProcessDashboardStats | null): number {
    if (!stats || !stats.total_processes) return 0;
    return stats.outdated_processes / stats.total_processes;
  }

  /**
   * Tone class for sync health card based on outdated ratio
   */
  getSyncHealthTone(stats: ProcessDashboardStats | null): 'healthy' | 'warning' | 'critical' {
    const ratio = this.getOutdatedRatio(stats);
    if (ratio >= 0.7) return 'critical';
    if (ratio >= 0.35) return 'warning';
    return 'healthy';
  }

  /**
   * Deep link desde Altas manuales: abre el Excel privado o el import de actuaciones.
   */
  private _openImportFromQueryParams(): void {
    const params = this._activatedRoute.snapshot.queryParamMap;
    const openImport = params.get('openImport');
    const openActuaciones = params.get('openActuaciones');
    const organizationId = params.get('organization_id')?.trim() || '';

    if (openImport !== 'private' && openActuaciones !== '1' && openActuaciones !== 'true') {
      return;
    }

    afterNextRender(
      () => {
        if (openImport === 'private') {
          this.openImportModal({
            isPrivate: true,
            organizationId: organizationId || undefined,
          });
          return;
        }
        this.openActuacionesImportModal();
      },
      { injector: this._injector },
    );
  }

  /**
   * Load filters from query params
   */
  private _loadFiltersFromQueryParams(): void {
    const queryParams = this._activatedRoute.snapshot.queryParams;

    // Helper to check if a value is valid (not null, not "null" string, not empty)
    const isValidValue = (value: any): boolean => {
      return value !== null && value !== undefined && value !== '' && value !== 'null';
    };

    // Apply query params to form - only if they have valid values
    if (isValidValue(queryParams['process_number'])) {
      this.filterForm.patchValue({ process_number: queryParams['process_number'] });
    }
    if (isValidValue(queryParams['court'])) {
      this.filterForm.patchValue({ court: queryParams['court'] });
    }
    if (isValidValue(queryParams['process_class'])) {
      this.filterForm.patchValue({ process_class: queryParams['process_class'] });
    }
    if (isValidValue(queryParams['plaintiff'])) {
      this.filterForm.patchValue({ plaintiff: queryParams['plaintiff'] });
    }
    if (isValidValue(queryParams['defendant'])) {
      this.filterForm.patchValue({ defendant: queryParams['defendant'] });
    }
    if (isValidValue(queryParams['other_subjects'])) {
      this.filterForm.patchValue({ other_subjects: queryParams['other_subjects'] });
    }
    if (isValidValue(queryParams['organization'])) {
      this.filterForm.patchValue({ organization: queryParams['organization'] });
    }
    if (isValidValue(queryParams['organization_id'])) {
      this.filterForm.patchValue({ organization_id: queryParams['organization_id'] });
    }
    if (isValidValue(queryParams['status'])) {
      this.filterForm.patchValue({ status: queryParams['status'] });
    }
    if (queryParams['privacy'] === 'private' || queryParams['privacy'] === 'public') {
      this.filterForm.patchValue({ privacy: queryParams['privacy'] });
    }
    if (queryParams['alta_manual'] === '1' || queryParams['alta_manual'] === 'true') {
      this.filterForm.patchValue({ alta_manual: '1' });
    }
    if (isValidValue(queryParams['removed_from_judicial_branch'])) {
      const raw = queryParams['removed_from_judicial_branch'];
      this.filterForm.patchValue({
        removed_from_judicial_branch:
          raw === 'true' || raw === '1' ? 'true' : raw === 'false' || raw === '0' ? 'false' : '',
      });
    }
    if (isValidValue(queryParams['has_multiple_instances'])) {
      const raw = queryParams['has_multiple_instances'];
      this.filterForm.patchValue({
        has_multiple_instances: raw === 'true' ? 'true' : raw === 'false' ? 'false' : '',
      });
    }
    // Load date ranges from query params - only if they have valid values
    if (isValidValue(queryParams['process_date_from']) || isValidValue(queryParams['process_date_to'])) {
      const dateRange: DateRange = {
        from: isValidValue(queryParams['process_date_from']) ? queryParams['process_date_from'] : null,
        to: isValidValue(queryParams['process_date_to']) ? queryParams['process_date_to'] : null,
      };
      this.filterForm.patchValue({ process_date_range: dateRange });
    }
    if (isValidValue(queryParams['created_at_from']) || isValidValue(queryParams['created_at_to'])) {
      const dateRange: DateRange = {
        from: isValidValue(queryParams['created_at_from']) ? queryParams['created_at_from'] : null,
        to: isValidValue(queryParams['created_at_to']) ? queryParams['created_at_to'] : null,
      };
      this.filterForm.patchValue({ created_at_range: dateRange });
    }
    if (isValidValue(queryParams['last_api_update_from']) || isValidValue(queryParams['last_api_update_to'])) {
      const dateRange: DateRange = {
        from: isValidValue(queryParams['last_api_update_from']) ? queryParams['last_api_update_from'] : null,
        to: isValidValue(queryParams['last_api_update_to']) ? queryParams['last_api_update_to'] : null,
      };
      this.filterForm.patchValue({ last_api_update_range: dateRange });
    }
  }

  /**
   * Update query params with current filters
   */
  private _updateQueryParams(filters: ProcessFilter, includePage: boolean = false, page: number = 1): void {
    const queryParams: Record<string, string> = {};

    // Only add params if they have actual values (not null, not empty, not undefined)
    if (filters.process_number && filters.process_number.trim()) {
      queryParams['process_number'] = filters.process_number;
    }
    if (filters.court && filters.court.trim()) {
      queryParams['court'] = filters.court;
    }
    if (filters.process_class && filters.process_class.trim()) {
      queryParams['process_class'] = filters.process_class;
    }
    if (filters.plaintiff && filters.plaintiff.trim()) {
      queryParams['plaintiff'] = filters.plaintiff;
    }
    if (filters.defendant && filters.defendant.trim()) {
      queryParams['defendant'] = filters.defendant;
    }
    if (filters.other_subjects && filters.other_subjects.trim()) {
      queryParams['other_subjects'] = filters.other_subjects;
    }
    if (filters.organization && filters.organization.trim()) {
      queryParams['organization'] = filters.organization;
    }
    if (filters.organization_id && filters.organization_id.trim()) {
      queryParams['organization_id'] = filters.organization_id.trim();
    }
    if (filters.status && filters.status.trim()) {
      queryParams['status'] = filters.status;
    }
    if (filters.privacy === 'private' || filters.privacy === 'public') {
      queryParams['privacy'] = filters.privacy;
    }
    if (filters.alta_manual === true) {
      queryParams['alta_manual'] = '1';
    }
    if (filters.removed_from_judicial_branch === true) {
      queryParams['removed_from_judicial_branch'] = 'true';
    } else if (filters.removed_from_judicial_branch === false) {
      queryParams['removed_from_judicial_branch'] = 'false';
    }
    if (filters.has_multiple_instances !== undefined && filters.has_multiple_instances !== null) {
      queryParams['has_multiple_instances'] = filters.has_multiple_instances.toString();
    }
    if (filters.process_date_from && filters.process_date_from.trim()) {
      queryParams['process_date_from'] = filters.process_date_from;
    }
    if (filters.process_date_to && filters.process_date_to.trim()) {
      queryParams['process_date_to'] = filters.process_date_to;
    }
    if (filters.created_at_from && filters.created_at_from.trim()) {
      queryParams['created_at_from'] = filters.created_at_from;
    }
    if (filters.created_at_to && filters.created_at_to.trim()) {
      queryParams['created_at_to'] = filters.created_at_to;
    }
    if (filters.last_api_update_from && filters.last_api_update_from.trim()) {
      queryParams['last_api_update_from'] = filters.last_api_update_from;
    }
    if (filters.last_api_update_to && filters.last_api_update_to.trim()) {
      queryParams['last_api_update_to'] = filters.last_api_update_to;
    }

    if (includePage && page > 1) {
      queryParams['page'] = page.toString();
    }

    // Build final params - only include params with actual values
    const finalParams: Record<string, string> = { ...queryParams };
    
    // Add page if needed
    if (includePage && page > 1) {
      finalParams['page'] = page.toString();
    }

    // Navigate - Angular Router will replace all query params with only those in finalParams
    this._router.navigate([], {
      relativeTo: this._activatedRoute,
      queryParams: finalParams,
      replaceUrl: true,
    });
  }

  /**
   * Load processes with current filters
   */
  loadProcesses(page: number = 1, perPage: number = 10, scrollMainToTopOnMobile = false): void {
    this.loading.set(true);

    const formValue = this.filterForm.value;
    const processDateRange: DateRange | null = formValue.process_date_range;
    const createdAtRange: DateRange | null = formValue.created_at_range;
    const lastApiUpdateRange: DateRange | null = formValue.last_api_update_range;

    const organizationId = formValue.organization_id?.trim() || '';
    if (organizationId && !PROCESS_ORGANIZATION_ID_UUID.test(organizationId)) {
      this.loading.set(false);
      this._showPageToast(this._transloco.translate('processes.filters.invalidOrganization'), 'error');
      return;
    }

    const filters: ProcessFilter = {
      process_number: formValue.process_number?.trim() || undefined,
      court: formValue.court?.trim() || undefined,
      process_class: formValue.process_class?.trim() || undefined,
      plaintiff: formValue.plaintiff?.trim() || undefined,
      defendant: formValue.defendant?.trim() || undefined,
      other_subjects: formValue.other_subjects?.trim() || undefined,
      organization_id: organizationId || undefined,
      organization: formValue.organization?.trim() || undefined,
      status: formValue.status?.trim() || undefined,
      privacy:
        formValue.privacy === 'private' || formValue.privacy === 'public'
          ? (formValue.privacy as 'private' | 'public')
          : undefined,
      alta_manual: formValue.alta_manual === '1' || formValue.alta_manual === true ? true : undefined,
      removed_from_judicial_branch:
        formValue.removed_from_judicial_branch === 'true'
          ? true
          : formValue.removed_from_judicial_branch === 'false'
            ? false
            : undefined,
      has_multiple_instances:
        formValue.has_multiple_instances === 'true'
          ? true
          : formValue.has_multiple_instances === 'false'
            ? false
            : undefined,
      process_date_from: processDateRange?.from && processDateRange.from.trim() ? processDateRange.from : undefined,
      process_date_to: processDateRange?.to && processDateRange.to.trim() ? processDateRange.to : undefined,
      created_at_from: createdAtRange?.from && createdAtRange.from.trim() ? createdAtRange.from : undefined,
      created_at_to: createdAtRange?.to && createdAtRange.to.trim() ? createdAtRange.to : undefined,
      last_api_update_from: lastApiUpdateRange?.from && lastApiUpdateRange.from.trim() ? lastApiUpdateRange.from : undefined,
      last_api_update_to: lastApiUpdateRange?.to && lastApiUpdateRange.to.trim() ? lastApiUpdateRange.to : undefined,
      page,
      per_page: perPage,
    };

    // Remove empty values
    Object.keys(filters).forEach((key) => {
      const value = filters[key as keyof ProcessFilter];
      if (value === '' || value === null || value === undefined) {
        delete filters[key as keyof ProcessFilter];
      }
    });

    this._updateQueryParams(filters, false);

    this.clearSelection();

    this.loadDashboardStats();

    this._processService.getProcesses(filters).subscribe({
      next: (response) => {
        this.appliedOrganizationFilterId.set(organizationId || '');
        this.processes.set(response.data);
        this.pagination.set({
          current_page: response.current_page,
          per_page: response.per_page,
          total: response.total,
          last_page: response.last_page,
          from: response.from,
          to: response.to,
        });
        this.loading.set(false);
        if (scrollMainToTopOnMobile) {
          afterNextRender(
            () => this._scrollMainToTopMobileSmooth(),
            { injector: this._injector },
          );
        }
      },
      error: (error: HttpErrorResponse) => {
        console.error('Error loading processes:', error);
        this.loading.set(false);
        if (error.status === 422) {
          this._showPageToast(this._transloco.translate('processes.filters.invalidOrganization'), 'error');
        }
      },
    });
  }

  /**
   * Layout autenticado: el scroll va en `<main class="overflow-y-auto">`, no en `window`.
   * Solo en viewport móvil (max-width: 1023px), alineado con tarjetas y FAB.
   */
  private _scrollMainToTopMobileSmooth(): void {
    const win = this._document.defaultView;
    if (!win || !win.matchMedia('(max-width: 1023px)').matches) {
      return;
    }
    const main =
      (this._document.querySelector('main.authenticated-main') as HTMLElement | null) ??
      (this._document.querySelector('main.flex-1.overflow-y-auto') as HTMLElement | null) ??
      (this._document.querySelector('main') as HTMLElement | null);
    if (main) {
      main.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  onOrganizationIdFilter(value: string): void {
    this.filterForm.patchValue({ organization_id: value?.trim() ?? '' });
  }

  clearOrganizationFilter(): void {
    if (!this.appliedOrganizationFilterId() && !this.filterForm.value.organization_id?.trim()) {
      return;
    }
    this.filterForm.patchValue({ organization_id: '' });
    this.onSearch();
  }

  /**
   * Handle search
   */
  onSearch(): void {
    this.loadProcesses(1, this.pagination()?.per_page || 10);
  }

  toggleFilters(): void {
    const wasOpen = this.showFilters();
    this.showFilters.update((value) => !value);

    // Al abrir el panel (@if muestra el bloque después del ciclo siguiente)
    if (wasOpen) {
      return;
    }

    afterNextRender(
      () => {
        this._document
          .getElementById(this.filtersSectionDomId)
          ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      },
      { injector: this._injector },
    );
  }

  /**
   * Handle filter reset
   */
  onResetFilters(): void {
    this.filterForm.reset({
      process_number: '',
      court: '',
      process_class: '',
      plaintiff: '',
      defendant: '',
      other_subjects: '',
      organization_id: '',
      organization: '',
      status: '',
      privacy: '',
      alta_manual: '',
      removed_from_judicial_branch: '',
      has_multiple_instances: '',
      process_date_range: null,
      created_at_range: null,
      last_api_update_range: null,
    });

    // Navigate with empty query params
    this._router.navigate([], {
      relativeTo: this._activatedRoute,
      queryParams: {},
      replaceUrl: true,
    });
    this.loadProcesses(1, this.pagination()?.per_page || 10);
  }

  /** Opciones de tamaño de página para la paginación */
  pageSizeOptions = [10, 20, 25, 50, 100];

  get perPageSelectOptions(): FilterSelectOption[] {
    const suffix = this._transloco.translate('table.perPage');
    return this.pageSizeOptions.map((size) => ({
      id: String(size),
      label: `${size} ${suffix}`,
    }));
  }

  /**
   * Handle page change
   */
  onPageChange(event: { page: number; perPage: number }): void {
    this.loadProcesses(event.page, event.perPage);
  }

  onPageChangeFromTable(page: number, perPage: number): void {
    this.loadProcesses(page, perPage, true);
  }

  /**
   * Expandir/colapsar fila de proceso (solo cuando tiene múltiples instancias)
   */
  toggleExpand(process: Process): void {
    if (!process.has_multiple_instances || !process.instances?.length) return;
    const next = new Set(this.expandedProcessIds());
    if (next.has(process.id)) {
      next.delete(process.id);
    } else {
      next.add(process.id);
    }
    this.expandedProcessIds.set(next);
  }

  /**
   * Indica si la fila del proceso está expandida
   */
  isExpanded(process: Process): boolean {
    return this.expandedProcessIds().has(process.id);
  }

  /**
   * Cantidad de instancias asociadas al radicado (vista móvil / pie de tarjeta).
   */
  getInstanceCount(process: Process): number {
    if (process.instances && process.instances.length > 0) return process.instances.length;
    return 1;
  }

  /**
   * Helper para mostrar demandante/demandado/organización: texto principal, (+N) y tooltip con lista completa
   */
  getPartyDisplay(
    list: string[] | null | undefined
  ): { mainText: string; extraCount: number; tooltipText: string; fullList: string[] } {
    const raw = list?.filter(Boolean) ?? [];
    const arr = raw.map((s) => String(s).replace(/\r\n|\r|\t/g, ' ').trim()).filter(Boolean);
    if (arr.length === 0) return { mainText: '', extraCount: 0, tooltipText: '', fullList: [] };
    const mainText = arr[0];
    const extraCount = arr.length - 1;
    const tooltipText = arr.map((name, i) => `${i + 1}. ${name}`).join('\n');
    return { mainText, extraCount, tooltipText, fullList: arr };
  }

  /** Lista de otros sujetos procesales (prioriza array `others` del API) */
  getOthersList(row: { others?: string[]; other_subject?: string | null }): string[] {
    if (row.others?.length) {
      return row.others;
    }
    const single = row.other_subject?.trim();
    return single ? [single.replace(/\s*\(\+\d+\)\s*$/i, '').trim()].filter(Boolean) : [];
  }

  /**
   * Formatear fecha para tabla (si viene en formato ISO; si no, mostrar tal cual)
   */
  formatProcessDate(dateString: string | null | undefined): string {
    if (!dateString) return '–';
    const s = String(dateString).trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
      const d = new Date(s);
      return isNaN(d.getTime()) ? s : d.toLocaleDateString('es-ES', { year: 'numeric', month: '2-digit', day: '2-digit' });
    }
    return s;
  }

  /** Portapapeles: solo dígitos (sin guiones). Cierra mensaje anterior si se vuelve a copiar rápido. */
  copyProcessRadicado(raw: string | null | undefined, event?: Event): void {
    if (event) {
      event.preventDefault();
      event.stopPropagation();
    }
    const clean = (raw ?? '').replace(/\D/g, '');
    if (!clean) return;

    if (this._copiedRadicadoToastTimer) {
      clearTimeout(this._copiedRadicadoToastTimer);
      this._copiedRadicadoToastTimer = undefined;
    }

    const dismiss = (): void => {
      this.copyRadicadoToast.set(null);
      this._copiedRadicadoToastTimer = undefined;
    };

    navigator.clipboard.writeText(clean).then(() => {
      this.copyRadicadoToast.set({
        message: this._transloco.translate('processes.copy.toastSuccess'),
        kind: 'success',
      });
      this._copiedRadicadoToastTimer = setTimeout(() => dismiss(), 2200);
    }).catch(() => {
      this.copyRadicadoToast.set({
        message: this._transloco.translate('processes.copy.toastError'),
        kind: 'error',
      });
      this._copiedRadicadoToastTimer = setTimeout(() => dismiss(), 2200);
    });
  }

  /** Números de página a mostrar en la paginación */
  getPageNumbers(): number[] {
    const pagination = this.pagination();
    if (!pagination) return [];
    const current = pagination.current_page;
    const last = pagination.last_page;
    const pages: number[] = [];
    let start = Math.max(1, current - 2);
    let end = Math.min(last, current + 2);
    if (end - start < 4) {
      if (start === 1) end = Math.min(last, start + 4);
      else start = Math.max(1, end - 4);
    }
    for (let i = start; i <= end; i++) pages.push(i);
    return pages;
  }

  getShowingRange(): { from: number; to: number } {
    const pagination = this.pagination();
    if (!pagination) return { from: 0, to: 0 };
    const from = pagination.from ?? (pagination.current_page - 1) * pagination.per_page + 1;
    const to = pagination.to ?? Math.min(pagination.current_page * pagination.per_page, pagination.total);
    return { from, to };
  }

  /**
   * Handle row click (simple click on row - expand already handled by toggleExpand)
   */
  onRowClick(process: Process | ProcessInstance): void {
    if ('instances' in process && process.instances?.length) {
      this.toggleExpand(process as Process);
    }
  }

  /**
   * Doble click en fila: navegar al detalle del proceso/instancia.
   * (mismo UX que en `judicial-filings-frontend`)
   */
  onRowDblClick(row: Process | ProcessInstance, event?: MouseEvent): void {
    if (event) {
      event.preventDefault();
      event.stopPropagation();
    }
    this._router.navigate(['/admin', 'processes', row.id]);
  }

  /**
   * UUID de instancia a enviar al API según la selección actual.
   * Padre con `instances` → todos los `instances[].id`. Padre sin instancias → `id` de la fila.
   */
  private _collectSelectedProcessIds(): string[] {
    const ids = new Set<string>();
    const parents = this.selectedParentIds();
    const instances = this.selectedInstanceIds();

    for (const process of this.processes()) {
      if (parents.has(process.id)) {
        if (process.instances?.length) {
          for (const instance of process.instances) {
            ids.add(instance.id);
          }
        } else {
          ids.add(process.id);
        }
        continue;
      }
      if (process.instances?.length) {
        for (const instance of process.instances) {
          if (instances.has(instance.id)) {
            ids.add(instance.id);
          }
        }
      }
    }

    return [...ids];
  }

  clearSelection(): void {
    this.selectedParentIds.set(new Set());
    this.selectedInstanceIds.set(new Set());
  }

  isParentSelected(process: Process): boolean {
    return this.selectedParentIds().has(process.id);
  }

  isParentIndeterminate(process: Process): boolean {
    if (this.selectedParentIds().has(process.id)) return false;
    const list = process.instances;
    if (!list?.length) return false;
    const selected = this.selectedInstanceIds();
    const count = list.filter((item) => selected.has(item.id)).length;
    return count > 0 && count < list.length;
  }

  isInstanceSelected(process: Process, instanceId: string): boolean {
    if (this.selectedParentIds().has(process.id)) return true;
    return this.selectedInstanceIds().has(instanceId);
  }

  isRowSelected(process: Process): boolean {
    if (this.selectedParentIds().has(process.id)) return true;
    if (!process.instances?.length) return false;
    const selected = this.selectedInstanceIds();
    return process.instances.some((item) => selected.has(item.id));
  }

  toggleParentSelection(process: Process, event?: Event): void {
    event?.preventDefault();
    event?.stopPropagation();
    const nextParents = new Set(this.selectedParentIds());
    const nextInstances = new Set(this.selectedInstanceIds());
    if (nextParents.has(process.id)) {
      nextParents.delete(process.id);
      process.instances?.forEach((item) => nextInstances.delete(item.id));
    } else {
      nextParents.add(process.id);
      process.instances?.forEach((item) => nextInstances.delete(item.id));
    }
    this.selectedParentIds.set(nextParents);
    this.selectedInstanceIds.set(nextInstances);
  }

  toggleInstanceSelection(process: Process, instance: ProcessInstance, event?: Event): void {
    event?.preventDefault();
    event?.stopPropagation();
    const nextParents = new Set(this.selectedParentIds());
    const nextInstances = new Set(this.selectedInstanceIds());
    const instanceIds = process.instances?.map((item) => item.id) ?? [];

    if (nextParents.has(process.id)) {
      nextParents.delete(process.id);
      for (const id of instanceIds) {
        if (id !== instance.id) {
          nextInstances.add(id);
        }
      }
    } else if (nextInstances.has(instance.id)) {
      nextInstances.delete(instance.id);
    } else {
      nextInstances.add(instance.id);
      const allSelected =
        instanceIds.length > 0 && instanceIds.every((id) => nextInstances.has(id));
      if (allSelected) {
        nextParents.add(process.id);
        instanceIds.forEach((id) => nextInstances.delete(id));
      }
    }

    this.selectedParentIds.set(nextParents);
    this.selectedInstanceIds.set(nextInstances);
  }

  toggleSelectAllPage(event?: Event): void {
    event?.preventDefault();
    event?.stopPropagation();
    if (this.isAllPageSelected()) {
      this.clearSelection();
      return;
    }
    const nextParents = new Set<string>();
    for (const process of this.processes()) {
      nextParents.add(process.id);
    }
    this.selectedParentIds.set(nextParents);
    this.selectedInstanceIds.set(new Set());
  }

  openTrashModal(): void {
    if (this.selectedCount() < 1) return;
    this.trashSubmitting.set(false);

    const proceed = (): void => {
      const guessed = this._guessOrganizationIdFromFilter();
      this.trashOrganizationId.set(guessed);
      if (guessed) {
        this._openTrashConfirm();
        return;
      }
      this.trashModalOpen.set(true);
    };

    if (this.importOrganizations().length) {
      proceed();
      return;
    }
    this._loadImportOrganizationsForTrash(proceed);
  }

  closeTrashModal(): void {
    if (this.trashSubmitting()) return;
    this.trashModalOpen.set(false);
  }

  onTrashOrganizationPicked(payload: { organizationId: string }): void {
    const organizationId = payload.organizationId?.trim();
    if (!organizationId) return;
    this.trashOrganizationId.set(organizationId);
    this.trashModalOpen.set(false);
    this._openTrashConfirm();
  }

  private _openTrashConfirm(): void {
    if (this.selectedCount() < 1 || !this.trashOrganizationId().trim()) return;
    this.trashConfirmOpen.set(true);
  }

  getTrashConfirmTitle(): string {
    return this._transloco.translate('processes.trash.modalTitle');
  }

  getTrashConfirmLead(): string {
    if (!this.trashConfirmOpen()) return '';
    return this._transloco.translate('processes.trash.modalMessageNamed', {
      count: this.selectedCount(),
      organization: this._trashOrganizationDisplayName(),
    });
  }

  getTrashConfirmFootnote(): string {
    if (!this.trashConfirmOpen()) return '';
    return this._transloco.translate('processes.trash.footnote');
  }

  getTrashConfirmDetailRows(): ConfirmationDialogDetailRow[] {
    if (!this.trashConfirmOpen()) return [];
    return [
      {
        label: this._transloco.translate('processes.trash.confirmCountLabel'),
        value: String(this.selectedCount()),
      },
      {
        label: this._transloco.translate('processes.trash.confirmOrganizationLabel'),
        value: this._trashOrganizationDisplayName(),
      },
    ];
  }

  onCancelTrashConfirm(): void {
    this.trashConfirmOpen.set(false);
  }

  onConfirmTrash(): void {
    const processIds = this.selectedProcessIds();
    const organizationId = this.trashOrganizationId().trim();
    if (!processIds.length || !organizationId) return;

    this.trashConfirmOpen.set(false);
    this.trashSubmitting.set(true);
    this._processService
      .trashProcesses({
        organization_id: organizationId,
        process_ids: processIds,
      })
      .subscribe({
        next: (response) => {
          this.trashSubmitting.set(false);
          this.clearSelection();
          this._showTrashResultToast(response);
          const page = this.pagination()?.current_page || 1;
          const perPage = this.pagination()?.per_page || 10;
          this.loadProcesses(page, perPage);
        },
        error: (err: HttpErrorResponse) => {
          this.trashSubmitting.set(false);
          this._showPageToast(this._trashErrorMessage(err), 'error');
        },
      });
  }

  private _loadImportOrganizationsForTrash(afterLoad?: () => void): void {
    this.importOrganizationsLoading.set(true);
    this._organizationService.getOrganizations({ per_page: 500 }).subscribe({
      next: (response) => {
        this.importOrganizations.set(response.data);
        this.importOrganizationsLoading.set(false);
        afterLoad?.();
      },
      error: () => {
        this.importOrganizationsLoading.set(false);
      },
    });
  }

  private _trashOrganizationDisplayName(): string {
    const organizationId = this.trashOrganizationId().trim();
    const org = this.importOrganizations().find((item) => item.id === organizationId);
    const name = org?.name?.trim();
    return name || organizationId;
  }

  private _guessOrganizationIdFromFilter(): string {
    const fromId = String(this.filterForm.value.organization_id ?? '').trim();
    if (fromId) return fromId;
    const query = String(this.filterForm.value.organization ?? '')
      .trim()
      .toLowerCase();
    if (!query) return '';
    const orgs = this.importOrganizations();
    const exact = orgs.filter((org) => org.name.trim().toLowerCase() === query);
    if (exact.length === 1) return exact[0].id;
    const partial = orgs.filter((org) => org.name.trim().toLowerCase().includes(query));
    if (partial.length === 1) return partial[0].id;
    return '';
  }

  private _showTrashResultToast(response: TrashProcessesResponse): void {
    const skipped = response.skipped ?? [];
    const already = skipped.filter((item) => item.reason === 'already_trashed').length;
    const notLinked = skipped.filter((item) => item.reason === 'not_linked').length;
    const parts: string[] = [
      this._transloco.translate('processes.trash.success', {
        message: response.message,
        count: response.trashed_count,
      }),
    ];
    if (already > 0) {
      parts.push(this._transloco.translate('processes.trash.skippedAlready', { count: already }));
    }
    if (notLinked > 0) {
      parts.push(this._transloco.translate('processes.trash.skippedNotLinked', { count: notLinked }));
    }
    this._showPageToast(parts.join(' '), 'success', skipped.length ? 5000 : 2800);
  }

  private _trashErrorMessage(err: HttpErrorResponse): string {
    const body = err.error as { message?: string } | undefined;
    if (typeof body?.message === 'string' && body.message.trim()) {
      return body.message;
    }
    if (err.status === 404) {
      return this._transloco.translate('processes.trash.notLinked');
    }
    if (err.status === 422) {
      return this._transloco.translate('processes.trash.nothingTrashed');
    }
    return this._transloco.translate('processes.trash.errorGeneric');
  }

  private _buildAdminExportFilters(): ProcessExportFilters {
    const formValue = this.filterForm.getRawValue();
    const payload: ProcessExportFilters = {};

    const assignText = (
      key:
        | 'process_number'
        | 'court'
        | 'process_class'
        | 'plaintiff'
        | 'defendant'
        | 'other_subjects'
        | 'organization'
    ) => {
      const value = String(formValue[key] ?? '').trim();
      if (value) payload[key] = value;
    };

    assignText('process_number');
    assignText('court');
    assignText('process_class');
    assignText('plaintiff');
    assignText('defendant');
    assignText('other_subjects');
    assignText('organization');

    const organizationId = String(formValue.organization_id ?? '').trim();
    if (organizationId && PROCESS_ORGANIZATION_ID_UUID.test(organizationId)) {
      payload.organization_id = organizationId;
    }

    const status = String(formValue.status ?? '').trim();
    if (status) payload.status = status;

    if (formValue.privacy === 'private' || formValue.privacy === 'public') {
      payload.privacy = formValue.privacy;
    }

    if (formValue.alta_manual === '1' || formValue.alta_manual === true) {
      payload.alta_manual = true;
    }

    if (formValue.removed_from_judicial_branch === 'true') {
      payload.removed_from_judicial_branch = true;
    } else if (formValue.removed_from_judicial_branch === 'false') {
      payload.removed_from_judicial_branch = false;
    }

    if (formValue.has_multiple_instances === 'true') {
      payload.has_multiple_instances = true;
    } else if (formValue.has_multiple_instances === 'false') {
      payload.has_multiple_instances = false;
    }

    this._assignDateRange(payload, formValue.process_date_range, 'process_date_from', 'process_date_to');
    this._assignDateRange(payload, formValue.created_at_range, 'created_at_from', 'created_at_to');
    this._assignDateRange(payload, formValue.last_api_update_range, 'last_api_update_from', 'last_api_update_to');

    return payload;
  }

  private _assignDateRange(
    payload: ProcessExportFilters,
    range: DateRange | null | undefined,
    fromKey: 'process_date_from' | 'created_at_from' | 'last_api_update_from',
    toKey: 'process_date_to' | 'created_at_to' | 'last_api_update_to'
  ): void {
    const from = range?.from?.trim();
    const to = range?.to?.trim();
    if (from) payload[fromKey] = from;
    if (to) payload[toKey] = to;
  }

  private _summarizeExportFilters(filters: ProcessExportFilters): string[] {
    const chips: string[] = [];
    const add = (labelKey: string, value: string) => {
      chips.push(`${this._transloco.translate(labelKey)}: ${value}`);
    };

    if (filters.process_number) add('processes.filters.processNumber', filters.process_number);
    if (filters.court) add('processes.filters.court', filters.court);
    if (filters.process_class) add('processes.filters.processClass', filters.process_class);
    if (filters.plaintiff) add('processes.filters.plaintiff', filters.plaintiff);
    if (filters.defendant) add('processes.filters.defendant', filters.defendant);
    if (filters.other_subjects) add('processes.filters.otherSubjects', filters.other_subjects);
    if (filters.organization_id) {
      const org = this.importOrganizations().find((item) => item.id === filters.organization_id);
      add('processes.filters.organization', org?.name?.trim() || filters.organization_id);
    }
    if (filters.organization) add('processes.filters.organizationName', filters.organization);
    if (filters.status) {
      const statusLabel =
        filters.status === 'active'
          ? this._transloco.translate('processes.filters.statusActive')
          : filters.status === 'inactive'
            ? this._transloco.translate('processes.filters.statusInactive')
            : filters.status;
      add('processes.filters.status', statusLabel);
    }
    if (filters.has_multiple_instances === true || filters.has_multiple_instances === false) {
      add(
        'processes.filters.hasMultipleInstances',
        this._transloco.translate(filters.has_multiple_instances ? 'processes.filters.yes' : 'processes.filters.no')
      );
    }
    if (filters.privacy === 'private' || filters.privacy === 'public') {
      add(
        'processes.filters.privacy',
        this._transloco.translate(
          filters.privacy === 'private' ? 'processes.filters.privacyPrivate' : 'processes.filters.privacyPublic'
        )
      );
    }
    if (filters.alta_manual === true) {
      add('processes.filters.altaManual', this._transloco.translate('processes.filters.yes'));
    }
    if (filters.removed_from_judicial_branch === true) {
      add('processes.filters.removedFromRama', this._transloco.translate('processes.filters.removedFromRamaWith'));
    } else if (filters.removed_from_judicial_branch === false) {
      add('processes.filters.removedFromRama', this._transloco.translate('processes.filters.removedFromRamaWithout'));
    }

    const processDate = this._formatExportRange(filters.process_date_from, filters.process_date_to);
    if (processDate) add('processes.filters.processDateRange', processDate);
    const createdAt = this._formatExportRange(filters.created_at_from, filters.created_at_to);
    if (createdAt) add('processes.filters.createdAtRange', createdAt);
    const lastSync = this._formatExportRange(filters.last_api_update_from, filters.last_api_update_to);
    if (lastSync) add('processes.filters.lastApiUpdateRange', lastSync);

    return chips;
  }

  private _formatExportRange(from?: string | null, to?: string | null): string | null {
    const start = from?.trim();
    const end = to?.trim();
    if (!start && !end) return null;
    return `${start || '…'} → ${end || '…'}`;
  }

  private _showPageToast(
    message: string,
    kind: 'success' | 'error',
    durationMs = 2800
  ): void {
    if (this._copiedRadicadoToastTimer) {
      clearTimeout(this._copiedRadicadoToastTimer);
      this._copiedRadicadoToastTimer = undefined;
    }
    this.copyRadicadoToast.set({ message, kind });
    this._copiedRadicadoToastTimer = setTimeout(() => {
      this.copyRadicadoToast.set(null);
      this._copiedRadicadoToastTimer = undefined;
    }, durationMs);
  }

  toggleMobileFabMenu(): void {
    this.mobileFabMenuOpen.update((open) => !open);
  }

  closeMobileFabMenu(): void {
    this.mobileFabMenuOpen.set(false);
  }

  /**
   * Abre el bottom sheet con todas las filas (misma fuente que tooltips de escritorio).
   */
  openPartyListSheet(
    kind: 'organization' | 'plaintiff' | 'defendant' | 'other',
    items: string[],
    processNumber: string,
    event?: Event,
  ): void {
    if (event) {
      event.preventDefault();
      event.stopPropagation();
    }
    const filtered = (items ?? []).map((s) => String(s).trim()).filter(Boolean);
    if (filtered.length === 0) {
      return;
    }
    const keys: Record<'organization' | 'plaintiff' | 'defendant' | 'other', string> = {
      organization: 'processes.partyList.titleOrganizations',
      plaintiff: 'processes.partyList.titlePlaintiffs',
      defendant: 'processes.partyList.titleDefendants',
      other: 'processes.partyList.titleOthers',
    };
    this.partyListSheetTitleKey.set(keys[kind]);
    this.partyListSheetItems.set(filtered);
    this.partyListSheetProcessNumber.set((processNumber ?? '').trim());
    this.partyListSheetOpen.set(true);
  }

  closePartyListSheet(): void {
    this.partyListSheetOpen.set(false);
    this.partyListSheetProcessNumber.set('');
  }

  /**
   * Desde el FAB móvil: cierra el menú del + y abre el bottom sheet de importación.
   */
  openImportFromMobileFab(): void {
    this.closeMobileFabMenu();
    this.openImportModal();
  }

  openExportFromMobileFab(): void {
    this.closeMobileFabMenu();
    this.openExportModal();
  }

  openExportModal(): void {
    const filters = this._buildAdminExportFilters();
    this.exportFilters.set(filters);
    this.exportFilterSummary.set(this._summarizeExportFilters(filters));
    this.exportModalOpen.set(true);
  }

  closeExportModal(): void {
    this.exportModalOpen.set(false);
  }

  onExportQueued(): void {
    this.closeExportModal();
    this._showPageToast(this._transloco.translate('historialExportaciones.toast.queued'), 'success', 4500);
  }

  openImportModal(options?: { isPrivate?: boolean; organizationId?: string; processNumber?: string }): void {
    this.importModals()?.openExcel(options);
  }

  openActuacionesImportFromMobileFab(): void {
    this.closeMobileFabMenu();
    this.openActuacionesImportModal();
  }

  openActuacionesImportModal(): void {
    this.importModals()?.openActuaciones();
  }

  onActuacionesImported(): void {
    this.loadProcesses(1, this.pagination()?.per_page || 10);
  }

}
