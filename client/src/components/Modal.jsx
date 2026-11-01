import { X } from 'lucide-react'
import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import usePresence from '../usePresence.js'

export default function Modal({ open, onClose, onSubmit, title, description, children, footer }) {
    const show = usePresence(open, 320)

    useEffect(() => {
        if (!open) return
        const onKey = (e) => e.key === 'Escape' && onClose()
        document.addEventListener('keydown', onKey)
        return () => document.removeEventListener('keydown', onKey)
    }, [open, onClose])

    if (!show) return null

    return createPortal(
        <div
            className="modal-backdrop"
            data-state={open ? 'open' : 'closed'}
            onMouseDown={(e) => e.target === e.currentTarget && onClose()}
        >
            <form
                className="modal"
                role="dialog"
                aria-modal="true"
                aria-label={title}
                onSubmit={(e) => {
                    e.preventDefault()
                    onSubmit?.()
                }}
            >
                <div className="modal-header">
                    <div>
                        <h2>{title}</h2>
                        {description && <p>{description}</p>}
                    </div>
                    <button type="button" className="icon-btn" onClick={onClose} title="Close">
                        <X size={20} />
                    </button>
                </div>
                {children && <div className="modal-body stack">{children}</div>}
                <div className="modal-footer">{footer}</div>
            </form>
        </div>,
        document.body,
    )
}
