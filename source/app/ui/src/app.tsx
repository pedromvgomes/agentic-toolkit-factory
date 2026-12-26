import { Vipengele } from '@vipengele/react'
import { Typography } from '@vipengele/react-ui'
import palette from '../../../brand/palette.json' with { type: 'json' }

export function App() {
  return (
    // The palette's light value is for a light background, so the page stays light.
    <Vipengele colorMode="light">
      <Typography variant="h1" style={{ color: palette.graphite.light }}>
        Factory
      </Typography>
    </Vipengele>
  )
}
