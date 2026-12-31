"use client";

import {
  useCallback,
  useEffect,
  useState,
  type FormEvent,
} from "react";
import {
  adminFetch,
  AdminApiError,
  type AdminMe,
  type AdminStoreSettings,
} from "@/lib/adminApi";
import {
  centsToDollarsInput,
  dollarsToCents,
} from "@/lib/adminMoney";
import { revalidateStorefront } from "@/lib/actions/revalidateStorefront";
import { APP_ENV } from "@/lib/appEnv";
import { ConfirmDialog } from "@/components/admin/confirm-dialog";
import {
  AdminToast,
  useAdminToast,
} from "@/components/admin/admin-toast";
import { useInFlightGuard } from "@/lib/useInFlightGuard";

const inputClass =
  "mt-1 block w-full scroll-mb-24 rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 outline-none transition focus:border-stone-900 focus:ring-2 focus:ring-stone-900/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900 disabled:bg-stone-100 disabled:text-stone-500";

const labelClass = "block text-sm font-medium text-stone-800";
const helpClass = "mt-1 text-xs leading-5 text-stone-500";
const errorClass = "mt-1 text-xs font-medium text-red-700";
const sectionClass =
  "min-w-0 rounded-xl border border-stone-200 bg-white p-4 shadow-sm sm:p-5";
const sectionHeadingClass = "text-base font-semibold text-stone-900";
const switchClass =
  "relative h-6 w-11 shrink-0 rounded-full bg-stone-300 transition peer-checked:bg-stone-900 peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-stone-900 after:absolute after:left-0.5 after:top-0.5 after:h-5 after:w-5 after:rounded-full after:bg-white after:transition after:content-[''] peer-checked:after:translate-x-5 peer-disabled:cursor-not-allowed peer-disabled:opacity-50";

type SaveStatus = "idle" | "saved" | "error";

function ToggleRow({
  id,
  label,
  help,
  checked,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  help?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  const helpId = help ? `${id}-help` : undefined;

  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        <label htmlFor={id} className={labelClass}>
          {label}
        </label>
        {help ? (
          <p id={helpId} className={helpClass}>
            {help}
          </p>
        ) : null}
      </div>
      <label className="zf-switch relative mt-1 inline-flex shrink-0 cursor-pointer items-center">
        <input
          id={id}
          type="checkbox"
          role="switch"
          checked={checked}
          onChange={(event) => onChange(event.target.checked)}
          disabled={disabled}
          className="zf-switch-input peer"
          aria-describedby={helpId}
        />
        <span aria-hidden="true" className={switchClass} />
      </label>
    </div>
  );
}

