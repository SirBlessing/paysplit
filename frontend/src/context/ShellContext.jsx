import { createContext, useContext } from 'react';

// Lets any page open the account popover ("View Account Details") or refresh the bell badge.
export const ShellContext = createContext({ openAccount: () => {}, refreshUnread: () => {} });
export const useShell = () => useContext(ShellContext);
