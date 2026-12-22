import { copy } from '../copy/en-GB'
import type { HouseStatus } from '../data/types'
import { Icon, type IconName } from './Icon'

export type Tone = HouseStatus | 'purple'

export const STATUS_ICONS: Record<Tone, IconName> = {
  grey: 'circle',
  green: 'tick',
  red: 'cross',
  orange: 'warning',
  purple: 'star',
}

/** Colour, word and icon together, so it works for colour-blind users and in glare (brief 11). */
export function StatusTag({ status, large = false }: { status: Tone; large?: boolean }) {
  return (
    <span className={`tag s-${status}${large ? ' lg' : ''}`}>
      <Icon name={STATUS_ICONS[status]} />
      {copy.status[status]}
    </span>
  )
}

/** The full-width band across the top of a household card: readable from across the lorry. */
export function StatusBand({ status }: { status: Tone }) {
  return (
    <div className={`status-band s-${status}`}>
      <Icon name={STATUS_ICONS[status]} />
      <span>{copy.status[status]}</span>
    </div>
  )
}

/** A small status icon in its colour, always beside the status word (legends and figure labels). */
export function StatusDot({ status }: { status: Tone }) {
  return (
    <span className={`dot-ico s-${status}`} aria-hidden="true">
      <Icon name={STATUS_ICONS[status]} />
    </span>
  )
}

/** done: a success, in royal with a tick, so it never looks like a refusal (red means Collected). */
export type BannerKind = Tone | 'info' | 'warn' | 'neutral' | 'done'

const BANNER_ICONS: Record<BannerKind, IconName> = {
  ...STATUS_ICONS,
  info: 'info',
  warn: 'warning',
  neutral: 'info',
  done: 'tick',
}

export interface BannerMessage {
  kind: BannerKind
  title: string
  body?: string | undefined
}

/** Full-width banners, not small toasts (brief 11). */
export function Banner({ message }: { message: BannerMessage | null }) {
  if (!message) return null
  const tone =
    message.kind === 'done'
      ? 'info'
      : ['info', 'warn', 'neutral'].includes(message.kind)
        ? message.kind
        : `s-${message.kind}`
  return (
    <div
      className={`banner ${tone}`}
      role={message.kind === 'red' || message.kind === 'warn' ? 'alert' : 'status'}
    >
      <span className="ico" aria-hidden="true">
        <Icon name={BANNER_ICONS[message.kind]} />
      </span>
      <div className="grow">
        <p>{message.title}</p>
        {message.body ? <p className="sub">{message.body}</p> : null}
      </div>
    </div>
  )
}
