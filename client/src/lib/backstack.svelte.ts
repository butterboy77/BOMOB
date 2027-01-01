/**
 * Makes the phone's Back button step back through BOMOB (closing pop-ups, leaving folders)
 * instead of leaving the app.
 *
 * Every "backable" step pushes a browser history entry together with a handler. Pressing Back
 * pops the entry and runs the newest handler. When the app closes something itself (a Close button,
 * the in-app Back arrow), it calls dropBack() so the history stays in step. With no steps left,
 * Back behaves normally and leaves the app.
 */
import { untrack } from 'svelte';

const handlers: (() => void)[] = [];
let ignorePops = 0;

/** Register a step the Back button should undo. */
export function pushBack(onBack: () => void): void {
  handlers.push(onBack);
  history.pushState({ bomob: handlers.length }, '');
}

/** The app undid `n` steps itself: forget them and rewind history to match (one traversal). */
export function dropBack(n = 1): void {
  const k = Math.min(n, handlers.length);
  if (k <= 0) return;
  handlers.splice(handlers.length - k, k);
  ignorePops++;
  history.go(-k);
}

if (typeof window !== 'undefined') {
  window.addEventListener('popstate', () => {
    if (ignorePops > 0) {
      ignorePops--;
      return;
    }
    handlers.pop()?.();
  });
}

/**
 * For pop-ups/sheets: call during component setup. While `isOpen()` is true the Back button closes
 * it via `close()`; if it's closed another way, the history entry is dropped.
 */
export function useBackClose(isOpen: () => boolean, close: () => void): void {
  let registered = false;
  $effect(() => {
    const open = isOpen();
    untrack(() => {
      if (open && !registered) {
        registered = true;
        pushBack(() => {
          registered = false;
          close();
        });
      } else if (!open && registered) {
        registered = false;
        dropBack(1);
      }
    });
  });
}
