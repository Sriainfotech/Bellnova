import { GUIDES } from '@/screens/guides';

/**
 * Plain-language help under every screen title: one visible sentence on what the page is for, and a short
 * "How this screen works" section (who uses it, where its data comes from, what to do). Words only.
 */
export function ScreenGuide({ screenId }: { screenId: string }) {
  const guide = GUIDES[screenId];
  if (!guide) return null;
  return (
    <div className="screen-guide">
      <p className="screen-purpose">{guide.purpose}</p>
      <details>
        <summary>How this screen works</summary>
        <dl>
          <dt>Who uses it</dt>
          <dd>{guide.who}</dd>
          <dt>Where the data comes from</dt>
          <dd>{guide.source}</dd>
          <dt>What you can do here</dt>
          <dd>{guide.actions}</dd>
        </dl>
      </details>
    </div>
  );
}
