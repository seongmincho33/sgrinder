import { initLocale } from '@/shared/i18n'
import './styles/global.css'

// Many modules use UI text in top-level constants, so load the language first and the app modules after it.
await initLocale()
const { mount } = await import('./root/mount')
mount(document.getElementById('root')!)
