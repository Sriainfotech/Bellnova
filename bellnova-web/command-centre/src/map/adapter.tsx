import { SchematicMap, type SchematicMarker } from '@bellnova/ui';
import type { ComponentType } from 'react';

/**
 * The console draws maps ONLY through this adapter. No map provider is chosen (OQ-015, OQ-023), so the
 * only adapter is a development stand-in (a schematic drawing, clearly labelled on screen). A real
 * provider implements `MapAdapter` and is installed with `setMapAdapter`; no screen changes.
 */
export type MapMarker = SchematicMarker;

export interface MapAdapter {
  readonly name: string;
  /** True for stand-ins, which must say so on screen. */
  readonly isStandIn: boolean;
  readonly View: ComponentType<{ label: string; markers: readonly MapMarker[] }>;
}

export const developmentStandInMap: MapAdapter = {
  name: 'development-stand-in',
  isStandIn: true,
  View: ({ label, markers }) => <SchematicMap label={label} markers={markers} />,
};

let current: MapAdapter = developmentStandInMap;

export function setMapAdapter(adapter: MapAdapter): void {
  current = adapter;
}

export function getMapAdapter(): MapAdapter {
  return current;
}
