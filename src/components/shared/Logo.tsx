import Image from 'next/image'

export function Logo() {
  return (
    <div className="flex min-w-0 max-w-full items-center rounded-md bg-white px-2 py-1 shadow-sm ring-1 ring-stone-200/80 dark:bg-white dark:ring-stone-600/40">
      <Image
        src="/routaly-logo.png"
        alt="Routaly"
        width={160}
        height={40}
        className="h-8 w-auto max-w-full object-contain object-left"
        priority
      />
    </div>
  )
}
