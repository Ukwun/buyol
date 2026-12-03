import "server-only";

import { getFirebaseAdminFirestore } from "@/lib/firebase/admin";

export async function getPublishedProductReviews(listingId: string) {
  const snapshot = await getFirebaseAdminFirestore().collection("reviews").where("listingId", "==", listingId).where("status", "==", "published").limit(12).get();
  return snapshot.docs.map((doc) => ({ id: doc.id, rating: Number(doc.data().rating ?? 0), title: String(doc.data().title ?? "Verified buyer review"), body: String(doc.data().body ?? ""), verifiedPurchase: doc.data().verifiedPurchase === true }));
}
