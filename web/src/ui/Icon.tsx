/** Inline icons: nothing to download, works offline. Every status icon is paired with a word. */
const paths: Record<string, string> = {
  tick: 'M5 12.5l4.5 4.5L19 7.5',
  cross: 'M6 6l12 12M18 6L6 18',
  circle: 'M12 4a8 8 0 1 0 0 16a8 8 0 1 0 0-16',
  warning: 'M12 3l10 18H2L12 3zM12 10v5M12 18v.5',
  star: 'M12 3l2.7 5.8 6.3.7-4.7 4.3 1.3 6.2L12 17l-5.6 3 1.3-6.2L3 9.5l6.3-.7L12 3z',
  cloudOff: 'M3 3l18 18M7 18h10a4 4 0 0 0 1.2-7.8M5.6 9.6A4 4 0 0 0 7 18M9.5 6.3A6 6 0 0 1 17.5 10',
  clock: 'M12 4a8 8 0 1 0 0 16a8 8 0 1 0 0-16M12 8v4.5l3 2',
  sync: 'M4 12a8 8 0 0 1 14-5.3M20 12a8 8 0 0 1-14 5.3M18 3v4h-4M6 21v-4h4',
  lock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3',
  back: 'M15 5l-7 7 7 7',
  plus: 'M12 5v14M5 12h14',
  search: 'M10.5 4a6.5 6.5 0 1 0 0 13a6.5 6.5 0 1 0 0-13M15.5 15.5L20 20',
  backspace: 'M9 5h11v14H9l-6-7 6-7zM12 9l5 6M17 9l-5 6',
  download: 'M12 4v11M7 10l5 5 5-5M5 20h14',
  user: 'M12 4a4 4 0 1 0 0 8a4 4 0 1 0 0-8M4 21a8 8 0 0 1 16 0',
  phone: 'M7 3h10v18H7zM11 18h2',
  info: 'M12 4a8 8 0 1 0 0 16a8 8 0 1 0 0-16M12 11v5M12 8v.5',
  logout: 'M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10',
  gate: 'M4 20V6M20 20V6M4 9h16M4 15h16M9 9v6M14 9v6',
}

export type IconName = keyof typeof paths | 'basket'

export function Icon({ name, title }: { name: IconName; title?: string }) {
  if (name === 'basket') return <BasketMark />
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.4}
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

/** The Kikapu mark: a white basket on CHRISCO navy. */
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
