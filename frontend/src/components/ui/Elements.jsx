import { useEffect, useRef } from 'react';
import { FiActivity } from 'react-icons/fi';
import { Link } from 'react-router-dom';

export function Brand({ to = '/' }) {
  return <Link className="mm-brand" to={to} aria-label="MoneyMind AI">
    <span className="mm-brand-mark"><FiActivity aria-hidden="true" /></span>
    <span>MoneyMind <small>AI</small></span>
  </Link>;
}

export function PageHeading({ title, subtitle, children }) {
  return <header className="mm-heading">
    <div><h1>{title}</h1>{subtitle && <p>{subtitle}</p>}</div>
    {children && <div className="mm-heading-actions">{children}</div>}
  </header>;
}

export function Badge({ tone, children }) {
  return <span className={tone ? 'mm-badge mm-badge--' + tone : 'mm-badge'}>{children}</span>;
}

export function Notice({ tone, children, status = false }) {
  return <div className={tone ? 'mm-notice mm-notice--' + tone : 'mm-notice'}
    role={status ? 'status' : tone === 'error' ? 'alert' : undefined}>{children}</div>;
}

export function EmptyState({ children }) {
  return <p className="mm-empty">{children}</p>;
}

export function Dialog({ titleId, label, onDismiss, children, className = '' }) {
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    const focused = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (focused?.isConnected) focused.focus();
    };
  }, []);
  return <dialog ref={ref} className={'mm-dialog ' + className} aria-labelledby={titleId} aria-label={label}
    onCancel={event => { event.preventDefault(); onDismiss(); }}>
    {children}
  </dialog>;
}
