import '../../styles/dashboard.css';
import { useState, useEffect } from 'react';
import { 
  FaBell, 
  FaCheck, 
  FaCheckDouble, 
  FaTrash, 
  FaExclamationTriangle, 
  FaExclamationCircle, 
  FaCalendarAlt, 
  FaCreditCard, 
  FaBullseye,
  FaSpinner
} from 'react-icons/fa';
import { apiRequest, API_BASE_URL } from '../../utils/auth';
import '../../styles/dashboard.css';

function NotificationsPage() {
  const [notifications, setNotifications] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [actionLoading, setActionLoading] = useState(false);

  const fetchNotifications = async (refresh = false) => {
    setLoading(true);
    setError(null);
    try {
      const response = refresh
        ? await apiRequest(`${API_BASE_URL}/api/notifications/refresh`, { method: 'POST' })
        : await apiRequest(`${API_BASE_URL}/api/notifications`);
      if (response.ok) {
        const data = await response.json();
        setNotifications(data);
      } else {
        setError('Failed to fetch notifications');
      }
    } catch (err) {
      setError('Network error. Failed to load notifications.');
    } finally {
      setLoading(false);
    }
  };

  const handleMarkAsRead = async (id) => {
    try {
      const response = await apiRequest(`${API_BASE_URL}/api/notifications/${id}/read`, {
        method: 'PUT'
      });
      if (response.ok) {
        setNotifications(prev =>
          prev.map(n => n.id === id ? { ...n, isRead: true } : n)
        );
      }
    } catch (err) {
      console.error('Error marking as read:', err);
    }
  };

  const handleMarkAllRead = async () => {
    setActionLoading(true);
    try {
      const response = await apiRequest(`${API_BASE_URL}/api/notifications/read-all`, {
        method: 'PUT'
      });
      if (response.ok) {
        setNotifications(prev => prev.map(n => ({ ...n, isRead: true })));
      }
    } catch (err) {
      console.error('Error marking all as read:', err);
    } finally {
      setActionLoading(false);
    }
  };

  const handleDelete = async (id) => {
    try {
      const response = await apiRequest(`${API_BASE_URL}/api/notifications/${id}`, {
        method: 'DELETE'
      });
      if (response.ok) {
        setNotifications(prev => prev.filter(n => n.id !== id));
      }
    } catch (err) {
      console.error('Error deleting notification:', err);
    }
  };

  const handleClearAll = async () => {
    if (!window.confirm('Are you sure you want to clear all notifications?')) return;
    setActionLoading(true);
    try {
      const response = await apiRequest(`${API_BASE_URL}/api/notifications`, {
        method: 'DELETE'
      });
      if (response.ok) {
        setNotifications([]);
      }
    } catch (err) {
      console.error('Error clearing notifications:', err);
    } finally {
      setActionLoading(false);
    }
  };

  useEffect(() => {
    fetchNotifications();
  }, []);

  const getIcon = (type) => {
    switch (type) {
      case 'budget_exceeded':
        return <FaExclamationCircle style={{ color: 'var(--danger)' }} />;
      case 'budget_warning':
        return <FaExclamationTriangle style={{ color: 'var(--warning)' }} />;
      case 'upcoming_recurring':
        return <FaCalendarAlt style={{ color: 'var(--accent)' }} />;
      case 'upcoming_subscription':
        return <FaCreditCard style={{ color: 'var(--intelligence)' }} />;
      case 'goal_milestone':
        return <FaBullseye style={{ color: 'var(--success)' }} />;
      case 'unusual_spending':
        return <FaExclamationTriangle style={{ color: 'var(--warning)' }} />;
      default:
        return <FaBell style={{ color: 'var(--text-muted)' }} />;
    }
  };

  return (
    <div className="dashboard-content-container">
      {/* Header Panel */}
      <div className="content-header">
        <div className="welcome-section">
          <h1>Alerts</h1>
          <p>Important budget forecasts, recurring bills, and spending anomalies</p>
        </div>
        <div className="filter-controls" style={{ gap: '1rem', border: 'none', background: 'transparent', boxShadow: 'none', padding: 0 }}>
          <button type="button" className="panel-header-action-btn" onClick={() => fetchNotifications(true)} disabled={loading}>
            Check for alerts
          </button>
          {notifications.length > 0 && (
            <>
              <button 
                className="panel-header-action-btn" 
                onClick={handleMarkAllRead} 
                disabled={actionLoading}
                style={{ background: 'var(--surface-raised)', color: 'var(--accent)', border: 'var(--border)' }}
              >
                <FaCheckDouble /> Mark All Read
              </button>
              <button 
                className="panel-header-action-btn" 
                onClick={handleClearAll} 
                disabled={actionLoading}
                style={{ background: 'var(--danger-soft)', color: 'var(--danger)', border: 'var(--border)' }}
              >
                <FaTrash /> Clear All
              </button>
            </>
          )}
        </div>
      </div>

      {/* Main List */}
      {loading ? (
        <div className="analytics-inner-loading">
          <div className="analytics-spinner" />
          <p>Loading alerts list...</p>
        </div>
      ) : error ? (
        <div className="analytics-error-card">
          <FaExclamationCircle className="error-icon" />
          <p>{error}</p>
          <button onClick={() => fetchNotifications()} className="retry-btn">Retry</button>
        </div>
      ) : notifications.length === 0 ? (
        <div className="analytics-dashboard-loading" style={{ padding: '6rem 2rem' }}>
          <FaBell style={{ fontSize: '3rem', color: 'var(--accent)', marginBottom: '1rem' }} />
          <h3>All Caught Up!</h3>
          <p>No new budget warnings or upcoming subscription alerts found.</p>
        </div>
      ) : (
        <div className="dashboard-subpanel-card" style={{ maxWidth: '800px', margin: '0 auto' }}>
          <h3>Alerts History ({notifications.length})</h3>
          <div className="panel-content-list" style={{ marginTop: '1rem' }}>
            {notifications.map(notif => (
              <div 
                key={notif.id} 
                className={`configured-budget-row ${notif.isRead ? 'read' : 'unread'}`} 
                style={{ 
                  padding: '1.25rem', 
                  display: 'flex', 
                  gap: '1rem', 
                  alignItems: 'flex-start',
                  background: notif.isRead ? 'var(--surface-raised)' : 'var(--surface)',
                  borderLeft: notif.isRead ? '4px solid #e2e8f0' : '4px solid #0f766e',
                  boxShadow: notif.isRead ? 'none' : '0 2px 8px rgba(15, 118, 110, 0.04)'
                }}
              >
                <div style={{ fontSize: '1.25rem', marginTop: '0.15rem' }}>
                  {getIcon(notif.type)}
                </div>
                
                <div style={{ flex: 1 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.25rem' }}>
                    <h4 style={{ 
                      margin: 0, 
                      fontSize: '0.98rem', 
                      color: 'var(--text)',
                      fontWeight: notif.isRead ? '600' : '700'
                    }}>
                      {notif.title}
                    </h4>
                    <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
                      {new Date(notif.createdAt).toLocaleDateString('en-IN', { 
                        month: 'short', 
                        day: 'numeric', 
                        hour: '2-digit', 
                        minute: '2-digit' 
                      })}
                    </span>
                  </div>
                  <p style={{ margin: 0, fontSize: '0.85rem', color: 'var(--text-muted)', lineHeight: 1.4 }}>
                    {notif.message}
                  </p>
                </div>

                <div style={{ display: 'flex', gap: '0.5rem', alignSelf: 'center' }}>
                  {!notif.isRead && (
                    <button 
                      onClick={() => handleMarkAsRead(notif.id)}
                      className="delete-budget-btn"
                      style={{ color: 'var(--accent)', padding: '0.25rem' }}
                      title="Mark as Read"
                    >
                      <FaCheck />
                    </button>
                  )}
                  <button 
                    onClick={() => handleDelete(notif.id)}
                    className="delete-budget-btn"
                    style={{ color: 'var(--danger)', padding: '0.25rem' }}
                    title="Delete Alert"
                  >
                    <FaTrash />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export default NotificationsPage;
