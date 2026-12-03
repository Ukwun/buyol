export function productImageUrl(url?: string): string | undefined {
  if (!url) return undefined;
  if (url.startsWith("/")) return url;
  return `/api/media/supplier-image?url=${encodeURIComponent(url)}`;
}
