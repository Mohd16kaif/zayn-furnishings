"use client";

import { focusFieldById } from "@/lib/formErrors";

export type FormErrorItem = {
  fieldId: string;
  label: string;
  message: string;
};

export function FormErrorSummary({
  items,
  id = "form-error-summary",
}: {
  items: FormErrorItem[];
  id?: string;
}) {
  if (items.length === 0) {
    return null;
  }

  return (
    <div className="zf-form-summary" id={id} role="alert">
      <p className="zf-form-summary__title">
        {items.length === 1
          ? "1 field needs fixing"
          : `${items.length} fields need fixing`}
      </p>
      <ul>
        {items.map((item) => (
          <li key={item.fieldId}>
            <a
              href={`#${item.fieldId}`}
              onClick={(event) => {
                event.preventDefault();
                focusFieldById(item.fieldId);
              }}
            >
              {item.label}: {item.message}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
