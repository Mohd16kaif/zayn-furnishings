"use client";

import Link from "next/link";
import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ReactNode,
} from "react";
import type { PublicProductFacets } from "@zayn/shared";
import { ChevronDownIcon, CloseIcon } from "@/components/design/icons";
import {
  SORT_OPTIONS,
  activeFilterCount,
  catalogHref,
  clearedFilters,
  type CatalogFilters,
} from "@/lib/catalogFilters";

type CatalogFilterPanelProps = {
  action: string;
  filters: CatalogFilters;
  facets: PublicProductFacets;
  q?: string;
  showMaterialColor?: boolean;
};

type FilterFieldsProps = CatalogFilterPanelProps & {
  idPrefix: string;
};

function pricePlaceholder(value: number | null): string | undefined {
  if (value === null || !Number.isFinite(value)) {
    return undefined;
  }

  return String(Number(value.toFixed(2)));
}

function keepSingleChoice(event: ChangeEvent<HTMLInputElement>) {
  const input = event.currentTarget;

  if (!input.checked || !input.form) {
    return;
  }

  const group = input.form.querySelectorAll<HTMLInputElement>(
    `input[name="${input.name}"]`,
  );

  group.forEach((sibling) => {
    if (sibling !== input) {
      sibling.checked = false;
    }
  });
}

const FILTER_OPTION_LIMIT = 8;

type FilterSectionProps = {
  id: string;
  title: string;
  defaultOpen?: boolean;
  children: ReactNode;
};

function FilterSection({
  id,
  title,
  defaultOpen = false,
  children,
}: FilterSectionProps) {
  const [open, setOpen] = useState(defaultOpen);
  const toggleId = `${id}-toggle`;
  const panelId = `${id}-panel`;

  return (
    <section className="zf-filter-section" data-open={open ? "true" : "false"}>
      <h2 className="zf-filter-section__heading">
        <button
          type="button"
          id={toggleId}
          className="zf-filter-section__toggle"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen((value) => !value)}
        >
          <span>{title}</span>
          <ChevronDownIcon className="zf-filter-section__chevron" />
        </button>
      </h2>
      <div className="zf-filter-section__collapse">
        <div
          id={panelId}
          className="zf-filter-section__body"
          role="region"
          aria-labelledby={toggleId}
        >
          <div className="zf-filter-section__content">{children}</div>
        </div>
      </div>
    </section>
  );
}

type FilterOptionListProps = {
  id: string;
  name: string;
  options: string[];
  selected: string;
};

function FilterOptionList({
  id,
  name,
  options,
  selected,
}: FilterOptionListProps) {
  const [expanded, setExpanded] = useState(
    () => options.indexOf(selected) >= FILTER_OPTION_LIMIT,
  );
  const visibleOptions = options.slice(0, FILTER_OPTION_LIMIT);
  const extraOptions = options.slice(FILTER_OPTION_LIMIT);

  return (
    <>
      <div id={id} className="zf-filter-options">
        {visibleOptions.map((option) => (
          <label className="zf-filter-check" key={option}>
            <input
              type="checkbox"
              name={name}
              value={option}
              defaultChecked={selected === option}
              onChange={keepSingleChoice}
            />
            <span>{option}</span>
          </label>
        ))}
        {extraOptions.map((option) => (
          <label
            className="zf-filter-check"
            key={option}
            hidden={!expanded && selected !== option}
          >
            <input
              type="checkbox"
              name={name}
              value={option}
              defaultChecked={selected === option}
              onChange={keepSingleChoice}
            />
            <span>{option}</span>
          </label>
        ))}
      </div>
      {extraOptions.length > 0 ? (
        <button
          type="button"
          className="zf-filter-more"
          aria-expanded={expanded}
          aria-controls={id}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? "Show less" : "Show more"}
        </button>
      ) : null}
    </>
  );
}

