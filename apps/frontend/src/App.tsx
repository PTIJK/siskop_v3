import { lazy, Suspense, useLayoutEffect } from "react";
import { Navigate, Route, BrowserRouter, Routes, useLocation } from "react-router-dom";
import { ErrorBoundary } from "@/components/shared/ErrorBoundary";
import { RequireMultiUnit } from "@/components/shared/RequireMultiUnit";
import { onboardingRoutes } from "@/features/onboarding/routes";
import { syncRouteTheme } from "@/lib/theme";

/** Marketing pages stay light; app pages follow the saved theme. Runs before paint. */
function RouteTheme() {
  const { pathname } = useLocation();
  useLayoutEffect(() => syncRouteTheme(pathname), [pathname]);
  return null;
}
const HandoffPage = lazy(() => import("@/features/tenant-access/HandoffPage"));
const InvitePage = lazy(() => import("@/features/tenant-access/InvitePage"));
const PublicRegistrationPage = lazy(() =>
  import("@/features/self-registration/PublicRegistrationPage").then((module) => ({
    default: module.PublicRegistrationPage
  }))
);
const LoginPage = lazy(() => import("@/pages/LoginPage"));
const AppLayout = lazy(() =>
  import("@/components/layout/AppLayout").then((module) => ({ default: module.AppLayout }))
);
const DashboardPage = lazy(() =>
  import("@/pages/dashboard/DashboardPage").then((module) => ({ default: module.DashboardPage }))
);
const MembersPage = lazy(() =>
  import("@/pages/members/MembersPage").then((module) => ({ default: module.MembersPage }))
);
const MemberFormPage = lazy(() =>
  import("@/pages/members/MemberFormPage").then((module) => ({ default: module.MemberFormPage }))
);
const MemberDetailPage = lazy(() =>
  import("@/pages/members/MemberDetailPage").then((module) => ({ default: module.MemberDetailPage }))
);
const TellerCashPage = lazy(() =>
  import("@/pages/teller-cash/TellerCashPage").then(module => ({ default: module.TellerCashPage }))
);
const SavingsPage = lazy(() =>
  import("@/pages/savings/SavingsPage").then((module) => ({ default: module.SavingsPage }))
);
const NewSavingPage = lazy(() =>
  import("@/pages/savings/NewSavingPage").then((module) => ({ default: module.NewSavingPage }))
);
const SavingDetailPage = lazy(() =>
  import("@/pages/savings/SavingDetailPage").then((module) => ({ default: module.SavingDetailPage }))
);
const LoansDashboardPage = lazy(() =>
  import("@/pages/loans/LoansDashboardPage").then((module) => ({ default: module.LoansDashboardPage }))
);
const NewLoanPage = lazy(() =>
  import("@/pages/loans/NewLoanPage").then((module) => ({ default: module.NewLoanPage }))
);
const LoanDetailPage = lazy(() =>
  import("@/pages/loans/LoanDetailPage").then((module) => ({ default: module.LoanDetailPage }))
);
const OverduePage = lazy(() =>
  import("@/pages/loans/OverduePage").then((module) => ({ default: module.OverduePage }))
);
const PiutangAnggotaPage = lazy(() =>
  import("@/pages/piutang/PiutangAnggotaPage").then((module) => ({ default: module.PiutangAnggotaPage }))
);
const MarketPage = lazy(() =>
  import("@/pages/market/MarketPage").then((module) => ({ default: module.MarketPage }))
);
const ConfigPage = lazy(() =>
  import("@/pages/config/ConfigPage").then((module) => ({ default: module.ConfigPage }))
);
const ExcelImportPage = lazy(() => import("@/pages/config/ExcelImportPage"));
const SubscriptionPage = lazy(() =>
  import("@/pages/config/SubscriptionPage").then((module) => ({ default: module.SubscriptionPage }))
);
const YearClosePage = lazy(() =>
  import("@/pages/journal/YearClosePage").then((module) => ({ default: module.YearClosePage }))
);
const ManualJournalPage = lazy(() =>
  import("@/pages/journal/ManualJournalPage").then((module) => ({ default: module.ManualJournalPage }))
);
const ExpensesPage = lazy(() =>
  import("@/pages/expenses/ExpensesPage").then((module) => ({ default: module.ExpensesPage }))
);
const ProfilePage = lazy(() =>
  import("@/pages/profile/ProfilePage").then((module) => ({ default: module.ProfilePage }))
);
const ReportsPage = lazy(() =>
  import("@/pages/reports/ReportsPage").then((module) => ({ default: module.ReportsPage }))
);
const RegulatoryReportsPage = lazy(() =>
  import("@/pages/reports/RegulatoryReportsPage").then((module) => ({
    default: module.RegulatoryReportsPage
  }))
);
const PortfolioQualityPage = lazy(() =>
  import("@/pages/reports/PortfolioQualityPage").then((module) => ({ default: module.PortfolioQualityPage }))
);
const AccountingBooksPage = lazy(() =>
  import("@/pages/reports/AccountingBooksPage").then((module) => ({ default: module.AccountingBooksPage }))
);
const LaporanPasarPage = lazy(() =>
  import("@/pages/reports/LaporanPasarPage").then((module) => ({ default: module.LaporanPasarPage }))
);
const PlatformDashboardPage = lazy(() =>
  import("@/pages/platform/PlatformDashboardPage").then((module) => ({ default: module.PlatformDashboardPage }))
);
const PlatformTenantsPage = lazy(() =>
  import("@/pages/platform/PlatformTenantsPage").then((module) => ({ default: module.PlatformTenantsPage }))
);
const PlatformMigrationPage = lazy(() =>
  import("@/pages/platform/PlatformMigrationPage").then((module) => ({ default: module.PlatformMigrationPage }))
);
const KopkarRatPublishPage = lazy(() =>
  import("@/pages/reports/KopkarRatPublishPage").then((module) => ({ default: module.KopkarRatPublishPage }))
);
const KopkarRatArchivePage = lazy(() =>
  import("@/pages/reports/KopkarRatArchivePage").then((module) => ({ default: module.KopkarRatArchivePage }))
);
const PlatformPricingPage = lazy(() =>
  import("@/pages/platform/PlatformPricingPage").then((module) => ({ default: module.PlatformPricingPage }))
);
const PlatformInvoicesPage = lazy(() =>
  import("@/pages/platform/PlatformInvoicesPage").then((module) => ({ default: module.PlatformInvoicesPage }))
);
const PlatformPartnersPage = lazy(() =>
  import("@/pages/platform/PlatformPartnersPage").then((module) => ({ default: module.PlatformPartnersPage }))
);
const PlatformPartnerDetailPage = lazy(() =>
  import("@/pages/platform/PlatformPartnerDetailPage").then((module) => ({ default: module.PlatformPartnerDetailPage }))
);
const PlatformPayoutsPage = lazy(() =>
  import("@/pages/platform/PlatformPayoutsPage").then((module) => ({ default: module.PlatformPayoutsPage }))
);
const PlatformAdminsPage = lazy(() =>
  import("@/pages/platform/PlatformAdminsPage").then((module) => ({ default: module.PlatformAdminsPage }))
);
const UnitsPage = lazy(() =>
  import("@/pages/ksu/UnitsPage").then((module) => ({ default: module.UnitsPage }))
);
const TokoPage = lazy(() =>
  import("@/pages/ksu/TokoPage").then((module) => ({ default: module.TokoPage }))
);
const ConsolidatedReportPage = lazy(() =>
  import("@/pages/ksu/ConsolidatedReportPage").then((module) => ({ default: module.ConsolidatedReportPage }))
);
const MemberStatementPage = lazy(() =>
  import("@/pages/ksu/MemberStatementPage").then((module) => ({ default: module.MemberStatementPage }))
);
const UnitLayout = lazy(() =>
  import("@/pages/ksu/UnitLayout").then((module) => ({ default: module.UnitLayout }))
);
const ProductsPage = lazy(() =>
  import("@/pages/konsumen/ProductsPage").then((module) => ({ default: module.ProductsPage }))
);
const StockPage = lazy(() =>
  import("@/pages/konsumen/StockPage").then((module) => ({ default: module.StockPage }))
);
const POSPage = lazy(() =>
  import("@/pages/konsumen/POSPage").then((module) => ({ default: module.POSPage }))
);
const PPOBPage = lazy(() =>
  import("@/pages/konsumen/PPOBPage").then((module) => ({ default: module.PPOBPage }))
);
const SalesReportPage = lazy(() =>
  import("@/pages/konsumen/SalesReportPage").then((module) => ({ default: module.SalesReportPage }))
);

