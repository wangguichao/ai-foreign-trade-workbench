import { useEffect, useState } from 'react'

// Read the monotonic clock on each tick so background tab throttling never loses time.
export function useElapsed(start?: number) {
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (start === undefined) return
    const timer = window.setInterval(() => setTick(performance.now()), 1000)
    return () => window.clearInterval(timer)
  }, [start])
  return start === undefined ? 0 : Math.max(0, Math.floor((tick - start) / 1000))
}

export function duration(start: number) {
  const seconds = (performance.now() - start) / 1000
  return seconds < 0.1 ? '不足 0.1 秒' : Number(seconds.toFixed(1)) + ' 秒'
}
