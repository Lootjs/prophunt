import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // examples import 'prophunt' the way a user project would; inside this repo it is the source
  resolve: { alias: { prophunt: fileURLToPath(new URL('./src/index.ts', import.meta.url)) } },
  test: {
    include: ['test/**/*.test.ts', 'examples/**/*.prop.test.ts'],
  },
});
