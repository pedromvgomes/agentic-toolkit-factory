import './page.css'
import { Typography } from '@vipengele/react-ui'
import type { ReactNode } from 'react'

/** A screen's header with its title, and what is under it. */
export function Page({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <>
      <header className="page-header">
        <Typography variant="h4" as="h1" weight="bold" className="page-title">
          {title}
        </Typography>
        {subtitle && (
          <Typography variant="body-sm" color="secondary">
            {subtitle}
          </Typography>
        )}
      </header>
      {children}
    </>
  )
}
