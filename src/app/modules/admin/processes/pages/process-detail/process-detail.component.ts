import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  signal,
  ViewEncapsulation,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { FormBuilder, FormGroup, ReactiveFormsModule, FormsModule } from '@angular/forms';
import { TranslocoPipe, TranslocoService } from '@jsverse/transloco';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';

import { AuthenticatedLayoutComponent } from '@app/layout/layouts/authenticated/authenticated.component';
import { ProcessNumberPipe } from '@app/shared/pipes/process-number.pipe';
import { BadgeLabelPipe } from '@app/shared/pipes/badge-label.pipe';
import { DateRangePickerComponent, DateRange } from '@app/shared/components/date-range-picker/date-range-picker.component';
import { DataTableComponent, DataTableColumn } from '@app/shared/components/data-table/data-table.component';
import { ProcessAlertTooltipComponent } from '@app/shared/components/process-alert-tooltip/process-alert-tooltip.component';
import { ConfirmationDialogComponent, ConfirmationDialogDetailRow } from '@app/shared/components/confirmation-dialog/confirmation-dialog.component';

import { ProcessService } from '@app/core/services/process/process.service';
import {
  Action,
  ActionFilter,
  ActionNotifiedConsolidado,
  ActionResponseMeta,
  AlertKeyword,
  AlertKeywordStat,
  ProcessDetail,
  ProcessDetailInstance,
  ProcessInterestedOrganization,
  Subject,
  SaveProcessSubjectsResponse,
  TrashProcessesResponse,
  ProcessOrganizationsMutationResponse,
  UpdateProcessActionResponse,
  UpdateProcessGeneralInfoResponse,
  MarkActionRemovedFromJudicialBranchResponse,
} from '@app/core/models/process/process.model';
import { buildTextWithHighlights } from '@app/core/utils/alert-highlight.utils';

import { RoleSelectionModalComponent } from '../../components/role-selection-modal/role-selection-modal.component';
import { SubjectFormModalComponent } from '../../components/subject-form-modal/subject-form-modal.component';
import { ProcessGeneralInfoModalComponent } from '../../components/process-general-info-modal/process-general-info-modal.component';
import { ActionDatesModalComponent } from '../../components/action-dates-modal/action-dates-modal.component';
import {
  ActionDocumentsModalComponent,
  ActionDocumentsChangedEvent,
} from '../../components/action-documents-modal/action-documents-modal.component';
import { AddProcessOrganizationsModalComponent } from '../../components/add-process-organizations-modal/add-process-organizations-modal.component';
import { TrashProcessesModalComponent } from '../../components/trash-processes-modal/trash-processes-modal.component';
import { MarkActionRemovedModalComponent } from '../../components/mark-action-removed-modal/mark-action-removed-modal.component';
import {
  FilterSelectComponent,
  FilterSelectOption,
} from '@app/shared/components/filter-select/filter-select.component';
import { buildPerPageSelectOptions } from '@app/shared/utils/filter-select-options.util';
import { PageHeaderContextService } from '@app/core/services/layout/page-header-context.service';
import { CourtDirectoryDrawerComponent } from '../../components/court-directory-drawer/court-directory-drawer.component';
import {
  CourtDirectoryEntry,
  normalizeProcessCourtDirectory,
} from '@app/core/models/court-directory/court-directory.model';
import { parseFilingNumber } from '@app/core/utils/filing-number.util';

const DETAIL_HEADER_SCROLL_THRESHOLD = 80;

