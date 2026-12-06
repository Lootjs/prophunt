// Loads TypeScript through esbuild with inline source maps, so V8 coverage can be mapped back to .ts lines,
// and resolves extensionless relative imports ("./types") the way bundlers do.
import { registerHooks } from 'node:module';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { transformSync } from 'esbuild';

const isOwnTs = (url: string) => url.startsWith('file:') && /\.(m|c)?tsx?$/.test(url) && !url.includes('/node_modules/');

registerHooks({
  resolve(specifier, context, nextResolve) {
    if ((specifier.startsWith('./') || specifier.startsWith('../')) && !/\.[cm]?[jt]sx?$/.test(specifier) && context.parentURL) {
      for (const ext of ['.ts', '.tsx', '/index.ts']) {
        const candidate = new URL(specifier + ext, context.parentURL);
        if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (!isOwnTs(url)) return nextLoad(url, context);
    const loaded = nextLoad(url, { ...context, format: 'module' });
    const source = String(loaded.source);
    const { code } = transformSync(source, {
      loader: url.endsWith('x') ? 'tsx' : 'ts',
      format: 'esm',
      sourcemap: 'inline',
      sourcefile: fileURLToPath(url),
      target: 'node22',
    });
    return { format: 'module', source: code, shortCircuit: true };
  },
});
