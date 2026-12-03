import type { ReactNode } from 'react'

export function LoadingStatus({ children, panel = false, className = '' }: {
  children: ReactNode; panel?: boolean; className?: string
}) {
  return <div className={`synq-loading-status ${panel ? 'synq-loading-panel' : ''} ${className}`} role="status">
    <span className="synq-loading-signal" aria-hidden="true" /><span>{children}</span>
  </div>
}

export function LoadingPage({ room = false, back }: { room?: boolean; back?: ReactNode }) {
  return <main className="synq-loading-page">
    {back}
    <div className="synq-loading-lockup">
      <span className="synq-loading-brand" aria-hidden="true">synq</span>
      <LoadingStatus>{room ? 'Entering the room…' : 'Opening Synq…'}</LoadingStatus>
    </div>
  </main>
}
