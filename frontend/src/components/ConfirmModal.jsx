import { useSubmit } from '../hooks/useSubmit.js';
import Modal from './Modal.jsx';
import './FormModal.css';

/** "Are you sure?" dialog. `onConfirm` may be async; errors are shown inside the dialog. */
export default function ConfirmModal({ title, message, confirmLabel = 'Confirm', danger = false, onConfirm, onClose }) {
  const { busy, error, run } = useSubmit(async () => {
    await onConfirm();
    onClose();
  });
  return (
    <Modal size="sm" onClose={onClose} titleId="confirm-title">
      <div className="fm" role="alertdialog" aria-describedby="confirm-msg">
        <h2 id="confirm-title" className="fm-title" style={{ textAlign: 'left' }}>{title}</h2>
        <p id="confirm-msg" className="fm-sub" style={{ marginTop: -8, textAlign: 'left' }}>{message}</p>
        {error && <p className="form-error" role="alert">{error.message}</p>}
        <div className="fm-actions">
          <button type="button" className="btn btn-outline" onClick={onClose}>Cancel</button>
          <button type="button" className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`} onClick={run} disabled={busy}>
            {busy ? <span className="spinner" aria-label="Working" /> : confirmLabel}
          </button>
        </div>
      </div>
    </Modal>
  );
}
