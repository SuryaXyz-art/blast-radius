import { defineConfig } from 'vitest/config';

export default defineConfig({ test: { include: ['engine/test/**/*.test.ts', 'cli/test/**/*.test.ts', 'lock/test/**/*.test.ts', 'rehearsal/test/**/*.test.ts', 'guard/test/**/*.test.ts', 'web/test/**/*.test.ts'] } });
