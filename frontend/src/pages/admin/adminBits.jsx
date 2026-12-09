import { api, naira } from '../../api/client.js';
import ConfirmModal from '../../components/ConfirmModal.jsx';

export const ordinal = (n) => {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
};

const KYC = { verified: ['ad-ok', 'Verified'], pending: ['ad-warn', 'Pending'], failed: ['ad-bad', 'Failed'] };

/** "Verified / BVN + Biometrics ID", or the plain status for people who are not verified yet. */
export function KycCell({ status, method }) {
  const [cls, label] = KYC[status] || ['ad-muted', 'Not started'];
  return (
    <>
      <span className={cls}>{label}</span>
      {status === 'verified' && method && <span className="ad-sub">{method.toUpperCase()} + Biometrics ID</span>}
    </>
  );
}

export const whyNotPayable = (u) => (!u.salaryKobo ? 'No monthly salary set' : !u.salaryAccount && u.hasAccount !== true ? 'No salary account yet' : '');

/** Confirm, then credit the employee's monthly salary. Errors (already paid, no account) show inside the dialog. */
export function PaySalaryConfirm({ employee, onClose, onDone }) {
  const first = employee.name.split(' ')[0];
  return (
    <ConfirmModal
      title={`Pay ${employee.name}'s salary?`}
      message={`${naira(employee.salaryKobo)} will be credited to ${first}'s salary account now, and their split rules will run straight away. This can be done once a month.`}
      confirmLabel={`Pay ${naira(employee.salaryKobo)}`}
      onConfirm={async () => {
        await api.post(`/admin/users/${employee.id}/pay-salary`);
        onDone?.();
      }}
      onClose={onClose}
    />
  );
}
