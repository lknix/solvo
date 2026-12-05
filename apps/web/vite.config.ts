import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

const OPERATOR_VARS = ['VITE_OPERATOR_NAME', 'VITE_OPERATOR_ADDRESS', 'VITE_OPERATOR_EMAIL'] as const;
const escapeHtml = (v: string) => v.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Fills the privacy page with the operator's details, HTML-escaped; a build without them fails. */
function operatorDetails(): Plugin {
  let env: Record<string, string> = {};
  return {
    name: 'operator-details',
    configResolved: (config) => {
      env = config.env;
    },
    transformIndexHtml: {
      order: 'pre',
      handler: (html) =>
        html.replace(/%(VITE_OPERATOR_[A-Z]+)%/g, (_, name: string) => {
          const value = env[name]?.trim();
          if (!(OPERATOR_VARS as readonly string[]).includes(name) || !value) {
            throw new Error(`${name} is not set: the privacy page names the operator (see .env.example)`);
          }
          return escapeHtml(value);
        }),
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), operatorDetails()],
  envDir: '../..',
  server: {
    port: 5173,
    strictPort: true,
    proxy: { '/api': 'http://localhost:8787' },
  },
  build: {
    rolldownOptions: {
      // the app, plus the privacy page (filled in with the operator's details from .env at build time)
      input: {
        main: fileURLToPath(new URL('index.html', import.meta.url)),
        privacy: fileURLToPath(new URL('privacy.html', import.meta.url)),
      },
      output: {
        // Emit .mjs assets (the pdf.js worker) as .js: every server labels .js as JavaScript, and the new
        // name replaces copies browsers cached for a year when .mjs was still served as octet-stream.
        assetFileNames: (asset) => (asset.names?.[0]?.endsWith('.mjs') ? 'assets/[name]-[hash].js' : 'assets/[name]-[hash][extname]'),
      },
    },
  },
  test: {
    include: ['test/**/*.test.ts'],
    // Components and pages are covered end to end (e2e/ and blackbox/); unit coverage is for the pure helpers.
    coverage: { provider: 'v8', include: ['src/lib/format.ts', 'src/lib/setup.ts'], thresholds: { 100: true } },
  },
});
