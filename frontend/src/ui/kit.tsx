// Shared UI building blocks.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";
import { createPortal } from "react-dom";
import { Icon, type IconName } from "./Icon";
import { STATUS_TONE, STATUS_LABELS, PAYMENT_STATUS_LABELS, timeAgo } from "../lib/format";
import { NAME_SUFFIXES, type Notification, type OrderStatus, type PaymentStatus } from "../lib/api";

// ------------------------------------------------------------------ buttons

type BtnVariant = "primary" | "secondary" | "ghost" | "danger" | "success";
export function Button({
  variant = "primary",
  icon,
  iconRight,
  busy,
  size,
  block,
  className = "",
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: BtnVariant;
  icon?: IconName;
  iconRight?: IconName;
  busy?: boolean;
  size?: "sm" | "lg";
  block?: boolean;
}) {
  return (
    <button
      type="button"
      {...rest}
      disabled={rest.disabled || busy}
      className={`btn btn-${variant} ${size ? `btn-${size}` : ""} ${block ? "btn-block" : ""} ${className}`}
    >
      {busy ? <span className="spinner sm" /> : icon && <Icon name={icon} size={size === "sm" ? 16 : 18} />}
      {children && <span>{children}</span>}
      {iconRight && !busy && <Icon name={iconRight} size={size === "sm" ? 16 : 18} />}
    </button>
  );
}

