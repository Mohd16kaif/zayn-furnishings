import {
  DEFAULT_DELIVERY_FEE_CENTS,
  defaultAnnouncementBar,
  defaultStoreOpen,
  normalizeAnnouncementBar,
  type AnnouncementBarConfig,
  type AppEnv,
} from "@zayn/shared";
import { API_BRAND } from "../config/brand";
import { env } from "../config/env";
import { storeSettings } from "../db/schema";
import type { Executor } from "./adminCatalog";

export const ANNOUNCEMENT_BAR_KEY = "announcement_bar";

export type StoreSettingsValues = {
  store_name: string;
  phone: string;
  email: string;
  lead_time_text: string;
  delivery_fee_cents: number;
  free_delivery_threshold_cents: number | null;
  show_financing: boolean;
  store_open: boolean;
  tax_enabled: boolean;
  announcement: AnnouncementBarConfig;
};

export function defaultStoreSettings(
  appEnv: AppEnv,
): StoreSettingsValues {
  return {
    store_name: API_BRAND.name,
    phone: "",
    email: "",
    lead_time_text: "",
    delivery_fee_cents: DEFAULT_DELIVERY_FEE_CENTS,
    free_delivery_threshold_cents: null,
    show_financing: false,
    store_open: defaultStoreOpen(appEnv),
    tax_enabled: false,
    announcement: defaultAnnouncementBar(),
  };
}

export function coerceSettingValue(
  key: string,
  value: unknown,
): string | number | boolean | null | undefined {
  switch (key) {
    case "store_name":
    case "phone":
    case "email":
    case "lead_time_text":
      return typeof value === "string" ? value : undefined;
    case "delivery_fee_cents":
      return typeof value === "number" &&
        Number.isInteger(value) &&
        value > 0 &&
        value <= 100000000
        ? value
        : undefined;
    case "free_delivery_threshold_cents":
      if (value === null) {
        return null;
      }

      return typeof value === "number" &&
        Number.isInteger(value) &&
        value >= 0
        ? value
        : undefined;
    case "show_financing":
    case "store_open":
    case "tax_enabled":
      return typeof value === "boolean" ? value : undefined;
    default:
      return undefined;
  }
}

export function storeDisplayName(settings: StoreSettingsValues): string {
  return settings.store_name.trim() || API_BRAND.name;
}

export async function readStoreSettings(
  executor: Executor,
  appEnv: AppEnv = env.APP_ENV,
): Promise<StoreSettingsValues> {
  const rows = await executor.select().from(storeSettings);
  const result: StoreSettingsValues = defaultStoreSettings(appEnv);

  for (const row of rows) {
    if (row.key === ANNOUNCEMENT_BAR_KEY) {
      result.announcement = normalizeAnnouncementBar(row.value);
      continue;
    }

    const value = coerceSettingValue(row.key, row.value);

    if (value === undefined) {
      continue;
    }

    switch (row.key) {
      case "store_name":
        result.store_name = value as string;
        break;
      case "phone":
        result.phone = value as string;
        break;
      case "email":
        result.email = value as string;
        break;
      case "lead_time_text":
        result.lead_time_text = value as string;
        break;
      case "delivery_fee_cents":
        result.delivery_fee_cents = value as number;
        break;
      case "free_delivery_threshold_cents":
        result.free_delivery_threshold_cents = value as
          | number
          | null;
        break;
      case "show_financing":
        result.show_financing = value as boolean;
        break;
      case "store_open":
        result.store_open = value as boolean;
        break;
      case "tax_enabled":
        result.tax_enabled = value as boolean;
        break;
      default:
        break;
    }
  }

  return result;
}