export default function App() {
  return (
    <ErrorBoundary>
      {/* startTransition keeps the current page on screen while the next lazy page loads,
          instead of blanking to the Suspense fallback on every navigation. */}
      <BrowserRouter future={{ v7_startTransition: true }}>
        <RouteTheme />
        <Suspense
          fallback={
            <div role='status' className='p-8'>
              Memuat NexCoop…
            </div>
          }
        >
          <Routes>
            {onboardingRoutes(<LoginPage />)}
            <Route path="/auth/start" element={<HandoffPage mode="start" />} />
            <Route path="/auth/authorize" element={<HandoffPage mode="authorize" />} />
            <Route path="/auth/callback" element={<HandoffPage mode="callback" />} />
            <Route path="/auth/logout" element={<HandoffPage mode="logout" />} />
            <Route path="/invite" element={<InvitePage />} />

            {/* Public QR self-registration — no AppLayout, tenant resolved
                from :tenantSlug in the URL only, same as the backend's
                POST /api/public/register/:tenantSlug. */}
            <Route path='/daftar/:tenantSlug' element={<PublicRegistrationPage />} />

            <Route element={<AppLayout />}>
              <Route path='/dashboard' element={<DashboardPage />} />

              <Route path='/members' element={<MembersPage />} />
              <Route path='/members/new' element={<MemberFormPage />} />
              <Route path='/members/:id' element={<MemberDetailPage />} />
              <Route path='/members/:id/edit' element={<MemberFormPage />} />

              <Route path='/kas-teller' element={<TellerCashPage />} />
              <Route path='/savings' element={<SavingsPage />} />
              <Route path='/savings/new' element={<NewSavingPage />} />
              <Route path='/savings/:id' element={<SavingDetailPage />} />

              {/* /loans/overdue and /loans/new must precede /loans/:id */}
              <Route path='/loans' element={<LoansDashboardPage />} />
              <Route path='/loans/overdue' element={<OverduePage />} />
              <Route path='/loans/new' element={<NewLoanPage />} />
              <Route path='/loans/:id' element={<LoanDetailPage />} />

              {/* Tenant-wide, not unit-scoped — see MemberCreditRepayment's
                  schema comment; same tier as /loans, not nested under
                  /ksu/units/:unitId even though the credit originates at the
                  Konsumen/Toko unit's POS. */}
              <Route path='/piutang' element={<PiutangAnggotaPage />} />

              {/* Koperasi pasar plan F3 — tenant-wide like /piutang above, not
                  nested under /ksu/units/:unitId: a market's JASA unit is
                  auto-resolved server-side, never chosen through a unit picker. */}
              <Route path='/market' element={<MarketPage />} />

              <Route path='/reports' element={<ReportsPage />} />
              <Route path='/reports/arsip-rat' element={<KopkarRatArchivePage />} />
              <Route path='/reports/arsip-rat/terbitkan' element={<KopkarRatPublishPage />} />
              <Route path='/reports/regulatory' element={<RegulatoryReportsPage />} />
              <Route path='/reports/pasar' element={<LaporanPasarPage />} />
              <Route path='/reports/accounting' element={<AccountingBooksPage />} />
              <Route path='/reports/portfolio' element={<PortfolioQualityPage />} />

              <Route path='/expenses' element={<ExpensesPage />} />
              <Route path='/journal/new' element={<ManualJournalPage />} />
              <Route path='/journal/close' element={<YearClosePage />} />

              <Route path='/config' element={<ConfigPage />} />
              <Route path='/impor-excel' element={<ExcelImportPage />} />
              <Route path='/impor-excel/:id' element={<ExcelImportPage />} />
              <Route path='/langganan' element={<SubscriptionPage />} />
              <Route path='/profile' element={<ProfilePage />} />

              {/* KSU (multi-unit) routes — reachable only when the tenant has
                  2+ active CooperativeUnits (RequireMultiUnit reads the same
                  useIsMultiUnit() hook Sidebar.tsx uses for its nav items),
                  never based on a tenant "type". */}
              <Route
                path='/ksu/units'
                element={
                  <RequireMultiUnit>
                    <UnitsPage />
                  </RequireMultiUnit>
                }
              />
              {/* Not RequireMultiUnit-gated, unlike /ksu/units above: a
                  tenant whose only CooperativeUnit is a Toko still needs to
                  reach it, and gating on units.length > 1 here would strand
                  every single-unit Konsumen tenant with no nav path to their
                  own store (CLAUDE.md rule 2b — unit count is never a type
                  gate). See TokoPage.tsx and Sidebar.tsx's Unit Usaha tree. */}
              <Route path='/ksu/toko' element={<TokoPage />} />
              <Route
                path='/ksu/report'
                element={
                  <RequireMultiUnit>
                    <ConsolidatedReportPage />
                  </RequireMultiUnit>
                }
              />
              <Route
                path='/ksu/members/:memberId/statement'
                element={
                  <RequireMultiUnit>
                    <MemberStatementPage />
                  </RequireMultiUnit>
                }
              />

              {/* Per-unit detail shell — NOT gated by RequireMultiUnit: any
                  tenant with at least one unit can view that unit's own detail
                  page, single-unit or not. The KONSUMEN-type tab gate (Produk/
                  Stok only shown for a KONSUMEN-type unit) lives inside
                  UnitLayout itself, per-unit, a different axis from the
                  tenant-level isMultiUnit gate above. */}
              <Route path='/ksu/units/:unitId' element={<UnitLayout />}>
                <Route path='products' element={<ProductsPage />} />
                <Route path='stock' element={<StockPage />} />
                <Route path='pos' element={<POSPage />} />
                <Route path='ppob' element={<PPOBPage />} />
                <Route path='report' element={<SalesReportPage />} />
              </Route>

              <Route path='/platform/dashboard' element={<PlatformDashboardPage />} />
              <Route path='/platform/tenants' element={<PlatformTenantsPage />} />
              <Route path='/platform/migration' element={<PlatformMigrationPage />} />
              <Route path='/platform/migration/kopkar-rat' element={<KopkarRatArchivePage platform />} />
              <Route path='/platform/pricing' element={<PlatformPricingPage />} />
              <Route path='/platform/invoices' element={<PlatformInvoicesPage />} />
              <Route path='/platform/partners' element={<PlatformPartnersPage />} />
              <Route path='/platform/partners/:id' element={<PlatformPartnerDetailPage />} />
              <Route path='/platform/payouts' element={<PlatformPayoutsPage />} />
              <Route path='/platform/admins' element={<PlatformAdminsPage />} />
            </Route>

            {import.meta.env.DEV ? (
              <>
                <Route
                  path='/dev/platform-demo'
                  element={
                    <div className='min-h-screen'>
                      <div className='mx-auto max-w-[1360px] p-6'>
                        <PlatformDashboardPage forceDemo />
                      </div>
                    </div>
                  }
                />
                <Route
                  path='/dev/tenant-demo'
                  element={
                    <div className='min-h-screen'>
                      <div className='mx-auto max-w-[1360px] p-6'>
                        <DashboardPage forceDemo />
                      </div>
                    </div>
                  }
                />
              </>
            ) : null}
            <Route path='*' element={<Navigate to='/' replace />} />
          </Routes>
        </Suspense>
      </BrowserRouter>
    </ErrorBoundary>
  );
}
