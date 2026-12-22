import { useEffect, useRef, type ReactNode } from 'react'
import { copy } from '../copy/en-GB'
import { Icon } from './Icon'

/** One confirm sheet at most: no modal chains (brief 11). Slides up on a phone, centred on a laptop. */
export function Sheet({
  title,
  children,
  onClose,
}: {
  title: string
  children: ReactNode
  onClose: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  useEffect(() => {
    close.current = onClose
  })
  // Runs once per opening, so a parent that re-renders never pulls focus out of a field being typed in.
  useEffect(() => {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null
    if (!ref.current?.contains(document.activeElement)) ref.current?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close.current()
    }
    document.addEventListener('keydown', onKey)
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = overflow
      if (before?.isConnected) before.focus()
    }
  }, [])
  return (
    <div className="sheet-backdrop" onClick={() => close.current()}>
      <div
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        ref={ref}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="grabber" aria-hidden="true" />
        <div className="sheet-head">
          <h2>{title}</h2>
          <button
            type="button"
            className="icon-button"
            aria-label={copy.common.close}
            onClick={() => close.current()}
          >
            <Icon name="cross" />
          </button>
        </div>
        {children}
      </div>
    </div>
  )
}
