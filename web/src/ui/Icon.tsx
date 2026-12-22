/** Inline icons: nothing to download, works offline. Every status icon is paired with a word. */
const paths = {
  tick: 'M5 12.5l4.5 4.5L19 7.5',
  cross: 'M6 6l12 12M18 6L6 18',
  circle: 'M12 4a8 8 0 1 0 0 16a8 8 0 1 0 0-16',
  warning:
    'M10.3 4.2L2.6 17.6A2 2 0 0 0 4.3 20.6h15.4a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0zM12 9.5v4.5M12 17.2v.3',
  star: 'M12 3l2.7 5.8 6.3.7-4.7 4.3 1.3 6.2L12 17l-5.6 3 1.3-6.2L3 9.5l6.3-.7L12 3z',
  cloudOff: 'M3 3l18 18M7 18h10a4 4 0 0 0 1.2-7.8M5.6 9.6A4 4 0 0 0 7 18M9.5 6.3A6 6 0 0 1 17.5 10',
  clock: 'M12 4a8 8 0 1 0 0 16a8 8 0 1 0 0-16M12 8v4.5l3 2',
  sync: 'M4 12a8 8 0 0 1 14-5.3M20 12a8 8 0 0 1-14 5.3M18 3v4h-4M6 21v-4h4',
  lock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
  unlock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 6.8-1.2',
  back: 'M15 5l-7 7 7 7',
  chevron: 'M9 5l7 7-7 7',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  search: 'M10.5 4a6.5 6.5 0 1 0 0 13a6.5 6.5 0 1 0 0-13M15.5 15.5L20 20',
  clearInput: 'M12 3.5a8.5 8.5 0 1 0 0 17a8.5 8.5 0 1 0 0-17M9.2 9.2l5.6 5.6M14.8 9.2l-5.6 5.6',
  backspace: 'M9 5h11v14H9l-6-7 6-7zM12 9l5 6M17 9l-5 6',
  download: 'M12 4v11M7 10l5 5 5-5M5 20h14',
  user: 'M12 4a4 4 0 1 0 0 8a4 4 0 1 0 0-8M4 21a8 8 0 0 1 16 0',
  userPlus: 'M10 4a4 4 0 1 0 0 8a4 4 0 1 0 0-8M3 21a7 7 0 0 1 14 0M19 8v6M16 11h6',
  users: 'M9 4a4 4 0 1 0 0 8a4 4 0 1 0 0-8M2 21a7 7 0 0 1 14 0M16 4.5a4 4 0 0 1 0 7M18 14.5a7 7 0 0 1 4 6.5',
  phone: 'M7 3h10v18H7zM11 18h2',
  info: 'M12 4a8 8 0 1 0 0 16a8 8 0 1 0 0-16M12 11v5M12 8v.5',
  logout: 'M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10',
  gate: 'M4 20V6M20 20V6M4 9h16M4 15h16M9 9v6M14 9v6',
  menu: 'M4 7h16M4 12h16M4 17h16',
  board: 'M4 4h7v9H4zM13 4h7v5h-7zM13 11h7v9h-7zM4 15h7v5H4z',
  handout:
    'M3.5 10h17l-1.7 9.3a2 2 0 0 1-2 1.7H7.2a2 2 0 0 1-2-1.7L3.5 10zM8 10l3.2-6M16 10l-3.2-6M9.5 14v3.5M14.5 14v3.5',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3zM8.5 12l2.5 2.5 4.5-4.5',
  alert: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M12 7.5v5.5M12 16.4v.3',
  sliders: 'M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1M15 4v4M9 10v4M17 16v4',
  boxes: 'M3 8l9-5 9 5v8l-9 5-9-5V8zM3 8l9 5 9-5M12 13v8',
  clipboard: 'M9 3.5h6v3H9zM9 5H6v16h12V5h-3M9 13l2 2 4-4',
  chart: 'M4 20h16M7 16v-5M12 16V7M17 16v-8',
  message: 'M4 5h16v11H9l-5 4V5z',
  history: 'M3.5 12a8.5 8.5 0 1 0 2.5-6M3 4v4h4M12 8v4.5l3 2',
  play: 'M7 4.5l12 7.5-12 7.5V4.5z',
  power: 'M12 3v8M6.3 6.3a8 8 0 1 0 11.4 0',
  calendar: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
  ink: 'M12 3c3.5 4.5 6 7.6 6 11a6 6 0 0 1-12 0c0-3.4 2.5-6.5 6-11z',
  ticket: 'M4 7h16v3a2 2 0 0 0 0 4v3H4v-3a2 2 0 0 0 0-4V7zM14.5 7v10',
  file: 'M7 3h7l5 5v13H7zM14 3v5h5',
  send: 'M4 12l16-8-6 16-3-7-7-1z',
  trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13',
  sparkle:
    'M12 3v4M12 17v4M3 12h4M17 12h4M6.3 6.3l2.4 2.4M15.3 15.3l2.4 2.4M6.3 17.7l2.4-2.4M15.3 8.7l2.4-2.4',
  truck:
    'M3 6h11v10H3zM14 10h4l3 3v3h-7M5.5 18a2 2 0 1 0 4 0a2 2 0 1 0-4 0M15.5 18a2 2 0 1 0 4 0a2 2 0 1 0-4 0',
  edit: 'M4 20h4L19 9l-4-4L4 16v4zM14 6l4 4',
  key: 'M8 11a4 4 0 1 0 0 8a4 4 0 1 0 0-8M10.8 12.2L20 3M16 7l3 3M14 9l2 2',
} as const

export type IconName = keyof typeof paths | 'basket'

export function Icon({ name, title }: { name: IconName; title?: string }) {
  if (name === 'basket') return <BasketMark />
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={title ? undefined : true}
      role={title ? 'img' : undefined}
    >
      {title ? <title>{title}</title> : null}
      <path d={paths[name]} />
    </svg>
  )
}

/** The Kikapu mark: a white basket with a gold handle on CHRISCO navy. */
export function BasketMark() {
  return (
    <svg viewBox="0 0 64 64" aria-hidden="true">
      <rect width="64" height="64" rx="14" fill="#000F66" />
      <path
        d="M20 28c0-8 5.5-13 12-13s12 5 12 13"
        fill="none"
        stroke="#FFD54A"
        strokeWidth="4"
        strokeLinecap="round"
      />
      <path d="M12 28h40l-5 22H17z" fill="#FFFFFF" />
      <path d="M17 35h30M19 42h26M26 28v22M38 28v22" stroke="#000F66" strokeWidth="2.5" />
    </svg>
  )
}

/** A faint woven pattern for the sign-in hero: a kikapu is a woven basket. Decoration only. */
export function Weave({ className }: { className?: string }) {
  const lines = []
  for (let i = 0; i < 9; i++) {
    const p = 20 + i * 20
    lines.push(<path key={`h${i}`} d={`M0 ${p}c30-8 60 8 90 0s60-8 90 0 60 8 90 0`} />)
    lines.push(<path key={`v${i}`} d={`M${p} 0c-8 30 8 60 0 90s-8 60 0 90 8 60 0 90`} />)
  }
  return (
    <svg
      className={className}
      viewBox="0 0 200 200"
      fill="none"
      stroke="#FFFFFF"
      strokeWidth="5"
      strokeLinecap="round"
      aria-hidden="true"
    >
      {lines}
    </svg>
  )
}