export function SettingsClient() {
  const [settings, setSettings] = useState<AdminStoreSettings | null>(null);
  const [role, setRole] = useState<AdminMe["role"] | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">(
    "loading",
  );
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("idle");
  const [saveMessage, setSaveMessage] = useState("");
  const { toasts, showToast, dismissToast } = useAdminToast();

  const [storeName, setStoreName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [leadTimeText, setLeadTimeText] = useState("");
  const [deliveryFeeDollars, setDeliveryFeeDollars] = useState("");
  const [thresholdDollars, setThresholdDollars] = useState("");
  const [noFreeDelivery, setNoFreeDelivery] = useState(false);
  const [showFinancing, setShowFinancing] = useState(false);
  const [taxEnabled, setTaxEnabled] = useState(false);
  const [storeOpen, setStoreOpen] = useState(false);
  const [storeOpenSaving, setStoreOpenSaving] = useState(false);
  const [confirmOpenStore, setConfirmOpenStore] = useState(false);
  const inFlight = useInFlightGuard();

  const applySettings = useCallback((data: AdminStoreSettings) => {
    setSettings(data);
    setStoreName(data.store_name);
    setPhone(data.phone);
    setEmail(data.email);
    setLeadTimeText(data.lead_time_text);
    setDeliveryFeeDollars(
      centsToDollarsInput(data.delivery_fee_cents),
    );
    setThresholdDollars(
      centsToDollarsInput(data.free_delivery_threshold_cents),
    );
    setNoFreeDelivery(data.free_delivery_threshold_cents === null);
    setShowFinancing(data.show_financing);
    setTaxEnabled(data.tax_enabled);
    setStoreOpen(data.store_open);
  }, []);

  const load = useCallback(async () => {
    setStatus("loading");
    setError("");

    try {
      const [settingsData, me] = await Promise.all([
        adminFetch<AdminStoreSettings>("/admin/settings"),
        adminFetch<AdminMe>("/admin/me"),
      ]);

      applySettings(settingsData);
      setRole(me.role);
      setSaveStatus("idle");
      setSaveMessage("");
      setStatus("ready");
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : "Unable to load settings.",
      );
      setStatus("error");
    }
  }, [applySettings]);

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

  const isStaff = role === "staff";

  const dirty =
    status === "ready" &&
    settings !== null &&
    (storeName !== settings.store_name ||
      phone !== settings.phone ||
      email !== settings.email ||
      leadTimeText !== settings.lead_time_text ||
      deliveryFeeDollars !==
        centsToDollarsInput(settings.delivery_fee_cents) ||
      (noFreeDelivery
        ? settings.free_delivery_threshold_cents !== null
        : thresholdDollars !==
          centsToDollarsInput(settings.free_delivery_threshold_cents)) ||
      showFinancing !== settings.show_financing ||
      taxEnabled !== settings.tax_enabled ||
      storeOpen !== settings.store_open);

  function markEdited() {
    if (saveStatus !== "idle") {
      setSaveStatus("idle");
      setSaveMessage("");
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (isStaff) {
      return;
    }

    if (!inFlight.begin()) {
      return;
    }

    setSaving(true);
    setFieldErrors({});
    setSaveStatus("idle");
    setSaveMessage("");

    const nextFieldErrors: Record<string, string> = {};
    const parsedDeliveryFeeCents = dollarsToCents(deliveryFeeDollars);

    if (parsedDeliveryFeeCents === null) {
      nextFieldErrors.delivery_fee_cents = "Enter a delivery fee.";
    } else if (parsedDeliveryFeeCents <= 0) {
      nextFieldErrors.delivery_fee_cents =
        "Delivery fee must be above 0.";
    }

    let thresholdCents: number | null = null;

    if (!noFreeDelivery) {
      thresholdCents = dollarsToCents(thresholdDollars);

      if (thresholdCents === null) {
        nextFieldErrors.free_delivery_threshold_cents =
          "Enter a dollar amount, or choose No free delivery.";
      }
    }

    if (Object.keys(nextFieldErrors).length > 0) {
      setFieldErrors(nextFieldErrors);
      setSaveStatus("error");
      setSaveMessage("Please fix the highlighted fields.");
      showToast("error", "Please fix the highlighted fields.");
      inFlight.end();
      setSaving(false);
      return;
    }

    const deliveryFeeCents = parsedDeliveryFeeCents as number;

    try {
      const updated = await adminFetch<AdminStoreSettings>(
        "/admin/settings",
        {
          method: "PATCH",
          json: {
            store_name: storeName.trim(),
            phone: phone.trim(),
            email: email.trim(),
            lead_time_text: leadTimeText.trim(),
            delivery_fee_cents: deliveryFeeCents,
            free_delivery_threshold_cents: thresholdCents,
            show_financing: showFinancing,
            store_open: storeOpen,
            tax_enabled: taxEnabled,
          },
        },
      );

      applySettings(updated);
      setSaveStatus("saved");
      setSaveMessage("");
      await revalidateStorefront();
      showToast("success", "Settings saved.");
    } catch (saveError) {
      const hasFieldErrors =
        saveError instanceof AdminApiError &&
        Object.keys(saveError.fields ?? {}).length > 0;

      if (saveError instanceof AdminApiError) {
        setFieldErrors(saveError.fields ?? {});
      }

      setSaveStatus("error");
      setSaveMessage(
        hasFieldErrors
          ? "Please fix the highlighted fields."
          : "Could not save. Please try again.",
      );

      showToast(
        "error",
        hasFieldErrors
          ? "Please fix the highlighted fields."
          : `Could not save: ${
              saveError instanceof Error
                ? saveError.message
                : "please try again."
            }`,
      );
    } finally {
      inFlight.end();
      setSaving(false);
    }
  }

  async function persistStoreOpen(next: boolean) {
    if (!inFlight.begin()) {
      return;
    }

    setStoreOpenSaving(true);

    try {
      const updated = await adminFetch<AdminStoreSettings>(
        "/admin/settings",
        {
          method: "PATCH",
          json: { store_open: next },
        },
      );

      setSettings(updated);
      setStoreOpen(updated.store_open);
      setSaveStatus("saved");
      setSaveMessage("");
      await revalidateStorefront();
      showToast(
        "success",
        updated.store_open
          ? "The store is open to customers."
          : "The store is now closed.",
      );
    } catch (saveError) {
      setSaveStatus("error");
      setSaveMessage("Could not change the store status. Please try again.");
      showToast(
        "error",
        `Could not change the store status: ${
          saveError instanceof Error
            ? saveError.message
            : "please try again."
        }`,
      );
    } finally {
      inFlight.end();
      setStoreOpenSaving(false);
      setConfirmOpenStore(false);
    }
  }

  let footerStatus = "All changes saved";
  let footerStatusClass = "text-stone-500";

  if (saving) {
    footerStatus = "Saving...";
    footerStatusClass = "text-stone-600";
  } else if (saveStatus === "error") {
    footerStatus = saveMessage || "Could not save. Please try again.";
    footerStatusClass = "text-red-700";
  } else if (dirty) {
    footerStatus = "Unsaved changes";
    footerStatusClass = "text-stone-700";
  } else if (saveStatus === "saved") {
    footerStatus = "Saved";
    footerStatusClass = "text-green-700";
  }

  return (
    <div data-settings-content className="mx-auto w-full min-w-0 max-w-[760px]">
      <p className="text-sm font-medium uppercase tracking-[0.2em] text-stone-400">
        Store
      </p>
      <h1 className="mt-2 text-3xl font-semibold tracking-tight">
        Settings
      </h1>
      <p className="mt-2 text-sm leading-6 text-stone-600">
        Store status, contact details, delivery pricing, and financing
        options.
      </p>

      {isStaff ? (
        <p className="mt-4 rounded-lg border border-stone-200 bg-white px-4 py-3 text-sm text-stone-600">
          You can view these settings. Only the owner can make changes.
        </p>
      ) : null}

      <AdminToast toasts={toasts} onDismiss={dismissToast} />

      {status === "loading" ? (
        <p className="mt-6 rounded-2xl border border-stone-200 bg-white px-4 py-10 text-center text-sm text-stone-500">
          Loading settings...
        </p>
      ) : null}

      {status === "error" ? (
        <div className="mt-6 rounded-2xl border border-stone-200 bg-white px-4 py-10 text-center">
          <p role="alert" className="text-sm text-red-700">
            {error}
          </p>
          <button
            type="button"
            onClick={() => void load()}
            className="mt-4 rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900"
          >
            Try again
          </button>
        </div>
      ) : null}

      {status === "ready" && settings ? (
        <form onSubmit={handleSubmit} noValidate className="mt-6 min-w-0">
          <div className="min-w-0 space-y-4">
            <section
              aria-labelledby="settings-status-heading"
              className={sectionClass}
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2
                  id="settings-status-heading"
                  className={sectionHeadingClass}
                >
                  Store status
                </h2>
                <span
                  role="status"
                  aria-live="polite"
                  className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-semibold ${
                    storeOpen
                      ? "border-green-200 bg-green-50 text-green-800"
                      : "border-stone-300 bg-stone-100 text-stone-700"
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`h-2 w-2 rounded-full ${
                      storeOpen ? "bg-green-600" : "bg-stone-500"
                    }`}
                  />
                  {storeOpen ? "Open" : "Closed"}
                </span>
              </div>

              <div className="mt-4">
                <ToggleRow
                  id="settings-store-open"
                  label="Open the store to customers"
                  help="When this is off, visitors see a Coming soon page, checkout is disabled and search engines are told not to list the site. You can still use the admin."
                  checked={storeOpen}
                  disabled={isStaff || storeOpenSaving}
                  onChange={(checked) => {
                    if (checked) {
                      setConfirmOpenStore(true);
                    } else {
                      void persistStoreOpen(false);
                    }
                  }}
                />
              </div>
            </section>

            <section
              aria-labelledby="settings-details-heading"
              className={sectionClass}
            >
              <h2
                id="settings-details-heading"
                className={sectionHeadingClass}
              >
                Store details
              </h2>

              <div className="mt-4 space-y-4">
                <div>
                  <label
                    htmlFor="settings-store-name"
                    className={labelClass}
                  >
                    Store name
                  </label>
                  <input
                    id="settings-store-name"
                    value={storeName}
                    onChange={(event) => {
                      markEdited();
                      setStoreName(event.target.value);
                    }}
                    className={inputClass}
                    disabled={isStaff}
                    aria-invalid={Boolean(fieldErrors.store_name)}
                  />
                  {fieldErrors.store_name ? (
                    <p role="alert" className={errorClass}>
                      {fieldErrors.store_name}
                    </p>
                  ) : (
                    <p className={helpClass}>Shown in the storefront header.</p>
                  )}
                </div>

                <div>
                  <label htmlFor="settings-phone" className={labelClass}>
                    Public phone
                  </label>
                  <input
                    id="settings-phone"
                    value={phone}
                    onChange={(event) => {
                      markEdited();
                      setPhone(event.target.value);
                    }}
                    className={inputClass}
                    disabled={isStaff}
                    aria-invalid={Boolean(fieldErrors.phone)}
                  />
                  {fieldErrors.phone ? (
                    <p role="alert" className={errorClass}>
                      {fieldErrors.phone}
                    </p>
                  ) : (
                    <p className={helpClass}>
                      Digits, spaces, +, ( ) or - only. Leave blank to hide.
                    </p>
                  )}
                </div>

                <div>
                  <label htmlFor="settings-email" className={labelClass}>
                    Public email
                  </label>
                  <input
                    id="settings-email"
                    type="email"
                    value={email}
                    onChange={(event) => {
                      markEdited();
                      setEmail(event.target.value);
                    }}
                    className={inputClass}
                    disabled={isStaff}
                    aria-invalid={Boolean(fieldErrors.email)}
                  />
                  {fieldErrors.email ? (
                    <p role="alert" className={errorClass}>
                      {fieldErrors.email}
                    </p>
                  ) : (
                    <p className={helpClass}>Leave blank to hide.</p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="settings-lead-time"
                    className={labelClass}
                  >
                    Delivery time message
                  </label>
                  <input
                    id="settings-lead-time"
                    value={leadTimeText}
                    onChange={(event) => {
                      markEdited();
                      setLeadTimeText(event.target.value);
                    }}
                    className={inputClass}
                    maxLength={120}
                    disabled={isStaff}
                    aria-invalid={Boolean(fieldErrors.lead_time_text)}
                  />
                  <p className={helpClass} aria-live="polite">
                    {leadTimeText.length}/120 characters
                  </p>
                  <p className={helpClass}>
                    Shown to customers. Write exactly what you can promise.
                  </p>
                  {fieldErrors.lead_time_text ? (
                    <p role="alert" className={errorClass}>
                      {fieldErrors.lead_time_text}
                    </p>
                  ) : null}
                </div>
              </div>
            </section>

            <section
              aria-labelledby="settings-delivery-heading"
              className={sectionClass}
            >
              <h2
                id="settings-delivery-heading"
                className={sectionHeadingClass}
              >
                Delivery
              </h2>

              <div className="mt-4 space-y-4">
                <div>
                  <label
                    htmlFor="settings-delivery-fee"
                    className={labelClass}
                  >
                    Delivery fee
                  </label>
                  <div className="relative mt-1">
                    <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-stone-500">
                      $
                    </span>
                    <input
                      id="settings-delivery-fee"
                      inputMode="decimal"
                      value={deliveryFeeDollars}
                      onChange={(event) => {
                        markEdited();
                        setDeliveryFeeDollars(event.target.value);
                      }}
                      className={`${inputClass} mt-0 pl-7`}
                      disabled={isStaff}
                      placeholder="199"
                      aria-invalid={Boolean(
                        fieldErrors.delivery_fee_cents,
                      )}
                    />
                  </div>
                  <p className={helpClass}>
                    Flat fee charged once per order, whatever the number of
                    items. Enter a dollar amount above $0.
                  </p>
                  {fieldErrors.delivery_fee_cents ? (
                    <p role="alert" className={errorClass}>
                      {fieldErrors.delivery_fee_cents}
                    </p>
                  ) : null}
                </div>

                <div className="border-t border-stone-100 pt-4">
                  <label
                    htmlFor="settings-threshold"
                    className={labelClass}
                  >
                    Free delivery threshold
                  </label>
                  <div className="relative mt-1">
                    <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-stone-500">
                      $
                    </span>
                    <input
                      id="settings-threshold"
                      inputMode="decimal"
                      value={thresholdDollars}
                      onChange={(event) => {
                        markEdited();
                        setThresholdDollars(event.target.value);
                      }}
                      className={`${inputClass} mt-0 pl-7`}
                      disabled={isStaff || noFreeDelivery}
                      placeholder="1999"
                      aria-invalid={Boolean(
                        fieldErrors.free_delivery_threshold_cents,
                      )}
                    />
                  </div>
                  <p className={helpClass}>
                    Customers get free delivery when their cart reaches this
                    amount. This is a dollar amount, not cents.
                  </p>
                  {fieldErrors.free_delivery_threshold_cents ? (
                    <p role="alert" className={errorClass}>
                      {fieldErrors.free_delivery_threshold_cents}
                    </p>
                  ) : null}
                </div>

                <div className="border-t border-stone-100 pt-4">
                  <ToggleRow
                    id="settings-no-free-delivery"
                    label="No free delivery"
                    checked={noFreeDelivery}
                    disabled={isStaff}
                    onChange={(checked) => {
                      markEdited();
                      setNoFreeDelivery(checked);
                    }}
                  />
                </div>
              </div>
            </section>

            <section
              aria-labelledby="settings-payments-heading"
              className={sectionClass}
            >
              <h2
                id="settings-payments-heading"
                className={sectionHeadingClass}
              >
                Payments and tax
              </h2>

              <div className="mt-4 space-y-4">
                <ToggleRow
                  id="settings-financing"
                  label="Show financing options"
                  help="Keep off until financing is set up."
                  checked={showFinancing}
                  disabled={isStaff}
                  onChange={(checked) => {
                    markEdited();
                    setShowFinancing(checked);
                  }}
                />

                <div className="border-t border-stone-100 pt-4">
                  <ToggleRow
                    id="settings-tax-enabled"
                    label="Calculate sales tax with Stripe Tax"
                    help="Sales tax is calculated by Stripe Tax. Keep this off until your Stripe account has Stripe Tax enabled and tax registrations added."
                    checked={taxEnabled}
                    disabled={isStaff}
                    onChange={(checked) => {
                      markEdited();
                      setTaxEnabled(checked);
                    }}
                  />
                </div>
              </div>
            </section>
          </div>

          {!isStaff ? (
            <div className="zf-settings-save-bar mt-4 flex items-center justify-between gap-3 rounded-xl border border-stone-200 bg-white/95 px-4 py-3 shadow-[0_10px_30px_-18px_rgba(28,25,23,0.35)] backdrop-blur">
              <p
                role={saveStatus === "error" ? "alert" : "status"}
                aria-live={saveStatus === "error" ? "assertive" : "polite"}
                className={`min-w-0 text-sm ${footerStatusClass}`}
              >
                {footerStatus}
              </p>
              <button
                type="submit"
                disabled={saving}
                className="shrink-0 rounded-lg bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {saving ? "Saving..." : "Save settings"}
              </button>
            </div>
          ) : null}
        </form>
      ) : null}

      <ConfirmDialog
        open={confirmOpenStore}
        title="Open the store to customers"
        description={
          APP_ENV === "production" && !(settings?.tax_enabled ?? false)
            ? "Warning: sales tax is off. Orders placed now will have no sales tax added. Customers will be able to see the store and place orders. You can still open the store."
            : "Customers will be able to see the store and place orders. Is everything ready?"
        }
        confirmLabel="Open store"
        busy={storeOpenSaving}
        onCancel={() => setConfirmOpenStore(false)}
        onConfirm={() => {
          void persistStoreOpen(true);
        }}
      />
    </div>
  );
}
