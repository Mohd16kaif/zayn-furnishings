"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type {
  PublicCategoryNode,
  PublicStoreSettings,
} from "@zayn/shared";
import { BRAND } from "@/config/brand";
import { BrandMark } from "./brand-logo";
import { formatCents } from "@/lib/money";
import { useCartCount } from "./cart-provider";
import { useCustomer } from "./customer-provider";
import { useWishlistIds } from "./wishlist-store";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  BagIcon,
  ChevronDownIcon,
  CloseIcon,
  HeartIcon,
  MenuIcon,
  SearchIcon,
  UserIcon,
} from "./icons";
import {
  pauseSmoothScroll,
  resumeSmoothScroll,
} from "@/components/motion/smooth-scroll";
import { SearchCombobox } from "./search-combobox";
import { SmartImage } from "./smart-image";
import { ThemeToggle } from "./theme-toggle";
import { ZipControl } from "./zip-control";

type NavbarProps = {
  categories: PublicCategoryNode[];
  live: boolean;
  settings: PublicStoreSettings;
  showNewArrivals: boolean;
  showSale: boolean;
};

function megaId(category: PublicCategoryNode): string {
  return `zf-mega-${category.slug}`;
}

type NavEntry =
  | { kind: "category"; category: PublicCategoryNode }
  | {
      kind: "link";
      href: string;
      label: string;
      sale?: boolean;
    };

function navEntryKey(entry: NavEntry): string {
  return entry.kind === "category"
    ? `category:${entry.category.slug}`
    : `link:${entry.href}`;
}

function navEntryLabel(entry: NavEntry): string {
  return entry.kind === "category"
    ? entry.category.name
    : entry.label;
}

