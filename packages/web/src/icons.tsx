// Line icons drawn at 16px with a 1.5px stroke in the current text colour, matching the chevrons.
const stroke = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

// The mark: the computer's window with the phone in front of it, the two screens a session moves between.
export function LogoMark() {
  return (
    <svg className="logo-mark" viewBox="0 0 512 512" aria-hidden="true">
      <rect width="512" height="512" rx="116" fill="#fbbf24" />
      <g transform="translate(256 256) scale(0.86) translate(-256 -267)">
        <rect x="96" y="138" width="262" height="186" rx="30" fill="none" stroke="#1c1917" strokeWidth="36" />
        <rect x="286" y="208" width="134" height="196" rx="34" fill="#1c1917" stroke="#fbbf24" strokeWidth="22" />
      </g>
    </svg>
  );
}

// "claudio" in Montserrat Alternates ExtraBold, as outlines, so it looks the same on every device.
export function Wordmark() {
  return (
    <svg className="wordmark" viewBox="0 0 513.04 107.1" role="img" aria-label="Claudio">
      <path fill="currentColor" d="m 40.46,88.48 q 10.5,0 18.9,-10.5 l 12.46,14 Q 57.26,107.1 40.32,107.1 23.38,107.1 11.62,96.46 0,85.68 0,68.46 0,51.1 11.76,40.32 23.66,29.4 39.9,29.4 q 8.12,0 16.38,3.36 8.4,3.36 14.7,9.94 L 60.06,56.98 q -3.64,-4.34 -8.96,-6.72 -5.18,-2.38 -10.36,-2.38 -8.26,0 -14.28,5.46 -5.88,5.32 -5.88,14.98 0,9.52 5.88,14.84 6.02,5.32 14,5.32 z M 102.9601,8.12 v 71.4 q 0,4.34 2.24,6.86 2.24,2.38 5.32,2.38 5.88,0 9.94,-5.32 l 7.84,14.7 q -9.8,8.96 -20.72,8.96 -10.78,0 -18.34,-7.14 Q 81.820103,92.82 81.820103,80.5 V 8.12 Z m 64.88001,98.98 q -14.42,0 -25.2,-10.78 -10.78,-10.78 -10.78,-28.28 0,-17.64 11.06,-28.14 11.06,-10.5 25.62,-10.5 11.34,0 19.74,7.56 v -6.3 h 21.14 v 75.32 h -21.14 v -6.16 q -8.96,7.28 -20.44,7.28 z m -14.84,-38.64 q 0,9.24 5.46,15.12 5.46,5.74 12.74,5.74 7.28,0 12.32,-5.74 5.04,-5.88 5.04,-14.98 0,-9.24 -5.04,-15.4 -5.04,-6.16 -12.46,-6.16 -7.42,0 -12.74,6.16 -5.32,6.02 -5.32,15.26 z m 121.57999,2.8 v -40.6 h 21.14 v 75.32 h -21.14 v -9.94 q -7.84,11.06 -20.3,11.06 -12.32,0 -20.72,-7.7 -8.4,-7.84 -8.4,-23.1 V 30.66 h 21.14 v 41.02 q 0,17.36 12.74,17.36 6.3,0 10.92,-4.48 4.62,-4.62 4.62,-13.3 z m 67.11991,35.84 q -13.3,0 -23.8,-11.34 -10.5,-11.34 -10.5,-28.14 0,-16.8 10.22,-27.44 10.22,-10.78 23.94,-10.78 13.72,0 22.4,9.66 V 2.1 h 21 v 103.88 h -21 v -9.94 q -8.82,11.06 -22.26,11.06 z m -13.16,-38.64 q 0,9.1 5.46,14.98 5.46,5.74 12.74,5.74 7.28,0 12.32,-5.74 5.18,-5.88 5.18,-14.98 0,-9.24 -5.18,-15.26 -5.04,-6.16 -12.46,-6.16 -7.42,0 -12.74,6.16 -5.32,6.16 -5.32,15.26 z m 93.30005,37.52 h -21 V 30.66 h 21 z m -19.32,-84.84 q -3.5,-3.64 -3.5,-8.82 0,-5.18 3.5,-8.68 3.64,-3.64 8.82,-3.64 5.18,0 8.68,3.64 3.64,3.5 3.64,8.68 0,5.18 -3.64,8.82 -3.5,3.5 -8.68,3.5 -5.18,0 -8.82,-3.5 z m 51.99998,47.18 q 0,9.24 5.18,15.12 5.32,5.74 13.44,5.74 8.26,0 13.44,-5.74 5.32,-5.88 5.32,-15.12 0,-9.24 -5.32,-15.12 -5.18,-5.88 -13.44,-5.88 -8.12,0 -13.44,5.88 -5.18,5.88 -5.18,15.12 z m 58.52,0 q 0,16.38 -11.34,27.58 -11.34,11.2 -28.56,11.2 -17.08,0 -28.42,-11.2 -11.34,-11.2 -11.34,-27.58 0,-16.38 11.34,-27.58 11.34,-11.34 28.42,-11.34 17.22,0 28.56,11.34 11.34,11.2 11.34,27.58 z" />
    </svg>
  );
}