export function IconButton({
  icon,
  label,
  badge,
  className = "",
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { icon: IconName; label: string; badge?: number }) {
  return (
    <button type="button" aria-label={label} title={label} className={`icon-btn ${className}`} {...rest}>
      <Icon name={icon} />
      {!!badge && <i className="badge-dot">{badge > 99 ? "99+" : badge}</i>}
    </button>
  );
}

// ------------------------------------------------------------------ form fields

function FieldShell({ label, error, hint, children, id, className = "" }: {
  label?: ReactNode; error?: string; hint?: ReactNode; children: ReactNode; id: string; className?: string;
}) {
  return (
    <div className={`field ${error ? "invalid" : ""} ${className}`}>
      {label && <label htmlFor={id}>{label}</label>}
      {children}
      {error ? <span className="field-error">{error}</span> : hint ? <span className="field-hint">{hint}</span> : null}
    </div>
  );
}

export function Input({ label, error, hint, className, ...rest }: InputHTMLAttributes<HTMLInputElement> & {
  label?: ReactNode; error?: string; hint?: ReactNode;
}) {
  const id = useId();
  return (
    <FieldShell label={label} error={error} hint={hint} id={rest.id ?? id} className={className}>
      <input id={rest.id ?? id} aria-invalid={!!error} {...rest} />
    </FieldShell>
  );
}

type NameValue = { first_name: string; middle_name: string; last_name: string; suffix: string };

/** First / middle (optional) / last / suffix (optional). `errors` keys may carry a prefix like "new_customer.". */
export function NameFields({ value, onChange, errors = {}, errorPrefix = "" }: {
  value: NameValue;
  onChange: (v: NameValue) => void;
  errors?: Record<string, string>;
  errorPrefix?: string;
}) {
  const set = (k: keyof NameValue) => (e: { target: { value: string } }) => onChange({ ...value, [k]: e.target.value });
  return (
    <div className="name-fields-wrap">
      <div className="name-fields">
        <Input label="First name" autoComplete="given-name" value={value.first_name} error={errors[errorPrefix + "first_name"]} onChange={set("first_name")} />
        <Input label="Middle name" placeholder="Optional" autoComplete="additional-name" value={value.middle_name} error={errors[errorPrefix + "middle_name"]} onChange={set("middle_name")} />
        <Input label="Last name" autoComplete="family-name" value={value.last_name} error={errors[errorPrefix + "last_name"]} onChange={set("last_name")} />
        <Select label="Suffix" className="name-suffix" value={value.suffix} error={errors[errorPrefix + "suffix"]} onChange={set("suffix")}>
          <option value="">Optional</option>
          {NAME_SUFFIXES.map((s) => <option key={s} value={s}>{s}</option>)}
        </Select>
      </div>
    </div>
  );
}

export function Textarea({ label, error, hint, className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement> & {
  label?: ReactNode; error?: string; hint?: ReactNode;
}) {
  const id = useId();
  const ref = useRef<HTMLTextAreaElement>(null);
  // Grows with the text (up to the CSS max-height), never by dragging.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [rest.value]);
  return (
    <FieldShell label={label} error={error} hint={hint} id={id} className={className}>
      <textarea ref={ref} id={id} aria-invalid={!!error} rows={2} {...rest} />
    </FieldShell>
  );
}

export function Select({ label, error, hint, className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement> & {
  label?: ReactNode; error?: string; hint?: ReactNode;
}) {
  const id = useId();
  return (
    <FieldShell label={label} error={error} hint={hint} id={id} className={className}>
      <div className="select-wrap">
        <select id={id} aria-invalid={!!error} {...rest}>
          {children}
        </select>
        <Icon name="chevronDown" size={16} />
      </div>
    </FieldShell>
  );
}

export function Checkbox({ label, checked, onChange, error }: {
  label: ReactNode; checked: boolean; onChange: (v: boolean) => void; error?: string;
}) {
  return (
    <label className={`checkbox ${error ? "invalid" : ""}`}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="box"><Icon name="check" size={14} /></span>
      <span>
        {label}
        {error && <span className="field-error block">{error}</span>}
      </span>
    </label>
  );
}

export function Segmented<T extends string>({ value, onChange, options, className = "" }: {
  value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode; icon?: IconName }[]; className?: string;
}) {
  return (
    <div className={`segmented ${className}`} role="tablist">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="tab"
          aria-selected={value === o.value}
          className={value === o.value ? "active" : ""}
          onClick={() => onChange(o.value)}
        >
          {o.icon && <Icon name={o.icon} size={17} />}
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Stepper({ value, onChange, max = 99, label }: {
  value: number; onChange: (v: number) => void; max?: number; label?: string;
}) {
  return (
    <div className="stepper" aria-label={label ?? "Quantity"}>
      <button type="button" onClick={() => onChange(Math.max(0, value - 1))} aria-label="Decrease" disabled={value === 0}>
        <Icon name="minus" size={17} />
      </button>
      <input
        inputMode="numeric"
        value={value}
        aria-label="Quantity"
        onChange={(e) => {
          const n = parseInt(e.target.value.replace(/\D/g, "") || "0", 10);
          onChange(Math.min(max, n));
        }}
      />
      <button type="button" onClick={() => onChange(Math.min(max, value + 1))} aria-label="Increase" disabled={value >= max}>
        <Icon name="plus" size={17} />
      </button>
    </div>
  );
}

// ------------------------------------------------------------------ feedback & status

export function Alert({ tone = "bad", children, icon }: { tone?: "bad" | "warn" | "ok" | "info"; children: ReactNode; icon?: IconName }) {
  if (!children) return null;
  return (
    <div className={`alert alert-${tone}`} role={tone === "bad" ? "alert" : "status"}>
      <Icon name={icon ?? (tone === "ok" ? "check" : tone === "info" ? "info" : "alert")} size={18} />
      <div>{children}</div>
    </div>
  );
}

export function Badge({ tone = "neutral", children }: { tone?: string; children: ReactNode }) {
  return <span className={`badge tone-${tone}`}>{children}</span>;
}

export const StatusBadge = ({ status }: { status: OrderStatus }) => (
  <Badge tone={STATUS_TONE[status]}>{STATUS_LABELS[status]}</Badge>
);

export const PaymentBadge = ({ status }: { status: PaymentStatus }) => (
  <Badge tone={status === "paid" ? "ok" : status === "for_verification" ? "warn" : "neutral"}>
    {PAYMENT_STATUS_LABELS[status]}
  </Badge>
);

/** "Empties 3/5" badge: green when all collected, red when short. */
export function EmptiesBadge({ collected, expected }: { collected: number; expected: number }) {
  const tone = collected === expected ? "ok" : collected < expected ? "bad" : "warn";
  const note = collected < expected ? ` · ${expected - collected} short` : collected > expected ? ` · ${collected - expected} extra` : "";
  return <Badge tone={tone}>Empties {collected}/{expected}{note}</Badge>;
}

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="loading-block">
      <span className="spinner" />
      {label && <span>{label}</span>}
    </div>
  );
}

export function EmptyState({ icon = "droplet", title, children, action }: {
  icon?: IconName; title: string; children?: ReactNode; action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <div className="empty-icon"><Icon name={icon} size={26} /></div>
      <strong>{title}</strong>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

export function LoadError({ error, onRetry }: { error: string; onRetry: () => void }) {
  return (
    <div className="empty-state">
      <div className="empty-icon bad"><Icon name="alert" size={26} /></div>
      <strong>Couldn't load this page</strong>
      <p>{error}</p>
      <Button variant="secondary" icon="refresh" onClick={onRetry}>Try again</Button>
    </div>
  );
}

export function Avatar({ name, size = 40 }: { name: string; size?: number }) {
  const ini = name.replace(/\(.*?\)/g, "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");
  return <span className="avatar" style={{ width: size, height: size, fontSize: size * 0.38 }}>{ini}</span>;
}

export function Stars({ value, onChange, size = 22 }: { value: number; onChange?: (n: number) => void; size?: number }) {
  return (
    <div className={`stars ${onChange ? "editable" : ""}`} role={onChange ? "radiogroup" : undefined} aria-label={`${value} of 5 stars`}>
      {[1, 2, 3, 4, 5].map((n) =>
        onChange ? (
          <button key={n} type="button" aria-label={`${n} star${n > 1 ? "s" : ""}`} className={n <= value ? "on" : ""} onClick={() => onChange(n)}>
            <Icon name="star" size={size} />
          </button>
        ) : (
          <span key={n} className={n <= value ? "on" : ""}><Icon name="star" size={size} /></span>
        ),
      )}
    </div>
  );
}

// ------------------------------------------------------------------ modal / sheet

let openModals = 0;

export function Modal({ open, onClose, title, kicker, children, footer, size = "md", dismissable = true }: {
  open: boolean; onClose: () => void; title: ReactNode; kicker?: ReactNode; children: ReactNode;
  footer?: ReactNode; size?: "sm" | "md" | "lg" | "xl" | "full"; dismissable?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    openModals++;
    document.body.classList.add("no-scroll");
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && dismissable) onClose();
    };
    window.addEventListener("keydown", onKey);
    window.setTimeout(() => ref.current?.querySelector<HTMLElement>("input,select,textarea,button:not(.modal-close)")?.focus(), 30);
    return () => {
      window.removeEventListener("keydown", onKey);
      openModals = Math.max(0, openModals - 1);
      if (openModals === 0) document.body.classList.remove("no-scroll");
      prev?.focus?.();
    };
  }, [open, onClose, dismissable]);
  if (!open) return null;
  return createPortal(
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && dismissable && onClose()}>
      <div ref={ref} className={`modal modal-${size}`} role="dialog" aria-modal="true">
        <header className="modal-head">
          <div>
            {kicker && <span className="kicker">{kicker}</span>}
            <h2>{title}</h2>
          </div>
          {dismissable && (
            <button type="button" className="modal-close" onClick={onClose} aria-label="Close">
              <Icon name="x" />
            </button>
          )}
        </header>
        <div className="modal-body">{children}</div>
        {footer && <footer className="modal-foot">{footer}</footer>}
      </div>
    </div>,
    document.body,
  );
}

