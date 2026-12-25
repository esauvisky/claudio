import { type RefObject, useRef } from 'react';

const ANCHORS = '[data-anchor], [data-step]';
// How far under the top of the view to look for what is read there, past the gaps between two rows.
const PROBES_PX = [1, 16, 32, 48, 64];

// Keeps what a reader looks at where it is while the conversation changes around it. `note` remembers what stands at the
// top of the view; `hold` puts it back there after a change, or the line it folded into.
export function useHeldView(chat: RefObject<HTMLElement | null>): { note: () => void; hold: () => void } {
  const held = useRef<{ key: string; top: number } | null>(null);
  const note = (): void => {
    const box = chat.current!.getBoundingClientRect();
    held.current = null;
    for (const below of PROBES_PX) {
      const element = document.elementFromPoint(box.left + box.width / 2, box.top + below);
      // Nothing there, or something that lies over the conversation.
      const row = element === null || !chat.current!.contains(element) ? null : element.closest<HTMLElement>(ANCHORS);
      if (row === null) continue;
      held.current = { key: row.dataset.anchor ?? row.dataset.step!, top: row.getBoundingClientRect().top - box.top };
      return;
    }
  };
  const hold = (): void => {
    if (held.current === null) return;
    const { key, top } = held.current;
    const name = CSS.escape(key);
    const row = chat.current!.querySelector<HTMLElement>(`[data-anchor="${name}"], [data-step="${name}"]`);
    // A message being written gets its lasting key once it is whole, and stays where it was.
    if (row === null) return;
    let target = row;
    let to = top;
    for (let fold = row.parentElement!.closest('details:not([open])'); fold !== null; fold = fold.parentElement!.closest('details:not([open])')) {
      target = fold as HTMLElement;
      to = Math.max(top, 0);
    }
    const moved = target.getBoundingClientRect().top - chat.current!.getBoundingClientRect().top - to;
    if (Math.abs(moved) >= 1) chat.current!.scrollTop += moved;
  };
  return { note, hold };
}
