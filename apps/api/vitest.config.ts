import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globalSetup: ['./test/global-setup.ts'],
    // all test files share one database; run them one at a time
    fileParallelism: false,
    env: {
      TEST_DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/invoices_test',
    },
    coverage: {
      provider: 'v8',
      include: ['src/**'],
      // process entry points: exercised by the dev/e2e/black-box runs, not by unit tests
      exclude: ['src/server.ts', 'src/cron/cli.ts', 'src/db/migrate.ts', 'src/db/migrate-cli.ts', 'src/db/reset.ts'],
      thresholds: {
        statements: 92,
        branches: 83,
        functions: 93,
        lines: 95,
        // Stricter, file by file, where a gap would cost money or access: who may call what, numbering,
        // approval and the document. A file under its floor fails the run.
        'src/auth.ts': { perFile: true, statements: 100, branches: 95, functions: 100, lines: 100 },
        'src/invoices/**': { perFile: true, statements: 96, branches: 83, functions: 100, lines: 99 },
        'src/app.ts': { perFile: true, statements: 95, branches: 90, functions: 100, lines: 95 },
      },
    },
  },
});
