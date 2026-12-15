import type { ReactNode } from 'react';

/**
 * A section that stays in the page, closed, and opens on request: a native
 * <details>, so it works from the keyboard and with a screen reader without
 * any script, and the browser's find-in-page opens it. The heading sits inside
 * the summary so the section is both a heading and a button.
 */
export function Disclosure({
  title,
  headingLevel = 3,
  hint,
  className,
  children,
}: {
  title: string;
  headingLevel?: 3 | 4;
  /** A few words on what is inside, shown beside the title while it is closed. */
  hint?: string;
  className?: string;
  children: ReactNode;
}) {
  const Heading = headingLevel === 3 ? 'h3' : 'h4';
  return (
    <details className={`disclosure ${className ?? ''}`.trim()}>
      <summary className="disclosure__summary">
        <Heading className="disclosure__title">{title}</Heading>
        {hint && <span className="disclosure__hint">{hint}</span>}
      </summary>
      <div className="disclosure__body">{children}</div>
    </details>
  );
}
