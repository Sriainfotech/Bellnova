export function findCalls(source: string): { method: string; path: string }[];
export function checkCoverage(
  spec: { paths?: Record<string, Record<string, unknown>> },
  calls: { method: string; path: string }[],
): string[];
