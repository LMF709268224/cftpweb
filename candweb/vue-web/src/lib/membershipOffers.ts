import { apiClient } from "./apiClient"

// The BFF paginates the mixed catalog; membership offers may be on later pages.
export async function fetchMembershipOffers() {
  const offers: Record<string, any>[] = []
  let expectedTotal: number | undefined
  const pageSize = 100
  for (let page = 1; ; page += 1) {
    const result = await apiClient(`/api/mall/bundles?status=Active&page=${page}&page_size=${pageSize}`)
    if (!Array.isArray(result?.bundles)
      || !Number.isInteger(result.total) || result.total < 0
      || result.page !== page || result.page_size !== pageSize
      || result.total_pages !== Math.ceil(result.total / pageSize)
      || result.bundles.length !== Math.min(pageSize, Math.max(0, result.total - (page - 1) * pageSize))
      || (expectedTotal !== undefined && result.total !== expectedTotal)) {
      throw new Error("MEMBERSHIP_OFFERS_INVALID_RESPONSE")
    }
    expectedTotal = result.total
    for (const bundle of result.bundles) {
      if (typeof bundle?.is_membership_bundle !== "boolean") throw new Error("MEMBERSHIP_OFFER_TYPE_UNAVAILABLE")
      if (!bundle.is_membership_bundle) continue
      if (typeof bundle.bundle_id !== "string" || !bundle.bundle_id.trim()
        || typeof bundle.name !== "string" || !bundle.name.trim()
        || typeof bundle.is_pipeline_bundle !== "boolean") {
        throw new Error("MEMBERSHIP_OFFER_INVALID_RESPONSE")
      }
      offers.push(bundle)
    }
    if (page >= result.total_pages) return offers
  }
}
