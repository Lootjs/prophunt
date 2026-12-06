// Public API for the standalone runner (no vitest): `prophunt run <file.prop.ts>`.
//   import { prop } from 'prophunt/standalone';
export { prop, registry, type PropDef } from './property.ts';
export { startCoverage, captureBaseline, resetCoverage, takeCoverage, type FileCoverage } from './coverage.ts';
