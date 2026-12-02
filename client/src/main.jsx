import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import AppShell from './components/AppShell.jsx';
import { Loading } from './components/ui.jsx';
import './index.css';
import { AuthProvider, useAuth } from './lib/auth.jsx';
import { ROLES } from '@skans/shared';
import { NAV, homeFor, modulesOf } from './nav.js';
import AccountsPage from './pages/AccountsPage.jsx';
import BooksPage from './pages/BooksPage.jsx';
import CampusesPage from './pages/CampusesPage.jsx';
import ChangePasswordPage from './pages/ChangePasswordPage.jsx';
import ComingSoonPage from './pages/ComingSoonPage.jsx';
import HomePage from './pages/HomePage.jsx';
import LoginPage from './pages/LoginPage.jsx';
import OwnerPage from './pages/OwnerPage.jsx';
import NewOrderPage from './pages/NewOrderPage.jsx';
import OrderPage from './pages/OrderPage.jsx';
import OrdersPage from './pages/OrdersPage.jsx';
import ReportsPage from './pages/ReportsPage.jsx';
import DepositsPage from './pages/DepositsPage.jsx';
import SettingsPage from './pages/SettingsPage.jsx';
import StaffPage from './pages/StaffPage.jsx';
import AccaBookingsPage from './pages/AccaBookingsPage.jsx';
import AccaNewPage from './pages/AccaNewPage.jsx';
import AccaPapersPage from './pages/AccaPapersPage.jsx';
import ScrapBookingsPage from './pages/ScrapBookingsPage.jsx';
import ScrapNewPage from './pages/ScrapNewPage.jsx';
import CanteenBookingsPage from './pages/CanteenBookingsPage.jsx';
import CanteenMonthlyPage from './pages/CanteenMonthlyPage.jsx';
import CanteenNewPage from './pages/CanteenNewPage.jsx';
import CanteensPage from './pages/CanteensPage.jsx';
import CbeBookingsPage from './pages/CbeBookingsPage.jsx';
import CbeNewPage from './pages/CbeNewPage.jsx';
import CbePapersPage from './pages/CbePapersPage.jsx';
import ShortBookingsPage from './pages/ShortBookingsPage.jsx';
import ShortCoursesPage from './pages/ShortCoursesPage.jsx';
import ShortNewPage from './pages/ShortNewPage.jsx';

const PAGES = {
  '/home': HomePage,
  '/campuses': CampusesPage,
  '/new-order': NewOrderPage,
  '/orders': OrdersPage,
  '/staff': StaffPage,
  '/accounts': AccountsPage,
  '/owner': OwnerPage,
  '/books': BooksPage,
  '/settings': SettingsPage,
  '/deposits': DepositsPage,
  '/reports': ReportsPage,
  '/short/new': ShortNewPage,
  '/short/bookings': ShortBookingsPage,
  '/short/courses': ShortCoursesPage,
  '/acca/new': AccaNewPage,
  '/acca/bookings': AccaBookingsPage,
  '/acca/papers': AccaPapersPage,
  '/cbe/new': CbeNewPage,
  '/cbe/bookings': CbeBookingsPage,
  '/cbe/papers': CbePapersPage,
  '/canteen/new': CanteenNewPage,
  '/canteen/bookings': CanteenBookingsPage,
  '/canteen/canteens': CanteensPage,
  '/canteen/monthly': CanteenMonthlyPage,
  '/scrap/new': ScrapNewPage,
  '/scrap/bookings': ScrapBookingsPage,
};

// Hiding links is only for convenience: the server checks every request.
function Allowed({ roles, module, anyModule, children }) {
  const { user } = useAuth();
  const mine = modulesOf(user);
  const ok =
    roles.includes(user.role) &&
    (!module || mine.includes(module)) &&
    (!anyModule || anyModule.some((k) => mine.includes(k)));
  return ok ? children : <Navigate to={homeFor(user)} replace />;
}

function AppRoutes() {
  const { loading, user } = useAuth();
  const location = useLocation();
  if (loading) return <Loading label="Starting…" />;
  if (!user)
    return location.pathname === '/login' ? (
      <LoginPage />
    ) : (
      <Navigate to="/login" replace state={{ from: location.pathname }} />
    );
  if (user.mustChangePassword) return <ChangePasswordPage forced />;

  return (
    <Routes>
      <Route path="/login" element={<Navigate to={homeFor(user)} replace />} />
      <Route element={<AppShell />}>
        <Route index element={<Navigate to={homeFor(user)} replace />} />
        {NAV.map((n) => {
          const Page = n.soon ? null : PAGES[n.to];
          return (
            <Route
              key={n.to}
              path={n.to}
              element={
                <Allowed roles={n.roles} module={n.module} anyModule={n.anyModule}>
                  {Page ? <Page /> : <ComingSoonPage title={n.label} phase={n.soon} />}
                </Allowed>
              }
            />
          );
        })}
        <Route
          path="/orders/:id"
          element={
            <Allowed roles={[ROLES.STAFF, ROLES.CAMPUS_ADMIN, ROLES.ACCOUNTANT]} module="books">
              <OrderPage />
            </Allowed>
          }
        />
        <Route path="/password" element={<ChangePasswordPage />} />
        <Route path="*" element={<Navigate to={homeFor(user)} replace />} />
      </Route>
    </Routes>
  );
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
);
