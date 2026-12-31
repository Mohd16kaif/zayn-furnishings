"use client";

import {
  buildOrderText,
  canTransition,
  isDeliveryOrderBlocked,
  orderTextLabel,
} from "@zayn/shared";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  AdminToast,
  useAdminToast,
} from "@/components/admin/admin-toast";
import { ConfirmDialog } from "@/components/admin/confirm-dialog";
import {
  adminFetch,
  adminUpload,
  AdminApiError,
  type AdminDeliveryIssue,
  type AdminDeliveryIssueListResponse,
  type AdminDeliveryIssuePhoto,
  type AdminDeliveryIssueResolution,
  type AdminDeliveryIssueType,
  type AdminMe,
  type AdminOrderDetail,
  type AdminOrderMessage,
  type AdminOrderStatus,
  type AdminOrderTextEvent,
  type AdminOrderTextSendResponse,
  type AdminOrderTextStatus,
} from "@/lib/adminApi";
import {
  DELIVERY_ISSUE_RESOLUTION_OPTIONS,
  DELIVERY_ISSUE_TYPE_OPTIONS,
  deliveryIssueResolutionLabel,
  deliveryIssueStatusLabel,
  deliveryIssueTypeLabel,
  deliveryStatusLabel,
  describeOrderActivity,
  formatAdminDate,
  formatAdminDateOnly,
  formatAdminDateTime,
  orderActivityLabel,
  orderMessageTemplateLabel,
  orderStatusBadgeClass,
  orderStatusLabel,
  paymentStatusLabel,
  refundReasonLabel,
} from "@/lib/adminOrderLabels";
import { notifyOrdersChanged } from "@/lib/adminOrderEvents";
import { resolveMediaImageSrc } from "@/lib/mediaImageSrc";
import { formatCents } from "@/lib/money";
import { RefundDialog } from "./refund-dialog";
import { useInFlightGuard } from "@/lib/useInFlightGuard";

const inputClass =
  "w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 outline-none transition focus:border-stone-900 focus:ring-2 focus:ring-stone-900/10 disabled:bg-stone-100 disabled:text-stone-500";

const STATUS_TARGETS: AdminOrderStatus[] = [
  "processing",
  "out_for_delivery",
  "delivered",
];

const FULFILLMENT_FLOW: AdminOrderStatus[] = [
  "paid",
  "processing",
  "out_for_delivery",
  "delivered",
];

const REFUNDABLE_STATUSES: AdminOrderStatus[] = [
  "paid",
  "processing",
  "out_for_delivery",
  "delivered",
  "partially_refunded",
];

const DELIVERY_METHOD_OPTIONS = [
  { value: "own_truck", label: "Our own truck" },
  { value: "freight", label: "Freight carrier" },
  { value: "white_glove", label: "White-glove delivery" },
  { value: "pickup", label: "Customer pickup" },
  {
    value: "carrier_parcel",
    label: "Parcel carrier (UPS, FedEx, USPS)",
  },
] as const;

const TIME_WINDOW_OPTIONS = [
  "Morning (8am to 12pm)",
  "Afternoon (12pm to 4pm)",
  "Evening (4pm to 8pm)",
  "All day",
];

const RESENDABLE_TEMPLATES: ReadonlySet<string> = new Set([
  "order_confirmation",
  "delivery_scheduled",
  "out_for_delivery",
  "delivered",
]);

const DELIVERY_TEXT_EVENTS: AdminOrderTextEvent[] = [
  "ready_for_delivery",
  "out_for_delivery",
];

function deliveryTextRecordLabel(
  status: AdminOrderTextStatus | null | undefined,
  at: string | null | undefined,
): string {
  if (!status || !at) {
    return "Not sent yet.";
  }

  const when = formatAdminDateTime(at);

  if (status === "sent") {
    return `Sent ${when}`;
  }

  if (status === "failed") {
    return `Failed ${when}`;
  }

  return `Not sent ${when}`;
}

function messageStatusBadge(status: AdminOrderMessage["status"]): {
  label: string;
  className: string;
} {
  switch (status) {
    case "sent":
    case "delivered":
      return {
        label: "Sent",
        className: "bg-emerald-100 text-emerald-800",
      };
    case "logged":
      return {
        label: "Test mode only",
        className: "bg-amber-100 text-amber-800",
      };
    case "failed":
      return { label: "Failed", className: "bg-red-100 text-red-800" };
    default:
      return { label: "Queued", className: "bg-stone-100 text-stone-700" };
  }
}

function canResendMessage(
  order: AdminOrderDetail,
  template: string | null,
): boolean {
  if (!template || !RESENDABLE_TEMPLATES.has(template)) {
    return false;
  }

  if (order.status === "pending" || order.status === "cancelled") {
    return false;
  }

  if (template === "order_confirmation") {
    return [
      "paid",
      "processing",
      "out_for_delivery",
      "delivered",
      "partially_refunded",
      "refunded",
    ].includes(order.status);
  }

  if (template === "delivery_scheduled") {
    return Boolean(order.delivery?.scheduled_date);
  }

  if (template === "out_for_delivery") {
    return (
      order.status === "out_for_delivery" ||
      order.status === "delivered" ||
      order.delivery?.status === "out_for_delivery" ||
      order.delivery?.status === "delivered"
    );
  }

  if (template === "delivered") {
    return (
      order.status === "delivered" ||
      order.delivery?.status === "delivered"
    );
  }

  return false;
}

type DeliveryFormState = {
  method: string;
  partnerName: string;
  tracking: string;
  scheduledDate: string;
  timeWindow: string;
  driverNotes: string;
};

type DeliveryActionStatus = "out_for_delivery" | "delivered";

function deliveryFormFromOrder(
  order: AdminOrderDetail,
): DeliveryFormState {
  return {
    method: order.delivery?.method ?? "",
    partnerName: order.delivery?.partner_name ?? "",
    tracking: order.delivery?.tracking_number ?? "",
    scheduledDate: order.delivery?.scheduled_date ?? "",
    timeWindow: order.delivery?.time_window ?? "",
    driverNotes: order.delivery?.driver_notes ?? "",
  };
}

function statusActionLabel(
  target: AdminOrderStatus,
  current: AdminOrderStatus,
): string {
  const targetIndex = FULFILLMENT_FLOW.indexOf(target);
  const currentIndex = FULFILLMENT_FLOW.indexOf(current);
  const isBackward =
    targetIndex !== -1 &&
    currentIndex !== -1 &&
    targetIndex < currentIndex;

  if (target === "processing") {
    return isBackward ? "Move back to preparing" : "Mark as preparing";
  }

  if (target === "out_for_delivery") {
    return isBackward
      ? "Move back to out for delivery"
      : "Mark out for delivery";
  }

  if (target === "delivered") {
    return "Mark delivered";
  }

  return orderStatusLabel(target);
}

function confirmDescription(
  order: AdminOrderDetail,
  target: AdminOrderStatus,
): string {
  if (target === "cancelled") {
    return "This stops the payment so the customer will not be charged. If the payment already went through, it will not be cancelled and you will be asked to refresh. This cannot be undone.";
  }

  return `Order ${order.order_number} will move from ${orderStatusLabel(
    order.status,
  )} to ${orderStatusLabel(
    target,
  )}. The customer will see the new status.`;
}

function friendlyApiError(
  error: unknown,
  fallback: string,
  forbiddenMessage: string,
): string {
  if (error instanceof AdminApiError) {
    if (error.status === 401) {
      return "Your session has expired. Please sign in again.";
    }

    if (error.status === 403) {
      return forbiddenMessage;
    }

    if (error.status === 404) {
      return "This order could not be found. It may have been removed.";
    }

    if (error.status === 409) {
      return error.message;
    }

    return error.message || fallback;
  }

  return fallback;
}

function telHref(phone: string): string {
  return `tel:${phone.replace(/[^\d+]/g, "")}`;
}

function StatusBadge({ status }: { status: AdminOrderStatus }) {
  return (
    <span
      className={`inline-flex rounded-full px-3 py-1 text-xs font-medium ${orderStatusBadgeClass(
        status,
      )}`}
    >
      {orderStatusLabel(status)}
    </span>
  );
}

