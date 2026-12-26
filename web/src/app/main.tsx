import { initLocale } from '@/shared/i18n'
import './styles/global.css'

// 문구를 모듈 맨 위에서 상수로 쓰는 곳이 많아서, 언어를 먼저 불러온 뒤에 앱 모듈을 읽습니다.
await initLocale()
const { mount } = await import('./root/mount')
mount(document.getElementById('root')!)
