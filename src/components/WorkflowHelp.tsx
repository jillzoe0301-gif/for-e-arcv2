import type { ReactNode } from 'react';

export function WorkflowHelp({ label, children }: { label: string; children: ReactNode }) {
  return <details className="workflow-help">
    <summary aria-label={label} title={label}>?</summary>
    <div className="workflow-help-content">{children}</div>
  </details>;
}
