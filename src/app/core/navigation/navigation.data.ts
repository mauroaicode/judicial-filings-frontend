import { NavigationItem } from '@app/core/models/navigation/navigation-item.model';

/**
 * Default navigation items
 * This will be filtered by roles in the navigation service
 */
export const DEFAULT_NAVIGATION: NavigationItem[] = [
  {
    id: 'dashboard',
    title: 'navigation.dashboard',
    type: 'basic',
    icon: 'dashboard',
    link: '/admin/dashboard',
  },
  {
    id: 'processes',
    title: 'navigation.processes',
    type: 'basic',
    icon: 'processes',
    link: '/admin/processes',
  },
  {
    id: 'manual-registrations',
    title: 'navigation.manualRegistrations',
    type: 'basic',
    icon: 'manualRegistrations',
    link: '/admin/manual-registrations',
  },
  {
    id: 'organizations',
    title: 'navigation.clients',
    type: 'basic',
    icon: 'clients',
    link: '/admin/organizations',
  },
  {
    id: 'import-history',
    title: 'navigation.importHistory',
    type: 'basic',
    icon: 'importHistory',
    link: '/admin/import-history',
  },
  {
    id: 'export-history',
    title: 'navigation.exportHistory',
    type: 'basic',
    icon: 'exportHistory',
    link: '/admin/export-history',
  },
  {
    id: 'judicial-sync',
    title: 'navigation.judicialSync',
    type: 'basic',
    icon: 'judicialSync',
    link: '/admin/judicial-sync',
  },
  {
    id: 'directorio-despachos',
    title: 'navigation.courtDirectory',
    type: 'basic',
    icon: 'courtDirectory',
    link: '/admin/directorio-despachos',
  },
  {
    id: 'court-directory',
    title: 'navigation.courtDirectorySync',
    type: 'basic',
    icon: 'courtDirectorySync',
    link: '/admin/court-directory',
  },
  {
    id: 'digest-packages',
    title: 'navigation.digestPackages',
    type: 'basic',
    icon: 'digestPackages',
    link: '/admin/digest-packages',
  },
  {
    id: 'notification-digests',
    title: 'navigation.notificationDigests',
    type: 'basic',
    icon: 'notificationDigests',
    link: '/admin/notification-digests',
  },
  {
    id: 'presence',
    title: 'navigation.presence',
    type: 'basic',
    icon: 'presence',
    link: '/admin/presence',
  },
  // More items will be added here as needed
];

