import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideTransloco, TranslocoLoader } from '@jsverse/transloco';
import { of } from 'rxjs';
import { CourtDirectoryDrawerComponent } from './court-directory-drawer.component';
import { parseFilingNumber } from '@app/core/utils/filing-number.util';

const ES_TRANSLATIONS = {
  courtDirectory: {
    seeMore: 'Ver más',
    close: 'Cerrar',
    deskCode: 'Código del despacho',
    currentDeskCode: 'Código del despacho actual',
    copyCode: 'Copiar código',
    deskExplainer: 'Esos primeros 12 dígitos identifican al juzgado. Son el código del despacho.',
    deskExplainerOverridden:
      'Este proceso cambió de despacho. El código superior corresponde al despacho actual; los primeros 12 dígitos del radicado corresponden al despacho de origen.',
    notInDirectory: 'Este despacho no está en el directorio de correos.',
    segments: {
      desk: 'Despacho',
      originDesk: 'Despacho de origen',
      year: 'Año',
      consecutive: 'Consecutivo',
      instance: 'Instancia',
    },
  },
  processDetail: {
    court: 'Despacho',
  },
};

class StaticTranslocoLoader implements TranslocoLoader {
  getTranslation() {
    return of(ES_TRANSLATIONS);
  }
}

describe('CourtDirectoryDrawerComponent', () => {
  const filingParts = parseFilingNumber('76001400300120240012300')!;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [CourtDirectoryDrawerComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideTransloco({
          config: {
            availableLangs: ['es'],
            defaultLang: 'es',
            reRenderOnLangChange: true,
          },
          loader: StaticTranslocoLoader,
        }),
      ],
    }).compileComponents();
  });

  it('uses default labels and filing desk code when resolvedDeskCode matches origin', () => {
    const fixture = TestBed.createComponent(CourtDirectoryDrawerComponent);
    fixture.componentRef.setInput('isOpen', true);
    fixture.componentRef.setInput('filing', filingParts);
    fixture.componentRef.setInput('resolvedDeskCode', '760014003001');
    fixture.detectChanges();

    const component = fixture.componentInstance;
    const host = fixture.nativeElement as HTMLElement;

    expect(component.effectiveDeskCode()).toBe('760014003001');
    expect(component.isDeskCodeOverridden()).toBeFalse();
    expect(host.querySelector('.drawer-code-line .drawer-kicker')?.textContent?.trim()).toBe(
      'Código del despacho',
    );
    expect(host.querySelector('.drawer-code')?.textContent?.trim()).toBe('760014003001');
    expect(host.querySelector('.drawer-code-block .drawer-hint')?.textContent?.trim()).toBe(
      ES_TRANSLATIONS.courtDirectory.deskExplainer,
    );
    expect(host.querySelector('.drawer-segments span')?.textContent?.trim()).toBe(
      `${filingParts.deskLabel} Despacho`,
    );

    const emittedCodes: string[] = [];
    component.copyCode.subscribe((code) => emittedCodes.push(code));
    (host.querySelector('.drawer-code-line button') as HTMLButtonElement).click();
    expect(emittedCodes).toEqual(['760014003001']);
  });

  it('shows current desk code and origin labels when resolvedDeskCode differs from origin', () => {
    const fixture = TestBed.createComponent(CourtDirectoryDrawerComponent);
    fixture.componentRef.setInput('isOpen', true);
    fixture.componentRef.setInput('filing', filingParts);
    fixture.componentRef.setInput('resolvedDeskCode', '760014303001');
    fixture.detectChanges();

    const component = fixture.componentInstance;
    const host = fixture.nativeElement as HTMLElement;

    expect(component.effectiveDeskCode()).toBe('760014303001');
    expect(component.isDeskCodeOverridden()).toBeTrue();
    expect(host.querySelector('.drawer-code-line .drawer-kicker')?.textContent?.trim()).toBe(
      'Código del despacho actual',
    );
    expect(host.querySelector('.drawer-code')?.textContent?.trim()).toBe('760014303001');
    expect(host.querySelector('.drawer-code-block .drawer-hint')?.textContent?.trim()).toBe(
      ES_TRANSLATIONS.courtDirectory.deskExplainerOverridden,
    );
    expect(host.querySelector('.drawer-segments span')?.textContent?.trim()).toBe(
      `${filingParts.deskLabel} Despacho de origen`,
    );

    const emittedCodes: string[] = [];
    component.copyCode.subscribe((code) => emittedCodes.push(code));
    (host.querySelector('.drawer-code-line button') as HTMLButtonElement).click();
    expect(emittedCodes).toEqual(['760014303001']);
  });
});
