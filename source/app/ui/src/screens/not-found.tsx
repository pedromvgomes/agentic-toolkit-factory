import { Link, Typography } from '@vipengele/react-ui'
import { Link as RouterLink } from 'react-router'
import { Page } from './page.tsx'

export function NotFound() {
  return (
    <Page title="Not found">
      <Typography variant="body-sm" className="page-body">
        There is no such screen.{' '}
        <Link as={RouterLink} to="/floor">
          Floor
        </Link>
      </Typography>
    </Page>
  )
}