function FilterFields({
  action,
  filters,
  facets,
  q,
  showMaterialColor = false,
  idPrefix,
}: FilterFieldsProps) {
  const materials = showMaterialColor ? facets.materials : [];
  const colors = showMaterialColor ? facets.colors : [];
  const clearHref = catalogHref(action, {
    q,
    filters: clearedFilters(filters),
  });

  return (
    <form method="get" action={action} className="zf-filter-form">
      {q ? <input type="hidden" name="q" value={q} /> : null}

      <FilterSection id={`${idPrefix}-price`} title="Price" defaultOpen>
        <div className="zf-filter-price">
          <label className="zf-filter-price__field" htmlFor={`${idPrefix}-min`}>
            <span>Min ($)</span>
            <input
              id={`${idPrefix}-min`}
              type="number"
              name="min_price"
              inputMode="decimal"
              min="0"
              step="1"
              placeholder={pricePlaceholder(facets.min_price)}
              defaultValue={filters.minPrice}
              aria-label="Minimum price in dollars"
            />
          </label>
          <span className="zf-filter-price__dash" aria-hidden="true">
            –
          </span>
          <label className="zf-filter-price__field" htmlFor={`${idPrefix}-max`}>
            <span>Max ($)</span>
            <input
              id={`${idPrefix}-max`}
              type="number"
              name="max_price"
              inputMode="decimal"
              min="0"
              step="1"
              placeholder={pricePlaceholder(facets.max_price)}
              defaultValue={filters.maxPrice}
              aria-label="Maximum price in dollars"
            />
          </label>
        </div>
      </FilterSection>

      {materials.length > 0 ? (
        <FilterSection
          id={`${idPrefix}-material`}
          title="Material"
          defaultOpen={Boolean(filters.material)}
        >
          <FilterOptionList
            id={`${idPrefix}-material-options`}
            name="material"
            options={materials}
            selected={filters.material}
          />
        </FilterSection>
      ) : null}

      {colors.length > 0 ? (
        <FilterSection
          id={`${idPrefix}-color`}
          title="Color"
          defaultOpen={Boolean(filters.color)}
        >
          <FilterOptionList
            id={`${idPrefix}-color-options`}
            name="color"
            options={colors}
            selected={filters.color}
          />
        </FilterSection>
      ) : null}

      <FilterSection
        id={`${idPrefix}-availability`}
        title="Availability"
        defaultOpen={filters.inStock}
      >
        <label className="zf-filter-check">
          <input
            type="checkbox"
            name="in_stock"
            value="true"
            defaultChecked={filters.inStock}
          />
          <span>In stock only</span>
        </label>
      </FilterSection>

      <FilterSection
        id={`${idPrefix}-sort`}
        title="Sort by"
        defaultOpen={filters.sort !== "newest"}
      >
        <label className="zf-filter-select" htmlFor={`${idPrefix}-sort`}>
          <span className="zf-sr-only">Sort products</span>
          <select
            id={`${idPrefix}-sort`}
            name="sort"
            defaultValue={filters.sort}
          >
            {SORT_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      </FilterSection>

      <button type="submit" className="zf-btn zf-btn--primary zf-filter-apply">
        Apply filters
      </button>
      <Link className="zf-filter-clear" href={clearHref}>
        Clear all
      </Link>
    </form>
  );
}

export function CatalogFilterPanel({
  action,
  filters,
  facets,
  q,
  showMaterialColor = false,
}: CatalogFilterPanelProps) {
  const [open, setOpen] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const activeCount = activeFilterCount(filters);

  useEffect(() => {
    if (!open) {
      return;
    }

    const panel = panelRef.current;
    const trigger = toggleRef.current;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const focusableSelector =
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

    function focusable(): HTMLElement[] {
      if (!panel) {
        return [];
      }

      return Array.from(
        panel.querySelectorAll<HTMLElement>(focusableSelector),
      ).filter(
        (element) =>
          element.offsetParent !== null &&
          window.getComputedStyle(element).visibility !== "hidden" &&
          !element.closest("[inert]"),
      );
    }

    const frame = requestAnimationFrame(() => focusable()[0]?.focus());

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        return;
      }

      if (event.key !== "Tab") {
        return;
      }

      const items = focusable();

      if (items.length === 0) {
        return;
      }

      const first = items[0];
      const last = items[items.length - 1];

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
      document.body.style.overflow = previousOverflow;
      trigger?.focus();
    };
  }, [open]);

  const fields = (
    <>
      <FilterFields
        action={action}
        filters={filters}
        facets={facets}
        q={q}
        showMaterialColor={showMaterialColor}
        idPrefix="sidebar"
      />
    </>
  );

  return (
    <div className="zf-catalog__aside">
      <button
        ref={toggleRef}
        type="button"
        className="zf-filters-toggle"
        aria-expanded={open}
        aria-controls="zf-filter-drawer"
        onClick={() => setOpen(true)}
      >
        Filters
        {activeCount > 0 ? (
          <span
            className="zf-filters-toggle__count"
            aria-label={`${activeCount} active filter${activeCount === 1 ? "" : "s"}`}
          >
            {activeCount}
          </span>
        ) : null}
      </button>

      <aside
        className="zf-catalog__sidebar"
        aria-label="Filters"
        data-lenis-prevent="true"
      >
        {fields}
      </aside>

      <noscript>
        <style>{`.zf-filters-toggle{display:none}.zf-catalog__sidebar{display:block}.zf-filter-section__collapse{grid-template-rows:1fr}.zf-filter-section__body{visibility:visible}`}</style>
      </noscript>

      {open ? (
        <div className="zf-filter-drawer">
          <button
            type="button"
            className="zf-filter-drawer__scrim"
            aria-label="Close filters"
            onClick={() => setOpen(false)}
          />
          <div
            ref={panelRef}
            id="zf-filter-drawer"
            className="zf-filter-drawer__panel"
            role="dialog"
            aria-modal="true"
            aria-label="Filters"
          >
            <div className="zf-filter-drawer__head">
              <span className="zf-filter-drawer__title">Filters</span>
              <button
                type="button"
                className="zf-icon-btn"
                aria-label="Close filters"
                onClick={() => setOpen(false)}
              >
                <CloseIcon />
              </button>
            </div>
            <FilterFields
              action={action}
              filters={filters}
              facets={facets}
              q={q}
              showMaterialColor={showMaterialColor}
              idPrefix="drawer"
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}
