// Line icons drawn at 16px with a 1.5px stroke in the current text colour, matching the chevrons.
const stroke = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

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

export function SlidersIcon() {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <path d="M2.5 4.5h6M11.5 4.5h2M2.5 11.5h2M7.5 11.5h6" {...stroke} />
      <circle cx="10" cy="4.5" r="1.5" {...stroke} />
      <circle cx="6" cy="11.5" r="1.5" {...stroke} />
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
