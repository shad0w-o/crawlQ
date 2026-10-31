import { useEffect, useState } from 'react'

// Keeps something mounted for `ms` after `open` turns false, so its exit animation can play.
// Returns whether to render it. Style the exit with a data-state="closed" attribute.
export default function usePresence(open, ms = 180) {
    const [mounted, setMounted] = useState(open)

    useEffect(() => {
        if (open) {
            setMounted(true)
            return
        }
        const timer = setTimeout(() => setMounted(false), ms)
        return () => clearTimeout(timer)
    }, [open, ms])

    return open || mounted
}
