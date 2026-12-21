const paths = {
  alert: 'M12 3 2 21h20L12 3Zm0 6v5m0 3v.2',
  expand: 'M4 9V4h5m6 0h5v5m0 6v5h-5M9 20H4v-5',
  compare: 'M12 2v20M8 9l-3 3 3 3m8-6 3 3-3 3',
  edit: 'M4 16l12-12 4 4L8 20H4zM14 6l4 4',
  calendar: 'M3 5h18v16H3zM3 10h18M8 3v4m8-4v4M8 14h1m6 0h1m-8 3h1',
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  radar: 'M20 11a8 8 0 1 1-7-7M16 12a4 4 0 1 1-4-4M12 12l9-9',
  x: 'M3 3h5l13 18h-5zM3 21l7.6-8.1M14 10l6-7',
  group: 'M13 8a3 3 0 1 1-6 0 3 3 0 1 1 6 0ZM3 20a7 6 0 0 1 14 0ZM17 6q5 3 0 6m1 3q3 1 3 5',
  studio:
    'M10 3l2.2 6.8L19 12l-6.8 2.2L10 21l-2.2-6.8L1 12l6.8-2.2L10 3ZM19 2v5m-2.5-2.5h5M20 17v4m-2-2h4',
  products: 'M3 7l9-5 9 5v10l-9 5-9-5V7ZM3 7l9 5 9-5m-9 5v10M7.5 4.5l9 5V13',
  records: 'M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5M12 7v5l3 2',
  audit: 'M12 2l8 3v6q0 7-8 11-8-4-8-11V5ZM8.5 11.5l2.5 2.5 5-5',
  quote: 'M5 3h14q2 0 2 2v11H9l-6 5V5q0-2 2-2ZM8 8h8m-8 4h5',
  truck:
    'M3 17V5h12v12H8m7-9h4l3 5v4h-2M5 19a2 2 0 1 0 0-4 2 2 0 1 0 0 4ZM18 19a2 2 0 1 0 0-4 2 2 0 1 0 0 4Z',
  wallet: 'M20 8H5a2 2 0 0 1 0-4h13v4M3 6v13h18V8m0 4h-6v4h6',
  user: 'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21a8 6 0 0 1 16 0',
  settings:
    'M3 7h3m4 0h11M3 17h10m4 0h4M10 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm7 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
  globe: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM2 12h20M12 2q-9 10 0 20 9-10 0-20Z',
  upload: 'M12 16V3m-5 5 5-5 5 5M4 14v6h16v-6',
  image: 'M3 4h18v16H3ZM3 17l6-6 5 5 3-3 4 4M17 8a1 1 0 1 1-2 0 1 1 0 1 1 2 0',
  check: 'M4 12l5 5L20 6',
  close: 'M6 6l12 12M18 6 6 18',
  plus: 'M12 4v16M4 12h16',
  send: 'M3 9l18-6-6 18-4-8-8-4Zm8 4L21 3',
  copy: 'M9 9h12v12H9ZM5 15H3V3h12v2',
  heart: 'M12 21 4 13C-2 6 7 0 12 7 17 0 26 6 20 13Z',
  repeat: 'M3 11V7h16l-3-3m3 3-3 3m5 3v4H5l3-3m-3 3 3 3',
  sheet: 'M5 2h10l4 4v16H5ZM9 10h6m-6 4h6m-6 4h4',
  mail: 'M2 5h20v14H2ZM2 5l10 8L22 5',
  eye: 'M2 12q10-16 20 0-10 16-20 0ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  arrow: 'M5 12h14m-6-6 6 6-6 6',
}
export type IconName = keyof typeof paths
export function Platform({ channel }: { channel: import('@ftw/contracts').Channel }) {
  const symbol = channel === 'facebook_page' ? 'f' : null
  const icon =
    channel === 'x'
      ? 'x'
      : channel === 'email'
        ? 'mail'
        : channel === 'catalogue'
          ? 'sheet'
          : channel === 'wordpress'
            ? 'globe'
            : channel === 'facebook_profile'
              ? 'user'
              : 'group'
  return (
    <span className={'platform ' + channel} aria-hidden="true">
      {symbol || <Icon name={icon} size={16} />}
    </span>
  )
}
export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  )
}
export function Sail() {
  return (
    <svg width="38" height="38" viewBox="0 0 40 40" aria-hidden="true">
      <path fill="#a9edbe" d="M21 5Q18 14 7 25H21Z" />
      <path fill="white" d="M24 11L33 25H24ZM6 28H34L28 33H12Z" />
    </svg>
  )
}
