import cors from "cors";
import express from "express";
import helmet from "helmet";
import { API_NAME } from "@zayn/shared";
import {
  adminAuthSecretIsDevFallback,
  env,
} from "./config/env";
import { initializeEmailSender } from "./emails/sender";
import { adminAuthRouter } from "./routes/adminAuth";
import { adminAnnouncementRouter } from "./routes/adminAnnouncement";
import { adminCategoriesRouter } from "./routes/adminCategories";
import { adminContentRouter } from "./routes/adminContent";
import { adminDashboardRouter } from "./routes/adminDashboard";
import { adminDeliveryZonesRouter } from "./routes/adminDeliveryZones";
import { adminFlexibleImportRouter } from "./routes/adminFlexibleImport";
import { adminBulkPublishRouter } from "./routes/adminBulkPublish";
import { adminMissingPhotosRouter } from "./routes/adminMissingPhotos";
import { adminOrdersRouter } from "./routes/adminOrders";
import { adminPhotosRouter } from "./routes/adminPhotos";
import { adminPriceChangesRouter } from "./routes/adminPriceChanges";
import { adminProductBulkCategoryRouter } from "./routes/adminProductBulkCategory";
import { adminProductBulkPhotosRouter } from "./routes/adminProductBulkPhotos";
import { adminProductFilterActionsRouter } from "./routes/adminProductFilterActions";
import { adminProductImportRouter } from "./routes/adminProductImport";
import { adminProductNameCleanupRouter } from "./routes/adminProductNameCleanup";
import { adminProductsRouter } from "./routes/adminProducts";
import { adminSettingsRouter } from "./routes/adminSettings";
import { adminSupplierCategoryFetchRouter } from "./routes/adminSupplierCategoryFetch";
import { adminSupplierDeleteRouter } from "./routes/adminSupplierDelete";
import { adminSupplierPhotoFetchRouter } from "./routes/adminSupplierPhotoFetch";
import { adminSuppliersRouter } from "./routes/adminSuppliers";
import { supplierCategoryFetchJob } from "./lib/supplierCategoryJob";
import { supplierPhotoFetchJob } from "./lib/supplierPhotoJob";
import { activePhoneVerifierName } from "./lib/phoneVerifier";
import { testStripeKeyInProductionWarning } from "./lib/stripeKeyGuard";
import { authRouter } from "./routes/auth";
import { healthRouter } from "./routes/health";
import { registerMediaRoute } from "./routes/media";
import { ordersRouter } from "./routes/orders";
import { publicRouter } from "./routes/public";
import { stripeWebhookRouter } from "./routes/webhooks";

initializeEmailSender();

const app = express();

// Required behind the edge/reverse proxy so rate limiting sees the real client IP.
app.set("trust proxy", 1);

app.use(helmet());
app.use(
  cors({
    origin: env.WEB_ORIGIN,
    credentials: true,
    methods: ["GET", "HEAD", "POST", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: [
      "Content-Type",
      "Authorization",
      "x-admin-session",
    ],
  }),
);
registerMediaRoute(app, {
  mediaDir: env.MEDIA_DIR,
});

// Stripe signs the exact request bytes, so this must stay ahead of
// express.json() or the signature check will always fail.
app.use("/webhooks", stripeWebhookRouter);
app.use(express.json({ limit: "1mb" }));

app.get("/", (_req, res) => {
  res.json({ name: API_NAME, status: "ok" });
});

app.use(healthRouter);
app.use("/api/auth", authRouter);
app.use("/api", ordersRouter);
app.use("/api/public", publicRouter);
app.use("/admin", adminAuthRouter);
app.use("/admin", adminCategoriesRouter);
app.use("/admin", adminContentRouter);
app.use("/admin", adminAnnouncementRouter);
app.use("/admin", adminSettingsRouter);
app.use("/admin", adminDeliveryZonesRouter);
app.use("/admin", adminOrdersRouter);
app.use("/admin", adminDashboardRouter);
app.use("/admin", adminSuppliersRouter);
app.use("/admin", adminProductImportRouter);
app.use("/admin", adminFlexibleImportRouter);
app.use("/admin", adminProductNameCleanupRouter);
app.use("/admin", adminSupplierPhotoFetchRouter);
app.use("/admin", adminSupplierCategoryFetchRouter);
app.use("/admin", adminPhotosRouter);
app.use("/admin", adminMissingPhotosRouter);
app.use("/admin", adminSupplierDeleteRouter);
app.use("/admin", adminProductFilterActionsRouter);
app.use("/admin/products/bulk-publish", adminBulkPublishRouter);
app.use("/admin", adminProductBulkCategoryRouter);
app.use("/admin", adminProductBulkPhotosRouter);
app.use("/admin", adminProductsRouter);
app.use("/admin", adminPriceChangesRouter);

if (adminAuthSecretIsDevFallback) {
  console.warn(
    "WARNING: ADMIN_AUTH_SECRET is not set. Using the built-in development-only fallback. Set ADMIN_AUTH_SECRET before staging or production.",
  );
}

console.log(`App environment: ${env.APP_ENV}`);
console.log(`Media directory: ${env.MEDIA_DIR}`);
console.log(`Phone verifier: ${activePhoneVerifierName}`);

const stripeKeyWarning = testStripeKeyInProductionWarning(
  env.APP_ENV,
  env.STRIPE_SECRET_KEY,
);

if (stripeKeyWarning) {
  console.warn(stripeKeyWarning);
}

console.log(
  env.STRIPE_WEBHOOK_SECRET
    ? "Stripe webhook secret configured"
    : "Stripe webhook secret not configured",
);

app.listen(env.PORT, () => {
  console.log(`API listening on http://localhost:${env.PORT}`);
  void supplierPhotoFetchJob.resumeOnStartup();
  void supplierCategoryFetchJob.resumeOnStartup();
});
