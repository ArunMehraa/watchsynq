import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'

export function StageModeHeading({ icon: Icon, title, titleId, back, actions }: {
  icon: LucideIcon
  title: string
  titleId?: string
  back?: ReactNode
  actions?: ReactNode
}) {
  return <header className="stage-mode-heading">
    {back}
    <div className="stage-mode-title">
      <span className="stage-mode-mark"><Icon size={23} aria-hidden="true" /></span>
      <h2 id={titleId}>{title}</h2>
    </div>
    {actions}
  </header>
}
