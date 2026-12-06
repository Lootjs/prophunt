// The API a property file uses: register a fast-check property together with the files it targets.
import type { IRawProperty, Parameters } from 'fast-check';

export interface PropDef {
  name: string;
  /** Source files (relative to the project root) whose coverage this property is meant to drive. */
  targets: string[];
  property: IRawProperty<any>;
  params?: Parameters<any>;
}

export const registry: PropDef[] = [];

export function prop(name: string, targets: string[], property: IRawProperty<any>, params?: Parameters<any>): void {
  registry.push({ name, targets, property, params });
}
