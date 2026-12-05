import { describe, expect, it } from "vitest";
import {
  announcementMessageHash,
  defaultAnnouncementBar,
  isAnnouncementBarActive,
  normalizeAnnouncementBar,
  validateAnnouncementLinkPath,
  type AnnouncementBarConfig,
} from "../src/announcement";

function config(
  overrides: Partial<AnnouncementBarConfig> = {},
): AnnouncementBarConfig {
  return {
    ...defaultAnnouncementBar(),
    enabled: true,
    message: "Hello",
    ...overrides,
  };
}

describe("validateAnnouncementLinkPath", () => {
  it("allows internal paths and empty links", () => {
    expect(validateAnnouncementLinkPath("/sale")).toBeNull();
    expect(validateAnnouncementLinkPath("/c/sofas?x=1")).toBeNull();
    expect(validateAnnouncementLinkPath("")).toBeNull();
    expect(validateAnnouncementLinkPath(null)).toBeNull();
  });

  it("rejects external URLs and protocol tricks", () => {
    expect(validateAnnouncementLinkPath("https://example.com")).not.toBeNull();
    expect(validateAnnouncementLinkPath("http://example.com")).not.toBeNull();
    expect(validateAnnouncementLinkPath("//evil.example.com")).not.toBeNull();
    expect(validateAnnouncementLinkPath("javascript:alert(1)")).not.toBeNull();
    expect(validateAnnouncementLinkPath("mailto:a@b.com")).not.toBeNull();
    expect(validateAnnouncementLinkPath("sale")).not.toBeNull();
  });
});

describe("isAnnouncementBarActive", () => {
  const now = new Date("2026-03-10T12:00:00.000Z");

  it("requires enabled and a non-empty message", () => {
    expect(isAnnouncementBarActive(config({ enabled: false }), now)).toBe(
      false,
    );
    expect(isAnnouncementBarActive(config({ message: "   " }), now)).toBe(
      false,
    );
    expect(isAnnouncementBarActive(config(), now)).toBe(true);
  });

  it("respects the start and end window in UTC", () => {
    expect(
      isAnnouncementBarActive(
        config({ starts_at: "2026-03-10T13:00:00.000Z" }),
        now,
      ),
    ).toBe(false);
    expect(
      isAnnouncementBarActive(
        config({ ends_at: "2026-03-10T11:00:00.000Z" }),
        now,
      ),
    ).toBe(false);
    expect(
      isAnnouncementBarActive(
        config({
          starts_at: "2026-03-10T11:00:00.000Z",
          ends_at: "2026-03-10T13:00:00.000Z",
        }),
        now,
      ),
    ).toBe(true);
  });
});

describe("normalizeAnnouncementBar", () => {
  it("returns safe defaults for unknown values", () => {
    expect(normalizeAnnouncementBar(null)).toEqual(defaultAnnouncementBar());
    expect(normalizeAnnouncementBar("nope")).toEqual(
      defaultAnnouncementBar(),
    );
  });

  it("drops invalid styles and unsafe links", () => {
    const result = normalizeAnnouncementBar({
      enabled: true,
      message: "  Save 10%  ",
      style: "neon",
      link_path: "javascript:alert(1)",
      link_label: "Shop",
    });

    expect(result.enabled).toBe(true);
    expect(result.message).toBe("Save 10%");
    expect(result.style).toBe("gold");
    expect(result.link_path).toBeNull();
    expect(result.link_label).toBe("Shop");
  });

  it("keeps a valid internal link", () => {
    const result = normalizeAnnouncementBar({
      enabled: true,
      message: "Sale",
      link_path: "/sale",
      link_label: "Shop the sale",
    });

    expect(result.link_path).toBe("/sale");
    expect(result.link_label).toBe("Shop the sale");
  });
});

describe("announcementMessageHash", () => {
  it("is stable and differs for a different message", () => {
    expect(announcementMessageHash("Hello")).toBe(
      announcementMessageHash("Hello"),
    );
    expect(announcementMessageHash("Hello")).not.toBe(
      announcementMessageHash("Hello!"),
    );
  });
});
