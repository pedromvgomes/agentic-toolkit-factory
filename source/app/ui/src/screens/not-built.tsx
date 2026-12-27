import { Typography } from '@vipengele/react-ui'
import { Page } from './page.tsx'

export function NotBuilt({ name }: { name: string }) {
  return (
    <Page title={name}>
      <Typography variant="body-sm" className="page-body">
        This screen is not built yet.
      </Typography>
    </Page>
  )
}
