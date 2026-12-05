import { createRootRoute, createRoute, createRouter } from '@tanstack/react-router';
import { Layout } from './components/Layout.tsx';
import { ClientsPage } from './pages/ClientsPage.tsx';
import { HomePage } from './pages/HomePage.tsx';
import { InvoicePage } from './pages/InvoicePage.tsx';
import { NewInvoicePage } from './pages/NewInvoicePage.tsx';
import { SchedulesPage } from './pages/SchedulesPage.tsx';
import { SettingsPage } from './pages/SettingsPage.tsx';

const root = createRootRoute({ component: Layout });
const routes = [
  createRoute({ getParentRoute: () => root, path: '/', component: HomePage }),
  createRoute({ getParentRoute: () => root, path: '/invoices/new', component: NewInvoicePage }),
  createRoute({ getParentRoute: () => root, path: '/invoices/$id', component: InvoicePage }),
  createRoute({ getParentRoute: () => root, path: '/schedules', component: SchedulesPage }),
  createRoute({ getParentRoute: () => root, path: '/clients', component: ClientsPage }),
  createRoute({ getParentRoute: () => root, path: '/settings', component: SettingsPage }),
];

export const router = createRouter({ routeTree: root.addChildren(routes), defaultPreload: 'intent' });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
