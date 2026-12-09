import { useAuth } from '../context/AuthContext.jsx';

// Temporary screen for pages that are built in the next batches (it renders inside the app shell).
export default function Placeholder({ title }) {
  const { user } = useAuth();
  return (
    <div style={{ maxWidth: 1280, margin: '0 auto', padding: '32px 24px' }}>
      <h1 style={{ fontSize: 26, fontWeight: 600 }}>{title}</h1>
      <p style={{ marginTop: 8, color: 'var(--muted)' }}>
        Signed in as {user?.firstName} {user?.lastName}. KYC status: {user?.kycStatus}. This screen is coming in the next batch.
      </p>
    </div>
  );
}
