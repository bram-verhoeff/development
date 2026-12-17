import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import { supabaseKey, supabaseUrl } from "./env";

// Pagina's waarvoor je ingelogd moet zijn; nieuwe pagina's in app/(app) horen hierbij.
// De rest is openbaar, zodat robots.txt en een echte 404 werken. De layout van (app) controleert de login ook zelf.
const protectedPaths = ["/brands", "/calendar", "/generate", "/posts", "/week", "/reset-password"];
// Pagina's waar een ingelogde gebruiker niets te zoeken heeft
const guestOnlyPaths = ["/login", "/register", "/forgot-password"];

const matches = (pathname: string, paths: string[]) =>
  paths.some((p) => pathname === p || pathname.startsWith(`${p}/`));

/** Ververst de Supabase-sessie en stuurt bezoekers zonder login naar /login. */
export async function updateSession(request: NextRequest) {
  let response = NextResponse.next({ request });
  // No-cache-headers bij ververste sessiecookies, zodat een CDN nooit een sessie aan een ander serveert
  let cacheHeaders: Record<string, string> = {};

  const supabase = createServerClient(supabaseUrl, supabaseKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        cacheHeaders = { ...cacheHeaders, ...headers };
        Object.entries(cacheHeaders).forEach(([key, value]) => response.headers.set(key, value));
      },
    },
  });

  // Controleert het token (en ververst het zo nodig). Geen code tussen createServerClient en deze aanroep.
  const { data } = await supabase.auth.getClaims();
  const isLoggedIn = Boolean(data?.claims);
  const { pathname } = request.nextUrl;

  const redirectTo = (path: string) => {
    const url = request.nextUrl.clone();
    url.pathname = path;
    url.search = "";
    const redirect = NextResponse.redirect(url);
    // Ververste sessiecookies meenemen in de redirect
    response.cookies.getAll().forEach((cookie) => redirect.cookies.set(cookie));
    Object.entries(cacheHeaders).forEach(([key, value]) => redirect.headers.set(key, value));
    return redirect;
  };

  // Bezoekers zonder login zien op "/" de landingspagina (de URL blijft "/")
  if (!isLoggedIn && pathname === "/") {
    const url = request.nextUrl.clone();
    url.pathname = "/welcome";
    const rewrite = NextResponse.rewrite(url, { request });
    response.cookies.getAll().forEach((cookie) => rewrite.cookies.set(cookie));
    Object.entries(cacheHeaders).forEach(([key, value]) => rewrite.headers.set(key, value));
    return rewrite;
  }
  if (!isLoggedIn && matches(pathname, protectedPaths)) return redirectTo("/login");
  if (isLoggedIn && matches(pathname, guestOnlyPaths)) return redirectTo("/");

  return response;
}
