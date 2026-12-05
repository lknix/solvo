import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Regression: under tsx with apps/api's tsconfig, invoice-doc's JSX compiled to the wrong runtime
// and react-pdf crashed with "Cannot read properties of null (reading 'props')".
describe('PDF rendering under the server runtime (tsx)', () => {
  it('renders from apps/api', () => {
    const cwd = fileURLToPath(new URL('..', import.meta.url));
    const out = execFileSync('pnpm', ['exec', 'tsx', 'test/fixtures/render-check.mts'], { cwd, encoding: 'utf8' });
    expect(out).toBe('%PDF-');
  }, 30_000);
});
