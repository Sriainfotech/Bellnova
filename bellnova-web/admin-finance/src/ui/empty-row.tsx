import type { ReactNode } from 'react';

/**
 * An empty table row that says what is missing and why, not just "No rows". `title` keeps the sentence the screen
 * always showed; `children` adds who fills the list and what to do next.
 */
export function EmptyRow({
  colSpan,
  title,
  children,
}: {
  colSpan: number;
  title: string;
  children?: ReactNode;
}) {
  return (
    <tr>
      <td colSpan={colSpan}>
        <strong>{title}</strong>
        {children ? <span className="empty-why">{children}</span> : null}
      </td>
    </tr>
  );
}
