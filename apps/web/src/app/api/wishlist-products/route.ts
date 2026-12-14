import { NextResponse } from "next/server";
import { getProducts } from "@/lib/publicApi";
import {
  createInMemoryRateLimiter,
  getVisitorIp,
} from "@/lib/requestGuards";

const MAX_IDS = 100;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const limiter = createInMemoryRateLimiter(60);

/**
 * Server-side proxy for the personal wishlist. The browser sends only the
 * saved product ids; the STOREFRONT_API_KEY stays on the server and the
 * returned cards follow the normal public product rules (active only).
 */
export async function GET(request: Request) {
  const visitorIp = getVisitorIp(request);
  const decision = limiter.check(visitorIp ?? "unknown");

  if (!decision.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please try again shortly." },
      {
        status: 429,
        headers: {
          "Retry-After": String(decision.retryAfterSeconds),
        },
      },
    );
  }

  const { searchParams } = new URL(request.url);
  const ids = Array.from(
    new Set(
      (searchParams.get("ids") ?? "")
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean),
    ),
  );

  if (ids.length === 0) {
    return NextResponse.json({
      items: [],
      total: 0,
      page: 1,
      page_size: 0,
      facets: {
        min_price: null,
        max_price: null,
        materials: [],
        colors: [],
      },
    });
  }

  if (ids.length > MAX_IDS || ids.some((id) => !UUID_PATTERN.test(id))) {
    return NextResponse.json(
      { error: "Choose up to 100 valid products." },
      { status: 400 },
    );
  }

  const result = await getProducts(
    { ids },
    { revalidateSeconds: 0, visitorIp },
  );

  if (!result.ok) {
    return NextResponse.json(
      { error: "The wishlist is temporarily unavailable." },
      { status: 502 },
    );
  }

  return NextResponse.json(result.data, {
    headers: { "Cache-Control": "private, no-store" },
  });
}
