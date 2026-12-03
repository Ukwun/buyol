import "server-only";

import type { ProductImage, VendorListingDocument } from "@/types/firestore";
import { getFirebaseAdminStorage } from "@/lib/firebase/admin";
import { productImageUrl } from "./image-url";

export async function publicProductImages(product: VendorListingDocument): Promise<ProductImage[]> {
  const storageImages = product.images.filter((image) => Boolean(image.storagePath));
  if (!storageImages.length) return product.images.map((image) => ({ ...image, url: productImageUrl(image.url) }));
  const bucket = getFirebaseAdminStorage().bucket();
  return Promise.all(product.images.map(async (image) => {
    if (!image.storagePath) return { ...image, url: productImageUrl(image.url) };
    const [url] = await bucket.file(image.storagePath).getSignedUrl({ action: "read", expires: Date.now() + 15 * 60 * 1000 });
    return { ...image, url };
  }));
}
