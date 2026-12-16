import fsd from '@feature-sliced/steiger-plugin'
import { defineConfig } from 'steiger'

export default defineConfig([
  ...fsd.configs.recommended,
  {
    // 페이지마다 위젯을 하나씩 쓰는 구조라, 슬라이스를 일부러 나눠 둔 것은 허용
    rules: { 'fsd/insignificant-slice': 'off' },
  },
])
