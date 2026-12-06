// Public API for property files run by vitest:
//   import { prop, narrow } from 'prophunt';
// The CLI (`prophunt loop|mutate|seeds|narrow`) reads what prop() puts into vitest's test meta.
export { prop, narrow } from './vitest-prop.ts';