export function StarIcon({ filled }: { filled: boolean }) {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <path
        d="M8 1.75l1.9 3.95 4.35.6-3.17 3.02.78 4.3L8 11.55l-3.86 2.07.78-4.3L1.75 6.3l4.35-.6z"
        {...stroke}
        fill={filled ? 'currentColor' : 'none'}
      />
    </svg>
  );
}

export function PaperclipIcon() {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <path d="M13.5 7.4l-5.3 5.3a3.2 3.2 0 0 1-4.5-4.5l5.7-5.7a2.1 2.1 0 0 1 3 3L6.9 11a1.05 1.05 0 0 1-1.5-1.5l4.8-4.8" {...stroke} />
    </svg>
  );
}

export function ClipboardIcon() {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <path d="M5.75 3H4.5a1.25 1.25 0 0 0-1.25 1.25v8.5A1.25 1.25 0 0 0 4.5 14h7a1.25 1.25 0 0 0 1.25-1.25v-8.5A1.25 1.25 0 0 0 11.5 3h-1.25" {...stroke} />
      <path d="M5.75 2h4.5v2.25h-4.5z" {...stroke} />
    </svg>
  );
}

export function ArrowUpIcon() {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <path d="M8 13V3.5M3.75 7.5L8 3.25l4.25 4.25" {...stroke} strokeWidth={1.75} />
    </svg>
  );
}

export function ArrowDownIcon() {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <path d="M8 3v9.5M3.75 8.5L8 12.75l4.25-4.25" {...stroke} strokeWidth={1.75} />
    </svg>
  );
}

export function RefreshIcon() {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <path d="M13 8a5 5 0 1 1-1.35-3.42L13 6" {...stroke} />
      <path d="M13 2.75V6H9.75" {...stroke} />
    </svg>
  );
}

export function StopIcon() {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <rect x="4" y="4" width="8" height="8" rx="1.75" fill="currentColor" />
    </svg>
  );
}

export function CopyIcon() {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <rect x="5.75" y="5.75" width="8" height="8" rx="1.75" {...stroke} />
      <path d="M10.25 3.5V3A1.25 1.25 0 0 0 9 1.75H3A1.25 1.25 0 0 0 1.75 3v6A1.25 1.25 0 0 0 3 10.25h.5" {...stroke} />
    </svg>
  );
}

export function CheckIcon() {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <path d="M3 8.5l3.25 3.25L13 4.75" {...stroke} />
    </svg>
  );
}

export function TerminalIcon() {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="2" {...stroke} />
      <path d="M4.5 6.25L6.75 8 4.5 9.75M8.5 10h3" {...stroke} />
    </svg>
  );
}

export function MoreIcon() {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <circle cx="3.5" cy="8" r="1.25" fill="currentColor" />
      <circle cx="8" cy="8" r="1.25" fill="currentColor" />
      <circle cx="12.5" cy="8" r="1.25" fill="currentColor" />
    </svg>
  );
}

export function CloseIcon() {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <path d="M4 4l8 8M12 4l-8 8" {...stroke} />
    </svg>
  );
}

export function PlusIcon() {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <path d="M8 3v10M3 8h10" {...stroke} />
    </svg>
  );
}

export function BackIcon() {
  return (
    <svg viewBox="0 0 8 12" width="8" height="12" aria-hidden="true">
      <path d="M7 1L2 6l5 5" {...stroke} strokeLinecap="butt" strokeLinejoin="miter" />
    </svg>
  );
}

export function ChevronIcon({ className }: { className: string }) {
  return (
    <svg className={className} viewBox="0 0 8 12" width="8" height="12" aria-hidden="true">
      <path d="M1 1l5 5-5 5" {...stroke} strokeLinecap="butt" strokeLinejoin="miter" />
    </svg>
  );
}

// Two chevrons closing on each other, and opening apart: folding and unfolding every turn.
export function FoldIcon() {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <path d="M4.5 2.5L8 6l3.5-3.5M4.5 13.5L8 10l3.5 3.5" {...stroke} />
    </svg>
  );
}

export function UnfoldIcon() {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <path d="M4.5 6L8 2.5 11.5 6M4.5 10L8 13.5l3.5-3.5" {...stroke} />
    </svg>
  );
}

export function FilterIcon() {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <path d="M2.5 4.5h11M4.5 8h7M6.5 11.5h3" {...stroke} />
    </svg>
  );
}

export function GearIcon() {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <circle cx="8" cy="8" r="2.25" {...stroke} />
      <path
        d="M8 1.75v1.5M8 12.75v1.5M14.25 8h-1.5M3.25 8h-1.5M12.42 3.58l-1.06 1.06M4.64 11.36l-1.06 1.06M12.42 12.42l-1.06-1.06M4.64 4.64L3.58 3.58"
        {...stroke}
      />
    </svg>
  );
}

export function PencilIcon() {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <path d="M10.75 2.75l2.5 2.5-7.5 7.5H3.25v-2.5zM9 4.5l2.5 2.5" {...stroke} />
    </svg>
  );
}

// A branch leaving a line: a session forked from another.
export function BranchIcon() {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <circle cx="4.5" cy="3.5" r="1.5" {...stroke} />
      <circle cx="4.5" cy="12.5" r="1.5" {...stroke} />
      <circle cx="11.5" cy="5.5" r="1.5" {...stroke} />
      <path d="M4.5 5v6M11.5 7c0 2.5-2.5 3-7 4" {...stroke} />
    </svg>
  );
}
