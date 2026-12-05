import {
  ANNOUNCEMENT_LINK_LABEL_MAX,
  ANNOUNCEMENT_MESSAGE_MAX,
  ANNOUNCEMENT_STYLES,
  normalizeAnnouncementBar,
  validateAnnouncementLinkPath,
  validateContentDateRange,
} from "@zayn/shared";
import { sql } from "drizzle-orm";
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { db } from "../db/client";
import { storeSettings } from "../db/schema";
import {
  sendError,
  sendValidationError,
  writeAudit,
} from "../lib/adminCatalog";
import {
  ANNOUNCEMENT_BAR_KEY,
  readStoreSettings,
} from "../lib/storeSettings";
import { requireAdmin } from "../middleware/requireAdmin";

function jsonbValue(value: unknown) {
  return sql`${JSON.stringify(value)}::jsonb`;
}

const optionalDate = z.preprocess(
  (value) =>
    value === "" || value === undefined ? null : value,
  z
    .string()
    .trim()
    .nullable()
    .refine(
      (value) => value === null || !Number.isNaN(Date.parse(value)),
      "Enter a valid date.",
    ),
);

const announcementSchema = z
  .object({
    enabled: z.boolean(),
    message: z
      .string()
      .trim()
      .max(
        ANNOUNCEMENT_MESSAGE_MAX,
        `Message must be ${ANNOUNCEMENT_MESSAGE_MAX} characters or fewer.`,
      ),
    link_label: z
      .string()
      .trim()
      .max(
        ANNOUNCEMENT_LINK_LABEL_MAX,
        `Link label must be ${ANNOUNCEMENT_LINK_LABEL_MAX} characters or fewer.`,
      )
      .nullable(),
    link_path: z
      .string()
      .trim()
      .max(500, "Link must be 500 characters or fewer.")
      .nullable()
      .superRefine((value, context) => {
        const message = validateAnnouncementLinkPath(value);

        if (message) {
          context.addIssue({
            code: z.ZodIssueCode.custom,
            message,
          });
        }
      }),
    style: z.enum(ANNOUNCEMENT_STYLES),
    starts_at: optionalDate,
    ends_at: optionalDate,
  })
  .superRefine((value, context) => {
    if (!value.enabled || !value.message) {
      return;
    }

    const message = validateContentDateRange(
      value.starts_at,
      value.ends_at,
    );

    if (message) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["ends_at"],
        message,
      });
    }
  });

const announcementPatchSchema = z
  .object({
    enabled: z.boolean().optional(),
    message: z
      .string()
      .trim()
      .max(
        ANNOUNCEMENT_MESSAGE_MAX,
        `Message must be ${ANNOUNCEMENT_MESSAGE_MAX} characters or fewer.`,
      )
      .optional(),
    link_label: z
      .string()
      .trim()
      .max(
        ANNOUNCEMENT_LINK_LABEL_MAX,
        `Link label must be ${ANNOUNCEMENT_LINK_LABEL_MAX} characters or fewer.`,
      )
      .nullable()
      .optional(),
    link_path: z
      .string()
      .trim()
      .max(500, "Link must be 500 characters or fewer.")
      .nullable()
      .optional()
      .superRefine((value, context) => {
        const message = validateAnnouncementLinkPath(value);

        if (message) {
          context.addIssue({
            code: z.ZodIssueCode.custom,
            message,
          });
        }
      }),
    style: z.enum(ANNOUNCEMENT_STYLES).optional(),
    starts_at: optionalDate.optional(),
    ends_at: optionalDate.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "Choose at least one field to update.",
  });

export const adminAnnouncementRouter = Router();

adminAnnouncementRouter.use(requireAdmin);

adminAnnouncementRouter.get(
  "/announcement",
  async (_req: Request, res: Response) => {
    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    try {
      const settings = await readStoreSettings(db);
      res.json(settings.announcement);
    } catch (error) {
      sendError(res, error, "Failed to load the announcement bar");
    }
  },
);

adminAnnouncementRouter.patch(
  "/announcement",
  async (req: Request, res: Response) => {
    const parsed = announcementPatchSchema.safeParse(req.body);

    if (!parsed.success) {
      sendValidationError(res, parsed.error);
      return;
    }

    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    try {
      const current = await readStoreSettings(db);
      const merged = normalizeAnnouncementBar({
        ...current.announcement,
        ...parsed.data,
      });
      const full = announcementSchema.safeParse(merged);

      if (!full.success) {
        sendValidationError(res, full.error);
        return;
      }

      const config = normalizeAnnouncementBar(full.data);

      await db.transaction(async (tx) => {
        await tx
          .insert(storeSettings)
          .values({
            key: ANNOUNCEMENT_BAR_KEY,
            value: jsonbValue(config),
          })
          .onConflictDoUpdate({
            target: storeSettings.key,
            set: {
              value: jsonbValue(config),
              updatedAt: new Date(),
            },
          });

        await writeAudit(tx, {
          adminUserId: req.admin!.id,
          action: "announcement.update",
          entity: "store_settings",
          entityId: null,
          details: {
            fields: Object.keys(parsed.data),
            enabled: config.enabled,
            style: config.style,
            has_link: Boolean(config.link_path),
          },
        });
      });

      res.json(config);
    } catch (error) {
      sendError(res, error, "Failed to save the announcement bar");
    }
  },
);
