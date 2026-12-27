import '@fontsource/barlow/400.css'
import '@fontsource/barlow/500.css'
import '@fontsource/barlow/600.css'
import './theme.css'
import { Vipengele } from '@vipengele/react'
import type { ColorModePreference } from '@vipengele/react-tokens'
import type { ReactNode } from 'react'
import { factoryTheme } from './factory-theme.ts'

/** Light, dark, or `system` to follow the computer's setting. */
export type Appearance = ColorModePreference

/** The class that makes a primary `Button` orange: the button that needs the maintainer. */
export const orangeButtonClass = 'factory-button-orange'

export function Theme({ appearance = 'system', children }: { appearance?: Appearance; children: ReactNode }) {
  return (
    <Vipengele theme={factoryTheme} colorMode={appearance} className="factory-root">
      {children}
    </Vipengele>
  )
}