@Component({
  selector: 'app-process-detail',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    TranslocoPipe,
    DateRangePickerComponent,
    DataTableComponent,
    ProcessNumberPipe,
    BadgeLabelPipe,
    ProcessAlertTooltipComponent,
    RoleSelectionModalComponent,
    SubjectFormModalComponent,
    ProcessGeneralInfoModalComponent,
    ActionDatesModalComponent,
    ActionDocumentsModalComponent,
    AddProcessOrganizationsModalComponent,
    ConfirmationDialogComponent,
    TrashProcessesModalComponent,
    MarkActionRemovedModalComponent,
    RouterLink,
    FilterSelectComponent,
    FormsModule,
    CourtDirectoryDrawerComponent,
  ],
  templateUrl: './process-detail.component.html',
  styleUrls: ['./process-detail.component.scss'],
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProcessDetailComponent {
  private _processService = inject(ProcessService);
  private _route = inject(ActivatedRoute);
  private _router = inject(Router);
  private _fb = inject(FormBuilder);
  private _destroyRef = inject(DestroyRef);
  private _transloco = inject(TranslocoService);
  private _layout = inject(AuthenticatedLayoutComponent, { optional: true });
  private _headerContext = inject(PageHeaderContextService);

  // State
  public process = signal<ProcessDetail | null>(null);
  public processInstances = signal<ProcessDetailInstance[]>([]);
  public loadingInstances = signal<boolean>(false);
  public subjects = signal<Subject[]>([]);
  public organizations = signal<ProcessInterestedOrganization[]>([]);
  private _organizationsApiCount = signal(0);
  public organizationsCount = computed(() =>
    Math.max(this._organizationsApiCount(), this.organizations().length)
  );
  public hasOrganizations = computed(() => this.organizationsCount() > 0);
  public linkedOrganizationIds = computed(() => this.organizations().map((org) => org.id));

  /** Acordeón activo en el detalle */
  public accordionSection = signal<'organizations' | 'general' | 'subjects' | 'actions'>('general');
  public plaintiffSubjects = computed(() =>
    this.subjects().filter((s) => this.isPlaintiffSubject(s))
  );
  public defendantSubjects = computed(() =>
    this.subjects().filter((s) => this.isDefendantSubject(s))
  );
  /** Sujetos cuyo tipo no es demandante ni demandado (p. ej. Opositor, Recurrente casación) */
  public otherSubjects = computed(() =>
    this.subjects().filter((s) => !this.isPlaintiffSubject(s) && !this.isDefendantSubject(s))
  );
  /** Layout de dos columnas solo cuando hay al menos un demandante o demandado */
  public hasClassicSubjectLayout = computed(
    () => this.plaintiffSubjects().length > 0 || this.defendantSubjects().length > 0
  );
  public actions = signal<Action[]>([]);
  public loading = signal<boolean>(false);
  public loadingActions = signal<boolean>(false);
  public error = signal<string | null>(null);
  public actionsPagination = signal<ActionResponseMeta | null>(null);

  /** Palabras clave de alerta para filtrar actuaciones (desde processes/:id/alert-keywords) */
  public alertKeywords = signal<AlertKeyword[]>([]);

  readonly alertSlugFilterOptions = computed((): FilterSelectOption[] => [
    { id: '', label: this._transloco.translate('processDetail.actions.filters.alertKeywordPlaceholder') },
    ...this.alertKeywords().map((keyword) => ({ id: keyword.slug, label: keyword.name })),
  ]);

  readonly removedFromRamaFilterOptions = computed((): FilterSelectOption[] => [
    { id: '', label: this._transloco.translate('processDetail.actions.filters.removedFromRamaAll') },
    { id: 'true', label: this._transloco.translate('processDetail.actions.filters.removedFromRamaOnly') },
    { id: 'false', label: this._transloco.translate('processDetail.actions.filters.removedFromRamaExcluded') },
  ]);

  readonly actionsPerPageOptions = computed((): FilterSelectOption[] =>
    buildPerPageSelectOptions([10, 20, 50], this._transloco.translate('table.perPage'))
  );

  /** Conteo por palabra clave (desde processes/:id/alert-keyword-stats) */
  public alertKeywordStats = signal<AlertKeywordStat[]>([]);
  /** Estado inicial del proceso (para mantener el status_label original) */
  public initialStatusLabel = signal<string>('');

  /** Estado del mensaje de copiado */
  public copiedMessage = signal<string | null>(null);
  public showCourtDrawer = signal(false);
  public courtEmails = signal<CourtDirectoryEntry[]>([]);
  public courtDeskCode = signal<string | null>(null);
  public filingParts = computed(() => parseFilingNumber(this.process()?.process_number));
  public effectiveCourtDeskCode = computed(
    () => this.courtDeskCode() ?? this.filingParts()?.deskCode ?? null,
  );
  public activeCourtEmail = computed(
    () => this.courtEmails().find((entry) => entry.is_active)?.email ?? null,
  );
  /** Estado del toast (para otros mensajes) */
  public toastVisible = signal<boolean>(false);
  public toastType = signal<'success' | 'error'>('success');
  public toastMessage = signal<string>('');

  /** Modal de asignación de rol por organización */
  public showOrganizationRoleModal = signal<boolean>(false);
  public selectedOrganizationForRole = signal<ProcessInterestedOrganization | null>(null);

  /** Confirmación de activar/desactivar seguimiento por organización */
  public confirmOrganizationStatusOpen = signal<boolean>(false);
  public selectedOrganizationForStatus = signal<ProcessInterestedOrganization | null>(null);
  public confirmOrganizationStatusAction = signal<'activate' | 'deactivate'>('deactivate');
  public updatingOrganizationStatusId = signal<string | null>(null);

  /** Modal agregar organizaciones interesadas */
  public showAddOrganizationsModal = signal<boolean>(false);

  /** Confirmación quitar organización interesada */
  public confirmDetachOrganizationOpen = signal<boolean>(false);
  public selectedOrganizationForDetach = signal<ProcessInterestedOrganization | null>(null);
  public detachingOrganizationId = signal<string | null>(null);

  /** Modal crear/editar sujeto procesal */
  public showSubjectModal = signal<boolean>(false);
  public selectedSubjectForEdit = signal<Subject | null>(null);

  /** Modal editar información general */
  public showGeneralInfoModal = signal<boolean>(false);

  /** Modal editar fechas de una actuación */
  public showActionDatesModal = signal<boolean>(false);
  public selectedActionForEdit = signal<Action | null>(null);

  /** Modal documentos PDF de una actuación */
  public showActionDocumentsModal = signal<boolean>(false);
  public selectedActionForDocuments = signal<Action | null>(null);
  /** Shell a ancho completo mientras el visor PDF está abierto. */
  public actionDocumentsViewerOpen = signal(false);

  /** Confirmación eliminar sujeto manual */
  public confirmSubjectDeleteOpen = signal<boolean>(false);
  public selectedSubjectForDelete = signal<Subject | null>(null);
  public deletingSubjectId = signal<string | null>(null);

  /** Enviar a papelera (vínculo org ↔ proceso) */
  public trashModalOpen = signal(false);
  public trashConfirmOpen = signal(false);
  public trashSubmitting = signal(false);
  public trashOrganizationId = signal('');
  public trashLockOrganization = signal(false);
  public trashLockedOrganizationName = signal('');
  public trashOrganizationOptions = computed(() =>
    this.organizations().map((org) => ({ id: org.id, label: org.name }))
  );

  /** Modal marcar actuación retirada en Rama Judicial */
  public showMarkRemovedModal = signal<boolean>(false);
  public selectedActionForMarkRemoved = signal<Action | null>(null);
  public markingRemovedActionId = signal<string | null>(null);

  /** Clases extra en filas de actuaciones retiradas en Rama */
  public actionRowClass = (row: Record<string, unknown>): string | null =>
    row['removed_from_judicial_branch'] ? 'process-action-row--removed' : null;

  public removedFromRamaCount = computed(
    () => this.process()?.removed_from_judicial_branch_count ?? 0
  );

  public showRemovedFromRamaStat = computed(() => this.removedFromRamaCount() > 0);

  /** Selector de instancia en móvil */
  public showInstanceSelector = signal<boolean>(false);

  /** Instancia actualmente seleccionada */
  public selectedInstance = computed(() =>
    this.processInstances().find((instance) => instance.id === this.process()?.id)
  );

  /** Muestra el bloque de instancias si el API lo indica o si hay más de una instancia */
  public showMultipleInstancesSection = computed(() => {
    const current = this.process();
    if (!current) return false;
    if (current.has_multiple_instances) return true;
    return this.processInstances().length > 1;
  });

  // Filter form for actions
  public actionFilterForm: FormGroup = this._fb.group({
    action_date_range: [null as DateRange | null],
    registration_date_range: [null as DateRange | null],
    alert_slug: [null as string | null],
    removed_from_judicial_branch: [''],
    search: [''],
  });

  // Table columns for actions
  public actionColumns: DataTableColumn[] = [];

  constructor() {
    const formatDateFn = (value: string | null | undefined): string => {
      return this.formatDate(value);
    };

    const formatTermDate = (value: string | null | undefined): string => {
      if (value == null || String(value).trim() === '' || String(value).trim() === '-') return '–';
      return String(value).trim();
    };

    this.actionColumns = [
      {
        key: 'index',
        label: 'processDetail.actions.table.index',
        width: '56px',
        align: 'center',
        nowrap: true,
        render: (value: number | undefined) => (value != null ? String(value) : '–'),
      },
      {
        key: 'action',
        label: 'processDetail.actions.table.action',
        width: '200px',
        sortable: true,
        html: true,
        render: (value: string | null, row: Action) => {
          const mainAction = row.action ?? value;
          const related = row.related_action;
          const wrapMuted = (html: string): string =>
            row.removed_from_judicial_branch
              ? `<div class="process-action-muted-cell">${html}</div>`
              : html;

          const actionHtml = buildTextWithHighlights(mainAction, row.alert_highlights as any, 'action');

          if (related) {
            const relatedActionHtml = buildTextWithHighlights(related.action ?? '', related.alert_highlights as any, 'action');
            const lowerAction = mainAction?.toLowerCase() || '';
            const badgeLabel =
              lowerAction.includes('notificacion') || lowerAction.includes('notificación') ? 'Notificación' : 'Fijación';

            return wrapMuted(`
              <div class="process-action-title-stack">
                <div class="process-action-title-line">
                   <span class="badge badge-sm bg-primary/10 text-primary border-none font-bold text-[9px] px-1.5 h-4 uppercase tracking-tighter">${badgeLabel}</span>
                   <div class="process-action-title-text font-bold text-base-content/90 leading-tight">${actionHtml}</div>
                </div>
                <div class="process-action-title-line">
                   <span class="badge badge-sm bg-accent/10 text-accent border-none font-bold text-[9px] px-1.5 h-4 uppercase tracking-tighter">Auto</span>
                   <div class="process-action-title-text font-bold text-base-content leading-tight">${relatedActionHtml}</div>
                </div>
              </div>
            `);
          }
          return wrapMuted(`<div class="process-action-title-text">${actionHtml}</div>`);
        },
      },
      {
        key: 'rama_status',
        label: 'processDetail.actions.table.ramaStatus',
        width: '210px',
        html: true,
        render: (_value: unknown, row: Action) => this.buildRamaStatusCell(row),
      },
      {
        key: 'annotation',
        label: 'processDetail.actions.table.annotation',
        width: '520px',
        html: true,
        render: (value: string | null, row: Action) => {
          const related = row.related_action;
          let annotationToUse = row.annotation ?? value;
          let highlightsToUse = row.alert_highlights;

          if (related && related.annotation && related.annotation !== '---' && related.annotation !== '–') {
            annotationToUse = related.annotation;
            highlightsToUse = related.alert_highlights;
          }

          if (!annotationToUse || annotationToUse === '---' || annotationToUse === '–') return '–';
          const annotationHtml = buildTextWithHighlights(annotationToUse, highlightsToUse as any, 'annotation');
          return row.removed_from_judicial_branch
            ? `<div class="process-action-muted-cell">${annotationHtml}</div>`
            : annotationHtml;
        },
      },
      {
        key: 'term_start_date',
        label: 'processDetail.actions.table.termStartDate',
        width: '168px',
        align: 'center',
        render: formatTermDate,
      },
      {
        key: 'term_end_date',
        label: 'processDetail.actions.table.termEndDate',
        width: '168px',
        align: 'center',
        render: formatTermDate,
      },
      {
        key: 'action_date',
        label: 'processDetail.actions.table.actionDate',
        width: '168px',
        align: 'center',
        render: formatDateFn,
      },
      {
        key: 'registration_date',
        label: 'processDetail.actions.table.registrationDate',
        width: '168px',
        align: 'center',
        render: formatDateFn,
      },
      {
        key: 'row_actions',
        label: 'processDetail.actions.table.actionsColumn',
        width: '96px',
        align: 'center',
        nowrap: true,
        action: 'menu',
        menuItems: [
          { key: 'documents', label: 'processDetail.actions.table.documents' },
          { key: 'edit_dates', label: 'processDetail.actions.table.edit' },
          {
            key: 'mark_removed',
            label: 'processDetail.actions.table.markRemoved',
            itemClass: 'process-action-menu-item--mark-removed',
            visible: (row) => !row['removed_from_judicial_branch'],
          },
        ],
      },
    ];

    this._route.paramMap.pipe(takeUntilDestroyed(this._destroyRef)).subscribe((params) => {
      const id = params.get('id');
      this.loadProcessDetail(id);
    });

    effect(() => {
      const process = this.process();

      if (!process) {
        this._headerContext.setProcessDetailContext(null);
        return;
      }

      const statusLabel = this.initialStatusLabel() || process.status_label;

      this._headerContext.setProcessDetailContext({
        processNumber: process.process_number,
        statusLabel,
        statusBadgeClass: this.getStatusClass(statusLabel),
        isManualSync: process.is_manual_sync === true,
        lastActivityDate: this.formatDateSafe(process.last_activity_date, 'shortDate'),
      });
    });

    this._destroyRef.onDestroy(() => {
      this._headerContext.clearProcessDetail();
    });
  }

  /**
   * Muestra la barra compacta del header al hacer scroll (solo escritorio).
   */
  onDetailScroll(event: Event): void {
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      return;
    }
    const target = event.target as HTMLElement;
    this._headerContext.setCompactVisible(target.scrollTop > DETAIL_HEADER_SCROLL_THRESHOLD);
  }

  public openTrashModal(): void {
    const orgs = this.organizations();
    if (!orgs.length) {
      this.showToast('error', this._transloco.translate('processDetail.trash.noOrganizations'));
      return;
    }

    const queryOrgId = this._route.snapshot.queryParamMap.get('organization_id')?.trim() ?? '';
    const fromQuery = queryOrgId ? orgs.find((org) => org.id === queryOrgId) : undefined;

    this.trashSubmitting.set(false);

    if (fromQuery) {
      this.trashOrganizationId.set(fromQuery.id);
      this.trashLockedOrganizationName.set(fromQuery.name);
      this.trashLockOrganization.set(true);
      this._openTrashConfirm();
      return;
    }

    if (orgs.length === 1) {
      this.trashOrganizationId.set(orgs[0].id);
      this.trashLockedOrganizationName.set(orgs[0].name);
      this.trashLockOrganization.set(true);
      this._openTrashConfirm();
      return;
    }

    this.trashOrganizationId.set('');
    this.trashLockedOrganizationName.set('');
    this.trashLockOrganization.set(false);
    this.trashModalOpen.set(true);
  }

  public openTrashModalForOrganization(org: ProcessInterestedOrganization): void {
    this.trashOrganizationId.set(org.id);
    this.trashLockedOrganizationName.set(org.name);
    this.trashLockOrganization.set(true);
    this.trashSubmitting.set(false);
    this._openTrashConfirm();
  }

  public closeTrashModal(): void {
    if (this.trashSubmitting()) return;
    this.trashModalOpen.set(false);
  }

  public onTrashOrganizationPicked(payload: { organizationId: string }): void {
    const organizationId = payload.organizationId?.trim();
    if (!organizationId) return;
    const org = this.organizations().find((item) => item.id === organizationId);
    this.trashOrganizationId.set(organizationId);
    this.trashLockedOrganizationName.set(org?.name ?? '');
    this.trashLockOrganization.set(false);
    this.trashModalOpen.set(false);
    this._openTrashConfirm();
  }

  private _openTrashConfirm(): void {
    if (!this.process() || !this.trashOrganizationId().trim()) return;
    this.trashConfirmOpen.set(true);
  }

  public getTrashConfirmTitle(): string {
    return this._transloco.translate('processes.trash.modalTitle');
  }

  public getTrashConfirmLead(): string {
    if (!this.trashConfirmOpen()) return '';
    return this._transloco.translate('processes.trash.modalMessageNamed', {
      count: 1,
      organization: this._trashOrganizationDisplayName(),
    });
  }

  public getTrashConfirmFootnote(): string {
    if (!this.trashConfirmOpen()) return '';
    return this._transloco.translate('processes.trash.footnote');
  }

  public getTrashConfirmDetailRows(): ConfirmationDialogDetailRow[] {
    if (!this.trashConfirmOpen()) return [];
    return [
      {
        label: this._transloco.translate('processes.trash.confirmCountLabel'),
        value: '1',
      },
      {
        label: this._transloco.translate('processes.trash.confirmOrganizationLabel'),
        value: this._trashOrganizationDisplayName(),
      },
    ];
  }

  public onCancelTrashConfirm(): void {
    this.trashConfirmOpen.set(false);
  }

  public onConfirmTrash(): void {
    const process = this.process();
    const organizationId = this.trashOrganizationId().trim();
    if (!process || !organizationId) return;

    this.trashConfirmOpen.set(false);
    this.trashSubmitting.set(true);
    this._processService.trashProcess(process.id, { organization_id: organizationId }).subscribe({
      next: (response) => {
        this.trashSubmitting.set(false);
        this._showTrashResultToast(response);
        setTimeout(() => {
          this._router.navigate(['/admin', 'processes']);
        }, 1200);
      },
      error: (err: HttpErrorResponse) => {
        this.trashSubmitting.set(false);
        this.showToast('error', this._trashErrorMessage(err));
      },
    });
  }

  private _trashOrganizationDisplayName(): string {
    const name = this.trashLockedOrganizationName().trim();
    if (name) return name;
    const organizationId = this.trashOrganizationId().trim();
    const org = this.organizations().find((item) => item.id === organizationId);
    return org?.name?.trim() || organizationId;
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
    this.showToast('success', parts.join(' '));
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

  public openOrganizationRoleModal(org: ProcessInterestedOrganization): void {
    this.selectedOrganizationForRole.set(org);
    this.showOrganizationRoleModal.set(true);
  }

  public closeOrganizationRoleModal(): void {
    this.showOrganizationRoleModal.set(false);
    this.selectedOrganizationForRole.set(null);
  }

  public onOrganizationRoleSaved(): void {
    const processId = this.process()?.id;
    this.closeOrganizationRoleModal();
    if (processId) {
      this.loadProcessDetail(processId);
    }
    this.showToast('success', this._transloco.translate('processDetail.organizations.roleSaved'));
  }

  public openAddOrganizationsModal(): void {
    this.showAddOrganizationsModal.set(true);
    this.accordionSection.set('organizations');
  }

  public closeAddOrganizationsModal(): void {
    this.showAddOrganizationsModal.set(false);
  }

  public onOrganizationsAttached(response: ProcessOrganizationsMutationResponse): void {
    this._applyOrganizations(response.organizations);
    this.closeAddOrganizationsModal();
    this.showToast('success', response.message || this._transloco.translate('processDetail.organizations.addModal.saved'));
  }

  public openDetachOrganizationConfirm(org: ProcessInterestedOrganization): void {
    this.selectedOrganizationForDetach.set(org);
    this.confirmDetachOrganizationOpen.set(true);
  }

  public getDetachOrganizationTitle(): string {
    return this._transloco.translate('processDetail.organizations.removeConfirmTitle');
  }

  public getDetachOrganizationMessage(): string {
    const org = this.selectedOrganizationForDetach();
    if (!org) return '';
    return this._transloco.translate('processDetail.organizations.removeConfirmMessage', { name: org.name });
  }

  public onCancelDetachOrganization(): void {
    this.confirmDetachOrganizationOpen.set(false);
    this.selectedOrganizationForDetach.set(null);
  }

  public onConfirmDetachOrganization(): void {
    const process = this.process();
    const org = this.selectedOrganizationForDetach();
    if (!process || !org) return;

    this.confirmDetachOrganizationOpen.set(false);
    this.detachingOrganizationId.set(org.id);

    this._processService.detachProcessOrganization(process.id, org.id).subscribe({
      next: (response) => {
        this.selectedOrganizationForDetach.set(null);
        this.detachingOrganizationId.set(null);
        this._applyOrganizations(response.organizations);
        this.showToast(
          'success',
          response.message || this._transloco.translate('processDetail.organizations.removed')
        );
      },
      error: (err: HttpErrorResponse) => {
        this.detachingOrganizationId.set(null);
        if (err.status === 404) {
          this.organizations.update((list) => list.filter((item) => item.id !== org.id));
          this._organizationsApiCount.set(this.organizations().length);
          this.selectedOrganizationForDetach.set(null);
          this.showToast('error', this._transloco.translate('processDetail.organizations.removeNotLinked'));
          return;
        }
        this.selectedOrganizationForDetach.set(null);
        const body = err.error as { message?: string } | undefined;
        const message =
          typeof body?.message === 'string' && body.message.trim()
            ? body.message
            : this._transloco.translate('processDetail.organizations.removeError');
        this.showToast('error', message);
      },
    });
  }

  private _applyOrganizations(payload: ProcessOrganizationsMutationResponse['organizations'] | undefined): void {
    const items = payload?.items ?? [];
    const count = payload?.count ?? items.length;
    this.organizations.set(items);
    this._organizationsApiCount.set(count);
  }

  public openCreateSubjectModal(): void {
    this.selectedSubjectForEdit.set(null);
    this.showSubjectModal.set(true);
    this.accordionSection.set('subjects');
  }

  public openEditSubjectModal(subject: Subject): void {
    this.selectedSubjectForEdit.set(subject);
    this.showSubjectModal.set(true);
    this.accordionSection.set('subjects');
  }

  public closeSubjectModal(): void {
    this.showSubjectModal.set(false);
    this.selectedSubjectForEdit.set(null);
  }

  public onSubjectSaved(response: SaveProcessSubjectsResponse): void {
    this.closeSubjectModal();
    const processId = this.process()?.id;
    if (processId) {
      this.loadProcessDetail(processId, 'subjects');
    } else {
      this.subjects.set(response.subjects ?? []);
    }
    this.showToast('success', response.message || this._transloco.translate('processDetail.subjects.saved'));
  }

  public openEditGeneralInfo(): void {
    if (!this.process()) return;
    this.showGeneralInfoModal.set(true);
    this.accordionSection.set('general');
  }

  public closeGeneralInfoModal(): void {
    this.showGeneralInfoModal.set(false);
  }

  public onGeneralInfoSaved(response: UpdateProcessGeneralInfoResponse): void {
    const current = this.process();
    this.process.set(current ? { ...current, ...response.process } : response.process);
    this.closeGeneralInfoModal();
    this.showToast('success', response.message || this._transloco.translate('processDetail.generalInfoModal.saved'));
  }

  public openEditActionDates(action: Action): void {
    this.selectedActionForEdit.set(action);
    this.showActionDatesModal.set(true);
    this.accordionSection.set('actions');
  }

  public closeActionDatesModal(): void {
    this.showActionDatesModal.set(false);
    this.selectedActionForEdit.set(null);
  }

  public openActionDocuments(action: Action): void {
    this.selectedActionForDocuments.set(action);
    this.actionDocumentsViewerOpen.set(false);
    this.showActionDocumentsModal.set(true);
    this.accordionSection.set('actions');
  }

  public closeActionDocumentsModal(): void {
    this.actionDocumentsViewerOpen.set(false);
    this.showActionDocumentsModal.set(false);
    this.selectedActionForDocuments.set(null);
  }

  public onActionDocumentsModalCancel(): void {
    this.closeActionDocumentsModal();
  }

  public onActionDocumentsChanged(event: ActionDocumentsChangedEvent): void {
    const actionId = this.selectedActionForDocuments()?.id;
    if (!actionId) return;

    const applyDocs = (docs: NonNullable<Action['documents']>): NonNullable<Action['documents']> => {
      if (event.type === 'uploaded') return [...docs, ...event.documents];
      if (event.type === 'updated') {
        return docs.map((doc) => (doc.id === event.document.id ? { ...doc, ...event.document } : doc));
      }
      return docs.filter((doc) => doc.id !== event.mediaId);
    };

    this.actions.update((list) =>
      list.map((item) =>
        item.id === actionId ? { ...item, documents: applyDocs([...(item.documents ?? [])]) } : item
      )
    );

    this.selectedActionForDocuments.update((current) =>
      current && current.id === actionId
        ? { ...current, documents: applyDocs([...(current.documents ?? [])]) }
        : current
    );

    if (event.type === 'uploaded' || event.type === 'updated') {
      const enabledIds = new Set(event.enabledOrganizationIds ?? []);
      if (enabledIds.size) {
        // Backend enciende can_view_action_documents al dar acceso; desmarcar no lo apaga.
        this.organizations.update((list) =>
          list.map((org) =>
            enabledIds.has(org.id) ? { ...org, can_view_action_documents: true } : org
          )
        );
      }
    }

    if (event.type === 'uploaded') {
      this.showToast(
        'success',
        this._transloco.translate('processDetail.actions.documentsModal.uploaded')
      );
    } else if (event.type === 'updated') {
      this.showToast(
        'success',
        this._transloco.translate('processDetail.actions.documentsModal.aclUpdated')
      );
    } else {
      this.showToast(
        'success',
        this._transloco.translate('processDetail.actions.documentsModal.deleted')
      );
    }
  }

  public onActionTableAction(event: { key: string; row: Action }): void {
    if (event.key === 'edit_dates') {
      this.openEditActionDates(event.row);
    } else if (event.key === 'documents') {
      this.openActionDocuments(event.row);
    } else if (event.key === 'mark_removed') {
      this.openMarkRemovedModal(event.row);
    }
  }

  public openMarkRemovedModal(action: Action): void {
    if (action.removed_from_judicial_branch) return;
    this.selectedActionForMarkRemoved.set(action);
    this.showMarkRemovedModal.set(true);
    this.accordionSection.set('actions');
  }

  public closeMarkRemovedModal(): void {
    if (this.markingRemovedActionId()) return;
    this.showMarkRemovedModal.set(false);
    this.selectedActionForMarkRemoved.set(null);
  }

  public onMarkRemovedSaved(response: MarkActionRemovedFromJudicialBranchResponse): void {
    const updated = response.action;
    this._applyUpdatedAction(updated);
    this.closeMarkRemovedModal();

    const processId = this.process()?.id;
    if (processId) {
      this._refreshProcessHeader(processId);
    }

    let toastMessage = response.message;
    if (response.organizations_notified > 0) {
      toastMessage += ` ${this._transloco.translate('processDetail.actions.markRemovedModal.organizationsNotified', {
        count: response.organizations_notified,
      })}`;
    }
    this.showToast('success', toastMessage);
  }

  public getDigestDetailUrl(organizationId: string, digestId: string): string {
    const tree = this._router.createUrlTree(['/admin', 'notification-digests'], {
      queryParams: {
        digest: digestId,
        digest_organization: organizationId,
      },
    });
    return this._router.serializeUrl(tree);
  }

  private _applyUpdatedAction(updated: Action): void {
    this.actions.update((list) =>
      list.map((item) => {
        if (item.id === updated.id) {
          return {
            ...item,
            ...updated,
            related_action: item.related_action ?? updated.related_action ?? null,
          };
        }
        if (item.related_action?.id === updated.id) {
          return { ...item, related_action: { ...item.related_action, ...updated } };
        }
        return item;
      })
    );
  }

  private buildRemovedBadgeHtml(): string {
    const label = this._escapeHtml(this._transloco.translate('processDetail.actions.removedBadge'));
    return `<span class="rama-removed-badge">${label}</span>`;
  }

  private buildRamaStatusCell(row: Action): string {
    if (!row.removed_from_judicial_branch) {
      return '–';
    }

    const chunks: string[] = [this.buildRemovedBadgeHtml()];

    if (row.removed_from_judicial_branch_at?.trim()) {
      chunks.push(
        `<p class="text-[10px] font-semibold text-base-content/60 mt-1">${this._escapeHtml(row.removed_from_judicial_branch_at)}</p>`
      );
    }
    if (row.removed_from_judicial_branch_reason?.trim()) {
      chunks.push(
        `<p class="text-[10px] text-base-content/50 mt-0.5 italic">${this._escapeHtml(row.removed_from_judicial_branch_reason.trim())}</p>`
      );
    }

    const consolidadosHtml = this.buildNotifiedConsolidadosHtml(row.notified_consolidados);
    if (consolidadosHtml) {
      chunks.push(consolidadosHtml);
    }

    return `<div class="process-rama-status-cell">${chunks.join('')}</div>`;
  }

  private buildNotifiedConsolidadosHtml(consolidados: ActionNotifiedConsolidado[] | undefined): string {
    if (!consolidados?.length) return '';
    const intro = this._escapeHtml(this._transloco.translate('processDetail.actions.notifiedInDigest'));
    const links = consolidados
      .map((entry) => {
        const href = this._escapeHtml(this.getDigestDetailUrl(entry.organization_id, entry.notification_digest_id));
        const text = this._escapeHtml(`${entry.organization_name} · ${entry.consolidado_date}`);
        const sent = entry.email_sent_at?.trim()
          ? `<span class="text-base-content/40 font-normal"> (${this._escapeHtml(entry.email_sent_at)})</span>`
          : '';
        return `<a href="${href}" class="link link-primary text-[11px] font-semibold leading-snug block">${text}${sent}</a>`;
      })
      .join('');
    return `<div class="mt-2 pt-2 border-t border-dashed border-base-200"><p class="text-[9px] font-bold uppercase text-base-content/35 mb-1">${intro}</p>${links}</div>`;
  }

  private _escapeHtml(value: string): string {
    return value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  public onActionDatesSaved(response: UpdateProcessActionResponse): void {
    const updated = response.action;
    this.actions.update((list) =>
      list.map((item) => {
        if (item.id === updated.id) {
          return {
            ...item,
            ...updated,
            related_action: item.related_action ?? updated.related_action ?? null,
          };
        }
        if (item.related_action?.id === updated.id) {
          return { ...item, related_action: { ...item.related_action, ...updated } };
        }
        return item;
      })
    );
    this.closeActionDatesModal();
    this.showToast('success', response.message || this._transloco.translate('processDetail.actions.datesModal.saved'));

    const processId = this.process()?.id;
    if (processId && updated.action_date_iso) {
      this._refreshProcessHeader(processId);
    }
  }

  private _refreshProcessHeader(processId: string): void {
    this._processService.getProcessDetail(processId).subscribe({
      next: (response) => {
        const current = this.process();
        if (!current || current.id !== response.process.id) return;
        this.process.set({
          ...current,
          ...response.process,
          last_activity_date: response.process.last_activity_date,
          removed_from_judicial_branch_count: response.process.removed_from_judicial_branch_count,
        });
      },
      error: () => undefined,
    });
  }

  public isSubjectManual(subject: Subject): boolean {
    if (typeof subject.is_manual === 'boolean') {
      return subject.is_manual;
    }
    return subject.subject_registration_id == null;
  }

  public getSubjectSourceBadgeClass(subject: Subject): string {
    return this.isSubjectManual(subject)
      ? 'badge badge-outline badge-sm font-bold text-[9px] uppercase tracking-wider border-warning/40 text-warning'
      : 'badge badge-outline badge-sm font-bold text-[9px] uppercase tracking-wider border-info/40 text-info';
  }

  public getSubjectSourceLabelKey(subject: Subject): string {
    return this.isSubjectManual(subject)
      ? 'processDetail.subjects.badgeManual'
      : 'processDetail.subjects.badgeJudicial';
  }

  public canDeleteSubject(subject: Subject): boolean {
    if (subject.is_manual === true) {
      return true;
    }
    if (subject.is_manual === false) {
      return false;
    }
    return subject.subject_registration_id == null;
  }

  public openDeleteSubjectConfirm(subject: Subject): void {
    if (!this.canDeleteSubject(subject)) return;
    this.selectedSubjectForDelete.set(subject);
    this.confirmSubjectDeleteOpen.set(true);
  }

  public getConfirmSubjectDeleteTitle(): string {
    return this._transloco.translate('processDetail.subjects.deleteConfirmTitle');
  }

  public getConfirmSubjectDeleteMessage(): string {
    const subject = this.selectedSubjectForDelete();
    if (!subject) return '';
    return this._transloco.translate('processDetail.subjects.deleteConfirmMessage', {
      name: subject.name_or_business_name,
    });
  }

  public onCancelSubjectDelete(): void {
    this.confirmSubjectDeleteOpen.set(false);
    this.selectedSubjectForDelete.set(null);
  }

  public onConfirmSubjectDelete(): void {
    const process = this.process();
    const subject = this.selectedSubjectForDelete();
    if (!process || !subject) return;

    this.confirmSubjectDeleteOpen.set(false);
    this.deletingSubjectId.set(subject.id);

    this._processService.deleteProcessSubject(process.id, subject.id).subscribe({
      next: (response) => {
        this.selectedSubjectForDelete.set(null);
        this.deletingSubjectId.set(null);
        this.loadProcessDetail(process.id, 'subjects');
        this.showToast('success', response.message || this._transloco.translate('processDetail.subjects.deleted'));
      },
      error: (err) => {
        this.selectedSubjectForDelete.set(null);
        this.deletingSubjectId.set(null);
        const body = err?.error;
        const message =
          typeof body?.message === 'string'
            ? body.message
            : this._transloco.translate('processDetail.subjects.deleteError');
        this.showToast('error', message);
      },
    });
  }

  public isOrganizationActive(org: ProcessInterestedOrganization): boolean {
    if (typeof org.is_active === 'boolean') {
      return org.is_active;
    }

    const status = (org.status_label || org.status || '').toLowerCase();
    return !status.includes('inactivo') && !status.includes('inactive');
  }

  public isOrganizationInactive(org: ProcessInterestedOrganization): boolean {
    return !this.isOrganizationActive(org);
  }

  public openOrganizationStatusConfirm(org: ProcessInterestedOrganization): void {
    const isActive = this.isOrganizationActive(org);
    this.selectedOrganizationForStatus.set(org);
    this.confirmOrganizationStatusAction.set(isActive ? 'deactivate' : 'activate');
    this.confirmOrganizationStatusOpen.set(true);
  }

  public getConfirmOrganizationStatusTitle(): string {
    const key =
      this.confirmOrganizationStatusAction() === 'deactivate'
        ? 'processDetail.organizations.confirmDeactivateTitle'
        : 'processDetail.organizations.confirmActivateTitle';
    return this._transloco.translate(key);
  }

  public getConfirmOrganizationStatusMessage(): string {
    const org = this.selectedOrganizationForStatus();
    if (!org) return '';

    const key =
      this.confirmOrganizationStatusAction() === 'deactivate'
        ? 'processDetail.organizations.confirmDeactivateMessage'
        : 'processDetail.organizations.confirmActivateMessage';
    return this._transloco.translate(key, { name: org.name });
  }

  public onCancelOrganizationStatusChange(): void {
    this.confirmOrganizationStatusOpen.set(false);
    this.selectedOrganizationForStatus.set(null);
  }

  public onConfirmOrganizationStatusChange(): void {
    const process = this.process();
    const org = this.selectedOrganizationForStatus();
    if (!process || !org) return;

    const isActivate = this.confirmOrganizationStatusAction() === 'activate';
    this.confirmOrganizationStatusOpen.set(false);
    this.updatingOrganizationStatusId.set(org.id);

    this._processService.updateOrganizationProcessStatus(process.id, org.id, isActivate).subscribe({
      next: (response) => {
        this.selectedOrganizationForStatus.set(null);
        this.updatingOrganizationStatusId.set(null);
        this.showToast('success', response.message || this._transloco.translate('processDetail.organizations.statusSaved'));
        setTimeout(() => {
          window.location.reload();
        }, 1500);
      },
      error: () => {
        this.selectedOrganizationForStatus.set(null);
        this.updatingOrganizationStatusId.set(null);
        this.showToast('error', this._transloco.translate('processDetail.organizations.statusError'));
      },
    });
  }

  public getOrganizationRoleLabel(org: ProcessInterestedOrganization): string {
    if (org.lawyer_role_label?.trim()) return org.lawyer_role_label.trim();
    if (org.lawyer_role?.trim()) return this.getRoleLabel(org.lawyer_role);
    return '';
  }

  loadAlertKeywords(processId: string): void {
    this._processService.getAlertKeywords(processId).subscribe({
      next: (response) => this.alertKeywords.set(response.data ?? []),
      error: () => this.alertKeywords.set([]),
    });
  }

  loadAlertKeywordStats(processId: string): void {
    this._processService.getAlertKeywordStats(processId).subscribe({
      next: (response) => this.alertKeywordStats.set(response.data ?? []),
      error: () => this.alertKeywordStats.set([]),
    });
  }

  applyAlertFilter(slug: string): void {
    this.actionFilterForm.patchValue({ alert_slug: slug });
    this.loadActions(1, this.actionsPagination()?.per_page || 10);
  }

  public viewOrganizations(): void {
    this.accordionSection.set('organizations');
    requestAnimationFrame(() => {
      document.getElementById('process-organizations-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }

  public viewActions(onlyRemovedFromRama = false): void {
    if (onlyRemovedFromRama) {
      this.actionFilterForm.patchValue({ removed_from_judicial_branch: 'true' });
      this.loadActions(1, this.actionsPagination()?.per_page || 10);
    }
    this.accordionSection.set('actions');
    requestAnimationFrame(() => {
      document.getElementById('process-actions-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }

  public getOrganizationLawyerRole(org: ProcessInterestedOrganization): string | null {
    return org.lawyer_role_label ?? org.lawyer_role;
  }

  /** Rol normalizado (plaintiff/defendant) a partir de lawyer_role o lawyer_role_label */
  public normalizeOrganizationRole(org: ProcessInterestedOrganization): 'plaintiff' | 'defendant' | null {
    const sources = [org.lawyer_role, org.lawyer_role_label]
      .map((value) => (value == null ? '' : String(value).trim()))
      .filter(Boolean);

    for (const source of sources) {
      const raw = source.toLowerCase();
      if (raw === 'plaintiff' || raw.includes('demandante')) return 'plaintiff';
      if (raw === 'defendant' || raw.includes('demandado')) return 'defendant';
    }

    return null;
  }

  public hasOrganizationRole(org: ProcessInterestedOrganization): boolean {
    return this.normalizeOrganizationRole(org) !== null || !!this.getOrganizationRoleLabel(org);
  }

  /** Semáforo de inactividad (misma regla que instancias en frontend) */
  public getOrganizationInactivityAlertLevel(
    org: ProcessInterestedOrganization
  ): 'red' | 'yellow' | 'green' | null {
    const level = org.inactivity_alert_level;
    if (level === 'red' || level === 'yellow' || level === 'green') return level;
    return null;
  }

  public getOrganizationSemaphoreShortLabel(org: ProcessInterestedOrganization): string {
    const level = this.getOrganizationInactivityAlertLevel(org);
    if (level) {
      return this._transloco.translate(`processDetail.organizations.semaphoreShort.${level}`);
    }
    return this._transloco.translate('processDetail.organizations.semaphoreShort.waiting');
  }

  public getOrganizationSemaphoreDotClass(org: ProcessInterestedOrganization): string {
    const level = this.getOrganizationInactivityAlertLevel(org);
    if (level === 'red') return 'alert-red alert-pulse';
    if (level === 'yellow') return 'alert-yellow';
    if (level === 'green') return 'alert-green';
    return 'organization-card__dot--waiting';
  }

  public isOrganizationPlaintiff(org: ProcessInterestedOrganization): boolean {
    return this.normalizeOrganizationRole(org) === 'plaintiff';
  }

  public copyToClipboard(
    text: string,
    event?: MouseEvent,
    kind: 'filing' | 'email' | 'code' = 'filing',
  ): void {
    if (event) event.stopPropagation();
    if (!text || text === '–') return;

    const value = kind === 'filing' ? text.replace(/[^0-9]/g, '') : text.trim();
    if (!value) return;

    const message =
      kind === 'email'
        ? this._transloco.translate('courtDirectory.emailCopied')
        : kind === 'code'
          ? this._transloco.translate('courtDirectory.codeCopied')
          : 'Radicado copiado!';

    navigator.clipboard.writeText(value).then(() => {
      this.copiedMessage.set(message);
      setTimeout(() => this.copiedMessage.set(null), 2500);
    });
  }

  public openCourtDrawer(): void {
    this.showCourtDrawer.set(true);
  }

  public closeCourtDrawer(): void {
    this.showCourtDrawer.set(false);
  }

  loadProcessDetail(
    id: string | null,
    openAccordion: 'organizations' | 'general' | 'subjects' | 'actions' = 'general'
  ): void {
    if (!id) {
      this.error.set('processDetail.error.idNotFound');
      this.loading.set(false);
      return;
    }

    this.process.set(null);
    this.processInstances.set([]);
    this.subjects.set([]);
    this.courtEmails.set([]);
    this.courtDeskCode.set(null);
    this.showCourtDrawer.set(false);
    this.organizations.set([]);
    this._organizationsApiCount.set(0);
    this.accordionSection.set(openAccordion);
    this.actions.set([]);
    this.actionsPagination.set(null);
    this.loading.set(true);
    this.error.set(null);

    this._processService.getProcessDetail(id).subscribe({
      next: (response) => {
        this.process.set(response.process);
        this.initialStatusLabel.set(response.process.status_label);
        const courtDirectory = normalizeProcessCourtDirectory(response.court_directory);
        this.courtEmails.set(courtDirectory.entries);
        this.courtDeskCode.set(courtDirectory.desk_code);
        this.subjects.set(response.subjects ?? []);
        this.organizations.set(response.organizations?.items ?? []);
        this._organizationsApiCount.set(response.organizations?.count ?? response.organizations?.items?.length ?? 0);

        this.loadProcessInstances(response.process.id);

        // Alert metadata + actions
        this.loadAlertKeywords(response.process.id);
        this.loadAlertKeywordStats(response.process.id);
        this.loadActions();

        this.loading.set(false);
      },
      error: () => {
        this.error.set('processDetail.error.loadError');
        this.loading.set(false);
      },
    });
  }

  loadProcessInstances(processId: string): void {
    this.loadingInstances.set(true);
    this._processService.getProcessInstances(processId).subscribe({
      next: (instances) => {
        this.processInstances.set(instances ?? []);
        this.loadingInstances.set(false);
      },
      error: () => {
        this.processInstances.set([]);
        this.loadingInstances.set(false);
      },
    });
  }

  isSelectedInstance(instanceId: string): boolean {
    return this.process()?.id === instanceId;
  }

  onSelectInstance(instanceId: string): void {
    if (this.isSelectedInstance(instanceId)) {
      this.showInstanceSelector.set(false);
      return;
    }
    this.showInstanceSelector.set(false);
    this._router.navigate(['/admin', 'processes', instanceId]);
  }

  toggleInstanceSelector(): void {
    this.showInstanceSelector.update((v) => !v);
  }

  loadActions(page: number = 1, perPage: number = 10): void {
    const process = this.process();
    if (!process) return;

    this.loadingActions.set(true);

    const formValue = this.actionFilterForm.value;
    const actionDateRange: DateRange | null = formValue.action_date_range;
    const registrationDateRange: DateRange | null = formValue.registration_date_range;
    const alertSlug = formValue.alert_slug?.trim();
    const removedFilter = String(formValue.removed_from_judicial_branch ?? '').trim();

    const filters: ActionFilter = {
      action_date_from: actionDateRange?.from && actionDateRange.from.trim() ? actionDateRange.from : undefined,
      action_date_to: actionDateRange?.to && actionDateRange.to.trim() ? actionDateRange.to : undefined,
      registration_date_from:
        registrationDateRange?.from && registrationDateRange.from.trim() ? registrationDateRange.from : undefined,
      registration_date_to:
        registrationDateRange?.to && registrationDateRange.to.trim() ? registrationDateRange.to : undefined,
      alert_slug: alertSlug || undefined,
      search: formValue.search?.trim() || undefined,
      removed_from_judicial_branch:
        removedFilter === 'true' ? true : removedFilter === 'false' ? false : undefined,
      page,
      per_page: perPage,
    };

    Object.keys(filters).forEach((key) => {
      const value = filters[key as keyof ActionFilter];
      if (value === '' || value === null || value === undefined) {
        delete filters[key as keyof ActionFilter];
      }
    });

    this._processService.getProcessActions(process.id, filters).subscribe({
      next: (response) => {
        const rawActions = response.data ?? [];
        const actionMap = new Map<string, Action>();
        rawActions.forEach((a) => actionMap.set(a.id, a));

        const finalActions: Action[] = [];
        const groupedIds = new Set<string>();

        rawActions.forEach((a) => {
          if (groupedIds.has(a.id)) return;
          const actionText = a.action?.toLowerCase() || '';
          const isNotification =
            actionText.includes('fijacion') ||
            actionText.includes('notificacion') ||
            actionText.includes('notificación') ||
            actionText.includes('estado');

          if (isNotification && a.notified_action_id) {
            const auto = actionMap.get(a.notified_action_id);
            if (auto && auto.id !== a.id) {
              a.related_action = auto;
              groupedIds.add(auto.id);
            }
          }
          finalActions.push(a);
        });

        const filteredActions = finalActions.filter((a) => !groupedIds.has(a.id));
        this.actions.set(filteredActions);

        this.actionsPagination.set({
          current_page: response.current_page,
          per_page: response.per_page,
          total: response.total - groupedIds.size,
          last_page: Math.ceil((response.total - groupedIds.size) / response.per_page),
          from: response.from,
          to: Math.min(response.to, response.total - groupedIds.size),
        });

        this.loadingActions.set(false);
      },
      error: () => {
        this.actions.set([]);
        this.actionsPagination.set(null);
        this.loadingActions.set(false);
      },
    });
  }

  onSearchActions(): void {
    this.loadActions(1, this.actionsPagination()?.per_page || 10);
  }

  onResetActionFilters(): void {
    this.actionFilterForm.reset({
      action_date_range: null,
      registration_date_range: null,
      alert_slug: null,
      removed_from_judicial_branch: '',
      search: '',
    });
    this.loadActions(1, this.actionsPagination()?.per_page || 10);
  }

  onActionsPageChange(event: { page: number; perPage: number }): void {
    this.loadActions(event.page, event.perPage);
  }

  showToast(type: 'success' | 'error', message: string): void {
    this.toastType.set(type);
    this.toastMessage.set(message);
    this.toastVisible.set(true);
    setTimeout(() => this.toastVisible.set(false), 3000);
  }

  isProcessInactive(): boolean {
    const status = this.initialStatusLabel() || this.process()?.status_label;
    if (!status) return false;
    const statusLower = status.toLowerCase();
    return statusLower.includes('inactivo') || statusLower.includes('inactive');
  }

  getStatusClass(status: string): string {
    const statusLower = status.toLowerCase();

    if (statusLower.includes('inactivo') || statusLower.includes('inactive')) {
      return 'badge badge-error';
    }

    if (statusLower.includes('activo') || statusLower.includes('active')) {
      return 'badge badge-success';
    }

    return 'badge';
  }

  formatDate(dateString: string | null | undefined): string {
    if (!dateString) return '-';
    try {
      const date = new Date(dateString);
      if (isNaN(date.getTime())) return dateString;
      return date.toLocaleDateString('es-ES', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      });
    } catch {
      return dateString;
    }
  }

  formatDateSafe(value: string | null | undefined, kind: 'short' | 'shortDate' | 'onlyTime'): string {
    if (!value || !value.trim()) return '–';
    const trimmed = value.trim();
    const date = new Date(trimmed);

    if (!isNaN(date.getTime())) {
      if (kind === 'short') {
        return date.toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' });
      }
      if (kind === 'onlyTime') {
        return date.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit', hour12: true });
      }
      return date.toLocaleDateString('es-ES', { year: 'numeric', day: '2-digit', month: '2-digit' });
    }

    return kind === 'onlyTime' ? '' : trimmed;
  }

  public getRoleLabel(role: string | null | undefined): string {
    if (!role) return '';
    const r = role.toLowerCase();
    if (this.isPlaintiffType(r)) return 'DEMANDANTE';
    if (this.isDefendantType(r)) return 'DEMANDADO';
    return role.toUpperCase();
  }

  public isPlaintiffSubject(subject: Subject): boolean {
    return this.isPlaintiffType(subject.subject_type?.toLowerCase() ?? '');
  }

  public isDefendantSubject(subject: Subject): boolean {
    return this.isDefendantType(subject.subject_type?.toLowerCase() ?? '');
  }

  private isPlaintiffType(type: string): boolean {
    return type === 'plaintiff' || type.includes('demandante');
  }

  private isDefendantType(type: string): boolean {
    return type === 'defendant' || type.includes('demandado');
  }
}

