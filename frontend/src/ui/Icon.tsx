import type { ReactNode } from "react";

export type IconName =
  | "bell" | "home" | "orders" | "pin" | "user" | "users" | "minus" | "plus" | "arrow" | "back" | "check"
  | "clock" | "truck" | "tricycle" | "chevron" | "chevronDown" | "droplet" | "shield" | "x" | "menu" | "search"
  | "phone" | "message" | "navigation" | "camera" | "alert" | "box" | "chart" | "store" | "settings"
  | "logout" | "edit" | "trash" | "cash" | "wallet" | "calendar" | "refresh" | "star" | "download"
  | "location" | "list" | "up" | "down" | "info" | "receipt" | "map"
  | "gallonFull" | "gallonEmpty" | "gallonOut" | "gallonCracked";

const JUG = <path d="M10 2.5h4M10.5 2.5v2.5M13.5 2.5V5M10.5 5C7.5 5.8 5.5 7.6 5.5 10.5v8A2.5 2.5 0 0 0 8 21h8a2.5 2.5 0 0 0 2.5-2.5v-8c0-2.9-2-4.7-5-5.5" />;

const P: Record<IconName, ReactNode> = {
  bell: (<><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" /><path d="M10 21h4" /></>),
  home: (<><path d="m3 10 9-7 9 7" /><path d="M5 9v12h14V9" /><path d="M9 21v-7h6v7" /></>),
  orders: (<><rect x="5" y="3" width="14" height="18" rx="2" /><path d="M9 7h6M9 11h6M9 15h4" /></>),
  receipt: (<><path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" /><path d="M9 8h6M9 12h6" /></>),
  pin: (<><path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z" /><circle cx="12" cy="10" r="2.5" /></>),
  user: (<><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></>),
  users: (<><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0" /><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6 6 0 0 1 3.5 6" /></>),
  minus: <path d="M5 12h14" />,
  plus: <path d="M12 5v14M5 12h14" />,
  arrow: (<><path d="M5 12h14" /><path d="m14 7 5 5-5 5" /></>),
  back: (<><path d="M19 12H5" /><path d="m10 7-5 5 5 5" /></>),
  check: <path d="m5 12 4 4L19 6" />,
  clock: (<><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>),
  tricycle: (<><path d="M3 8.5 5 5h7l1.5 3.5M3 8.5h10.5V15H3zM13.5 11H17l2.5 4M6.5 15h7" /><circle cx="6" cy="17.5" r="2" /><circle cx="18.5" cy="17.5" r="2" /></>),
  truck: (<><path d="M3 6h11v10H3zM14 10h4l3 3v3h-7z" /><circle cx="7" cy="18" r="2" /><circle cx="18" cy="18" r="2" /></>),
  chevron: <path d="m9 18 6-6-6-6" />,
  chevronDown: <path d="m6 9 6 6 6-6" />,
  up: <path d="m6 15 6-6 6 6" />,
  down: <path d="m6 9 6 6 6-6" />,
  droplet: <path d="M12 2S5 10 5 15a7 7 0 0 0 14 0c0-5-7-13-7-13Z" />,
  shield: (<><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" /><path d="m9 12 2 2 4-4" /></>),
  x: <path d="M6 6l12 12M18 6 6 18" />,
  menu: <path d="M4 6h16M4 12h16M4 18h16" />,
  search: (<><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></>),
  phone: <path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2" />,
  message: <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z" />,
  navigation: <path d="m3 11 18-8-8 18-2-8z" />,
  camera: (<><path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></>),
  alert: (<><path d="M12 3 2 20h20L12 3Z" /><path d="M12 10v4M12 17h.01" /></>),
  info: (<><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></>),
  box: (<><path d="m3 7 9-4 9 4v10l-9 4-9-4z" /><path d="m3 7 9 4 9-4M12 11v10" /></>),
  chart: (<><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></>),
  store: (<><path d="M4 10v10h16V10" /><path d="M3 10 5 4h14l2 6c0 1.5-1.3 2.5-3 2.5S15 11.5 15 10c0 1.5-1.3 2.5-3 2.5S9 11.5 9 10c0 1.5-1.3 2.5-3 2.5S3 11.5 3 10Z" /><path d="M10 20v-5h4v5" /></>),
  settings: (<><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" /></>),
  logout: (<><path d="M9 21H5V3h4" /><path d="m16 17 5-5-5-5M21 12H9" /></>),
  edit: (<><path d="M4 20h4L19 9l-4-4L4 16z" /><path d="m13.5 6.5 4 4" /></>),
  trash: (<><path d="M4 7h16M10 11v6M14 11v6" /><path d="M6 7l1 13h10l1-13M9 7V4h6v3" /></>),
  cash: (<><rect x="2" y="6" width="20" height="12" rx="2" /><circle cx="12" cy="12" r="2.5" /><path d="M6 9v.01M18 15v.01" /></>),
  wallet: (<><path d="M3 7h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><path d="M3 7l12-4v4M17 14h.01" /></>),
  calendar: (<><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></>),
  refresh: (<><path d="M20 11a8 8 0 0 0-14.9-4M4 4v4h4" /><path d="M4 13a8 8 0 0 0 14.9 4M20 20v-4h-4" /></>),
  star: <path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z" />,
  download: (<><path d="M12 4v11M7 10l5 5 5-5" /><path d="M4 20h16" /></>),
  location: (<><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3" /><circle cx="12" cy="12" r="7" /></>),
  list: <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />,
  map: (<><path d="m9 4-6 2v14l6-2 6 2 6-2V4l-6 2z" /><path d="M9 4v14M15 6v14" /></>),
  // 5-gallon round jug: cap, neck and body, drawn in four states for the gallon pool.
  gallonFull: (<><path d="M7 12h10v6.5a1.5 1.5 0 0 1-1.5 1.5h-7A1.5 1.5 0 0 1 7 18.5z" fill="currentColor" fillOpacity=".28" stroke="none" />{JUG}<path d="M7 12h10" /></>),
  gallonEmpty: (<>{JUG}<path d="M9.5 17.5h5" strokeDasharray="1.5 2" /></>),
  gallonOut: (<>{JUG}<path d="M15 15h7M19 12l3 3-3 3" /></>),
  gallonCracked: (<>{JUG}<path d="m11.5 8.5 1.8 3-2.3 2.2 2 3.3-1.2 2" /><path d="m13.3 11.5 1.7.6" /></>),
};

export function Icon({ name, size = 20, className }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={name === "star" ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      {P[name]}
    </svg>
  );
}

/** Water jug illustration used on product cards. */
export function WaterJug({ full = false }: { full?: boolean }) {
  const id = full ? "jug-full" : "jug-refill";
  return (
    <svg viewBox="0 0 118 140" className="water-jug" aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop stopColor={full ? "#83DCF4" : "#B9EAFA"} />
          <stop offset="1" stopColor={full ? "#168CC5" : "#4FB9E4"} />
        </linearGradient>
      </defs>
      <path d="M47 6h27v13H47z" fill="#1681B9" />
      <path d="M43 17h35l8 13H35z" fill="#4FB8DE" />
      <path d="M32 29h57c6 0 11 5 11 11l8 81c1 8-5 14-13 14H27c-8 0-14-6-13-14l7-81c0-6 5-11 11-11Z" fill={`url(#${id})`} stroke="#218BB9" strokeWidth="2" />
      <path d="M24 72c21 12 53 12 76 0l5 49c1 7-5 12-12 12H29c-7 0-13-5-12-12Z" fill="#1699CF" opacity={full ? ".72" : ".35"} />
      <path d="M34 37c-5 20-7 61-5 80" fill="none" stroke="white" strokeOpacity=".75" strokeWidth="5" strokeLinecap="round" />
      <path d="M78 42c8 8 11 17 11 27" fill="none" stroke="white" strokeOpacity=".45" strokeWidth="4" strokeLinecap="round" />
    </svg>
  );
}

export function BrandMark({ light = false, size = 21 }: { light?: boolean; size?: number }) {
  return (
    <span className={`brand ${light ? "light" : ""}`}>
      <span className="brand-icon">
        <Icon name="droplet" size={size} />
      </span>
      <strong>AquaFresh</strong>
    </span>
  );
}