/** Promise-based confirm dialog: `const ok = await confirm({...})`. */
type ConfirmOpts = { title: string; message?: ReactNode; confirmLabel?: string; tone?: "danger" | "primary"; input?: { label: string; placeholder?: string; required?: boolean } };
type ConfirmResult = false | { value: string };
const ConfirmCtx = createContext<(o: ConfirmOpts) => Promise<ConfirmResult>>(async () => false);
export const useConfirm = () => useContext(ConfirmCtx);

// ------------------------------------------------------------------ toast

type Toast = { id: number; message: string; tone: "ok" | "bad" | "info" };
const ToastCtx = createContext<(message: string, tone?: Toast["tone"]) => void>(() => undefined);
export const useToast = () => useContext(ToastCtx);

export function UIProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toast = useCallback((message: string, tone: Toast["tone"] = "ok") => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-2), { id, message, tone }]);
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3600);
  }, []);

  const [confirmState, setConfirmState] = useState<(ConfirmOpts & { resolve: (r: ConfirmResult) => void }) | null>(null);
  const [confirmValue, setConfirmValue] = useState("");
  const confirm = useCallback(
    (o: ConfirmOpts) =>
      new Promise<ConfirmResult>((resolve) => {
        setConfirmValue("");
        setConfirmState({ ...o, resolve });
      }),
    [],
  );
  const close = (r: ConfirmResult) => {
    confirmState?.resolve(r);
    setConfirmState(null);
  };

  return (
    <ToastCtx.Provider value={toast}>
      <ConfirmCtx.Provider value={confirm}>
        {children}
        <Modal
          open={!!confirmState}
          onClose={() => close(false)}
          title={confirmState?.title ?? ""}
          size="sm"
          footer={
            <>
              <Button variant="secondary" onClick={() => close(false)}>Back</Button>
              <Button
                variant={confirmState?.tone === "danger" ? "danger" : "primary"}
                disabled={!!confirmState?.input?.required && !confirmValue.trim()}
                onClick={() => close({ value: confirmValue.trim() })}
              >
                {confirmState?.confirmLabel ?? "Confirm"}
              </Button>
            </>
          }
        >
          {confirmState?.message && <div className="confirm-message">{confirmState.message}</div>}
          {confirmState?.input && (
            <Input
              label={confirmState.input.label}
              placeholder={confirmState.input.placeholder}
              value={confirmValue}
              onChange={(e) => setConfirmValue(e.target.value)}
              maxLength={255}
            />
          )}
        </Modal>
        {createPortal(
          <div className="toast-stack" aria-live="polite">
            {toasts.map((t) => (
              <div key={t.id} className={`toast toast-${t.tone}`}>
                <Icon name={t.tone === "ok" ? "check" : t.tone === "bad" ? "alert" : "info"} size={18} />
                <span>{t.message}</span>
              </div>
            ))}
          </div>,
          document.body,
        )}
      </ConfirmCtx.Provider>
    </ToastCtx.Provider>
  );
}

