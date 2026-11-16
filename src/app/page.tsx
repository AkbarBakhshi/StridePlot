import { AppShell } from '@/components/layout/AppShell'
import { coverageLabel } from '@/lib/coverage'

export default function Home() {
  return <AppShell coverage={coverageLabel()} />
}
