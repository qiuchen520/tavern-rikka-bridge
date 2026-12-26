import type { ReactNode } from "react";

export type IconName =
  | "user"
  | "chat"
  | "doc"
  | "book"
  | "layers"
  | "code"
  | "wrench"
  | "import"
  | "export"
  | "sun"
  | "moon"
  | "help"
  | "plus"
  | "trash"
  | "up"
  | "down"
  | "x"
  | "pulse"
  | "plug"
  | "chart"
  | "assistant"
  | "check";

const ICONS: Record<IconName, ReactNode> = {
  user: (
    <>
      <circle cx="12" cy="8.5" r="3.4" />
      <path d="M4.8 20a7.2 7.2 0 0 1 14.4 0" />
    </>
  ),
  chat: (
    <path d="M20.5 11.6a7.6 7.6 0 0 1-7.6 7.6H7.4l-3.9 2.3v-5.2a7.6 7.6 0 0 1 3-10.2 7.6 7.6 0 0 1 14 5.5Z" />
  ),
  doc: (
    <>
      <path d="M13.6 3H7.4A2.4 2.4 0 0 0 5 5.4v13.2A2.4 2.4 0 0 0 7.4 21h9.2a2.4 2.4 0 0 0 2.4-2.4V8.4Z" />
      <path d="M13.6 3v5.4H19" />
    </>
  ),
  book: (
    <>
      <path d="M5 5.2A2.2 2.2 0 0 1 7.2 3H19v18H7.2A2.2 2.2 0 0 1 5 18.8Z" />
      <path d="M8.6 3v18" />
    </>
  ),
  layers: (
    <>
      <path d="m12 3.2 8.6 4.6L12 12.4 3.4 7.8Z" />
      <path d="m3.4 13 8.6 4.6L20.6 13" />
    </>
  ),
  code: (
    <>
      <path d="m9.2 8.4-4.4 3.6 4.4 3.6" />
      <path d="m14.8 8.4 4.4 3.6-4.4 3.6" />
    </>
  ),
  wrench: (
    <path d="M15.1 3.2a5 5 0 0 0-4.4 7.4L3.4 17.9v2.9h2.9l7.3-7.3a5 5 0 1 0 1.5-10.3Z" />
  ),
  import: (
    <>
      <path d="M12 3.5V15" />
      <path d="m7.6 10.6 4.4 4.4 4.4-4.4" />
      <path d="M4.5 20.5h15" />
    </>
  ),
  export: (
    <>
      <path d="M12 15V3.5" />
      <path d="m7.6 7.9 4.4-4.4 4.4 4.4" />
      <path d="M4.5 20.5h15" />
    </>
  ),
  sun: (
    <>
      <circle cx="12" cy="12" r="4.2" />
      <path d="M12 2.4v2.2M12 19.4v2.2M2.4 12h2.2M19.4 12h2.2M5.2 5.2l1.6 1.6M17.2 17.2l1.6 1.6M18.8 5.2l-1.6 1.6M6.8 17.2l-1.6 1.6" />
    </>
  ),
  moon: <path d="M20.4 14.4A8.6 8.6 0 0 1 9.6 3.6a8.6 8.6 0 1 0 10.8 10.8Z" />,
  help: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.4 9.2a2.7 2.7 0 1 1 3.7 2.5c-.8.35-1.1 1-1.1 1.8" />
      <circle cx="12" cy="16.9" r=".8" fill="currentColor" stroke="none" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  trash: (
    <>
      <path d="M4.5 6.8h15" />
      <path d="M9.4 6.8V4.6h5.2v2.2" />
      <path d="m6.4 6.8.9 13.2h9.4l.9-13.2" />
    </>
  ),
  up: <path d="m6.5 14.5 5.5-5.5 5.5 5.5" />,
  down: <path d="m6.5 9.5 5.5 5.5 5.5-5.5" />,
  x: <path d="M6.2 6.2 17.8 17.8M17.8 6.2 6.2 17.8" />,
  pulse: <path d="M3 12h4l2.5-7 4 14L16 12h5" />,
  check: <path d="m4.5 12.5 5 5L19.5 6.5" />,
  assistant: (
    <>
      <path d="M20.5 11.6a7.6 7.6 0 0 1-7.6 7.6H7.4l-3.9 2.3v-5.2a7.6 7.6 0 0 1 3-10.2 7.6 7.6 0 0 1 14 5.5Z" />
      <circle cx="9" cy="11.5" r=".9" fill="currentColor" stroke="none" />
      <circle cx="12.5" cy="11.5" r=".9" fill="currentColor" stroke="none" />
      <circle cx="16" cy="11.5" r=".9" fill="currentColor" stroke="none" />
    </>
  ),
  chart: (
    <>
      <path d="M4 20h16" />
      <path d="M7.5 20v-6" />
      <path d="M12 20V8" />
      <path d="M16.5 20v-9" />
    </>
  ),
  plug: (
    <>
      <path d="M9 3v5" />
      <path d="M15 3v5" />
      <path d="M6 8h12v3a6 6 0 0 1-12 0Z" />
      <path d="M12 17v4" />
    </>
  ),
};

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {ICONS[name]}
    </svg>
  );
}

/** 折叠式说明气泡：默认收起，点问号才展开，不占版面。 */
export function Help({ children, title = "说明" }: { children: ReactNode; title?: string }) {
  return (
    <details className="help">
      <summary title={title} aria-label={title}>
        <Icon name="help" size={14} />
      </summary>
      <div className="help-body">{children}</div>
    </details>
  );
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <label className="field">
      <span className="field-label">
        {label}
        {hint && <span className="field-hint">{hint}</span>}
      </span>
      {children}
    </label>
  );
}

export function Check({
  checked,
  onChange,
  children,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  children: ReactNode;
}) {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} />
      <span>{children}</span>
    </label>
  );
}