// ------------------------------------------------------------------ notifications panel

export function NotificationList({ items, onOpen, onReadAll }: {
  items: Notification[]; onOpen: (n: Notification) => void; onReadAll: () => void;
}) {
  if (!items.length) {
    return <EmptyState icon="bell" title="No notifications yet">Order updates and alerts will show up here.</EmptyState>;
  }
  return (
    <div className="notif-list">
      {items.some((n) => !n.is_read) && (
        <button type="button" className="link-btn notif-readall" onClick={onReadAll}>Mark all as read</button>
      )}
      {items.map((n) => (
        <button type="button" key={n.id} className={`notif-item ${n.is_read ? "" : "unread"}`} onClick={() => onOpen(n)}>
          <span className="notif-dot" />
          <span className="notif-text">
            <strong>{n.title}</strong>
            <span>{n.message}</span>
            <small>{timeAgo(n.created_at)}</small>
          </span>
        </button>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ misc

/**
 * Paging bar for server-side lists: "21–40 of 132", page size, Prev / Next.
 * Pass `pageSize` + `onPageSize` to show the page-size picker.
 */
export function Pager({ page, pages, onPage, total, pageSize, onPageSize, noun = "results" }: {
  page: number; pages: number; onPage: (p: number) => void;
  total?: number; pageSize?: number; onPageSize?: (n: number) => void; noun?: string;
}) {
  const showSize = pageSize !== undefined && onPageSize !== undefined;
  if (pages <= 1 && !showSize) return null;
  const first = total !== undefined && pageSize ? Math.min(total, (page - 1) * pageSize + 1) : null;
  const last = total !== undefined && pageSize ? Math.min(total, page * pageSize) : null;
  return (
    <div className="pager">
      <span className="pager-info">
        {total !== undefined && first !== null && last !== null ? (total ? `${first}–${last} of ${total} ${noun}` : `No ${noun}`) : `Page ${page} of ${pages}`}
      </span>
      {showSize && (
        <label className="pager-size">
          <span>Show</span>
          <select value={pageSize} onChange={(e) => onPageSize(Number(e.target.value))} aria-label="Rows per page">
            {[10, 25, 50, 100].map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
      )}
      {pages > 1 && (
        <div className="pager-nav">
          <Button variant="secondary" size="sm" icon="back" disabled={page <= 1} onClick={() => onPage(page - 1)}>Prev</Button>
          <span>{page} / {pages}</span>
          <Button variant="secondary" size="sm" iconRight="arrow" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</Button>
        </div>
      )}
    </div>
  );
}

export function KeyValue({ items }: { items: [ReactNode, ReactNode][] }) {
  return (
    <dl className="kv">
      {items.map(([k, v], i) => (
        <div key={i}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Image file picker with preview (opens camera on phones). */
export function PhotoInput({ file, onChange, label = "Add photo", capture, accept = "image/*" }: {
  file: File | null; onChange: (f: File | null) => void; label?: string; capture?: boolean; accept?: string;
}) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!file) return setUrl(null);
    const u = URL.createObjectURL(file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);
  return (
    <div className="photo-input">
      {url ? (
        <div className="photo-preview">
          <img src={url} alt="Selected" />
          <button type="button" className="icon-btn" aria-label="Remove photo" onClick={() => onChange(null)}>
            <Icon name="x" />
          </button>
        </div>
      ) : (
        <label className="photo-drop">
          <Icon name="camera" size={24} />
          <span>{label}</span>
          <input
            type="file"
            accept={accept}
            {...(capture ? { capture: "environment" as const } : {})}
            onChange={(e) => onChange(e.target.files?.[0] ?? null)}
          />
        </label>
      )}
    </div>
  );
}

/** Shrinks large phone photos before upload (saves mobile data). */
export async function compressImage(file: File, maxSide = 1600, quality = 0.82): Promise<File> {
  if (!file.type.startsWith("image/") || file.size < 400_000) return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", quality));
    return blob ? new File([blob], file.name.replace(/\.\w+$/, ".jpg"), { type: "image/jpeg" }) : file;
  } catch {
    return file;
  }
}
