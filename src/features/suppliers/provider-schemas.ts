import { z } from "zod";

const imageValue = z.union([z.string(), z.record(z.string(), z.unknown())]);
const commonProductFields = {
  title: z.string().optional(),
  name: z.string().optional(),
  subject: z.string().optional(),
  description: z.string().optional(),
  price: z.union([z.string(), z.number(), z.record(z.string(), z.unknown())]).optional(),
  currency: z.string().optional(),
  images: z.array(imageValue).optional(),
  image_urls: z.array(imageValue).optional(),
  image_url: z.string().optional(),
  variants: z.array(z.record(z.string(), z.unknown())).optional(),
};

export const alibabaProductResponseSchema = z.object({
  ...commonProductFields,
  id: z.union([z.string(), z.number()]).optional(),
  product_id: z.union([z.string(), z.number()]).optional(),
  productId: z.union([z.string(), z.number()]).optional(),
  url: z.string().optional(),
  product_url: z.string().optional(),
  detail_url: z.string().optional(),
}).passthrough();

export const ali1688ProductResponseSchema = z.object({
  ...commonProductFields,
  id: z.union([z.string(), z.number()]).optional(),
  offer_id: z.union([z.string(), z.number()]).optional(),
  offerId: z.union([z.string(), z.number()]).optional(),
  product_id: z.union([z.string(), z.number()]).optional(),
  offerPicUrl: z.string().optional(),
  odPicUrl: z.string().optional(),
  url: z.string().optional(),
  detail_url: z.string().optional(),
}).passthrough();

export const supplierEnvelopeSchema = z.union([z.array(z.record(z.string(), z.unknown())), z.record(z.string(), z.unknown())]);

export function validateSupplierEnvelope(value: unknown): void {
  supplierEnvelopeSchema.parse(value);
}
