import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const protocolHash = createHash('sha256').update(readFileSync(new URL('../protocol/dist/index.d.ts', import.meta.url))).digest('hex').slice(0, 12);

export default defineConfig({
  plugins: [react()],
  // Compared with the hash the daemon sends on every response (packages/daemon/src/server.ts).
  define: {
    __PROTOCOL_HASH__: JSON.stringify(protocolHash),
  },
  build: {
    // The daemon serves the folder of the protocol it started with, so a build with another protocol waits for its restart.
    outDir: `dist/${protocolHash}`,
  },
});
