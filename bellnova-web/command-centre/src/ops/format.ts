import type { Tone } from '@bellnova/ui';

/** "AT_DESTINATION" -> "At destination". Presentation only. */
export function humanize(code: string): string {
  const text = code.toLowerCase().replace(/_/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Badge colour for the patient-facing label the backend sends (displayStatus). Presentation only:
 * what the status IS comes from the backend; this only picks a colour (the text always says it too).
 */
export function statusTone(displayStatus: string): Tone {
  switch (displayStatus) {
    case 'SEARCHING':
      return 'warning';
    case 'ASSIGNED':
    case 'EN_ROUTE':
    case 'ARRIVED':
    case 'ON_TRIP':
      return 'info';
    case 'COMPLETED':
      return 'success';
    case 'NOT_FULFILLED':
      return 'danger';
    default:
      return 'neutral';
  }
}

export const SEGMENT_LABEL: Record<string, string> = {
  EMERGENCY: 'Emergency',
  SCHEDULED: 'Scheduled',
  HOSPITAL: 'Hospital',
  UNFULFILLED: 'Unfulfilled',
  DELAYED: 'Delayed',
};

export function segmentTone(segment: string): Tone {
  if (segment === 'UNFULFILLED') return 'danger';
  if (segment === 'DELAYED') return 'warning';
  return 'neutral';
}

export function formatClock(iso: string): string {
  return new Date(iso).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString([], {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function formatDistance(meters: number | null): string {
  return meters === null ? '—' : `${(meters / 1000).toFixed(1)} km`;
}

/** An id is not meaningful to a person; show only its tail so rows can still be told apart. */
export function shortId(id: string): string {
  return `…${id.slice(-6)}`;
}
