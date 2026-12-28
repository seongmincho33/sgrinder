import { tx } from '@/shared/i18n'

/** "This computer + 192.168.0.0/24" */
export const scanLabel = (s: { cidr: string; this_computer: boolean }) => [s.this_computer && tx('nearbyDiscovery.thisComputer'), s.cidr].filter(Boolean).join(' + ')
