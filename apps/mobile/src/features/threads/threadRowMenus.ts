import { createContext } from "react";

export interface ThreadRowMenus {
  /** Rows add the way to open their menu under their list key; returns the way to take it back. */
  readonly register: (key: string, open: () => void) => () => void;
  readonly open: (key: string) => void;
}

export function createThreadRowMenus(): ThreadRowMenus {
  const openers = new Map<string, () => void>();
  return {
    register: (key, open) => {
      openers.set(key, open);
      return () => {
        if (openers.get(key) === open) openers.delete(key);
      };
    },
    open: (key) => openers.get(key)?.(),
  };
}

/** Set by a list that lifts rows on a long press and so opens their menus itself. */
export const ThreadRowMenusContext = createContext<ThreadRowMenus | null>(null);
