import path from 'node:path';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';

// Temporary project below the checkout so Node resolves the installed peer dependencies.
export function project() {
  mkdirSync('.prophunt', { recursive: true });
  const root = mkdtempSync(path.resolve('.prophunt/test-'));
  const write = (file: string, text: string) => writeFileSync(path.join(root, file), text);
  write('package.json', '{"type":"module"}');
  write(
    'vitest.config.ts',
    `export default {resolve:{alias:{prophunt:${JSON.stringify(path.resolve('src/index.ts').replaceAll('\\', '/'))}}}};`,
  );
  write('x.ts', 'export function positive(n: number) { return n > 0; }\n');
  for (const folder of ['a', 'b']) {
    mkdirSync(path.join(root, folder));
    write(
      folder + '/pricing.prop.test.ts',
      `import { prop, narrow } from 'prophunt';
      import fc from 'fast-check';
      import { positive } from '../x.ts';
      prop('P1 x', ['x.ts'], fc.property(fc.constant(1), n => ${folder === 'a' ? "positive(n) && narrow('N-a', true, false)" : 'positive(0) && false'}));`,
    );
  }
  return { root, write };
}
