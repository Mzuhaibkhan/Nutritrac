import { NextResponse } from "next/server";
import { CLERK_AUTH_ROUTES } from "@/lib/authPolicy";

function sanitizeCallbackRedirect(rawNext: string | null): string {
  if (rawNext && rawNext.startsWith("/") && !rawNext.startsWith("//")) {
    return rawNext;
  }
  return CLERK_AUTH_ROUTES.defaultRedirect;
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const next = sanitizeCallbackRedirect(searchParams.get("redirect"));

  const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const host = forwardedHost || request.headers.get("host");
  const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const proto = forwardedProto || "http";
  const origin = host ? `${proto}://${host}` : new URL(request.url).origin;

  return NextResponse.redirect(`${origin}${next}`);
}
