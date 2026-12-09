import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import './Modal.css';

/**
 * Accessible modal: Esc closes, focus moves in and returns, Tab stays inside, page behind can't scroll.
 * Pass `titleId` and put that id on the heading inside so screen readers announce it.
 */
export default function Modal({ onClose, titleId, children, wide = false, size, variant = 'center', closeLabel = 'Close', dismissable = true }) {
  const ref = useRef(null);
  // Keep the latest props in refs so the effect below runs once per open, not on every re-render.
  const closeRef = useRef(onClose);
  const dismissRef = useRef(dismissable);
  closeRef.current = onClose;
  dismissRef.current = dismissable;

  useEffect(() => {
    const previous = document.activeElement;
    const root = ref.current;
    const focusables = () =>
      [...root.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])')];
    const first = root.querySelector('input, select, textarea') || focusables()[0];
    first?.focus();
    document.body.style.overflow = 'hidden';

    const onKey = (e) => {
      if (e.key === 'Escape' && dismissRef.current) {
        e.stopPropagation();
        closeRef.current?.();
      }
      if (e.key !== 'Tab') return;
      const items = focusables();
      if (!items.length) return;
      const [a, z] = [items[0], items[items.length - 1]];
      if (e.shiftKey && document.activeElement === a) {
        e.preventDefault();
        z.focus();
      } else if (!e.shiftKey && document.activeElement === z) {
        e.preventDefault();
        a.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
      previous?.focus?.();
    };
  }, []);

  return createPortal(
    <div
      className={`modal-overlay${variant === 'drawer' ? ' modal-overlay-drawer' : ''}`}
      onMouseDown={(e) => e.target === e.currentTarget && dismissable && onClose?.()}
    >
      <div
        ref={ref}
        className={`modal-card${wide ? ' modal-wide' : ''}${size === 'sm' ? ' modal-sm' : ''}${variant === 'drawer' ? ' modal-drawer' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        {dismissable && (
          <button type="button" className="icon-btn modal-close" onClick={onClose} aria-label={closeLabel}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        )}
        {children}
      </div>
    </div>,
    document.body
  );
}
