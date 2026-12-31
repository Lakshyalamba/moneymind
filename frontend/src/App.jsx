import { BrowserRouter as Router, Navigate, Routes, Route, useLocation } from 'react-router-dom';
import LandingPage from './pages/LandingPage';
import Login from './features/auth/Login';
import Signup from './features/auth/Signup';
import AppLayout from './components/AppLayout';
import { lazy, Suspense, useLayoutEffect, useSyncExternalStore } from 'react';
import { browserAuth } from './utils/auth';
import { hostedPortfolio } from './utils/portfolioMode';
import './App.css';

const AIFloatingWidget = lazy(() => import('./features/ai/AIFloatingWidget'));
const ImportStatements = lazy(() => import('./features/imports/ImportStatements'));
const Accounts = lazy(() => import('./features/accounts/Accounts'));
const FinancialDigitalTwin = lazy(() => import('./features/simulation/FinancialDigitalTwin'));
const Dashboard = lazy(() => import('./features/analytics/Dashboard'));
const AddTransaction = lazy(() => import('./features/transactions/AddTransaction'));
const Transactions = lazy(() => import('./features/transactions/Transactions'));
const Profile = lazy(() => import('./features/auth/Profile'));
const Goals = lazy(() => import('./features/goals/Goals'));
const AIChat = lazy(() => import('./features/ai/AIChat'));
const RecurringTransactions = lazy(() => import('./features/subscriptions/RecurringTransactions'));
const Subscriptions = lazy(() => import('./features/subscriptions/Subscriptions'));
const NotificationsPage = lazy(() => import('./features/notifications/NotificationsPage'));

function AppContent() {
  const location = useLocation();
  const session = useSyncExternalStore(browserAuth.subscribe, browserAuth.getSnapshot);
  const sessionGeneration = useSyncExternalStore(browserAuth.subscribe, browserAuth.getGeneration);

  useLayoutEffect(() => {
    if (session !== 'checking' && !document.hidden) {
      document.documentElement.removeAttribute('data-session-paused');
    }
  }, [session, sessionGeneration]);

  const hideFloatingChat = ['/', '/login', '/signup', '/chat', '/dashboard', '/imports', '/simulator'].includes(location.pathname);

  return (
    <div className="App">
      <Suspense fallback={<p role="status">Loading page…</p>}>
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route path="/login" element={<Login />} />
          <Route path="/signup" element={hostedPortfolio ? <Navigate to="/login" replace /> : <Signup />} />
          <Route element={<AppLayout key={sessionGeneration} />}>
            <Route path="/dashboard" element={<Dashboard />} />
            <Route path="/simulator" element={<FinancialDigitalTwin />} />
            <Route path="/add-transaction" element={<AddTransaction />} />
            <Route path="/transactions" element={<Transactions />} />
            <Route path="/imports" element={<ImportStatements />} />
            <Route path="/accounts" element={<Accounts />} />
            <Route path="/profile" element={<Profile />} />
            <Route path="/goals" element={<Goals />} />
            <Route path="/chat" element={<AIChat />} />
            <Route path="/recurring" element={<RecurringTransactions />} />
            <Route path="/subscriptions" element={<Subscriptions />} />
            <Route path="/notifications" element={<NotificationsPage />} />
          </Route>
        </Routes>
      </Suspense>
      {(session === 'authenticated' || session === 'checking') && !hideFloatingChat && (
        <div data-protected-session hidden={session === 'checking'}>
          <Suspense fallback={null}><AIFloatingWidget key={sessionGeneration} /></Suspense>
        </div>
      )}
    </div>
  );
}

function App() {
  return (
    <Router>
      <AppContent />
    </Router>
  );
}

export default App;
