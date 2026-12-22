import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Compared with the hash the daemon sends on every response (packages/daemon/src/server.ts).
  define: {
    __PROTOCOL_HASH__: JSON.stringify(
      createHash('sha256').update(readFileSync(new URL('../protocol/dist/index.d.ts', import.meta.url))).digest('hex').slice(0, 12),
    ),
  },
  build: {
    outDir: 'dist',
  },
});
