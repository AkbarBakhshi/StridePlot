import { useAppStore } from '@/lib/store'

export function useRouteGeneration() {
  const generateRoute = useAppStore((s) => s.generateRoute)
  const isGenerating = useAppStore((s) => s.isGenerating)
  const currentRoute = useAppStore((s) => s.currentRoute)

  return { generateRoute, isGenerating, currentRoute }
}
