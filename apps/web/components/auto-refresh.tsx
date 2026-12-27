'use client'
import { useRouter } from 'next/navigation'
import { useEffect } from 'react'

/** Looks again every 2 seconds while something is on the way. Rests when nobody looks at the page. */
export function AutoRefresh({ on }: { on: boolean }) {
  const router = useRouter()
  useEffect(() => {
    if (!on) return
    const t = setInterval(() => document.visibilityState === 'visible' && router.refresh(), 2000)
    return () => clearInterval(t)
  }, [on, router])
  return null
}
