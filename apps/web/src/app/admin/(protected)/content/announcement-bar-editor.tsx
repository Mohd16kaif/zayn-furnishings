"use client";

import {
  useCallback,
  useEffect,
  useState,
  type FormEvent,
} from "react";
import {
  ANNOUNCEMENT_LINK_LABEL_MAX,
  ANNOUNCEMENT_MESSAGE_MAX,
  ANNOUNCEMENT_STYLES,
  validateAnnouncementLinkPath,
  validateContentDateRange,
  type AnnouncementStyle,
} from "@zayn/shared";
import {
  AdminApiError,
  adminFetch,
  type AdminAnnouncement,
} from "@/lib/adminApi";
import { revalidateStorefront } from "@/lib/actions/revalidateStorefront";
import { UNDO_TOAST_DURATION_MS } from "@/lib/toastTiming";
import { useInFlightGuard } from "@/lib/useInFlightGuard";
import {
  AdminToast,
  useAdminToast,
} from "@/components/admin/admin-toast";

const inputClass =
  "mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 outline-none transition focus:border-stone-900 focus:ring-2 focus:ring-stone-900/10 disabled:bg-stone-100 disabled:text-stone-500";

const helpClass = "mt-1 text-xs leading-5 text-stone-500";

const STYLE_LABELS: Record<AnnouncementStyle, string> = {
  gold: "Gold",
  walnut: "Walnut",
  ivory: "Ivory",
};

const PREVIEW_COLOURS: Record<
  AnnouncementStyle,
  { background: string; color: string }
> = {
  gold: { background: "#b8893b", color: "#3b2414" },
  walnut: { background: "#3b2414", color: "#faf7f2" },
  ivory: { background: "#f1e9da", color: "#3b2414" },
};

