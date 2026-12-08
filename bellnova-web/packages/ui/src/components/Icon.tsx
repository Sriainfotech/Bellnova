/**
 * BELNOVA's own small icon set: 24 x 24 line icons drawn with the text colour (currentColor), so they follow
 * every theme token. Decorative by default (aria-hidden); pass `label` only when the icon is the sole content
 * of a control and nothing else names it. No icon library is used (project rule 8: no new dependency without
 * an ADR).
 */
const PATHS = {
  dashboard: ['M4 4h7v7H4z', 'M13 4h7v4h-7z', 'M13 10h7v10h-7z', 'M4 13h7v7H4z'],
  building: [
    'M4 21V5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v16',
    'M15 9h4a1 1 0 0 1 1 1v11',
    'M3 21h18',
    'M8 8h3',
    'M8 12h3',
    'M8 16h3',
  ],
  hospital: [
    'M4 21V7a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v14',
    'M3 21h18',
    'M12 9v6',
    'M9 12h6',
    'M10 21v-3h4v3',
  ],
  ambulance: [
    'M3 16V7a1 1 0 0 1 1-1h10v10',
    'M14 9h4l3 4v3h-2',
    'M3 16h2',
    'M10 16h4',
    'M7.5 18.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
    'M16.5 18.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
    'M8.5 8.5v4',
    'M6.5 10.5h4',
  ],
  users: [
    'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z',
    'M2.5 20a6.5 6.5 0 0 1 13 0',
    'M16 4.5a3.5 3.5 0 0 1 0 6.5',
    'M18.5 14a6 6 0 0 1 3 6',
  ],
  calendar: [
    'M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z',
    'M4 10h16',
    'M8 3v4',
    'M16 3v4',
    'M12 13v3l2 1',
  ],
  shield: ['M12 3l7 3v5c0 4.5-3 8.5-7 10-4-1.5-7-5.5-7-10V6z', 'M9 12l2 2 4-4'],
  key: ['M8 15a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'M11.5 11H21', 'M17 11v3', 'M20 11v2'],
  sliders: [
    'M4 6h10',
    'M18 6h2',
    'M16 4v4',
    'M4 12h4',
    'M12 12h8',
    'M10 10v4',
    'M4 18h12',
    'M20 18h0',
    'M18 16v4',
  ],
  clipboard: [
    'M9 4h6v3H9z',
    'M9 5H6a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1h-3',
    'M9 13l2 2 4-4',
  ],
  bell: ['M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z', 'M10 20a2 2 0 0 0 4 0'],
  wallet: ['M4 7a2 2 0 0 1 2-2h11v4', 'M4 7v11a2 2 0 0 0 2 2h14V9H6a2 2 0 0 1-2-2z', 'M16 14.5h1'],
  tag: ['M3 12V4h8l10 10-8 8z', 'M7.5 8.5h0.01'],
  percent: [
    'M19 5L5 19',
    'M7.5 9.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
    'M16.5 18.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  ],
  card: [
    'M3 7a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z',
    'M3 10h18',
    'M7 15h4',
  ],
  file: [
    'M6 3h8l5 5v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z',
    'M14 3v5h5',
    'M9 13h6',
    'M9 17h6',
  ],
  book: ['M5 4h11a2 2 0 0 1 2 2v14H7a2 2 0 0 1-2-2z', 'M5 18a2 2 0 0 1 2-2h11', 'M9 8h5'],
  banknote: [
    'M3 7h18v10H3z',
    'M12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
    'M6 10v4',
    'M18 10v4',
  ],
  scale: [
    'M12 4v16',
    'M7 20h10',
    'M5 8h14',
    'M5 8l-2.5 6a3 3 0 0 0 5 0z',
    'M19 8l-2.5 6a3 3 0 0 0 5 0z',
  ],
  report: ['M4 20V4', 'M4 20h16', 'M8 16v-4', 'M12 16V8', 'M16 16v-6'],
  trend: ['M3 17l6-6 4 4 8-8', 'M15 7h6v6'],
  activity: ['M3 12h4l3-8 4 16 3-8h4'],
  award: ['M12 15a6 6 0 1 0 0-12 6 6 0 0 0 0 12z', 'M8.5 14l-1.5 7 5-3 5 3-1.5-7'],
  route: [
    'M6 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
    'M18 8a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
    'M8 18h7a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h7',
  ],
  pie: ['M12 3v9h9', 'M20.5 15.5A9 9 0 1 1 8.5 3.7'],
  star: ['M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z'],
  download: ['M12 4v11', 'M7 10l5 5 5-5', 'M5 20h14'],
  lock: ['M6 11h12v9H6z', 'M8.5 11V8a3.5 3.5 0 0 1 7 0v3'],
  map: ['M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2z', 'M9 4v14', 'M15 6v14'],
  logout: ['M15 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4', 'M10 16l-4-4 4-4', 'M6 12h10'],
  menu: ['M4 7h16', 'M4 12h16', 'M4 17h16'],
  tick: ['M5 12.5l4.5 4.5L19 7.5'],
  sun: [
    'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
    'M12 3v2',
    'M12 19v2',
    'M3 12h2',
    'M19 12h2',
    'M5.6 5.6l1.4 1.4',
    'M17 17l1.4 1.4',
    'M18.4 5.6L17 7',
    'M7 17l-1.4 1.4',
  ],
  moon: ['M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z'],
  monitor: [
    'M4 5h16a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z',
    'M9 20h6',
    'M12 16v4',
  ],
  close: ['M6 6l12 12', 'M18 6L6 18'],
  chevronsLeft: ['M11 17l-5-5 5-5', 'M18 17l-5-5 5-5'],
  chevronsRight: ['M13 7l5 5-5 5', 'M6 7l5 5-5 5'],
  check: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M8 12l3 3 5-6'],
  alert: ['M12 4l9 16H3z', 'M12 10v4', 'M12 17h0.01'],
  info: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 11v5', 'M12 8h0.01'],
  search: ['M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z', 'M20 20l-4-4'],
  user: ['M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', 'M4 21a8 8 0 0 1 16 0'],
  clock: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 7v5l3 2'],
  heart: [
    'M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.5-7 10-7 10z',
    'M8 11h2l1-2 2 4 1-2h2',
  ],
} as const;

export type IconName = keyof typeof PATHS;

export const ICON_NAMES = Object.keys(PATHS) as IconName[];

export function Icon({
  name,
  size = 18,
  label,
  className,
}: {
  name: IconName;
  size?: number;
  /** Only when the icon alone must name something; otherwise it is hidden from assistive technology. */
  label?: string;
  className?: string;
}) {
  return (
    <svg
      className={['bn-icon', className].filter(Boolean).join(' ')}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      focusable="false"
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
    >
      {PATHS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
