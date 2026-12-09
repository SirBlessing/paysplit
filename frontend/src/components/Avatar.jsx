import { useEffect, useState } from 'react';
import { api } from '../api/client.js';
import { initials } from '../utils/format.js';
import './Avatar.css';

/** URL of the signed-in person's own photo, or null when they have none. */
export const myAvatarSrc = (user) => (user?.avatarVersion ? api.url(`/profile/avatar?v=${user.avatarVersion}`) : null);

/**
 * A round profile picture, or the person's initials when there is no photo (or it fails to load).
 * Pass `user` for the signed-in person, or `src` + `first`/`last` for someone else (e.g. an employee in the admin).
 */
export default function Avatar({ user, src, first, last, className = 'avatar' }) {
  const url = src === undefined ? myAvatarSrc(user) : src;
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [url]);

  if (url && !broken) {
    return <img src={url} alt="" className={`${className} avatar-img`} onError={() => setBroken(true)} />;
  }
  return (
    <span className={className} aria-hidden="true">
      {initials(first ?? user?.firstName, last ?? user?.lastName)}
    </span>
  );
}
