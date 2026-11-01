import { Check, Plus, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import usePresence from '../usePresence.js'

export default function SourcePicker({ sources, value, onChange, openUp = false }) {
    const [open, setOpen] = useState(false)
    const showMenu = usePresence(open, 260)
    const ref = useRef(null)

    useEffect(() => {
        if (!open) return
        const close = (e) => {
            if (!ref.current?.contains(e.target)) setOpen(false)
        }
        document.addEventListener('mousedown', close)
        return () => document.removeEventListener('mousedown', close)
    }, [open])

    const selected = sources.filter((s) => value.includes(s.id))
    const toggle = (id) => onChange(value.includes(id) ? value.filter((v) => v !== id) : [...value, id])

    return (
        <div className="picker" ref={ref}>
            {selected.map((s) => (
                <span key={s.id} className="chip">
                    {s.name}
                    <button type="button" onClick={() => toggle(s.id)} title={`Remove ${s.name}`}>
                        <X size={14} />
                    </button>
                </span>
            ))}
            <button type="button" className="add-chip" onClick={() => setOpen(!open)} title="Attach sources">
                <Plus size={16} />
                {selected.length === 0 && 'Add source'}
            </button>
            {showMenu && (
                <div className={`menu ${openUp ? 'up' : ''}`} data-state={open ? 'open' : 'closed'}>
                    <div className="menu-title">Sources</div>
                    {sources.length === 0 && <div className="menu-title">No sources yet. Create one in Sources.</div>}
                    {sources.map((s) => (
                        <button type="button" key={s.id} className={`menu-item ${value.includes(s.id) ? 'selected' : ''}`} onClick={() => toggle(s.id)}>
                            <span className="check">{value.includes(s.id) && <Check size={14} strokeWidth={3} />}</span>
                            <span>{s.name}</span>
                            <span className="meta">{s.indexed_count} pages</span>
                        </button>
                    ))}
                </div>
            )}
        </div>
    )
}
