import { useAppStore } from '@/lib/store'

export function useRouteGeneration() {
  const submitPrompt = useAppStore((s) => s.submitPrompt)
  const loadingPhase = useAppStore((s) => s.loadingPhase)
  const currentRoute = useAppStore((s) => s.currentRoute)

  return { submitPrompt, loadingPhase, currentRoute }
}
