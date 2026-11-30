// Adds the agency API key to /api calls on the server, so the key never reaches the browser.
// ponytail: one agency per web deployment (whoever can open the site acts as that agency); add user login per agency when a second agency shares a deployment.
import { NextResponse, type NextRequest } from "next/server";

export function middleware(req: NextRequest) {
  const headers = new Headers(req.headers);
  headers.set("authorization", `Bearer ${process.env.CF_API_KEY ?? ""}`);
  return NextResponse.next({ request: { headers } });
}

export const config = { matcher: "/api/:path*" };
