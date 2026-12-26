import fsd from '@feature-sliced/steiger-plugin'
import { defineConfig } from 'steiger'

export default defineConfig([
  ...fsd.configs.recommended,
  {
    // Each page uses a single widget, so allow slices that are split on purpose
    rules: { 'fsd/insignificant-slice': 'off' },
  },
])
