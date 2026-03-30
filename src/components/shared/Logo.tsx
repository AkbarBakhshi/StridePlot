import { MapPin } from 'lucide-react'

export function Logo() {
  return (
    <div className="flex items-center gap-2">
      <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-green-600">
        <MapPin className="h-4 w-4 text-white" aria-hidden="true" />
      </div>
      <span className="font-bold tracking-tight text-stone-900 dark:text-stone-50">
        RunRoute
      </span>
    </div>
  )
}
