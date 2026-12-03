import { NextResponse } from "next/server";

const allowedHost = (hostname: string): boolean => hostname === "alicdn.com" || hostname.endsWith(".alicdn.com") || hostname === "alibaba.com" || hostname.endsWith(".alibaba.com") || hostname === "kwcdn.com" || hostname.endsWith(".kwcdn.com") || hostname === "temu.com" || hostname.endsWith(".temu.com");

export async function GET(request: Request) {
  try {
    const value = new URL(request.url).searchParams.get("url");
    if (!value) return NextResponse.json({ error: "Image URL is required." }, { status: 400 });
    const target = new URL(value);
    if (!['http:', 'https:'].includes(target.protocol) || !allowedHost(target.hostname.toLowerCase())) return NextResponse.json({ error: "Image host is not allowed." }, { status: 400 });
    const response = await fetch(target, { headers: { accept: "image/avif,image/webp,image/jpeg,image/png,image/*;q=0.8", "user-agent": "BUYLO/1.0 product-image-proxy" }, cache: "force-cache", next: { revalidate: 86400 } });
    if (!response.ok) return new NextResponse(null, { status: 404 });
    const contentType = response.headers.get("content-type") ?? "";
    const contentLength = Number(response.headers.get("content-length") ?? 0);
    if (!contentType.startsWith("image/") || (contentLength > 5 * 1024 * 1024)) return new NextResponse(null, { status: 415 });
    const body = await response.arrayBuffer();
    if (body.byteLength > 5 * 1024 * 1024) return new NextResponse(null, { status: 413 });
    return new NextResponse(body, { headers: { "content-type": contentType, "cache-control": "public, max-age=86400, stale-while-revalidate=604800", "x-content-type-options": "nosniff" } });
  } catch {
    return new NextResponse(null, { status: 404 });
  }
}
