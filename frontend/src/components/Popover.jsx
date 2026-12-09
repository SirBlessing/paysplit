import { useCallback, useEffect, useId, useRef, useState } from 'react';
import './Popover.css';

/**
 * Dropdown panel anchored to a trigger. Closes on outside click and Esc (focus goes back to the trigger).
 *
 *   <Popover label="Notifications" trigger={(p) => <button {...p}>...</button>}>
 *     {(close) => <div>...</div>}
 *   </Popover>
 *
 * Works uncontrolled, or controlled with `open` + `onOpenChange`.
 */
export default function Popover({ trigger, children, label, open: controlled, onOpenChange, align = 'right', width = 360, className = '' }) {
  const [inner, setInner] = useState(false);
  const open = controlled ?? inner;
  const wrap = useRef(null);
  const btn = useRef(null);
  const id = useId();

  const setOpen = useCallback(
    (v) => {
      if (controlled === undefined) setInner(v);
      onOpenChange?.(v);
    },
    [controlled, onOpenChange]
  );

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (wrap.current && !wrap.current.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setOpen(false);
        btn.current?.focus();
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, setOpen]);

  const triggerProps = {
    ref: btn,
    onClick: () => setOpen(!open),
    'aria-haspopup': 'dialog',
    'aria-expanded': open,
    'aria-controls': open ? id : undefined,
  };

  return (
    <div className={`popover ${className}`} ref={wrap}>
      {trigger(triggerProps)}
      {open && (
        <div id={id} className={`popover-panel popover-${align}`} role="dialog" aria-label={label} style={{ width }}>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}
