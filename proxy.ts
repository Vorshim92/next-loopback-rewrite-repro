import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

// Minimal proxy (middleware): rewrite /a to /b, the way i18n libraries
// (next-intl, next-i18n-router, ...) rewrite localized pathnames.
export default function proxy(request: NextRequest) {
  if (request.nextUrl.pathname === "/a") {
    return NextResponse.rewrite(new URL("/b", request.url));
  }
}