function CartIconLink({ count }: { count: number }) {
  return (
    <Link
      className="zf-icon-btn"
      href="/cart"
      prefetch={false}
      aria-label={`Cart${
        count > 0
          ? `, ${count} item${count === 1 ? "" : "s"}`
          : " is empty"
      }`}
    >
      <BagIcon />
      {count > 0 ? (
        <span className="zf-icon-btn__badge" aria-hidden="true">
          {count > 99 ? "99+" : count}
        </span>
      ) : null}
    </Link>
  );
}

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function Navbar({
  categories,
  live,
  settings,
  showNewArrivals,
  showSale,
}: NavbarProps) {
  const router = useRouter();
  const pathname = usePathname();
  const isHome = pathname === "/";
  const [scrolled, setScrolled] = useState(false);
  const [homeElevated, setHomeElevated] = useState(false);
  const [zipOpen, setZipOpen] = useState(false);
  const [openMega, setOpenMega] = useState<string | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerCategory, setDrawerCategory] =
    useState<PublicCategoryNode | null>(null);

  const triggerRefs = useRef(new Map<string, HTMLButtonElement | null>());
  const hoverTimerRef = useRef<number | null>(null);
  const headerRef = useRef<HTMLElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const categoriesRowRef = useRef<HTMLDivElement>(null);
  const navBarRef = useRef<HTMLDivElement>(null);
  const navRowRef = useRef<HTMLUListElement>(null);
  const measureRowRef = useRef<HTMLUListElement>(null);
  const measureItemRefs = useRef(
    new Map<string, HTMLLIElement | null>(),
  );
  const moreMeasureRef = useRef<HTMLLIElement | null>(null);
  const moreWrapRef = useRef<HTMLLIElement>(null);
  const moreButtonRef = useRef<HTMLButtonElement>(null);
  const searchTriggerRef = useRef<HTMLButtonElement>(null);
  const searchPanelRef = useRef<HTMLDivElement>(null);
  const hamburgerRef = useRef<HTMLButtonElement>(null);
  const drawerPanelRef = useRef<HTMLDivElement>(null);
  const drawerCloseRef = useRef<HTMLButtonElement>(null);
  const drawerBackRef = useRef<HTMLButtonElement>(null);
  const drawerItemRefs = useRef(
    new Map<string, HTMLButtonElement | null>(),
  );
  const backFocusRef = useRef<string | null>(null);
  const cartCount = useCartCount();
  const { customer } = useCustomer();
  const wishlistCount = useWishlistIds().length;
  const wishlistLabel =
    wishlistCount > 0
      ? `Wishlist, ${wishlistCount} item${
          wishlistCount === 1 ? "" : "s"
        }`
      : "Wishlist";

  const navEntries = useMemo<NavEntry[]>(() => {
    const next: NavEntry[] = categories.map((category) => ({
      kind: "category",
      category,
    }));

    if (showNewArrivals) {
      next.push({ kind: "link", href: "/new", label: "New Arrivals" });
    }

    if (showSale) {
      next.push({
        kind: "link",
        href: "/sale",
        label: "Sale",
        sale: true,
      });
    }

    return next;
  }, [categories, showNewArrivals, showSale]);

  const [visibleCount, setVisibleCount] = useState(navEntries.length);

  const registerTrigger = useCallback(
    (slug: string, element: HTMLButtonElement | null) => {
      triggerRefs.current.set(slug, element);
    },
    [],
  );

  const cancelHoverIntent = useCallback(() => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  }, []);

  const closeMega = useCallback(() => {
    cancelHoverIntent();
    setOpenMega(null);
  }, [cancelHoverIntent]);

  const scheduleMega = useCallback(
    (slug: string) => {
      cancelHoverIntent();
      hoverTimerRef.current = window.setTimeout(() => {
        hoverTimerRef.current = null;
        setOpenMega(slug);
      }, 120);
    },
    [cancelHoverIntent],
  );

  const closeDrawer = useCallback((returnFocus = true) => {
    setDrawerOpen(false);
    setDrawerCategory(null);
    backFocusRef.current = null;

    if (returnFocus) {
      hamburgerRef.current?.focus();
    }
  }, []);

  const closeSearch = useCallback((returnFocus = true) => {
    setSearchOpen(false);

    if (returnFocus) {
      searchTriggerRef.current?.focus();
    }
  }, []);

  const modalOpen = searchOpen || drawerOpen;

  useEffect(() => {
    if (!modalOpen) {
      return;
    }

    const body = document.body;
    const root = document.documentElement;
    const scrollbarWidth = window.innerWidth - root.clientWidth;
    const previousRootOverflow = root.style.overflow;
    const previousBodyOverflow = body.style.overflow;
    const previousPaddingRight = body.style.paddingRight;
    const currentPaddingRight =
      Number.parseFloat(window.getComputedStyle(body).paddingRight) || 0;

    pauseSmoothScroll();
    root.style.overflow = "hidden";
    body.style.overflow = "hidden";

    if (scrollbarWidth > 0) {
      body.style.paddingRight = `${currentPaddingRight + scrollbarWidth}px`;
    }

    return () => {
      root.style.overflow = previousRootOverflow;
      body.style.overflow = previousBodyOverflow;
      body.style.paddingRight = previousPaddingRight;
      resumeSmoothScroll();
    };
  }, [modalOpen]);

  const measureNav = useCallback(() => {
    const row = navRowRef.current;
    const measureRow = measureRowRef.current;

    if (!row || !measureRow) {
      return;
    }

    const rowWidth = row.clientWidth;

    if (rowWidth <= 0) {
      setMoreOpen(false);
      return;
    }

    const styles = window.getComputedStyle(measureRow);
    const gap = Number.parseFloat(styles.columnGap) || 0;
    const widths = navEntries.map(
      (entry) =>
        measureItemRefs.current.get(navEntryKey(entry))?.offsetWidth ??
        0,
    );
    const moreWidth = moreMeasureRef.current?.offsetWidth ?? 0;
    let count = 0;

    for (let k = navEntries.length; k >= 0; k -= 1) {
      const used = widths
        .slice(0, k)
        .reduce((total, width) => total + width, 0);
      const gaps = k > 1 ? gap * (k - 1) : 0;
      const more =
        k < navEntries.length
          ? (k > 0 ? gap : 0) + moreWidth
          : 0;

      if (used + gaps + more <= rowWidth + 0.5) {
        count = k;
        break;
      }
    }

    setVisibleCount((current) => (current === count ? current : count));
  }, [navEntries]);

  useEffect(() => {
    function onScroll() {
      const scrollY = window.scrollY;

      setScrolled(scrollY > 40);
      setHomeElevated(isHome && scrollY >= 8);
    }

    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [isHome]);

  useEffect(() => {
    function onZipPopover(event: Event) {
      const detail = (event as CustomEvent<{ open?: boolean }>).detail;
      setZipOpen(Boolean(detail?.open));
    }

    window.addEventListener("zf-zip-popover", onZipPopover);
    return () => window.removeEventListener("zf-zip-popover", onZipPopover);
  }, []);

  useEffect(() => {
    const header = headerRef.current;
    const surface = surfaceRef.current;

    if (!header || !surface) {
      return;
    }

    const announcement =
      document.querySelector<HTMLElement>(".zf-announce");

    const updateHeaderHeight = () => {
      let extra = 0;

      if (announcement) {
        const position = window.getComputedStyle(announcement).position;

        if (position === "fixed" || position === "sticky") {
          extra = announcement.getBoundingClientRect().height;
        }
      }

      const height = Math.round(surface.getBoundingClientRect().height + extra);

      document.documentElement.style.setProperty(
        "--zf-header-height",
        `${height}px`,
      );
    };

    const observer = new ResizeObserver(updateHeaderHeight);
    observer.observe(surface);

    if (announcement) {
      observer.observe(announcement);
    }

    updateHeaderHeight();
    window.addEventListener("resize", updateHeaderHeight);

    return () => {
      observer.disconnect();
      window.removeEventListener("resize", updateHeaderHeight);
    };
  }, []);

  useEffect(
    () => () => {
      cancelHoverIntent();
    },
    [cancelHoverIntent],
  );

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") {
        return;
      }

      if (searchOpen) {
        closeSearch(true);
      }

      if (moreOpen) {
        setMoreOpen(false);
        moreButtonRef.current?.focus();
      }

      if (openMega) {
        closeMega();
        triggerRefs.current.get(openMega)?.focus();
      }

      if (drawerOpen) {
        closeDrawer(true);
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    openMega,
    moreOpen,
    searchOpen,
    drawerOpen,
    closeMega,
    closeDrawer,
    closeSearch,
  ]);

  useEffect(() => {
    if (!searchOpen) {
      return;
    }

    function onPointerDown(event: PointerEvent) {
      const target = event.target;

      if (!(target instanceof Node)) {
        return;
      }

      if (searchPanelRef.current?.contains(target)) {
        return;
      }

      if (searchTriggerRef.current?.contains(target)) {
        return;
      }

      closeSearch(false);
    }

    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [searchOpen, closeSearch]);

  useEffect(() => {
    if (!moreOpen) {
      return;
    }

    function onPointerDown(event: PointerEvent) {
      const target = event.target;

      if (
        target instanceof Node &&
        moreWrapRef.current?.contains(target)
      ) {
        return;
      }

      setMoreOpen(false);
    }

    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [moreOpen]);

  useEffect(() => {
    const row = navRowRef.current;

    if (!row) {
      return;
    }

    let frame = 0;

    const schedule = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(measureNav);
    };

    const observer = new ResizeObserver(schedule);
    observer.observe(row);
    window.addEventListener("resize", schedule);

    if (typeof document.fonts !== "undefined") {
      document.fonts.ready.then(schedule).catch(() => undefined);
    }

    schedule();

    return () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", schedule);
    };
  }, [measureNav]);

  useEffect(() => {
    if (!openMega) {
      return;
    }

    function onPointerDown(event: PointerEvent) {
      const target = event.target;

      if (
        target instanceof Node &&
        categoriesRowRef.current?.contains(target)
      ) {
        return;
      }

      closeMega();
    }

    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [openMega, closeMega]);

  useEffect(() => {
    if (!drawerOpen) {
      return;
    }

    const panel = drawerPanelRef.current;

    if (!panel) {
      return;
    }

    function focusable(): HTMLElement[] {
      return Array.from(
        panel!.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
      ).filter(
        (element) =>
          element.offsetParent !== null &&
          !element.closest("[inert]") &&
          !element.closest('[aria-hidden="true"]') &&
          element.getAttribute("aria-hidden") !== "true",
      );
    }

    const frame = requestAnimationFrame(() => {
      const target = drawerCloseRef.current ?? focusable()[0];

      target?.focus();
    });

    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Tab") {
        return;
      }

      const items = focusable();

      if (items.length === 0) {
        return;
      }

      const first = items[0];
      const last = items[items.length - 1];

      if (!items.includes(document.activeElement as HTMLElement)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
        return;
      }

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", onKeyDown);

    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [drawerOpen]);

  useEffect(() => {
    if (!drawerOpen) {
      return;
    }

    if (drawerCategory) {
      const frame = requestAnimationFrame(() => {
        drawerBackRef.current?.focus();
      });

      return () => cancelAnimationFrame(frame);
    }

    const slug = backFocusRef.current;

    if (!slug) {
      return;
    }

    backFocusRef.current = null;

    const frame = requestAnimationFrame(() => {
      drawerItemRefs.current.get(slug)?.focus();
    });

    return () => cancelAnimationFrame(frame);
  }, [drawerOpen, drawerCategory]);

  function openDrawer() {
    setSearchOpen(false);
    backFocusRef.current = null;
    setDrawerCategory(null);
    setDrawerOpen(true);
  }

  function openSearchFromDrawer() {
    closeDrawer(false);
    setSearchOpen(true);
    requestAnimationFrame(() => {
      searchPanelRef.current
        ?.querySelector<HTMLInputElement>("input")
        ?.focus();
    });
  }

  function openDrawerCategory(category: PublicCategoryNode) {
    backFocusRef.current = category.slug;
    setDrawerCategory(category);
  }

  function goBack() {
    setDrawerCategory(null);
  }

  function toggleSearch() {
    if (searchOpen) {
      setSearchOpen(false);
      return;
    }

    closeMega();
    setMoreOpen(false);
    setSearchOpen(true);
  }

  function handleMegaClick(category: PublicCategoryNode) {
    if (openMega === category.slug) {
      closeMega();
      router.push(`/c/${category.slug}`);
      return;
    }

    cancelHoverIntent();
    setOpenMega(category.slug);
  }

  const shownCount = Math.min(visibleCount, navEntries.length);
  const visibleEntries = navEntries.slice(0, shownCount);
  const overflowEntries = navEntries.slice(shownCount);
  const overlayOpen =
    openMega !== null ||
    moreOpen ||
    searchOpen ||
    drawerOpen ||
    zipOpen;
  const homeOpaque = isHome && (homeElevated || overlayOpen);
  const navClassName = `zf-nav${scrolled ? " zf-nav--scrolled" : ""}${
    isHome ? " zf-nav--home" : ""
  }${homeOpaque ? " zf-nav--elevated" : ""}`;

  const thresholdCents = settings.free_delivery_threshold_cents;
  const thresholdText =
    thresholdCents !== null ? formatCents(thresholdCents) : null;
  const phoneHref = settings.phone
    ? `tel:${settings.phone.replace(/[^\d+]/g, "")}`
    : null;

  return (
    <>
      <header ref={headerRef} className={navClassName}>
        <div ref={surfaceRef} className="zf-nav__surface">
        <div className="zf-nav__utility">
          <div className="zf-container zf-nav__utility-inner">
            <div className="zf-nav__contact">
              {phoneHref ? (
                <a href={phoneHref}>{settings.phone}</a>
              ) : null}
              {settings.email ? (
                <a href={`mailto:${settings.email}`}>{settings.email}</a>
              ) : null}
            </div>
            <ZipControl />
          </div>
        </div>

        <div className="zf-container">
          <div className="zf-nav__inner">
            <div className="zf-nav__left">
              <button
                ref={hamburgerRef}
                type="button"
                className="zf-icon-btn zf-nav__hamburger"
                aria-label="Open menu"
                aria-expanded={drawerOpen}
                onClick={openDrawer}
              >
                <MenuIcon />
              </button>
            </div>

            <Link
              className="zf-wordmark"
              href="/"
              prefetch={false}
              aria-label={`${BRAND.name} home`}
            >
              <BrandMark priority />
              <span className="zf-brand__text">{BRAND.name}</span>
            </Link>

            <div className="zf-nav__right">
              <div className="zf-nav__actions">
                <button
                  ref={searchTriggerRef}
                  type="button"
                  className="zf-icon-btn"
                  aria-label="Search"
                  aria-expanded={searchOpen}
                  aria-controls={
                    searchOpen ? "zf-search-panel" : undefined
                  }
                  onClick={toggleSearch}
                >
                  <SearchIcon />
                </button>
                <Link
                  className="zf-icon-btn zf-nav__account"
                  href="/account"
                  prefetch={false}
                  aria-label={
                    customer
                      ? `Account, signed in as ${customer.phone_masked}`
                      : "Account, sign in"
                  }
                >
                  <UserIcon />
                </Link>
                <Link
                  className="zf-icon-btn zf-nav__action--optional"
                  href="/wishlist"
                  prefetch={false}
                  aria-label={wishlistLabel}
                >
                  <HeartIcon />
                  {wishlistCount > 0 ? (
                    <span
                      className="zf-icon-btn__badge"
                      aria-hidden="true"
                    >
                      {wishlistCount > 99 ? "99+" : wishlistCount}
                    </span>
                  ) : null}
                </Link>
                <ThemeToggle className="zf-nav__action--optional" />
                <CartIconLink count={cartCount} />
              </div>
            </div>
          </div>
        </div>

        {navEntries.length > 0 ? (
          <div
            ref={categoriesRowRef}
            className="zf-nav__categories-row"
          >
            <div className="zf-container">
              <div ref={navBarRef} className="zf-nav__bar">
                <ul ref={navRowRef} className="zf-nav__links">
                  {visibleEntries.map((entry) => {
                    if (entry.kind === "link") {
                      return (
                        <li
                          key={navEntryKey(entry)}
                          className="zf-nav__item"
                        >
                          <Link
                            className={`zf-nav__link${
                              entry.sale
                                ? " zf-nav__link--sale"
                                : ""
                            }`}
                            href={entry.href}
                            prefetch={false}
                            onClick={closeMega}
                          >
                            {entry.label}
                          </Link>
                        </li>
                      );
                    }

                    const category = entry.category;
                    const isOpen = openMega === category.slug;

                    return (
                      <li
                        key={navEntryKey(entry)}
                        className="zf-nav__item zf-mega-wrap"
                        onMouseEnter={() =>
                          scheduleMega(category.slug)
                        }
                        onMouseLeave={() => {
                          cancelHoverIntent();

                          if (isOpen) {
                            setOpenMega(null);
                          }
                        }}
                        onBlur={(event) => {
                          if (
                            !event.currentTarget.contains(
                              event.relatedTarget as HTMLElement | null,
                            )
                          ) {
                            setOpenMega(null);
                          }
                        }}
                      >
                        <button
                          ref={(element) =>
                            registerTrigger(category.slug, element)
                          }
                          type="button"
                          className="zf-nav__link"
                          aria-expanded={isOpen}
                          aria-controls={megaId(category)}
                          aria-haspopup="true"
                          onClick={() => handleMegaClick(category)}
                        >
                          {category.name}
                          <ChevronDownIcon className="zf-nav__chevron" />
                        </button>

                        <div
                          id={megaId(category)}
                          className={`zf-mega${isOpen ? " is-open" : ""}`}
                          aria-hidden={!isOpen}
                          inert={!isOpen}
                        >
                          <div className="zf-container">
                            <div
                              className={`zf-mega__inner${
                                category.image_url
                                  ? ""
                                  : " zf-mega__inner--no-tile"
                              }`}
                            >
                              <div className="zf-mega__main">
                                <h3 className="zf-mega__title">
                                  <Link
                                    className="zf-mega__shop-all"
                                    href={`/c/${category.slug}`}
                                    prefetch={false}
                                    onClick={closeMega}
                                  >
                                    Shop All {category.name}
                                    <ArrowRightIcon />
                                  </Link>
                                </h3>

                                {category.children.length > 0 ? (
                                  <ul
                                    className="zf-mega__cols"
                                    aria-label={`${category.name} subcategories`}
                                  >
                                    {category.children.map(
                                      (child) => (
                                        <li key={child.slug}>
                                  <Link
                                    href={`/c/${child.slug}`}
                                    prefetch={false}
                                    onClick={closeMega}
                                  >
                                            {child.name}
                                          </Link>
                                        </li>
                                      ),
                                    )}
                                  </ul>
                                ) : null}
                              </div>

                              {category.image_url ? (
                                <div className="zf-mega__tile">
                                  <div className="zf-mega__tile-media">
                                    <SmartImage
                                      src={category.image_url}
                                      alt={`${category.name} collection`}
                                      sizes="(max-width: 1179px) 0px, 280px"
                                      tone={2}
                                      label={category.name}
                                      focalX={category.focal_x}
                                      focalY={category.focal_y}
                                    />
                                  </div>
                                  <div className="zf-mega__tile-body">
                                    <span className="zf-mega__tile-name">
                                      {category.name}
                                    </span>
                                    <Link
                                      className="zf-mega__tile-link"
                                      href={`/c/${category.slug}`}
                                      prefetch={false}
                                      onClick={closeMega}
                                    >
                                      Shop now
                                      <ArrowRightIcon />
                                    </Link>
                                  </div>
                                </div>
                              ) : null}
                            </div>
                          </div>
                        </div>
                      </li>
                    );
                  })}

                  {overflowEntries.length > 0 ? (
                    <li
                      ref={moreWrapRef}
                      className="zf-nav__item zf-nav__more"
                      onBlur={(event) => {
                        if (
                          !event.currentTarget.contains(
                            event.relatedTarget as HTMLElement | null,
                          )
                        ) {
                          setMoreOpen(false);
                        }
                      }}
                    >
                      <button
                        ref={moreButtonRef}
                        type="button"
                        className="zf-nav__link zf-nav__more-trigger"
                        aria-expanded={moreOpen}
                        aria-controls="zf-nav-more-menu"
                        aria-haspopup="true"
                        onClick={() => setMoreOpen((open) => !open)}
                      >
                        More
                        <ChevronDownIcon className="zf-nav__chevron" />
                      </button>

                      {moreOpen ? (
                        <ul
                          id="zf-nav-more-menu"
                          className="zf-nav__more-menu"
                        >
                          {overflowEntries.map((entry) => (
                            <li key={navEntryKey(entry)}>
                              <Link
                                className={`zf-nav__more-link${
                                  entry.kind === "link" &&
                                  entry.sale
                                    ? " zf-nav__link--sale"
                                    : ""
                                }`}
                                href={
                                  entry.kind === "category"
                                    ? `/c/${entry.category.slug}`
                                    : entry.href
                                }
                                prefetch={false}
                                onClick={() => setMoreOpen(false)}
                              >
                                {navEntryLabel(entry)}
                              </Link>
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </li>
                  ) : null}
                </ul>

                <ul
                  ref={measureRowRef}
                  className="zf-nav__links zf-nav__measure"
                  aria-hidden="true"
                >
                  {navEntries.map((entry) => (
                    <li
                      key={navEntryKey(entry)}
                      className="zf-nav__item"
                      ref={(element) => {
                        const key = navEntryKey(entry);

                        if (element) {
                          measureItemRefs.current.set(key, element);
                        } else {
                          measureItemRefs.current.delete(key);
                        }
                      }}
                    >
                      <span
                        className={`zf-nav__link${
                          entry.kind === "link" && entry.sale
                            ? " zf-nav__link--sale"
                            : ""
                        }`}
                      >
                        {navEntryLabel(entry)}
                        {entry.kind === "category" ? (
                          <ChevronDownIcon className="zf-nav__chevron" />
                        ) : null}
                      </span>
                    </li>
                  ))}
                  <li className="zf-nav__item" ref={moreMeasureRef}>
                    <span className="zf-nav__link zf-nav__more-trigger">
                      More
                      <ChevronDownIcon className="zf-nav__chevron" />
                    </span>
                  </li>
                </ul>
              </div>
            </div>
          </div>
        ) : null}

        {searchOpen ? (
          <div
            ref={searchPanelRef}
            id="zf-search-panel"
            className="zf-search-panel"
            data-lenis-prevent="true"
          >
            <div className="zf-container">
              <div className="zf-search-panel__inner">
                <SearchCombobox
                  autoFocus
                  showSeeAll
                  onEscape={() => closeSearch(true)}
                  onNavigate={() => setSearchOpen(false)}
                />
                <button
                  type="button"
                  className="zf-icon-btn zf-search-panel__close"
                  aria-label="Close search"
                  onClick={() => closeSearch(true)}
                >
                  <CloseIcon />
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {!live ? (
          <div className="zf-api-notice" role="status">
            The catalog is a little slow right now — some menus are
            loading.
          </div>
        ) : null}
        </div>
      </header>

      <div
        className={`zf-drawer${drawerOpen ? " is-open" : ""}${
          drawerCategory ? " is-detail" : ""
        }`}
      >
        <button
          type="button"
          className="zf-drawer__scrim"
          aria-label="Close menu"
          tabIndex={-1}
          onClick={() => closeDrawer(true)}
        />

        <div
          ref={drawerPanelRef}
          className="zf-drawer__panel"
          role="dialog"
          aria-modal="true"
          aria-label="Mobile menu"
          aria-hidden={!drawerOpen}
          inert={!drawerOpen}
        >
          <div className="zf-drawer__views">
            <div
              className="zf-drawer__level zf-drawer__level--list"
              inert={Boolean(drawerCategory)}
              aria-hidden={Boolean(drawerCategory)}
            >
              <div className="zf-drawer__top">
                <Link
                  className="zf-wordmark"
                  href="/"
                  prefetch={false}
                  aria-label={`${BRAND.name} home`}
                  onClick={() => closeDrawer(false)}
                >
                  <BrandMark />
                  <span className="zf-brand__text">{BRAND.name}</span>
                </Link>
                <button
                  ref={drawerCloseRef}
                  type="button"
                  className="zf-icon-btn"
                  aria-label="Close menu"
                  onClick={() => closeDrawer(true)}
                >
                  <CloseIcon />
                </button>
              </div>

              <div className="zf-drawer__quick">
                <button
                  type="button"
                  className="zf-drawer__quick-btn"
                  onClick={openSearchFromDrawer}
                >
                  <SearchIcon />
                  <span>Search</span>
                </button>
                <Link
                  className="zf-drawer__quick-btn"
                  href="/account"
                  prefetch={false}
                  onClick={() => closeDrawer(false)}
                >
                  <UserIcon />
                  <span>Account</span>
                </Link>
              </div>

              <div className="zf-drawer__scroll">
                <ul className="zf-drawer__links">
                  {categories.map((category) => (
                    <li key={category.slug}>
                      <button
                        type="button"
                        className="zf-drawer__row zf-drawer__row--drill"
                        ref={(element) => {
                          drawerItemRefs.current.set(
                            category.slug,
                            element,
                          );
                        }}
                        aria-expanded={
                          drawerCategory?.slug === category.slug
                        }
                        onClick={() => openDrawerCategory(category)}
                      >
                        <span>{category.name}</span>
                        <ChevronDownIcon className="zf-drawer__chevron" />
                      </button>
                    </li>
                  ))}

                  {showNewArrivals ? (
                    <li>
                      <Link
                        className="zf-drawer__row"
                        href="/new"
                        prefetch={false}
                        onClick={() => closeDrawer(false)}
                      >
                        <span>New Arrivals</span>
                        <ArrowRightIcon className="zf-drawer__row-icon" />
                      </Link>
                    </li>
                  ) : null}

                  {showSale ? (
                    <li>
                      <Link
                        className="zf-drawer__row zf-drawer__row--sale"
                        href="/sale"
                        prefetch={false}
                        onClick={() => closeDrawer(false)}
                      >
                        <span>Sale</span>
                        <ArrowRightIcon className="zf-drawer__row-icon" />
                      </Link>
                    </li>
                  ) : null}
                </ul>

                <div className="zf-drawer__footer">
                  {thresholdText
                    ? `Free standard delivery over ${thresholdText}.`
                    : null}
                  <br />
                  {settings.email ? (
                    <a href={`mailto:${settings.email}`}>
                      {settings.email}
                    </a>
                  ) : null}
                </div>
              </div>

              <div className="zf-drawer__utility">
                {drawerOpen ? (
                  <ZipControl
                    key={drawerCategory?.slug ?? "drawer"}
                    variant="sheet"
                  />
                ) : null}
                <div className="zf-drawer__utility-actions">
                  <Link
                    className="zf-icon-btn"
                    href="/wishlist"
                    prefetch={false}
                    aria-label={wishlistLabel}
                    onClick={() => closeDrawer(false)}
                  >
                    <HeartIcon />
                    {wishlistCount > 0 ? (
                      <span
                        className="zf-icon-btn__badge"
                        aria-hidden="true"
                      >
                        {wishlistCount > 99 ? "99+" : wishlistCount}
                      </span>
                    ) : null}
                  </Link>
                  <ThemeToggle />
                </div>
              </div>
            </div>

            <div
              className="zf-drawer__level zf-drawer__level--detail"
              inert={!drawerCategory}
              aria-hidden={!drawerCategory}
            >
              <div className="zf-drawer__detail-head">
                <button
                  ref={drawerBackRef}
                  type="button"
                  className="zf-icon-btn"
                  aria-label="Back to categories"
                  onClick={goBack}
                >
                  <ArrowLeftIcon />
                </button>
                <h2>{drawerCategory?.name ?? ""}</h2>
                <button
                  type="button"
                  className="zf-icon-btn"
                  aria-label="Close menu"
                  onClick={() => closeDrawer(true)}
                >
                  <CloseIcon />
                </button>
              </div>

              <div className="zf-drawer__detail-scroll">
                {drawerCategory ? (
                  <ul className="zf-drawer__detail-links">
                    <li>
                      <Link
                        href={`/c/${drawerCategory.slug}`}
                        prefetch={false}
                        onClick={() => closeDrawer(false)}
                      >
                        Shop All {drawerCategory.name}
                      </Link>
                    </li>
                    {drawerCategory.children.map((child) => (
                      <li key={child.slug}>
                        <Link
                          href={`/c/${child.slug}`}
                          prefetch={false}
                          onClick={() => closeDrawer(false)}
                        >
                          {child.name}
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
