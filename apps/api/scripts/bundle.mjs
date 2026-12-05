// Bundles the server for the production image: the app's own TypeScript (and the workspace packages)
// into one file, with every npm dependency left external. The image then runs plain `node`, with no
// TypeScript tooling, compilers or package managers in it.
import { build } from 'esbuild';

await build({
  entryPoints: ['src/server.ts'],
  outfile: 'dist/server.mjs',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  jsx: 'automatic', // react-pdf needs React's automatic runtime (see test/pdf-runtime.test.ts)
  sourcemap: true,
  logLevel: 'warning',
  // External imports resolve from apps/api/node_modules in the image, so apps/api lists the workspace
  // packages' runtime dependencies (@react-pdf/renderer, react) too; knip.json knows why they look unused.
  plugins: [
    {
      name: 'npm-dependencies-external',
      setup(b) {
        b.onResolve({ filter: /^[^./]/ }, (args) => (args.path.startsWith('@invoices/') ? undefined : { path: args.path, external: true }));
      },
    },
  ],
});
