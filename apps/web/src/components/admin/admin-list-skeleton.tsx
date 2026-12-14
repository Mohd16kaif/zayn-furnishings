"use client";

import { Skeleton } from "@/components/design/skeleton";

const SKELETON_ROWS = 8;
const SKELETON_CELL =
  "h-4 rounded bg-stone-200 motion-safe:animate-pulse";

export function AdminTableSkeleton({
  columns,
  minWidth,
  mediaColumn = false,
}: {
  columns: number;
  minWidth: number;
  mediaColumn?: boolean;
}) {
  return (
    <div
      aria-hidden="true"
      className="zf-admin-table-wrap overflow-x-auto"
    >
      <table
        className="zf-admin-table w-full text-left text-sm"
        style={{ minWidth }}
      >
        <thead className="bg-stone-50">
          <tr>
            {Array.from({ length: columns }, (_, index) => (
              <th className="px-4 py-3 font-medium" key={index}>
                <Skeleton className="h-3 w-16 rounded bg-stone-200 motion-safe:animate-pulse" />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: SKELETON_ROWS }, (_, row) => (
            <tr className="border-t border-stone-100 align-top" key={row}>
              {Array.from({ length: columns }, (_, column) => (
                <td className="px-4 py-3" key={column}>
                  {mediaColumn && column === 0 ? (
                    <Skeleton className="h-12 w-12 rounded-lg bg-stone-200 motion-safe:animate-pulse" />
                  ) : (
                    <Skeleton
                      className={`${SKELETON_CELL} ${
                        column === columns - 1
                          ? "ml-auto w-16"
                          : column === 1
                            ? "w-40"
                            : "w-24"
                      }`}
                    />
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function AdminRowsSkeleton() {
  return (
    <div aria-hidden="true">
      {Array.from({ length: SKELETON_ROWS }, (_, index) => (
        <div
          className="flex flex-col gap-3 border-b border-stone-100 px-4 py-3 last:border-b-0 sm:flex-row sm:items-center sm:justify-between"
          key={index}
        >
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton className="h-4 w-40 rounded bg-stone-200 motion-safe:animate-pulse" />
            <Skeleton className="h-3 w-64 max-w-full rounded bg-stone-200 motion-safe:animate-pulse" />
          </div>
          <div className="flex flex-wrap gap-2">
            {Array.from({ length: 5 }, (__, button) => (
              <Skeleton
                className="h-8 w-16 rounded-lg bg-stone-200 motion-safe:animate-pulse"
                key={button}
              />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