function Section({
  title,
  children,
  className = "",
}: {
  title: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`min-w-0 rounded-2xl border border-stone-200 bg-white p-5 shadow-sm sm:p-6 ${className}`}
    >
      <h2 className="text-lg font-semibold text-stone-900">{title}</h2>
      {children}
    </section>
  );
}

function phoneDigits(value: string | null): string {
  return (value ?? "").replace(/\D/g, "");
}

function addressPhoneDiffers(
  addressPhone: string | null,
  customerPhone: string | null,
): boolean {
  if (!addressPhone) {
    return false;
  }

  const customerDigits = phoneDigits(customerPhone);

  if (!customerDigits) {
    return true;
  }

  return phoneDigits(addressPhone) !== customerDigits;
}

function addressCityLine(
  address: AdminOrderDetail["shipping_address"],
): string {
  const city = address.city?.trim();
  const stateZip = [address.state?.trim(), address.zip?.trim()]
    .filter(Boolean)
    .join(" ");

  return [city, stateZip].filter(Boolean).join(", ");
}

function paymentSummaryLabel(order: AdminOrderDetail): string {
  if (
    order.status === "refunded" ||
    order.status === "partially_refunded"
  ) {
    return "Refunded";
  }

  if (order.status === "cancelled") {
    return "Not charged";
  }

  if (order.status === "pending") {
    return "Awaiting payment";
  }

  const latest = order.payments[order.payments.length - 1];

  return latest ? paymentStatusLabel(latest.status) : "Paid";
}

function Field({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-stone-500">
        {label}
      </dt>
      <dd className="mt-1 text-sm leading-6 text-stone-800">{children}</dd>
    </div>
  );
}

