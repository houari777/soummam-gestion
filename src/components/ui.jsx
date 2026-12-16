import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Inbox } from 'lucide-react';
import { translateKey } from '../lib/i18n.js';

/* Small shared Mizan components. Visual rules live in src/theme.css. */

export function Badge({ tone = 'neutral', children }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

export function EmptyState({ children }) {
  return (
    <p className="purchase-empty" role="status">
      <Inbox size={22} aria-hidden="true" style={{ display: 'block', margin: '0 auto 8px' }} />
      {children}
    </p>
  );
}

/**
 * Accessible confirmation dialog replacing window.confirm for destructive
 * actions. The confirm button names the action itself, never just "OK".
 */
export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel,
  cancelLabel,
  onConfirm,
  onCancel,
}) {
  const cancelRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    cancelRef.current?.focus();
    const onKey = (event) => {
      if (event.key === 'Escape') onCancel();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onCancel]);

  if (!open) return null;
  return (
    <div className="mizan-dialog-backdrop" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onCancel();
    }}>
      <div className="mizan-dialog" role="alertdialog" aria-modal="true" aria-labelledby="mizan-dialog-title" aria-describedby="mizan-dialog-message">
        <div className="mizan-dialog-icon"><AlertTriangle size={24} aria-hidden="true" /></div>
        <h2 id="mizan-dialog-title">{title}</h2>
        <p id="mizan-dialog-message">{message}</p>
        <div className="mizan-dialog-actions">
          <button type="button" className="secondary-btn" ref={cancelRef} onClick={onCancel}>
            {cancelLabel}
          </button>
          <button type="button" className="mizan-btn-danger" onClick={onConfirm}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Documented-cancellation dialog: a reason is mandatory, the confirm button
 * names the cancellation, and the copy explains the record is kept, not
 * deleted. Used for invoices, payments, orders, stock movements, returns.
 */
export function CancelDialog({
  open,
  title,
  message,
  confirmLabel,
  cancelLabel,
  reasonLabel,
  reasonPlaceholder,
  language = 'ar',
  onConfirm,
  onCancel,
}) {
  // Critical copy by explicit key, never by literal-text matching.
  const cancelText = cancelLabel || translateKey('common.cancel', language);
  const reasonText = reasonLabel || translateKey('cancel.reasonLabel', language);
  const reasonHint = reasonPlaceholder || translateKey('cancel.reasonPlaceholder', language);
  const [reason, setReason] = useState('');
  const reasonRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    setReason('');
    reasonRef.current?.focus();
    const onKey = (event) => {
      if (event.key === 'Escape') onCancel();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onCancel]);

  if (!open) return null;
  const ready = reason.trim().length >= 3;
  return (
    <div className="mizan-dialog-backdrop" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onCancel();
    }}>
      <div className="mizan-dialog" role="alertdialog" aria-modal="true" aria-labelledby="mizan-cancel-title">
        <div className="mizan-dialog-icon"><AlertTriangle size={24} aria-hidden="true" /></div>
        <h2 id="mizan-cancel-title">{title}</h2>
        <p>{message}</p>
        <p className="cancel-keep-note">{translateKey('cancel.keepRecordNote', language)}</p>
        <label className="cancel-reason-label">
          {reasonText}
          <textarea
            ref={reasonRef}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder={reasonHint}
            rows={3}
            required
          />
        </label>
        <div className="mizan-dialog-actions">
          <button type="button" className="secondary-btn" onClick={onCancel}>
            {cancelText}
          </button>
          <button
            type="button"
            className="mizan-btn-danger"
            disabled={!ready}
            onClick={() => ready && onConfirm(reason.trim())}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
