# Kikapu brand and colour rules

## Source

CHRISCO Fellowship publishes no central brand guide online. The values below are the named brand tokens in the
compiled stylesheet of the CHRISCO Church Thika branch website (`https://chriscochurchthika.org`), checked on
21 December 2026:

- `<meta name="theme-color" content="#000F66">`
- the favicon: a white cross on a `#000F66` rounded square with a flame in `#BF0A30`, `#E5331B`, `#F7941D` and
  `#FFD54A`
- CSS custom properties `--color-navy`, `--color-royal`, `--color-topbar`, `--color-white`, `--color-brand-red`,
  `--color-flame-orange` and `--color-flame-gold`

Confirm with the church office before printing anything official.

## Brand colours

| Name | Hex | Contrast with white | Where Kikapu uses it |
| --- | --- | --- | --- |
| Navy | `#000F66` | 16.7:1 | App bar, headings, PWA theme colour, icon background |
| Royal | `#263996` | 10.0:1 | Primary buttons, links, selected tabs |
| Top bar | `#000A47` | 18.5:1 | Status strip, pressed buttons |
| White | `#FFFFFF` | n/a | Page background, text on navy |
| Flame gold | `#FFD54A` | 11.8:1 on navy | Keyboard focus ring on navy only |
| Brand red | `#BF0A30` | 6.4:1 | Not used: red means Collected, and it fails 7:1 |

## Kikapu's own icon

A white basket with a gold (`#FFD54A`) handle on a navy (`#000F66`) square: `web/public/favicon.svg` and the PNG icons
in `web/public/icons/` (192 and 512 px, maskable versions with the basket inside the safe zone, and a 180 px Apple touch
icon). It deliberately does not copy the church's cross-and-flame mark, so the app never passes for an official
church publication, and it never uses the flame reds (`#BF0A30`, `#E5331B`), because in Kikapu red means Collected.

## Status colours (functional, never decorative)

The brief asks for 7:1 contrast on status and actions, and for every status to show **a colour, a word and an icon**, so
it works for colour-blind users and in glare.

| Status | Word | Icon | Background | Text | Contrast |
| --- | --- | --- | --- | --- | --- |
| Not registered | Not registered | circle | `#474D55` | white | 8.5:1 |
| Ready to collect | Ready to collect | tick | `#166534` | white | 7.1:1 |
| Collected | Collected | cross | `#991B1B` | white | 8.3:1 |
| Needs a deacon | Needs a deacon | warning triangle | `#F59F00` | `#1A1A1A` | 8.2:1 |
| Guest | Guest | star | `#4C2A9E` | white | 9.9:1 |

Supporting colours: ink `#1A2233`, muted text `#4A5468` (7.6:1 on white), lines `#E4E8F0`, panels `#F3F5F9`, stale-copy
amber text `#7A4300` on `#FFF1DE` (7.2:1).

## Type and touch

- Body text at least 18 px, key numbers 32 px or more, system font stack.
- Touch targets at least 48 px; the main action sits at the bottom of the screen.
- Full-width banners, not toasts. A short vibration on success, a double vibration on refusal.
