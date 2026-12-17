import { useEffect, useState } from 'react';

// Where the notification bar (TaskStatusBar) is drawn: the right side panel
// gives it an element at its bottom edge (SidePanel), so the bar is part of
// the panel and the panel's content ends above it. null when there is no
// open right panel - the bar then floats in the bottom-right corner.
let slot: HTMLElement | null = null;
const listeners = new Set<(el: HTMLElement | null) => void>();

// Use as a ref callback: React calls it with the element, and null on unmount.
export function setStatusBarSlot(el: HTMLElement | null) {
  if (el === slot) {
    return;
  }
  slot = el;
  listeners.forEach((fn) => fn(el));
}

export function useStatusBarSlot(): HTMLElement | null {
  const [el, setEl] = useState<HTMLElement | null>(slot);
  useEffect(() => {
    listeners.add(setEl);
    setEl(slot);
    return () => {
      listeners.delete(setEl);
    };
  }, []);
  return el;
}