export function OrderDetailClient({
  orderNumber,
}: {
  orderNumber: string;
}) {
  const router = useRouter();
  const { toasts, showToast, dismissToast } = useAdminToast();
  const [order, setOrder] = useState<AdminOrderDetail | null>(null);
  const [role, setRole] = useState<AdminMe["role"] | null>(null);
  const [loadStatus, setLoadStatus] = useState<
    "loading" | "ready" | "error"
  >("loading");
  const [error, setError] = useState("");
  const [noteText, setNoteText] = useState("");
  const [savingNote, setSavingNote] = useState(false);
  const [savingStatus, setSavingStatus] = useState(false);
  const [confirmTarget, setConfirmTarget] =
    useState<AdminOrderStatus | null>(null);
  const [deliveryForm, setDeliveryForm] = useState<DeliveryFormState>({
    method: "",
    partnerName: "",
    tracking: "",
    scheduledDate: "",
    timeWindow: "",
    driverNotes: "",
  });
  const [savingDelivery, setSavingDelivery] = useState(false);
  const [deliveryError, setDeliveryError] = useState("");
  const [deliveryConfirmStatus, setDeliveryConfirmStatus] =
    useState<DeliveryActionStatus | null>(null);
  const [showAllActivity, setShowAllActivity] = useState(false);
  const [refundOpen, setRefundOpen] = useState(false);
  const [resendTarget, setResendTarget] =
    useState<AdminOrderMessage | null>(null);
  const [resendingId, setResendingId] = useState<string | null>(null);
  const [textConfirmEvent, setTextConfirmEvent] =
    useState<AdminOrderTextEvent | null>(null);
  const [sendingTextEvent, setSendingTextEvent] =
    useState<AdminOrderTextEvent | null>(null);
  const [textFeedback, setTextFeedback] = useState<{
    event: AdminOrderTextEvent;
    tone: "success" | "error" | "info";
    message: string;
  } | null>(null);
  const [issues, setIssues] = useState<AdminDeliveryIssue[]>([]);
  const [issuesStatus, setIssuesStatus] = useState<
    "loading" | "ready" | "error"
  >("loading");
  const [issuesError, setIssuesError] = useState("");
  const [issueType, setIssueType] =
    useState<AdminDeliveryIssueType>("damaged");
  const [issueDescription, setIssueDescription] = useState("");
  const [issueResolution, setIssueResolution] =
    useState<AdminDeliveryIssueResolution>("not_decided");
  const [issueSaving, setIssueSaving] = useState(false);
  const [editingIssueId, setEditingIssueId] = useState<string | null>(
    null,
  );
  const [issueDeleteTarget, setIssueDeleteTarget] =
    useState<AdminDeliveryIssue | null>(null);
  const [deletingIssue, setDeletingIssue] = useState(false);
  const [uploadingIssueId, setUploadingIssueId] = useState<string | null>(
    null,
  );
  const inFlight = useInFlightGuard();

  const load = useCallback(
    async (options: { quiet?: boolean } = {}) => {
      const quiet = options.quiet === true;

      if (!quiet) {
        setLoadStatus("loading");
        setError("");
      }

      try {
        const [orderData, me] = await Promise.all([
          adminFetch<AdminOrderDetail>(
            `/admin/orders/${encodeURIComponent(orderNumber)}`,
          ),
          adminFetch<AdminMe>("/admin/me"),
        ]);

        setOrder(orderData);
        setDeliveryForm(deliveryFormFromOrder(orderData));
        setRole(me.role);
        setError("");
        setLoadStatus("ready");
      } catch (loadError) {
        if (!quiet) {
          setError(
            friendlyApiError(
              loadError,
              "Unable to load this order.",
              "You do not have permission to view this order.",
            ),
          );
          setLoadStatus("error");
        }
      }
    },
    [orderNumber],
  );

  const loadIssues = useCallback(async () => {
    setIssuesStatus("loading");
    setIssuesError("");

    try {
      const data = await adminFetch<AdminDeliveryIssueListResponse>(
        `/admin/orders/${encodeURIComponent(orderNumber)}/issues`,
      );

      setIssues(data.issues);
      setIssuesStatus("ready");
    } catch (loadError) {
      setIssuesError(
        loadError instanceof Error
          ? loadError.message
          : "Unable to load delivery issues.",
      );
      setIssuesStatus("error");
    }
  }, [orderNumber]);

  useEffect(() => {
    let cancelled = false;

    async function loadInitial() {
      await Promise.resolve();

      if (!cancelled) {
        await load();
        await loadIssues();
      }
    }

    void loadInitial();

    return () => {
      cancelled = true;
    };
  }, [load, loadIssues]);

  async function changeStatus(target: AdminOrderStatus) {
    if (!inFlight.begin()) {
      return;
    }

    setConfirmTarget(null);
    setSavingStatus(true);

    try {
      await adminFetch(
        `/admin/orders/${encodeURIComponent(orderNumber)}/status`,
        {
          method: "PATCH",
          json: { status: target },
        },
      );

      showToast(
        "success",
        target === "cancelled"
          ? "Order cancelled."
          : `Order marked as ${orderStatusLabel(target).toLowerCase()}.`,
      );
      await load({ quiet: true });
      notifyOrdersChanged();
      router.refresh();
    } catch (changeError) {
      showToast(
        "error",
        friendlyApiError(
          changeError,
          "Unable to update the order.",
          "You do not have permission to make that change.",
        ),
      );

      if (
        changeError instanceof AdminApiError &&
        changeError.status === 409
      ) {
        await load({ quiet: true });
      }
    } finally {
      inFlight.end();
      setSavingStatus(false);
    }
  }

  async function saveDelivery(targetStatus?: DeliveryActionStatus) {
    setDeliveryConfirmStatus(null);
    setDeliveryError("");

    if (!deliveryForm.method) {
      const message =
        "Choose a delivery method before saving the delivery.";
      setDeliveryError(message);
      showToast("error", message);
      return;
    }

    if (!inFlight.begin()) {
      return;
    }

    setSavingDelivery(true);

    try {
      const result = await adminFetch<{ changed?: boolean }>(
        `/admin/orders/${encodeURIComponent(orderNumber)}/delivery`,
        {
          method: "PATCH",
          json: {
            method: deliveryForm.method,
            partner_name: deliveryForm.partnerName.trim() || null,
            tracking: deliveryForm.tracking.trim() || null,
            scheduled_date: deliveryForm.scheduledDate || null,
            time_window: deliveryForm.timeWindow || null,
            driver_notes: deliveryForm.driverNotes.trim() || null,
            status:
              targetStatus ?? order?.delivery?.status ?? "pending",
          },
        },
      );

      if (result.changed === false) {
        showToast("info", "Nothing to change.");
        return;
      }

      showToast(
        "success",
        targetStatus === "out_for_delivery"
          ? "Delivery marked out for delivery."
          : targetStatus === "delivered"
            ? "Delivery marked delivered."
            : "Delivery details saved.",
      );
      await load({ quiet: true });
      notifyOrdersChanged();
      router.refresh();
    } catch (saveError) {
      const message = friendlyApiError(
        saveError,
        "Unable to save the delivery details.",
        "You do not have permission to update the delivery.",
      );

      setDeliveryError(message);
      showToast("error", message);

      if (
        saveError instanceof AdminApiError &&
        saveError.status === 409
      ) {
        await load({ quiet: true });
      }
    } finally {
      inFlight.end();
      setSavingDelivery(false);
      setDeliveryConfirmStatus(null);
    }
  }

  async function addNote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const text = noteText.trim();

    if (!text) {
      return;
    }

    if (!inFlight.begin()) {
      return;
    }

    setSavingNote(true);

    try {
      await adminFetch(
        `/admin/orders/${encodeURIComponent(orderNumber)}/notes`,
        {
          method: "POST",
          json: { text },
        },
      );

      setNoteText("");
      showToast("success", "Note added.");
      await load({ quiet: true });
      notifyOrdersChanged();
      router.refresh();
    } catch (noteError) {
      showToast(
        "error",
        friendlyApiError(
          noteError,
          "Unable to add the note.",
          "You do not have permission to add notes.",
        ),
      );
    } finally {
      inFlight.end();
      setSavingNote(false);
    }
  }

  async function handleRefunded(amountCents: number) {
    setRefundOpen(false);
    showToast("success", `${formatCents(amountCents)} refunded.`);
    await load({ quiet: true });
    notifyOrdersChanged();
    router.refresh();
  }

  function resetIssueForm() {
    setEditingIssueId(null);
    setIssueType("damaged");
    setIssueDescription("");
    setIssueResolution("not_decided");
  }

  function startEditingIssue(issue: AdminDeliveryIssue) {
    setEditingIssueId(issue.id);
    setIssueType(issue.type);
    setIssueDescription(issue.description);
    setIssueResolution(issue.resolution);
  }

  async function saveIssue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const description = issueDescription.trim();

    if (!description) {
      showToast("error", "Describe the issue first.");
      return;
    }

    if (!inFlight.begin()) {
      return;
    }

    setIssueSaving(true);

    try {
      const base = `/admin/orders/${encodeURIComponent(
        orderNumber,
      )}/issues`;
      const editing = editingIssueId !== null;

      await adminFetch<AdminDeliveryIssue>(
        editing ? `${base}/${editingIssueId}` : base,
        {
          method: editing ? "PATCH" : "POST",
          json: {
            type: issueType,
            description,
            resolution: issueResolution,
          },
        },
      );

      showToast(
        "success",
        editing ? "Delivery issue updated." : "Delivery issue added.",
      );
      resetIssueForm();
      await loadIssues();
    } catch (issueError) {
      showToast(
        "error",
        friendlyApiError(
          issueError,
          "Unable to save the delivery issue.",
          "You do not have permission to change delivery issues.",
        ),
      );
    } finally {
      inFlight.end();
      setIssueSaving(false);
    }
  }

  async function changeIssueStatus(issue: AdminDeliveryIssue) {
    if (!inFlight.begin()) {
      return;
    }

    const nextStatus = issue.status === "open" ? "resolved" : "open";

    try {
      await adminFetch<AdminDeliveryIssue>(
        `/admin/orders/${encodeURIComponent(
          orderNumber,
        )}/issues/${issue.id}`,
        {
          method: "PATCH",
          json: { status: nextStatus },
        },
      );

      showToast(
        "success",
        nextStatus === "resolved"
          ? "Delivery issue resolved."
          : "Delivery issue reopened.",
      );
      await loadIssues();
    } catch (issueError) {
      showToast(
        "error",
        friendlyApiError(
          issueError,
          "Unable to update the delivery issue.",
          "You do not have permission to change delivery issues.",
        ),
      );
    } finally {
      inFlight.end();
    }
  }

  async function deleteIssue() {
    if (!issueDeleteTarget || !inFlight.begin()) {
      return;
    }

    setDeletingIssue(true);

    try {
      await adminFetch(
        `/admin/orders/${encodeURIComponent(
          orderNumber,
        )}/issues/${issueDeleteTarget.id}`,
        { method: "DELETE" },
      );

      showToast("success", "Delivery issue deleted.");
      setIssueDeleteTarget(null);
      await loadIssues();
    } catch (issueError) {
      showToast(
        "error",
        friendlyApiError(
          issueError,
          "Unable to delete the delivery issue.",
          "Only the owner can delete delivery issues.",
        ),
      );
    } finally {
      inFlight.end();
      setDeletingIssue(false);
      setIssueDeleteTarget(null);
    }
  }

  async function uploadIssuePhotos(
    issue: AdminDeliveryIssue,
    files: FileList | null,
  ) {
    if (!files || files.length === 0 || uploadingIssueId) {
      return;
    }

    const formData = new FormData();
    const selected = Array.from(files).slice(0, 5);

    for (const file of selected) {
      formData.append("files", file);
    }

    setUploadingIssueId(issue.id);

    try {
      const uploaded = await adminUpload<AdminDeliveryIssuePhoto[]>(
        `/admin/orders/${encodeURIComponent(
          orderNumber,
        )}/issues/${issue.id}/photos`,
        formData,
      );

      showToast(
        "success",
        `${uploaded.length} photo${
          uploaded.length === 1 ? "" : "s"
        } added.`,
      );
      await loadIssues();
    } catch (issueError) {
      showToast(
        "error",
        friendlyApiError(
          issueError,
          "Unable to upload the photos.",
          "You do not have permission to change delivery issues.",
        ),
      );
    } finally {
      setUploadingIssueId(null);
    }
  }

  async function deleteIssuePhoto(
    issue: AdminDeliveryIssue,
    photo: AdminDeliveryIssuePhoto,
  ) {
    if (!inFlight.begin()) {
      return;
    }

    try {
      await adminFetch(
        `/admin/orders/${encodeURIComponent(
          orderNumber,
        )}/issues/${issue.id}/photos/${photo.id}`,
        { method: "DELETE" },
      );

      showToast("success", "Photo removed.");
      await loadIssues();
    } catch (issueError) {
      showToast(
        "error",
        friendlyApiError(
          issueError,
          "Unable to remove the photo.",
          "You do not have permission to change delivery issues.",
        ),
      );
    } finally {
      inFlight.end();
    }
  }

  async function resendMessage(message: AdminOrderMessage) {
    setResendTarget(null);

    if (!message.template) {
      return;
    }

    if (!inFlight.begin()) {
      return;
    }

    setResendingId(message.id);

    try {
      await adminFetch(
        `/admin/orders/${encodeURIComponent(
          orderNumber,
        )}/messages/${encodeURIComponent(message.template)}/resend`,
        { method: "POST" },
      );

      showToast("success", "Email sent again.");
      await load({ quiet: true });
      notifyOrdersChanged();
      router.refresh();
    } catch (sendError) {
      const messageText =
        sendError instanceof AdminApiError && sendError.status === 429
          ? "Too many resends. Please wait a minute and try again."
          : friendlyApiError(
              sendError,
              "Unable to resend the email.",
              "You do not have permission to resend this email.",
            );

      showToast("error", messageText);

      if (
        sendError instanceof AdminApiError &&
        (sendError.status === 409 ||
          sendError.status === 429 ||
          sendError.status === 404)
      ) {
        await load({ quiet: true });
      }
    } finally {
      inFlight.end();
      setResendingId(null);
    }
  }

  async function sendDeliveryText(event: AdminOrderTextEvent) {
    setTextConfirmEvent(null);

    if (!inFlight.begin()) {
      return;
    }

    setSendingTextEvent(event);
    const label = orderTextLabel(event);

    try {
      const result = await adminFetch<AdminOrderTextSendResponse>(
        `/admin/orders/${encodeURIComponent(
          orderNumber,
        )}/delivery-texts/${event}`,
        { method: "POST" },
      );

      if (result.status === "sent") {
        const message = `${label} text sent.`;

        setTextFeedback({ event, tone: "success", message });
        showToast("success", message);
      } else {
        const reason = result.error ?? "Nothing was sent.";
        const message =
          result.status === "failed"
            ? `${label} text failed: ${reason}`
            : `Nothing was sent: ${reason}`;

        setTextFeedback({
          event,
          tone: result.status === "failed" ? "error" : "info",
          message,
        });
        showToast(result.status === "failed" ? "error" : "info", message);
      }

      await load({ quiet: true });
      notifyOrdersChanged();
      router.refresh();
    } catch (sendError) {
      const message = friendlyApiError(
        sendError,
        "Unable to send the delivery text.",
        "You do not have permission to send delivery texts.",
      );

      setTextFeedback({ event, tone: "error", message });
      showToast("error", message);

      if (
        sendError instanceof AdminApiError &&
        sendError.status === 409
      ) {
        await load({ quiet: true });
      }
    } finally {
      inFlight.end();
      setSendingTextEvent(null);
    }
  }

  async function copyPaymentId() {
    if (!order?.stripe_payment_intent_id) {
      return;
    }

    try {
      await navigator.clipboard.writeText(
        order.stripe_payment_intent_id,
      );
      showToast("success", "Payment ID copied.");
    } catch {
      showToast(
        "error",
        "Could not copy the payment ID. Select it and copy it manually.",
      );
    }
  }

  if (loadStatus === "loading") {
    return (
      <div className="flex items-center gap-3 rounded-2xl border border-stone-200 bg-white px-6 py-10 text-sm text-stone-600 shadow-sm">
        <span
          className="h-4 w-4 animate-spin rounded-full border-2 border-stone-300 border-t-stone-800"
          aria-hidden="true"
        />
        Loading order...
      </div>
    );
  }

  if (loadStatus === "error" || !order) {
    return (
      <div className="rounded-2xl border border-stone-200 bg-white px-6 py-10 text-center shadow-sm">
        <p role="alert" className="text-sm text-red-700">
          {error || "Unable to load this order."}
        </p>
        <div className="mt-4 flex flex-wrap justify-center gap-3">
          <button
            type="button"
            onClick={() => void load()}
            className="rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100"
          >
            Try again
          </button>
          <Link
            href="/admin/orders"
            className="rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100"
          >
            Back to orders
          </Link>
        </div>
      </div>
    );
  }

  const currentStatusIndex = FULFILLMENT_FLOW.indexOf(order.status);
  const allowedTargets = role
    ? STATUS_TARGETS.filter((target) => {
        if (!canTransition(order.status, target, role)) {
          return false;
        }

        const targetIndex = FULFILLMENT_FLOW.indexOf(target);
        const isForward = targetIndex > currentStatusIndex;

        return !isForward || target === "processing";
      })
    : [];
  const canCancel = role
    ? canTransition(order.status, "cancelled", role)
    : false;
  const deliveryBlocked = isDeliveryOrderBlocked(order.status);
  const deliveryAvailable = !deliveryBlocked && order.delivery !== null;
  const deliveryStatus = order.delivery?.status ?? "pending";
  const deliverySummary = order.delivery
    ? `${deliveryStatusLabel(order.delivery.status)}${
        order.delivery.scheduled_date
          ? ` · ${formatAdminDateOnly(order.delivery.scheduled_date)}`
          : ""
      }`
    : "No delivery";
  const showDeliveryHint =
    deliveryAvailable &&
    (order.status === "paid" ||
      order.status === "processing" ||
      order.status === "out_for_delivery");
  const canMarkOutForDelivery =
    deliveryAvailable &&
    deliveryStatus !== "out_for_delivery" &&
    deliveryStatus !== "delivered";
  const canMarkDelivered =
    deliveryAvailable && deliveryStatus !== "delivered";
  const timeWindowOptions =
    deliveryForm.timeWindow &&
    !TIME_WINDOW_OPTIONS.includes(deliveryForm.timeWindow)
      ? [deliveryForm.timeWindow, ...TIME_WINDOW_OPTIONS]
      : TIME_WINDOW_OPTIONS;
  const visibleActivity = showAllActivity
    ? order.activity
    : order.activity.slice(0, 8);
  const cityLine = addressCityLine(order.shipping_address);
  const staffRefundHint =
    role === "staff" &&
    order.refundable_remaining_cents > 0 &&
    REFUNDABLE_STATUSES.includes(order.status) &&
    order.payments.some((payment) => payment.status === "succeeded");
  const textBlocked = isDeliveryOrderBlocked(order.status);
  const smsConsentPhone = order.customer.sms_phone?.trim() || null;
  const smsConsentMissingReason = !order.customer.sms_opt_in
    ? "Customer did not tick delivery-text consent at checkout, so nothing will be sent."
    : !smsConsentPhone
      ? "No phone number is tied to this consent, so nothing will be sent."
      : null;
  const textConfirmMessage = textConfirmEvent
    ? buildOrderText(textConfirmEvent, order.order_number)
    : "";

  return (
    <div>
      <AdminToast toasts={toasts} onDismiss={dismissToast} />

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <nav
            className="flex flex-wrap items-center gap-2 text-sm text-stone-500"
            aria-label="Breadcrumb"
          >
            <Link
              href="/admin/orders"
              className="font-medium text-stone-600 hover:text-stone-900"
            >
              Orders
            </Link>
            <span aria-hidden="true">/</span>
            <span className="truncate">{order.order_number}</span>
          </nav>

          <div className="mt-2 flex flex-wrap items-center gap-3">
            <h1 className="text-3xl font-semibold tracking-tight">
              {order.order_number}
            </h1>
            <StatusBadge status={order.status} />
          </div>

          <p className="mt-2 text-sm text-stone-600">
            Placed {formatAdminDate(order.created_at)}
          </p>
        </div>

        <Link
          href="/admin/orders"
          className="rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100"
        >
          Back to orders
        </Link>
      </div>

      {order.has_stock_shortage ? (
        <div
          role="alert"
          className="mt-4 rounded-xl border-2 border-red-300 bg-red-50 px-4 py-3 text-sm leading-6 text-red-800"
        >
          <p className="font-semibold">
            Not enough stock when this was paid.
          </p>
          <p>Check your inventory and contact the customer.</p>
        </div>
      ) : null}

      <dl className="mt-6 grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-stone-200 bg-stone-200 sm:grid-cols-4">
        <div className="min-w-0 bg-white px-4 py-3">
          <dt className="text-[11px] font-medium uppercase tracking-wide text-stone-500">
            Total
          </dt>
          <dd className="mt-1 truncate text-sm font-semibold text-stone-900">
            {formatCents(order.total_cents)}
          </dd>
        </div>
        <div className="min-w-0 bg-white px-4 py-3">
          <dt className="text-[11px] font-medium uppercase tracking-wide text-stone-500">
            Payment status
          </dt>
          <dd className="mt-1 truncate text-sm font-semibold text-stone-900">
            {paymentSummaryLabel(order)}
          </dd>
        </div>
        <div className="min-w-0 bg-white px-4 py-3">
          <dt className="text-[11px] font-medium uppercase tracking-wide text-stone-500">
            Delivery status
          </dt>
          <dd className="mt-1 break-words text-sm font-semibold text-stone-900">
            {deliverySummary}
          </dd>
        </div>
        <div className="min-w-0 bg-white px-4 py-3">
          <dt className="text-[11px] font-medium uppercase tracking-wide text-stone-500">
            Customer
          </dt>
          <dd className="mt-1 truncate text-sm font-semibold text-stone-900">
            {order.customer.name ?? "Guest"}
          </dd>
        </div>
      </dl>

      <div className="mt-6 grid grid-cols-1 gap-5 min-[1100px]:grid-cols-[minmax(0,2fr)_minmax(280px,1fr)] min-[1100px]:items-start min-[1100px]:gap-6">
        <div className="contents min-w-0 min-[1100px]:order-1 min-[1100px]:block min-[1100px]:space-y-5">
          <Section
            title="Items"
            className="order-2 min-[1100px]:order-none"
          >
            {order.items.length === 0 ? (
              <p className="mt-3 text-sm text-stone-500">
                No items on this order.
              </p>
            ) : (
              <div className="zf-admin-table-wrap mt-4 overflow-x-auto">
                <table className="zf-admin-table w-full table-fixed text-left text-sm">
                  <colgroup>
                    <col className="w-[65%]" />
                    <col className="w-[12%]" />
                    <col className="w-[23%]" />
                  </colgroup>
                  <thead className="bg-stone-50 text-xs uppercase tracking-wide text-stone-500">
                    <tr>
                      <th className="px-3 py-2 font-medium">Item</th>
                      <th className="px-3 py-2 font-medium">Qty</th>
                      <th className="px-3 py-2 text-right font-medium">
                        Line total
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {order.items.map((item, index) => (
                      <tr
                        key={`${item.sku ?? item.name}-${index}`}
                        className="border-t border-stone-100 align-top"
                      >
                        <td className="px-3 py-3" data-label="Item">
                          <div className="flex items-start gap-3">
                            {item.image_url ? (
                              <Image
                                src={resolveMediaImageSrc(item.image_url) ?? item.image_url}
                                alt={item.name}
                                width={56}
                                height={56}
                                className="h-14 w-14 shrink-0 rounded-lg border border-stone-200 bg-white object-contain"
                              />
                            ) : (
                              <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-lg border border-dashed border-stone-300 bg-stone-50 text-center text-[10px] leading-tight text-stone-400">
                                No photo
                              </div>
                            )}
                            <div className="min-w-0">
                              <p className="break-words font-medium text-stone-900">
                                {item.name}
                              </p>
                              <p className="mt-0.5 text-xs text-stone-500">
                                {item.sku ?? "No SKU"}
                              </p>
                              <p className="mt-0.5 text-xs text-stone-500">
                                {formatCents(item.unit_price_cents)} each
                              </p>
                            </div>
                          </div>
                        </td>
                        <td
                          className="px-3 py-3 text-stone-700"
                          data-label="Qty"
                        >
                          {item.quantity}
                        </td>
                        <td
                          className="px-3 py-3 text-right font-medium text-stone-900"
                          data-label="Line total"
                        >
                          {formatCents(item.line_total_cents)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="mt-5 border-t border-stone-200 pt-4">
              <dl className="ml-auto w-full max-w-sm space-y-2 text-sm">
                <div className="flex items-center justify-between gap-3">
                  <dt className="min-w-0 break-words text-stone-600">Subtotal</dt>
                  <dd className="font-medium text-stone-900">
                    {formatCents(order.subtotal_cents)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="min-w-0 break-words text-stone-600">
                    Discount
                    {order.discount_code
                      ? ` (${order.discount_code})`
                      : ""}
                  </dt>
                  <dd className="font-medium text-stone-900">
                    {order.discount_cents > 0
                      ? `-${formatCents(order.discount_cents)}`
                      : formatCents(0)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="min-w-0 break-words text-stone-600">Delivery</dt>
                  <dd className="font-medium text-stone-900">
                    {formatCents(order.delivery_fee_cents)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <dt className="min-w-0 break-words text-stone-600">Tax</dt>
                  <dd className="font-medium text-stone-900">
                    {formatCents(order.tax_cents)}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-3 border-t border-stone-200 pt-2">
                  <dt className="font-semibold text-stone-900">Total</dt>
                  <dd className="text-base font-semibold text-stone-900">
                    {formatCents(order.total_cents)}
                  </dd>
                </div>
              </dl>
            </div>
          </Section>

          <Section
            title="Delivery"
            className="order-3 min-[1100px]:order-none"
          >
            {!deliveryAvailable ? (
              <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm leading-6 text-amber-900">
                {deliveryBlocked
                  ? "Delivery can be managed after payment."
                  : "Delivery details are not available yet. Refresh the order and try again."}
              </p>
            ) : (
              <p className="mt-3 text-sm text-stone-500">
                Current delivery status:{" "}
                {deliveryStatusLabel(deliveryStatus)}
              </p>
            )}

            <fieldset
              disabled={!deliveryAvailable || savingDelivery}
              className="mt-4 min-w-0 space-y-4 disabled:opacity-60"
            >
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="delivery-method"
                    className="block text-sm font-medium text-stone-800"
                  >
                    Delivery method
                  </label>
                  <select
                    id="delivery-method"
                    value={deliveryForm.method}
                    onChange={(event) =>
                      setDeliveryForm((current) => ({
                        ...current,
                        method: event.target.value,
                      }))
                    }
                    className={`${inputClass} mt-1`}
                  >
                    <option value="">Choose a method</option>
                    {DELIVERY_METHOD_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="delivery-partner"
                    className="block text-sm font-medium text-stone-800"
                  >
                    Delivery company
                  </label>
                  <input
                    id="delivery-partner"
                    type="text"
                    maxLength={120}
                    value={deliveryForm.partnerName}
                    onChange={(event) =>
                      setDeliveryForm((current) => ({
                        ...current,
                        partnerName: event.target.value,
                      }))
                    }
                    placeholder="e.g. UPS, FedEx, or a local partner"
                    className={`${inputClass} mt-1`}
                  />
                </div>

                <div>
                  <label
                    htmlFor="delivery-tracking"
                    className="block text-sm font-medium text-stone-800"
                  >
                    Tracking number
                  </label>
                  <input
                    id="delivery-tracking"
                    type="text"
                    maxLength={120}
                    value={deliveryForm.tracking}
                    onChange={(event) =>
                      setDeliveryForm((current) => ({
                        ...current,
                        tracking: event.target.value,
                      }))
                    }
                    className={`${inputClass} mt-1`}
                  />
                </div>

                <div>
                  <label
                    htmlFor="delivery-date"
                    className="block text-sm font-medium text-stone-800"
                  >
                    Delivery date
                  </label>
                  <input
                    id="delivery-date"
                    type="date"
                    value={deliveryForm.scheduledDate}
                    onChange={(event) =>
                      setDeliveryForm((current) => ({
                        ...current,
                        scheduledDate: event.target.value,
                      }))
                    }
                    className={`${inputClass} mt-1`}
                  />
                </div>

                <div className="sm:col-span-2">
                  <label
                    htmlFor="delivery-time-window"
                    className="block text-sm font-medium text-stone-800"
                  >
                    Time window
                  </label>
                  <select
                    id="delivery-time-window"
                    value={deliveryForm.timeWindow}
                    onChange={(event) =>
                      setDeliveryForm((current) => ({
                        ...current,
                        timeWindow: event.target.value,
                      }))
                    }
                    className={`${inputClass} mt-1`}
                  >
                    <option value="">Not set</option>
                    {timeWindowOptions.map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label
                  htmlFor="delivery-driver-notes"
                  className="block text-sm font-medium text-stone-800"
                >
                  Driver notes
                </label>
                <p className="mt-0.5 text-xs leading-5 text-stone-500">
                  Private notes for the delivery team. Customers do not see
                  this.
                </p>
                <textarea
                  id="delivery-driver-notes"
                  rows={3}
                  maxLength={1000}
                  value={deliveryForm.driverNotes}
                  onChange={(event) =>
                    setDeliveryForm((current) => ({
                      ...current,
                      driverNotes: event.target.value,
                    }))
                  }
                  className={`${inputClass} mt-1`}
                />
              </div>

              {deliveryError ? (
                <p role="alert" className="text-sm text-red-700">
                  {deliveryError}
                </p>
              ) : null}

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void saveDelivery()}
                  disabled={savingDelivery || !deliveryForm.method}
                  className="rounded-lg bg-stone-900 px-3 py-2 text-sm font-medium text-white hover:bg-stone-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {savingDelivery ? "Saving..." : "Save delivery"}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setDeliveryConfirmStatus("out_for_delivery")
                  }
                  disabled={
                    savingDelivery ||
                    !deliveryForm.method ||
                    !canMarkOutForDelivery
                  }
                  className="rounded-lg border border-stone-300 px-3 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Mark out for delivery
                </button>
                <button
                  type="button"
                  onClick={() => setDeliveryConfirmStatus("delivered")}
                  disabled={
                    savingDelivery ||
                    !deliveryForm.method ||
                    !canMarkDelivered
                  }
                  className="rounded-lg border border-stone-300 px-3 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Mark delivered
                </button>
              </div>

              {deliveryAvailable && !deliveryForm.method ? (
                <p className="text-xs text-stone-500">
                  Choose a delivery method before saving or updating the
                  delivery.
                </p>
              ) : null}
            </fieldset>
          </Section>

          <Section
            title="Delivery texts"
            className="order-4 min-[1100px]:order-none"
          >
            <p className="mt-1 text-xs leading-5 text-stone-500">
              Transactional delivery texts. STOP, START and HELP replies are
              handled by Twilio.
            </p>

            {textBlocked ? (
              <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm leading-6 text-amber-900">
                {order.status === "pending"
                  ? "Delivery texts can be sent after payment."
                  : "Delivery texts cannot be sent for this order."}
              </p>
            ) : smsConsentMissingReason ? (
              <p className="mt-3 rounded-lg border border-stone-200 bg-stone-50 px-3 py-2 text-sm leading-6 text-stone-700">
                {smsConsentMissingReason}
              </p>
            ) : (
              <p className="mt-3 text-sm leading-6 text-stone-600">
                Customer ticked delivery-text consent. Texts go to{" "}
                {smsConsentPhone}.
              </p>
            )}

            {textFeedback ? (
              <p
                role="status"
                className={`mt-3 rounded-lg border px-3 py-2 text-sm leading-6 ${
                  textFeedback.tone === "success"
                    ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                    : textFeedback.tone === "error"
                      ? "border-red-200 bg-red-50 text-red-800"
                      : "border-amber-200 bg-amber-50 text-amber-900"
                }`}
              >
                {textFeedback.message}
              </p>
            ) : null}

            <ul className="mt-4 space-y-3">
              {DELIVERY_TEXT_EVENTS.map((event) => {
                const record = order.delivery_texts?.[event] ?? null;
                const label = orderTextLabel(event);
                const sent = record?.status === "sent";
                const busy = sendingTextEvent !== null;

                return (
                  <li
                    key={event}
                    className="rounded-lg border border-stone-200 px-3 py-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-stone-900">
                          {label}
                        </p>
                        <p
                          className={`mt-0.5 text-xs leading-5 ${
                            record?.status === "sent"
                              ? "text-emerald-700"
                              : record?.status === "failed"
                                ? "text-red-700"
                                : record?.status === "skipped"
                                  ? "text-amber-800"
                                  : "text-stone-500"
                          }`}
                        >
                          {deliveryTextRecordLabel(
                            record?.status,
                            record?.at,
                          )}
                        </p>
                        {record?.error ? (
                          <p className="mt-1 break-words text-xs leading-5 text-stone-600">
                            {record.error}
                          </p>
                        ) : null}
                      </div>
                      <button
                        type="button"
                        onClick={() => setTextConfirmEvent(event)}
                        disabled={textBlocked || sent || busy}
                        className="rounded-lg border border-stone-300 px-3 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {sendingTextEvent === event ? "Sending..." : label}
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </Section>

          <Section
            title="Delivery issues"
            className="order-4 min-[1100px]:order-none"
          >
            <p className="mt-1 text-xs leading-5 text-stone-500">
              Refunds are done in the Refunds section.
            </p>

            {issuesStatus === "loading" ? (
              <p className="mt-3 text-sm text-stone-500" role="status">
                Loading delivery issues...
              </p>
            ) : null}

            {issuesStatus === "error" ? (
              <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2">
                <p role="alert" className="text-sm text-red-700">
                  {issuesError}
                </p>
                <button
                  type="button"
                  onClick={() => void loadIssues()}
                  className="mt-2 rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100"
                >
                  Try again
                </button>
              </div>
            ) : null}

            {issuesStatus === "ready" && issues.length === 0 ? (
              <p className="mt-3 text-sm text-stone-500">
                No delivery issues reported.
              </p>
            ) : null}

            {issuesStatus === "ready" && issues.length > 0 ? (
              <ul className="mt-4 space-y-3">
                {issues.map((issue) => (
                  <li
                    key={issue.id}
                    className="rounded-lg border border-stone-200 px-3 py-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-stone-900">
                          {deliveryIssueTypeLabel(issue.type)}
                        </p>
                        <p className="mt-0.5 text-xs text-stone-500">
                          Added {formatAdminDate(issue.created_at)} by{" "}
                          {issue.created_by?.name ||
                            issue.created_by?.email ||
                            "Admin"}
                        </p>
                      </div>
                      <span
                        className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium ${
                          issue.status === "resolved"
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-amber-100 text-amber-800"
                        }`}
                      >
                        {deliveryIssueStatusLabel(issue.status)}
                      </span>
                    </div>

                    <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-6 text-stone-700">
                      {issue.description}
                    </p>
                    <p className="mt-2 text-xs text-stone-500">
                      Resolution:{" "}
                      {deliveryIssueResolutionLabel(issue.resolution)}
                      {issue.resolved_at
                        ? ` · Resolved ${formatAdminDate(issue.resolved_at)}`
                        : ""}
                    </p>

                    {issue.photos.length > 0 ? (
                      <ul className="mt-3 flex flex-wrap gap-2">
                        {issue.photos.map((photo) => (
                          <li key={photo.id} className="relative">
                            <Image
                              src={
                                resolveMediaImageSrc(photo.url) ?? photo.url
                              }
                              alt="Delivery issue photo"
                              width={96}
                              height={96}
                              className="h-24 w-24 rounded-lg border border-stone-200 object-cover"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                void deleteIssuePhoto(issue, photo)
                              }
                              className="mt-1 w-full rounded border border-stone-300 px-1 py-0.5 text-[11px] font-medium text-stone-600 hover:bg-stone-100"
                            >
                              Remove photo
                            </button>
                          </li>
                        ))}
                      </ul>
                    ) : null}

                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => startEditingIssue(issue)}
                        className="rounded-lg border border-stone-300 px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => void changeIssueStatus(issue)}
                        className="rounded-lg border border-stone-300 px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100"
                      >
                        {issue.status === "open" ? "Resolve" : "Reopen"}
                      </button>
                      <label className="cursor-pointer rounded-lg border border-stone-300 px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100">
                        {uploadingIssueId === issue.id
                          ? "Uploading..."
                          : "Add photos"}
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          multiple
                          className="sr-only"
                          disabled={uploadingIssueId !== null}
                          onChange={(event) => {
                            const input = event.currentTarget;

                            void uploadIssuePhotos(issue, input.files);
                            input.value = "";
                          }}
                        />
                      </label>
                      {role === "owner" ? (
                        <button
                          type="button"
                          onClick={() => setIssueDeleteTarget(issue)}
                          className="rounded-lg border border-red-300 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-100"
                        >
                          Delete
                        </button>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            ) : null}

            <form
              onSubmit={saveIssue}
              className="mt-5 border-t border-stone-200 pt-4"
            >
              <h3 className="text-sm font-medium text-stone-900">
                {editingIssueId ? "Edit delivery issue" : "Add a delivery issue"}
              </h3>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="issue-type"
                    className="block text-sm font-medium text-stone-800"
                  >
                    Type
                  </label>
                  <select
                    id="issue-type"
                    value={issueType}
                    onChange={(event) =>
                      setIssueType(
                        event.target.value as AdminDeliveryIssueType,
                      )
                    }
                    className={`${inputClass} mt-1`}
                  >
                    {DELIVERY_ISSUE_TYPE_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="issue-resolution"
                    className="block text-sm font-medium text-stone-800"
                  >
                    Resolution
                  </label>
                  <select
                    id="issue-resolution"
                    value={issueResolution}
                    onChange={(event) =>
                      setIssueResolution(
                        event.target.value as AdminDeliveryIssueResolution,
                      )
                    }
                    className={`${inputClass} mt-1`}
                  >
                    {DELIVERY_ISSUE_RESOLUTION_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="mt-3">
                <label
                  htmlFor="issue-description"
                  className="block text-sm font-medium text-stone-800"
                >
                  Description
                </label>
                <textarea
                  id="issue-description"
                  rows={3}
                  maxLength={2000}
                  value={issueDescription}
                  onChange={(event) =>
                    setIssueDescription(event.target.value)
                  }
                  className={`${inputClass} mt-1`}
                  placeholder="What happened, and what did the customer report?"
                />
                <p className="mt-1 text-xs text-stone-500">
                  {issueDescription.length} of 2,000 characters
                </p>
              </div>

              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="submit"
                  disabled={issueSaving || !issueDescription.trim()}
                  className="rounded-lg bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {issueSaving
                    ? "Saving..."
                    : editingIssueId
                      ? "Save changes"
                      : "Add issue"}
                </button>
                {editingIssueId ? (
                  <button
                    type="button"
                    onClick={resetIssueForm}
                    className="rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-100"
                  >
                    Cancel
                  </button>
                ) : null}
              </div>
            </form>
          </Section>

          <Section
            title="Messages sent"
            className="order-4 min-[1100px]:order-none"
          >
            {order.messages.length === 0 ? (
              <p className="mt-3 text-sm text-stone-500">
                No emails sent yet.
              </p>
            ) : (
              <ul className="mt-4 space-y-3">
                {order.messages.map((message) => {
                  const badge = messageStatusBadge(message.status);
                  const label = orderMessageTemplateLabel(message.template);
                  const canResend = canResendMessage(
                    order,
                    message.template,
                  );

                  return (
                    <li
                      key={message.id}
                      className="rounded-lg border border-stone-200 px-3 py-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-stone-900">
                            {label}
                          </p>
                          <p className="mt-0.5 break-all text-xs text-stone-500">
                            {message.to_masked}
                          </p>
                        </div>
                        <span
                          className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium ${badge.className}`}
                        >
                          {badge.label}
                        </span>
                      </div>

                      <p className="mt-2 text-xs text-stone-500">
                        {formatAdminDateTime(
                          message.sent_at ?? message.created_at,
                        )}
                      </p>

                      {message.error ? (
                        <p className="mt-1 break-words text-xs text-red-700">
                          {message.error}
                        </p>
                      ) : null}

                      {canResend ? (
                        <button
                          type="button"
                          onClick={() => setResendTarget(message)}
                          disabled={resendingId !== null}
                          className="mt-3 rounded-lg border border-stone-300 px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {resendingId === message.id
                            ? "Sending..."
                            : "Send again"}
                        </button>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </Section>

          <Section
            title="Internal notes"
            className="order-7 min-[1100px]:order-none"
          >
            {order.notes ? (
              <div className="mt-3 max-h-64 overflow-y-auto rounded-lg border border-stone-200 bg-stone-50 p-3">
                <p className="whitespace-pre-wrap break-words text-sm leading-6 text-stone-800">
                  {order.notes}
                </p>
              </div>
            ) : (
              <p className="mt-3 text-sm text-stone-500">
                No internal notes yet.
              </p>
            )}

            <form
              onSubmit={addNote}
              className="mt-5 border-t border-stone-200 pt-4"
            >
              <label
                htmlFor="order-note"
                className="block text-sm font-medium text-stone-800"
              >
                Add a note for the team
              </label>
              <textarea
                id="order-note"
                rows={4}
                maxLength={1000}
                value={noteText}
                onChange={(event) => setNoteText(event.target.value)}
                placeholder="Add an update, a customer call, or anything the team should know."
                className={`${inputClass} mt-1`}
                disabled={savingNote}
              />
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-stone-500">
                  {noteText.length} of 1,000 characters
                </p>
                <button
                  type="submit"
                  disabled={savingNote || !noteText.trim()}
                  className="rounded-lg bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {savingNote ? "Adding..." : "Add note"}
                </button>
              </div>
            </form>
          </Section>

          <Section
            title="Activity"
            className="order-8 min-[1100px]:order-none"
          >
            {order.activity.length === 0 ? (
              <p className="mt-3 text-sm text-stone-500">
                No activity yet.
              </p>
            ) : (
              <>
                <ol className="mt-4 space-y-4">
                  {visibleActivity.map((activity, index) => {
                  const summary = describeOrderActivity(activity);

                  return (
                    <li
                      key={`${activity.created_at}-${activity.action}-${index}`}
                      className="border-l-2 border-stone-200 pl-4"
                    >
                      <p className="text-sm font-medium text-stone-900">
                        {orderActivityLabel(activity.action)}
                      </p>
                      <p className="mt-0.5 text-xs text-stone-500">
                        {formatAdminDateTime(activity.created_at)}
                        {" · "}
                        {activity.admin_email ?? "System"}
                      </p>
                      {summary ? (
                        <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-6 text-stone-700">
                          {summary}
                        </p>
                      ) : null}
                    </li>
                  );
                })}
                </ol>

                {order.activity.length > 8 ? (
                  <button
                    type="button"
                    onClick={() =>
                      setShowAllActivity((current) => !current)
                    }
                    className="mt-4 rounded-lg border border-stone-300 px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100"
                  >
                    {showAllActivity
                      ? "Show latest 8"
                      : `Show all (${order.activity.length})`}
                  </button>
                ) : null}
              </>
            )}
          </Section>
        </div>

        <aside className="contents min-[1100px]:order-2 min-[1100px]:sticky min-[1100px]:top-6 min-[1100px]:block min-[1100px]:space-y-5">
          <Section
            title="Next step"
            className="order-1 min-[1100px]:order-none"
          >
            <div className="mt-3">
              <StatusBadge status={order.status} />
            </div>

            {role === null ? (
              <p className="mt-4 text-sm leading-6 text-stone-600">
                Your role could not be loaded, so status changes are
                unavailable. Refresh the page to try again.
              </p>
            ) : null}

            {role !== null &&
            allowedTargets.length === 0 &&
            !canCancel &&
            !showDeliveryHint ? (
              <p className="mt-4 text-sm leading-6 text-stone-600">
                No status changes are available for this order.
              </p>
            ) : null}

            {allowedTargets.length > 0 ? (
              <div className="mt-4 flex flex-wrap gap-2">
                {allowedTargets.map((target) => (
                  <button
                    key={target}
                    type="button"
                    onClick={() => setConfirmTarget(target)}
                    disabled={savingStatus}
                    className="rounded-lg bg-stone-900 px-3 py-2 text-sm font-medium text-white hover:bg-stone-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {statusActionLabel(target, order.status)}
                  </button>
                ))}
              </div>
            ) : null}

            {showDeliveryHint ? (
              <p className="mt-4 text-sm leading-6 text-stone-600">
                Delivery steps are in the Delivery section below
              </p>
            ) : null}

            {canCancel ? (
              <button
                type="button"
                onClick={() => setConfirmTarget("cancelled")}
                disabled={savingStatus}
                className="mt-4 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm font-medium text-red-700 hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Cancel this order
              </button>
            ) : null}

            {order.status === "paid" ? (
              <p className="mt-4 text-sm leading-6 text-stone-600">
                To cancel a paid order you will need to refund it (coming
                soon).
              </p>
            ) : null}
          </Section>

          <Section
            title="Customer"
            className="order-4 min-[1100px]:order-none"
          >
            <dl className="mt-4 space-y-3">
              <Field label="Name">
                {order.customer.name ?? "Guest"}
              </Field>
              <Field label="Phone">
                {order.customer.phone ? (
                  <a
                    href={telHref(order.customer.phone)}
                    className="font-medium text-stone-900 underline decoration-stone-300 underline-offset-4 hover:decoration-stone-900"
                  >
                    {order.customer.phone}
                  </a>
                ) : (
                  "No phone"
                )}
              </Field>
              <Field label="Email">
                <a
                  href={`mailto:${order.customer.receipt_email}`}
                  className="break-all font-medium text-stone-900 underline decoration-stone-300 underline-offset-4 hover:decoration-stone-900"
                >
                  {order.customer.receipt_email}
                </a>
              </Field>
              <Field label="SMS consent">
                {order.customer.sms_opt_in
                  ? `Yes${
                      order.customer.sms_phone
                        ? ` · ${order.customer.sms_phone}`
                        : ""
                    }${
                      order.customer.sms_opt_in_at
                        ? ` · ${formatAdminDateTime(
                            order.customer.sms_opt_in_at,
                          )}`
                        : ""
                    }`
                  : "No"}
              </Field>
            </dl>
          </Section>

          <Section
            title="Delivery address"
            className="order-5 min-[1100px]:order-none"
          >
            {order.shipping_address.line1 ? (
              <address className="mt-4 space-y-0.5 break-words text-sm not-italic leading-6 text-stone-800">
                <p className="font-medium">
                  {order.shipping_address.name ?? "No name"}
                </p>
                <p>{order.shipping_address.line1}</p>
                {order.shipping_address.line2 ? (
                  <p>{order.shipping_address.line2}</p>
                ) : null}
                {cityLine ? <p>{cityLine}</p> : null}
                {addressPhoneDiffers(
                  order.shipping_address.phone,
                  order.customer.phone,
                ) ? (
                  <p className="pt-1 text-stone-600">
                    {order.shipping_address.phone}
                  </p>
                ) : null}
              </address>
            ) : (
              <p className="mt-3 text-sm text-stone-500">
                No delivery address on file.
              </p>
            )}
          </Section>

          <Section
            title="Payment"
            className="order-6 min-[1100px]:order-none"
          >
            {order.payments.length === 0 ? (
              <p className="mt-3 text-sm text-stone-500">
                No payments recorded yet.
              </p>
            ) : (
              <ul className="mt-3 space-y-3">
                {order.payments.map((payment, index) => (
                  <li
                    key={`${payment.created_at}-${index}`}
                    className="rounded-lg border border-stone-200 px-3 py-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm font-medium text-stone-900">
                        {payment.provider === "stripe"
                          ? "Stripe"
                          : payment.provider}
                      </p>
                      <p className="text-sm font-medium text-stone-900">
                        {formatCents(payment.amount_cents)}
                      </p>
                    </div>
                    <p className="mt-0.5 text-xs text-stone-500">
                      {paymentStatusLabel(payment.status)}
                      {" · "}
                      {formatAdminDateTime(payment.created_at)}
                    </p>
                  </li>
                ))}
              </ul>
            )}

            {order.refunds.length > 0 ? (
              <ul className="mt-3 space-y-2 border-t border-stone-200 pt-3">
                {order.refunds.map((refund, index) => (
                  <li
                    key={`${refund.created_at}-${index}`}
                    className="text-sm text-stone-700"
                  >
                    <span className="font-medium text-stone-900">
                      Refunded {formatCents(refund.amount_cents)}
                    </span>{" "}
                    on {formatAdminDate(refund.created_at)}
                    <span className="block text-xs text-stone-500">
                      {refundReasonLabel(refund.reason)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}

            <dl className="mt-3 space-y-2 border-t border-stone-200 pt-3 text-sm">
              <div className="flex items-center justify-between gap-3">
                <dt className="text-stone-600">Refunded so far</dt>
                <dd className="font-medium text-stone-900">
                  {formatCents(order.total_refunded_cents)}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-stone-600">Still refundable</dt>
                <dd className="font-medium text-stone-900">
                  {formatCents(order.refundable_remaining_cents)}
                </dd>
              </div>
            </dl>

            {order.can_refund ? (
              <button
                type="button"
                onClick={() => setRefundOpen(true)}
                className="mt-4 w-full rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm font-medium text-red-700 hover:bg-red-100"
              >
                Refund this order
              </button>
            ) : null}

            {staffRefundHint ? (
              <p className="mt-3 text-xs leading-5 text-stone-500">
                Only the owner can issue refunds
              </p>
            ) : null}

            <div className="mt-4 border-t border-stone-200 pt-4">
              <p className="text-xs font-medium uppercase tracking-wide text-stone-500">
                Stripe payment ID
              </p>
              {order.stripe_payment_intent_id ? (
                <div className="mt-1 flex flex-wrap items-start gap-2">
                  <code className="min-w-0 break-all rounded bg-stone-100 px-2 py-1 font-mono text-xs text-stone-800">
                    {order.stripe_payment_intent_id}
                  </code>
                  <button
                    type="button"
                    onClick={() => void copyPaymentId()}
                    className="rounded-lg border border-stone-300 px-2.5 py-1 text-xs font-medium text-stone-700 hover:bg-stone-100"
                  >
                    Copy
                  </button>
                </div>
              ) : (
                <p className="mt-1 text-sm text-stone-500">
                  No payment has been started.
                </p>
              )}
            </div>
          </Section>

        </aside>
      </div>

      <ConfirmDialog
        open={confirmTarget !== null}
        title={
          confirmTarget === "cancelled"
            ? "Cancel this order?"
            : confirmTarget
              ? `${statusActionLabel(confirmTarget, order.status)}?`
              : "Confirm change"
        }
        description={
          confirmTarget
            ? confirmDescription(order, confirmTarget)
            : ""
        }
        confirmLabel={
          confirmTarget === "cancelled"
            ? "Cancel order"
            : confirmTarget
              ? statusActionLabel(confirmTarget, order.status)
              : "Confirm"
        }
        busy={savingStatus}
        onCancel={() => {
          if (!savingStatus) {
            setConfirmTarget(null);
          }
        }}
        onConfirm={() => {
          if (confirmTarget) {
            void changeStatus(confirmTarget);
          }
        }}
      />

      <ConfirmDialog
        open={deliveryConfirmStatus !== null}
        title={
          deliveryConfirmStatus === "delivered"
            ? "Mark delivered?"
            : "Mark out for delivery?"
        }
        description={
          deliveryConfirmStatus === "delivered"
            ? "This saves the delivery details and marks the delivery delivered. It also updates the order status when possible."
            : "This saves the delivery details and marks the delivery out for delivery. It also updates the order status when possible."
        }
        confirmLabel={
          deliveryConfirmStatus === "delivered"
            ? "Mark delivered"
            : "Mark out for delivery"
        }
        busy={savingDelivery}
        onCancel={() => {
          if (!savingDelivery) {
            setDeliveryConfirmStatus(null);
          }
        }}
        onConfirm={() => {
          if (deliveryConfirmStatus) {
            void saveDelivery(deliveryConfirmStatus);
          }
        }}
      />

      <ConfirmDialog
        open={textConfirmEvent !== null}
        title={
          textConfirmEvent
            ? `Send "${orderTextLabel(textConfirmEvent)}" text?`
            : "Send delivery text?"
        }
        description={
          textConfirmEvent ? (
            <div className="space-y-2">
              <p>
                {order.customer.sms_opt_in && smsConsentPhone
                  ? `This sends the ${orderTextLabel(
                      textConfirmEvent,
                    ).toLowerCase()} text to ${smsConsentPhone}.`
                  : "Nothing will be sent because the customer did not tick delivery-text consent or has no phone tied to it. The attempt will be recorded."}
              </p>
              <p className="text-stone-500">
                Message: {textConfirmMessage}
              </p>
            </div>
          ) : (
            ""
          )
        }
        confirmLabel={
          textConfirmEvent && !textBlocked && !smsConsentMissingReason
            ? "Send text"
            : "Confirm"
        }
        confirmTone="primary"
        busy={sendingTextEvent !== null}
        onCancel={() => {
          if (sendingTextEvent === null) {
            setTextConfirmEvent(null);
          }
        }}
        onConfirm={() => {
          if (textConfirmEvent) {
            void sendDeliveryText(textConfirmEvent);
          }
        }}
      />

      <ConfirmDialog
        open={resendTarget !== null}
        title="Send this email again?"
        description="This sends the email to the customer again."
        confirmLabel="Send again"
        busy={resendingId !== null}
        onCancel={() => {
          if (resendingId === null) {
            setResendTarget(null);
          }
        }}
        onConfirm={() => {
          if (resendTarget) {
            void resendMessage(resendTarget);
          }
        }}
      />

      <ConfirmDialog
        open={issueDeleteTarget !== null}
        title="Delete this delivery issue?"
        description="This removes the issue and its photos. This cannot be undone."
        confirmLabel="Delete issue"
        busy={deletingIssue}
        onCancel={() => {
          if (!deletingIssue) {
            setIssueDeleteTarget(null);
          }
        }}
        onConfirm={() => {
          void deleteIssue();
        }}
      />

      {refundOpen ? (
        <RefundDialog
          orderNumber={order.order_number}
          remainingCents={order.refundable_remaining_cents}
          onClose={() => setRefundOpen(false)}
          onRefunded={handleRefunded}
          onToast={showToast}
        />
      ) : null}
    </div>
  );
}
