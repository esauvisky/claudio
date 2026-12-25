import { type ReactNode, useLayoutEffect, useRef } from 'react';
import { CloseIcon } from '../icons.js';

type Props = {
  open: boolean;
  title: string;
  className: string;
  onClose: () => void;
  children: ReactNode;
};

// A native modal dialog: a bottom sheet on a phone, a panel on a wide screen, or the full-screen image
// viewer. Escape, the close control and a tap outside the content all close it.
export default function Sheet({ open, title, className, onClose, children }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    if (open) dialog.current!.showModal();
    else dialog.current!.close();
  }, [open]);

  return (
    <dialog
      ref={dialog}
      className={className}
      aria-label={title}
      onClose={onClose}
      onClick={(event) => {
        // A click on the dialog element itself landed on the backdrop around its content.
        if (event.target === dialog.current) onClose();
      }}
    >
      <div className="sheet-body">
        <header className="sheet-head">
          <h2 className="sheet-title">{title}</h2>
          <button className="icon-button" onClick={onClose} aria-label="Close">
            <CloseIcon />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
