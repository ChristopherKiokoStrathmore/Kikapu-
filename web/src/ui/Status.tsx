import { copy } from '../copy/en-GB'
import type { HouseStatus } from '../data/types'
import { Icon, type IconName } from './Icon'

export type Tone = HouseStatus | 'purple'

const ICONS: Record<Tone, IconName> = {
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
      <Icon name={ICONS[status]} />
      {copy.status[status]}
    </span>
  )
}

/** done: a success, in royal with a tick, so it never looks like a refusal (red means Collected). */
export type BannerKind = Tone | 'info' | 'warn' | 'neutral' | 'done'

const BANNER_ICONS: Record<BannerKind, IconName> = {
  ...ICONS,
  info: 'info',
  warn: 'warning',
  neutral: 'info',
  done: 'tick',
}

export interface BannerMessage {
  kind: BannerKind
  title: string
  body?: string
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
      <Icon name={BANNER_ICONS[message.kind]} />
      <div>
        <p>{message.title}</p>
        {message.body ? <p className="sub">{message.body}</p> : null}
      </div>
    </div>
  )
}
