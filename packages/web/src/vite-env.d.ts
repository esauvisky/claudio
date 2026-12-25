/// <reference types="vite/client" />

// Hash of the protocol types this page was built with; see vite.config.ts.
declare const __PROTOCOL_HASH__: string;

// Defined by the script in index.html, which runs before the app.
interface Window {
  applyTheme(): void;
}
