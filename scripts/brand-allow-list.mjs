/*
 * Internal "zayn" occurrence classes that are intentionally kept after the
 * public brand rename. These are not customer, search-engine or email-visible
 * names, so they must not be renamed.
 *
 * The served-output allow-list contains only the client-approved delivery
 * policy sentence; every other old-brand occurrence in public HTML, metadata,
 * JSON-LD, sitemap, robots, manifest text or response headers fails the launch
 * checks.
 */
export const SERVED_BRAND_ALLOW_LIST = [
  {
    pattern: "contact K&M Furniture for instructions\\.",
    flags: "i",
    reason: "Client-supplied delivery policy text published verbatim.",
  },
  {
    pattern: "Contact K&M Furniture for help submitting a claim",
    flags: "i",
    reason: "Client-supplied delivery policy text published verbatim.",
  },
];

/*
 * The public brand string is "K&M Furniture Gallery", defined once in the shared
 * package and re-exported by the web and API brand config files. These
 * allow-listed locations contain old or domain literals because they are test
 * expectations, icon artwork, environment examples, or documentation examples.
 *
 * The client's logo images may contain "K&M FURNITURE GALLERY" because that is
 * the client's own artwork. Logo files are binary assets and are not part of the
 * served-text brand scan.
 */
export const BRAND_LITERAL_ALLOW_LIST = [
  {
    path: "scripts/check-launch-basics.mjs",
    reason: "Launch test expectations for the brand name and wordmark.",
  },
  {
    path: "scripts/docker-smoke.mjs",
    reason: "Smoke test expectation for the escaped brand in HTML.",
  },
  {
    path: "scripts/docker-stack-smoke.mjs",
    reason: "Stack smoke test expectation for the escaped brand in HTML.",
  },
  {
    path: "scripts/generate-icons.mjs",
    reason: "Generates the app icons from the committed client mark asset.",
  },
  {
    path: ".env.compose.example",
    reason: "Commented EMAIL_FROM example.",
  },
  {
    path: "apps/api/.env.example",
    reason: "Commented EMAIL_FROM example.",
  },
  {
    path: "README.md",
    reason: "Documentation example.",
  },
  {
    path: "docs/",
    reason: "Documentation examples; no supplier or customer data.",
  },
];

export const INTERNAL_BRAND_ALLOW_LIST = [
  {
    className: "package-scope",
    pattern: "@zayn/",
    reason: "Internal workspace package scope and imports.",
  },
  {
    className: "repo-folders",
    pattern: "zayn-furnishings",
    reason: "Repository, folder, lockfile and local path names.",
  },
  {
    className: "docker-names",
    pattern: "\\bzayn\\b|zayn[-_]",
    reason: "Docker project, image, container, volume and network names.",
  },
  {
    className: "dev-database",
    pattern: "zayn_dev",
    reason: "Local development database name and credentials.",
  },
  {
    className: "css-cookies",
    pattern: "\\bzf-|zf_admin_session|zf-cart",
    reason: "Existing CSS class prefix and browser storage/cookie names.",
  },
  {
    className: "dev-secret",
    pattern: "zayn-development-only",
    reason: "Development-only fallback admin auth secret value.",
  },
  {
    className: "test-fixtures",
    pattern: "zayn-media|zayn-issue|zayn-media-test|zayn-media-route",
    reason: "Temporary directory prefixes used only by tests.",
  },
  {
    className: "historical-docs",
    pattern:
      "docs/(SUPABASE_REMOVAL_PLAN|DESIGN_REVIEW|LAUNCH_READINESS|Zayn-Furnishings-PRD)|reports/|_originals/",
    reason: "Historical records, generated reports and source input kept unchanged.",
  },
  {
    className: "deploy-internal",
    pattern: "zaynbackup|zayn-backup|zayn-stack|zayn-drill|zayn-smoke",
    reason: "Internal backup image, user, restic host and smoke project names.",
  },
  {
    className: "internal-admin-ui",
    pattern: "admin-shell|admin/layout|admin/login",
    reason: "Internal admin-only labels, kept out of the public brand surface.",
  },
  {
    className: "check-fixtures",
    pattern: "zayn-launch-audit",
    reason: "Existing audit user-agent literal; not served.",
  },
  {
    className: "brand-check-scanner",
    pattern: "check-launch-basics\\.mjs",
    reason: "The launch check contains the zayn scanner regex and failure message.",
  },
  {
    className: "brand-negative-assertion",
    pattern: "emailTemplates\\.test\\.ts",
    reason: "Test asserts the old brand is absent from rendered email HTML.",
  },
  {
    className: "allow-list-file",
    pattern: "brand-allow-list\\.mjs",
    reason: "This allow-list document itself names the internal occurrence classes.",
  },
];
