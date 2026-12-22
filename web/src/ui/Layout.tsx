/** Page structure, figures and states shared by every screen. */
import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import { copy } from '../copy/en-GB'
import { number } from '../lib/format'
import { Icon, type IconName } from './Icon'
import { StatusDot, type Tone } from './Status'

export function PageHeader({ title, sub, actions }: { title: string; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="page-head">
      <div className="titles">
        <h1>{title}</h1>
        {sub ? <div className="sub">{sub}</div> : null}
      </div>
      {actions ? <div className="actions">{actions}</div> : null}
    </div>
  )
}

export function Card({
  title,
  hint,
  actions,
  flush = false,
  className = '',
  children,
}: {
  title?: string
  hint?: ReactNode
  actions?: ReactNode
  flush?: boolean
  className?: string
  children: ReactNode
}) {
  return (
    <section className={`card${flush ? ' flush' : ''}${className ? ` ${className}` : ''}`}>
      {title ? (
        <div className="card-head">
          <div>
            <h2>{title}</h2>
            {hint ? <div className="hint">{hint}</div> : null}
          </div>
          {actions}
        </div>
      ) : null}
      {children}
    </section>
  )
}

/**
 * The main action, fixed at the bottom where a thumb reaches it. It measures itself and pads the page by
 * its own height, so it never covers the last field or the last row of a list.
 */
export function ActionBar({ children, className = '' }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const root = document.documentElement
    const apply = () => root.style.setProperty('--actionbar', `${Math.ceil(element.offsetHeight)}px`)
    apply()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(apply)
    observer?.observe(element)
    return () => {
      observer?.disconnect()
      root.style.setProperty('--actionbar', '0px')
    }
  }, [])
  return (
    <div className={`action-bar${className ? ` ${className}` : ''}`} ref={ref}>
      <div className="inner">{children}</div>
    </div>
  )
}

export function EmptyState({
  icon = 'info',
  title,
  body,
}: {
  icon?: IconName
  title: string
  body?: string
}) {
  return (
    <div className="empty">
      <span className="ico" aria-hidden="true">
        <Icon name={icon} />
      </span>
      <strong>{title}</strong>
      {body ? <span>{body}</span> : null}
    </div>
  )
}

export function Skeleton({ height = 80, count = 1 }: { height?: number; count?: number }) {
  return (
    <div className="stack" aria-busy="true" aria-label={copy.common.loading}>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="skeleton" style={{ height }} />
      ))}
    </div>
  )
}

/** Stat tile: label, value and an optional note. A status figure carries its status icon beside the word. */
export function Stat({
  label,
  value,
  note,
  status,
  icon,
  big = false,
}: {
  label: string
  value: ReactNode
  note?: ReactNode
  status?: Tone
  icon?: IconName
  big?: boolean
}) {
  return (
    <div className={`stat${big ? ' big' : ''}`}>
      <span className="label">
        {status ? (
          <StatusDot status={status} />
        ) : icon ? (
          <span className="dot-ico neutral" aria-hidden="true">
            <Icon name={icon} />
          </span>
        ) : null}
        {label}
      </span>
      <span className="value">{value}</span>
      {note ? <span className="note">{note}</span> : null}
    </div>
  )
}

/** One ratio against its whole. Amber once it needs attention; never red, which means Collected. */
export function Meter({
  value,
  max,
  label,
  warn = false,
  thick = false,
}: {
  value: number
  max: number
  label: string
  warn?: boolean
  thick?: boolean
}) {
  const share = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0
  return (
    <div
      className={`meter${warn ? ' warn' : ''}${thick ? ' thick' : ''}`}
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
    >
      <span style={{ width: `${share * 100}%` }} />
    </div>
  )
}

export interface SplitPart {
  status: Tone
  label: string
  value: number
}

/**
 * One whole split into its parts, read at a glance: the tall segmented bar (28 px, 2 px gaps, 4 px corners).
 * The share is printed in a block only when it fits; the legend names every part with its count.
 * Parts are ordered so red and green never touch (they fail the colour-blind check side by side).
 */
export function SplitBar({ parts, label }: { parts: SplitPart[]; label: string }) {
  const total = parts.reduce((sum, part) => sum + part.value, 0)
  const summary = parts.map((part) => `${part.label}: ${number(part.value)}`).join(', ')
  return (
    <div>
      {total === 0 ? (
        <div className="splitbar empty" role="img" aria-label={`${label}. ${summary}`} />
      ) : (
        <div className="splitbar" role="img" aria-label={`${label}. ${summary}`}>
          {parts
            .filter((part) => part.value > 0)
            .map((part) => {
              const share = part.value / total
              return (
                <span
                  key={part.status}
                  className={`s-${part.status}`}
                  style={{ flexGrow: part.value, flexBasis: 0 }}
                  title={`${part.label}: ${number(part.value)} (${Math.round(share * 100)}%)`}
                >
                  {share >= 0.12 ? `${Math.round(share * 100)}%` : ''}
                </span>
              )
            })}
        </div>
      )}
      <ul className="legend">
        {parts.map((part) => (
          <li key={part.status}>
            <StatusDot status={part.status} />
            {part.label}
            <span className="count">{number(part.value)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  const first = words[0]?.[0] ?? '?'
  const last = words.length > 1 ? (words[words.length - 1]?.[0] ?? '') : ''
  return `${first}${last}`.toUpperCase()
}

/** First and last initials for a list avatar. Decoration only: the name is always written beside it. */
export function Initials({ name }: { name: string }) {
  return (
    <span className="initials" aria-hidden="true">
      {initialsOf(name)}
    </span>
  )
}

/** Scrolls a freshly shown result into view on a small screen. */
export function useScrollIntoView<T extends HTMLElement>(key: unknown) {
  const ref = useRef<T>(null)
  useEffect(() => {
    if (key) ref.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [key])
  return ref
}
