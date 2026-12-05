import { useState, useRef, useEffect, useId, type ReactNode } from "react";

export function Icon({ name, size = 18 }: { name: string; size?: number }) {
  const paths: Record<string, ReactNode> = {
    restore: <><path d="M9 7V5h10v10h-2" /><rect x="5" y="9" width="10" height="10" rx="1" /></>,
    maximize: <rect x="5" y="5" width="14" height="14" rx="1" />,
    trash: <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 10v7m4-7v7" />,
    close: <path d="m6 6 12 12M18 6 6 18" />,
    menu: <path d="M4 6h16M4 12h16M4 18h16" />,
    split: (
      <>
        <rect x="3" y="3" width="18" height="18" rx="2" />
        <path d="M12 3v18" />
      </>
    ),
    taskbar: (
      <>
        <rect x="2" y="4" width="20" height="16" rx="2" />
        <path d="M2 15h20M6 17h2" />
      </>
    ),
    tray: (
      <>
        <rect x="3" y="3" width="18" height="18" rx="2" />
        <path d="M7 13h3l1.5 2h5l1.5-2H21" />
      </>
    ),
    code: <path d="m8 6-6 6 6 6M16 6l6 6-6 6M14 3l-4 18" />,
    download: (
      <>
        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3" />
      </>
    ),
    edit: (
      <>
        <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
      </>
    ),
    tag: (
      <>
        <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82zM7 7h.01" />
      </>
    ),
    search: (
      <>
        <circle cx="11" cy="11" r="8" />
        <path d="m21 21-4.35-4.35" />
      </>
    ),
    calendar: (
      <>
        <rect x="3" y="4" width="18" height="18" rx="2" />
        <path d="M16 2v4M8 2v4M3 10h18" />
      </>
    ),
    clock: (
      <>
        <circle cx="12" cy="12" r="10" />
        <path d="M12 6v6l4 2" />
      </>
    ),
    mic: (
      <>
        <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
        <path d="M19 10v2a7 7 0 0 1-14 0v-2M12 19v4M8 23h8" />
      </>
    ),

    monitor: (
      <>
        <rect x="2" y="3" width="20" height="14" rx="2" />
        <path d="M8 21h8M12 17v4" />
      </>
    ),
    refresh: <path d="M20 7V2l-3 3a9 9 0 1 0 3 12M20 2v5h-5" />,
    minimize: <path d="M5 12h14" />,
    pause: (
      <>
        <path d="M8 5v14M16 5v14" />
      </>
    ),
    play: <path d="m8 4 12 8-12 8Z" />,
    stop: <rect x="6" y="6" width="12" height="12" rx="2" />,
    clear: (
      <>
        <path d="M4 7h16M9 3h6l1 4H8l1-4ZM6 7l1 14h10l1-14M10 10v7M14 10v7" />
      </>
    ),
    chevron: <path d="m6 9 6 6 6-6" />,
    Overview: (
      <>
        <rect x="3" y="3" width="7" height="7" rx="2" />
        <rect x="14" y="3" width="7" height="7" rx="2" />
        <rect x="3" y="14" width="7" height="7" rx="2" />
        <rect x="14" y="14" width="7" height="7" rx="2" />
      </>
    ),
    Interview: (
      <>
        <rect x="8" y="2" width="8" height="13" rx="4" />
        <path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M8 22h8" />
      </>
    ),
    "Manual chat": (
      <path d="M21 11a8 8 0 0 1-8 8H6l-4 3V5a3 3 0 0 1 3-3h8a8 8 0 0 1 8 9Z" />
    ),
    Profile: (
      <>
        <circle cx="12" cy="8" r="4" />
        <path d="M4 22v-3a8 8 0 0 1 16 0v3" />
      </>
    ),
    "Agent tools": (
      <>
        <path d="m12 2 3 7 7 3-7 3-3 7-3-7-7-3 7-3Z" />
      </>
    ),
    History: (
      <>
        <path d="M3 11a9 9 0 1 1 2 7M3 4v7h7M12 7v5l3 2" />
      </>
    ),
    Settings: (
      <>
        <path d="M4 7h16M4 17h16" />
        <circle cx="9" cy="7" r="3" />
        <circle cx="15" cy="17" r="3" />
      </>
    ),
    copy: (
      <>
        <rect x="8" y="8" width="13" height="13" rx="2" />
        <path d="M16 4V3H3v13h1" />
      </>
    ),
    check: <path d="m5 12 4 4L19 6" />,
    send: (
      <>
        <path d="m4 4 17 8-17 8 3-8-3-8ZM7 12h14" />
      </>
    ),
    expand: (
      <>
        <path d="M14 3h7v7M21 3l-9 9M10 21H3v-7M3 21l9-9" />
      </>
    ),
  };
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      data-icon={name}
    >
      {paths[name] ?? paths["Agent tools"]}
    </svg>
  );
}

export function SwitchRow({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  const descriptionId = useId();
  return (
    <label className="switch-row">
      <span>
        <strong>{label}</strong>
        {description && <small id={descriptionId}>{description}</small>}
      </span>
      <input
        type="checkbox"
        aria-label={label}
        aria-describedby={description ? descriptionId : undefined}
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="switch-track" aria-hidden="true" />
    </label>
  );
}

export function TabBar({
  id,
  label,
  items,
  value,
  onChange,
}: {
  id: string;
  label: string;
  items: { id: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="tabs" role="tablist" aria-label={label}>
      {items.map((item, i) => (
        <button
          type="button"
          key={item.id}
          role="tab"
          id={`${id}-tab-${item.id}`}
          aria-selected={value === item.id}
          aria-controls={`${id}-panel`}
          tabIndex={value === item.id ? 0 : -1}
          className={value === item.id ? "selected" : ""}
          onClick={() => onChange(item.id)}
          onKeyDown={(event) => {
            if (
              ![
                "ArrowLeft",
                "ArrowRight",
                "ArrowUp",
                "ArrowDown",
                "Home",
                "End",
              ].includes(event.key)
            )
              return;
            event.preventDefault();
            const index =
              event.key === "Home"
                ? 0
                : event.key === "End"
                  ? items.length - 1
                  : (i +
                      (["ArrowRight", "ArrowDown"].includes(event.key)
                        ? 1
                        : -1) +
                      items.length) %
                    items.length;
            onChange(items[index].id);
            document.getElementById(`${id}-tab-${items[index].id}`)?.focus();
          }}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}

export function ConfirmButton({
  label,
  confirmLabel = "Confirm",
  onConfirm,
  className = "",
  ariaLabel,
  icon,
}: {
  label?: ReactNode;
  confirmLabel?: string;
  onConfirm: () => void;
  className?: string;
  ariaLabel?: string;
  icon?: string;
}) {
  const [confirming, setConfirming] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  const handleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (confirming) {
      if (timer.current) clearTimeout(timer.current);
      setConfirming(false);
      onConfirm();
    } else {
      setConfirming(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setConfirming(false), 3500);
    }
  };

  const computedAriaLabel = confirming
    ? confirmLabel
    : ariaLabel || (typeof label === "string" ? label : undefined);

  return (
    <button
      type="button"
      className={`${className} ${confirming ? "confirming" : ""}`}
      onClick={handleClick}
      aria-label={computedAriaLabel}
    >
      {confirming ? (
        <span>{confirmLabel}</span>
      ) : (
        <>
          {icon && <Icon name={icon} size={15} />}
          {label}
        </>
      )}
    </button>
  );
}
