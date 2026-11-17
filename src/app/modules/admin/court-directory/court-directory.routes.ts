import { Routes } from '@angular/router';
import { CourtDirectoryComponent } from './court-directory.component';

export default [
  {
    path: '',
    component: CourtDirectoryComponent,
    data: { title: 'courtDirectorySync.title' },
  },
] as Routes;
