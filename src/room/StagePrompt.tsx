import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'

export function StagePrompt({ icon: Icon, title, description, children, role }: {
  icon: LucideIcon
  title: string
  description?: string
  children?: ReactNode
  role?: 'alert' | 'status'
}) {
  return <div className="stage-prompt" role={role}>
    <span className="stage-prompt-icon"><Icon size={27} aria-hidden="true" /></span>
    <h2>{title}</h2>
    {description && <p>{description}</p>}
    {children && <div className="stage-prompt-actions">{children}</div>}
  </div>
}