function toDatetimeLocal(value: string | null): string {
  if (!value) {
    return "";
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "";
  }

  const pad = (part: number) => String(part).padStart(2, "0");

  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate(),
  )}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function toIso(value: string): string | null {
  if (!value) {
    return null;
  }

  const date = new Date(value);

  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function AnnouncementBarEditor() {
  const [config, setConfig] = useState<AdminAnnouncement | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">(
    "loading",
  );
  const [loadError, setLoadError] = useState("");
  const [message, setMessage] = useState("");
  const [linkLabel, setLinkLabel] = useState("");
  const [linkPath, setLinkPath] = useState("");
  const [style, setStyle] = useState<AnnouncementStyle>("gold");
  const [startsAt, setStartsAt] = useState("");
  const [endsAt, setEndsAt] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>(
    {},
  );
  const [saving, setSaving] = useState(false);
  const [toggling, setToggling] = useState(false);
  const { toasts, showToast, dismissToast } = useAdminToast();
  const inFlight = useInFlightGuard();

  const apply = useCallback((data: AdminAnnouncement) => {
    setConfig(data);
    setMessage(data.message);
    setLinkLabel(data.link_label ?? "");
    setLinkPath(data.link_path ?? "");
    setStyle(data.style);
    setStartsAt(toDatetimeLocal(data.starts_at));
    setEndsAt(toDatetimeLocal(data.ends_at));
  }, []);

  const load = useCallback(async () => {
    setStatus("loading");
    setLoadError("");

    try {
      const data = await adminFetch<AdminAnnouncement>(
        "/admin/announcement",
      );
      apply(data);
      setStatus("ready");
    } catch (error) {
      setLoadError(
        error instanceof Error
          ? error.message
          : "Unable to load the announcement bar.",
      );
      setStatus("error");
    }
  }, [apply]);

  useEffect(() => {
    let cancelled = false;

    async function loadInitial() {
      await Promise.resolve();

      if (!cancelled) {
        await load();
      }
    }

    void loadInitial();

    return () => {
      cancelled = true;
    };
  }, [load]);

  async function persistEnabled(next: boolean) {
    if (!config || toggling || !inFlight.begin()) {
      return;
    }

    const previous = config.enabled;
    setToggling(true);
    setConfig((current) =>
      current ? { ...current, enabled: next } : current,
    );

    try {
      const updated = await adminFetch<AdminAnnouncement>(
        "/admin/announcement",
        { method: "PATCH", json: { enabled: next } },
      );
      setConfig((current) =>
        current ? { ...current, enabled: updated.enabled } : updated,
      );
      await revalidateStorefront().catch(() => undefined);
      showToast(
        "success",
        next ? "Announcement shown on the site." : "Announcement hidden.",
        {
          action: {
            label: "Undo",
            onClick: () => persistEnabled(previous),
          },
          durationMs: UNDO_TOAST_DURATION_MS,
        },
      );
    } catch (error) {
      setConfig((current) =>
        current ? { ...current, enabled: previous } : current,
      );
      showToast(
        "error",
        error instanceof Error
          ? error.message
          : "Unable to change the announcement bar.",
      );
    } finally {
      inFlight.end();
      setToggling(false);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!config || !inFlight.begin()) {
      return;
    }

    setSaving(true);
    setFieldErrors({});

    const nextStartsAt = toIso(startsAt);
    const nextEndsAt = toIso(endsAt);
    const linkError = validateAnnouncementLinkPath(linkPath);
    const dateError = validateContentDateRange(
      nextStartsAt,
      nextEndsAt,
    );

    if (linkError) {
      setFieldErrors({ link_path: linkError });
      showToast("error", "Please fix the highlighted fields.");
      inFlight.end();
      setSaving(false);
      return;
    }

    if (dateError) {
      setFieldErrors({ ends_at: dateError });
      showToast("error", "Please fix the highlighted fields.");
      inFlight.end();
      setSaving(false);
      return;
    }

    try {
      const updated = await adminFetch<AdminAnnouncement>(
        "/admin/announcement",
        {
          method: "PATCH",
          json: {
            enabled: config.enabled,
            message: message.trim(),
            link_label: linkLabel.trim() || null,
            link_path: linkPath.trim() || null,
            style,
            starts_at: nextStartsAt,
            ends_at: nextEndsAt,
          },
        },
      );

      apply(updated);
      await revalidateStorefront();
      showToast("success", "Announcement saved.");
    } catch (error) {
      const hasFieldErrors =
        error instanceof AdminApiError &&
        Object.keys(error.fields ?? {}).length > 0;

      if (error instanceof AdminApiError) {
        setFieldErrors(error.fields ?? {});
      }

      showToast(
        "error",
        hasFieldErrors
          ? "Please fix the highlighted fields."
          : `Could not save: ${
              error instanceof Error ? error.message : "please try again."
            }`,
      );
    } finally {
      inFlight.end();
      setSaving(false);
    }
  }

  const previewColours = PREVIEW_COLOURS[style];

  return (
    <div className="mt-4 rounded-2xl border border-stone-200 bg-white p-5 shadow-sm sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold text-stone-900">
            Announcement bar
          </h2>
          <p className="mt-1 text-sm leading-6 text-stone-600">
            A slim line of text at the very top of the storefront. It sits
            above the header and scrolls away with the page.
          </p>
        </div>
        <label className="flex min-h-[44px] shrink-0 items-center gap-3">
          <span className="text-sm font-medium text-stone-800">
            {config?.enabled ? "Shown" : "Hidden"}
          </span>
          <span className="relative inline-flex cursor-pointer items-center">
            <input
              type="checkbox"
              role="switch"
              checked={config?.enabled ?? false}
              onChange={(event) => {
                void persistEnabled(event.target.checked);
              }}
              disabled={
                status !== "ready" || toggling || saving
              }
              className="peer sr-only"
              aria-label="Show the announcement bar"
            />
            <span
              aria-hidden="true"
              className="relative h-6 w-11 rounded-full bg-stone-300 transition peer-checked:bg-stone-900 peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-stone-900 after:absolute after:left-0.5 after:top-0.5 after:h-5 after:w-5 after:rounded-full after:bg-white after:transition after:content-[''] peer-checked:after:translate-x-5 peer-disabled:cursor-not-allowed peer-disabled:opacity-50"
            />
          </span>
        </label>
      </div>

      <AdminToast toasts={toasts} onDismiss={dismissToast} />

      {status === "loading" ? (
        <p className="mt-5 text-sm text-stone-500">
          Loading the announcement bar...
        </p>
      ) : null}

      {status === "error" ? (
        <div className="mt-5 rounded-xl border border-stone-200 bg-stone-50 px-4 py-6 text-center">
          <p role="alert" className="text-sm text-red-700">
            {loadError}
          </p>
          <button
            type="button"
            onClick={() => void load()}
            className="mt-3 rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100"
          >
            Try again
          </button>
        </div>
      ) : null}

      {status === "ready" && config ? (
        <form onSubmit={handleSubmit} className="mt-5 space-y-5" noValidate>
          <div>
            <div className="flex items-end justify-between gap-3">
              <label
                htmlFor="announcement-message"
                className="block text-sm font-medium text-stone-800"
              >
                Message
              </label>
              <span className="text-xs text-stone-500">
                {message.length}/{ANNOUNCEMENT_MESSAGE_MAX}
              </span>
            </div>
            <input
              id="announcement-message"
              value={message}
              maxLength={ANNOUNCEMENT_MESSAGE_MAX}
              onChange={(event) => setMessage(event.target.value)}
              className={inputClass}
              aria-invalid={Boolean(fieldErrors.message)}
            />
            {fieldErrors.message ? (
              <p role="alert" className="mt-1 text-xs text-red-700">
                {fieldErrors.message}
              </p>
            ) : null}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="min-w-0">
              <label
                htmlFor="announcement-link-label"
                className="block text-sm font-medium text-stone-800"
              >
                Link label (optional)
              </label>
              <input
                id="announcement-link-label"
                value={linkLabel}
                maxLength={ANNOUNCEMENT_LINK_LABEL_MAX}
                onChange={(event) => setLinkLabel(event.target.value)}
                className={inputClass}
                aria-invalid={Boolean(fieldErrors.link_label)}
              />
              {fieldErrors.link_label ? (
                <p role="alert" className="mt-1 text-xs text-red-700">
                  {fieldErrors.link_label}
                </p>
              ) : null}
            </div>

            <div className="min-w-0">
              <label
                htmlFor="announcement-link-path"
                className="block text-sm font-medium text-stone-800"
              >
                Link path (optional)
              </label>
              <input
                id="announcement-link-path"
                value={linkPath}
                onChange={(event) => setLinkPath(event.target.value)}
                placeholder="/sale"
                className={inputClass}
                aria-invalid={Boolean(fieldErrors.link_path)}
              />
              {fieldErrors.link_path ? (
                <p role="alert" className="mt-1 text-xs text-red-700">
                  {fieldErrors.link_path}
                </p>
              ) : (
                <p className={helpClass}>
                  A store path starting with /. External links are not
                  allowed.
                </p>
              )}
            </div>
          </div>

          <div>
            <label
              htmlFor="announcement-style"
              className="block text-sm font-medium text-stone-800"
            >
              Colour style
            </label>
            <select
              id="announcement-style"
              value={style}
              onChange={(event) =>
                setStyle(event.target.value as AnnouncementStyle)
              }
              className={inputClass}
            >
              {ANNOUNCEMENT_STYLES.map((value) => (
                <option key={value} value={value}>
                  {STYLE_LABELS[value]}
                </option>
              ))}
            </select>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="min-w-0">
              <label
                htmlFor="announcement-starts-at"
                className="block text-sm font-medium text-stone-800"
              >
                Starts showing (optional)
              </label>
              <input
                id="announcement-starts-at"
                type="datetime-local"
                autoComplete="off"
                value={startsAt}
                onChange={(event) => setStartsAt(event.target.value)}
                className={inputClass}
                aria-invalid={Boolean(fieldErrors.starts_at)}
              />
              {fieldErrors.starts_at ? (
                <p role="alert" className="mt-1 text-xs text-red-700">
                  {fieldErrors.starts_at}
                </p>
              ) : null}
            </div>
            <div className="min-w-0">
              <label
                htmlFor="announcement-ends-at"
                className="block text-sm font-medium text-stone-800"
              >
                Stops showing (optional)
              </label>
              <input
                id="announcement-ends-at"
                type="datetime-local"
                autoComplete="off"
                value={endsAt}
                onChange={(event) => setEndsAt(event.target.value)}
                className={inputClass}
                aria-invalid={Boolean(fieldErrors.ends_at)}
              />
              {fieldErrors.ends_at ? (
                <p role="alert" className="mt-1 text-xs text-red-700">
                  {fieldErrors.ends_at}
                </p>
              ) : null}
            </div>
          </div>

          <p className={helpClass}>
            Times are in your browser&apos;s time zone.
          </p>

          <div>
            <p className="text-sm font-medium text-stone-800">Preview</p>
            <div className="mt-2 overflow-hidden rounded-lg">
              <div
                className="flex min-h-[44px] items-center justify-center px-4 py-2 text-center text-xs font-medium uppercase tracking-wide"
                style={{
                  backgroundColor: previewColours.background,
                  color: previewColours.color,
                }}
              >
                <span className="min-w-0 break-words">
                  {message.trim() || "Your message will appear here."}
                  {linkLabel.trim() ? (
                    <span className="ml-2 underline">
                      {linkLabel.trim()}
                    </span>
                  ) : null}
                </span>
              </div>
            </div>
            <p className={helpClass}>
              The preview uses the light theme colours. The live bar follows
              the visitor&apos;s light or dark theme automatically.
            </p>
          </div>

          <p className="rounded-xl border border-stone-200 bg-stone-50 px-4 py-3 text-sm leading-6 text-stone-600">
            This text does not apply any discount. Sale prices are set on
            products.
          </p>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {saving ? "Saving..." : "Save announcement"}
            </button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
