import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client.js';
import { timeAgo } from '../utils/format.js';
import Icon from './icons.jsx';
import Popover from './Popover.jsx';
import './NotificationBell.css';

const ICON = { pay_in: 'arrowUp', transfer_success: 'check', transfer_failed: 'info', kyc_verified: 'check' };

export default function NotificationBell({ refreshKey = 0 }) {
  const [unread, setUnread] = useState(0);
  const [items, setItems] = useState(null);
  const [error, setError] = useState(false);

  const loadCount = useCallback(async () => {
    try {
      setUnread((await api.get('/notifications/unread-count')).unreadCount);
    } catch {
      /* the badge is a nicety: ignore failures */
    }
  }, []);

  // Poll the badge once a minute (and whenever the page asks for a refresh).
  useEffect(() => {
    loadCount();
    const t = setInterval(loadCount, 60_000);
    return () => clearInterval(t);
  }, [loadCount, refreshKey]);

  const loadList = async () => {
    setError(false);
    try {
      const data = await api.get('/notifications?limit=8');
      setItems(data.items);
      setUnread(data.unreadCount);
    } catch {
      setError(true);
    }
  };

  const markAll = async () => {
    await api.post('/notifications/read-all').catch(() => {});
    setItems((list) => list?.map((n) => ({ ...n, read: true })));
    setUnread(0);
  };

  const markOne = async (n) => {
    if (n.read) return;
    setItems((list) => list.map((x) => (x.id === n.id ? { ...x, read: true } : x)));
    setUnread((c) => Math.max(0, c - 1));
    api.post(`/notifications/${n.id}/read`).catch(() => {});
  };

  return (
    <Popover
      label="Notifications"
      width={380}
      trigger={(p) => (
        <button
          type="button"
          className="chip-btn"
          aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
          {...p}
          onClick={(e) => {
            if (!p['aria-expanded']) loadList();
            p.onClick(e);
          }}
        >
          <Icon name="bell" />
          {unread > 0 && <span className="bell-badge" aria-hidden="true">{unread > 9 ? '9+' : unread}</span>}
        </button>
      )}
    >
      {() => (
        <div className="notif">
          <div className="notif-head">
            <strong>Notifications</strong>
            <button type="button" className="link-btn" onClick={markAll} disabled={!unread}>Mark all as read</button>
          </div>
          {error && <p className="notif-empty">Couldn’t load notifications. <button type="button" className="link-btn" onClick={loadList}>Retry</button></p>}
          {!error && items === null && <p className="notif-empty">Loading…</p>}
          {!error && items?.length === 0 && <p className="notif-empty">You’re all caught up. New activity will show here.</p>}
          <ul className="notif-list">
            {items?.map((n) => (
              <li key={n.id}>
                <button type="button" className={`notif-item${n.read ? '' : ' unread'}`} onClick={() => markOne(n)}>
                  <span className="notif-icon"><Icon name={ICON[n.type] || 'bell'} size={16} /></span>
                  <span className="notif-text">
                    <strong>{n.title}</strong>
                    <span>{n.body}</span>
                    <time dateTime={n.createdAt}>{timeAgo(n.createdAt)}</time>
                  </span>
                  {!n.read && <span className="notif-dot" aria-label="Unread" />}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Popover>
  );
}
