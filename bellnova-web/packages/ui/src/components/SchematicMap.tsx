import { StandInBadge } from './StandIn';

export type MapMarkerKind = 'pickup' | 'eligible' | 'excluded';

export type SchematicMarker = {
  id: string;
  label: string;
  lat: number;
  lng: number;
  kind: MapMarkerKind;
  /** The position is out of date: drawn with a dashed outline and "?" */
  stale?: boolean;
  /** A short text drawn in the marker (for example the rank). */
  badge?: string;
  /** Draw the label next to the marker (turn off for crowded maps). */
  labelled?: boolean;
};

const WIDTH = 640;
const HEIGHT = 380;
const PADDING = 56;

/** Fits the markers into the drawing (equirectangular, corrected for latitude). Presentation only. */
export function project(markers: readonly SchematicMarker[]) {
  const lats = markers.map((m) => m.lat);
  const lngs = markers.map((m) => m.lng);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);
  const midLat = (minLat + maxLat) / 2;
  const lngScale = Math.cos((midLat * Math.PI) / 180);
  const spanX = Math.max((maxLng - minLng) * lngScale, 1e-6);
  const spanY = Math.max(maxLat - minLat, 1e-6);
  const scale = Math.min((WIDTH - 2 * PADDING) / spanX, (HEIGHT - 2 * PADDING) / spanY);
  const offsetX = (WIDTH - spanX * scale) / 2;
  const offsetY = (HEIGHT - spanY * scale) / 2;
  return (marker: SchematicMarker) => ({
    x: offsetX + (marker.lng - minLng) * lngScale * scale,
    y: HEIGHT - (offsetY + (marker.lat - minLat) * scale),
  });
}

/**
 * A development stand-in for a real map: markers placed in proportion on a plain grid, NO streets or
 * tiles, and labelled as such. The shape tells the kind (cross = pickup, circle = eligible, square = not
 * eligible) so colour is never the only signal. A real map provider replaces this behind the app's map
 * adapter (OQ-015); the table next to it carries the same information in text.
 */
export function SchematicMap({
  label,
  markers,
  standInText = 'Development stand-in: positions are drawn to scale on a plain grid, without streets.',
}: {
  label: string;
  markers: readonly SchematicMarker[];
  standInText?: string;
}) {
  const place = markers.length > 0 ? project(markers) : null;
  return (
    <figure className="map-figure">
      <div className="map-note">
        <StandInBadge>Simulated map</StandInBadge> <span>{standInText}</span>
      </div>
      <svg
        className="map-svg"
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        aria-label={`${label}. ${markers.length} marker${markers.length === 1 ? '' : 's'}. The table lists the same information.`}
      >
        <rect x="0" y="0" width={WIDTH} height={HEIGHT} className="map-bg" />
        {[1, 2, 3].map((i) => (
          <g key={i} className="map-grid">
            <line x1={(WIDTH / 4) * i} y1="0" x2={(WIDTH / 4) * i} y2={HEIGHT} />
            <line x1="0" y1={(HEIGHT / 4) * i} x2={WIDTH} y2={(HEIGHT / 4) * i} />
          </g>
        ))}
        {place
          ? markers.map((m) => {
              const { x, y } = place(m);
              return (
                <g key={m.id} className={`map-marker map-${m.kind}${m.stale ? ' map-stale' : ''}`}>
                  {m.kind === 'pickup' ? (
                    <path
                      d={`M${x - 9} ${y} H${x + 9} M${x} ${y - 9} V${y + 9}`}
                      className="map-shape"
                    />
                  ) : m.kind === 'eligible' ? (
                    <circle cx={x} cy={y} r={m.badge ? 11 : 7} className="map-shape" />
                  ) : (
                    <rect x={x - 6} y={y - 6} width={12} height={12} className="map-shape" />
                  )}
                  {m.badge ? (
                    <text x={x} y={y + 4} textAnchor="middle" className="map-badge">
                      {m.badge}
                    </text>
                  ) : null}
                  {m.labelled === false ? null : (
                    <text x={x + 14} y={y + 4} className="map-label">
                      {m.label}
                      {m.stale ? ' (location old)' : ''}
                    </text>
                  )}
                </g>
              );
            })
          : null}
      </svg>
      <figcaption className="map-legend">
        <span>✚ Pickup</span> <span>● Eligible (rank inside)</span> <span>■ Not eligible</span>{' '}
        <span>Dashed outline: location out of date</span>
      </figcaption>
    </figure>
  );
}
