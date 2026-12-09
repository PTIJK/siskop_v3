import type { PublicPricingCatalog } from "@siskop/types";
import { FAQS, PAGE_DESCRIPTION, PUBLISHER, SITE_NAME } from "./content";
import type { Site } from "./site";
import { packagesForBillingCycle, priceOf, registrationBillingCycle } from "../features/onboarding/registration";

type Json = Record<string, unknown>;
const drop = (object: Json): Json => Object.fromEntries(Object.entries(object).filter(([, v]) => v !== undefined && v !== null));


export function buildJsonLd(site: Site, catalog: PublicPricingCatalog | null): Json[] {
  const url = site.url;
  const contact = PUBLISHER.email || PUBLISHER.phone
    ? { "@type": "ContactPoint", contactType: "customer support", email: PUBLISHER.email ?? undefined, telephone: PUBLISHER.phone ?? undefined, availableLanguage: "id" }
    : undefined;
  const cycle = catalog ? registrationBillingCycle(catalog) : "MONTHLY";
  const offers = catalog && packagesForBillingCycle(catalog, cycle)
    .filter((p) => !p.isCustom)
    .map((p) => {
      const price = String(Number(priceOf(p, cycle) ?? 0));
      return {
        "@type": "Offer",
        name: p.name,
        price,
        priceCurrency: catalog.currency,
        priceSpecification: p.code === "free" ? undefined : {
          "@type": "UnitPriceSpecification", price, priceCurrency: catalog.currency,
          unitText: cycle === "MONTHLY" ? "MONTH" : "YEAR"
        },
        url: url ? `${url}/#paket` : undefined
      };
    });
  return [
    drop({
      "@context": "https://schema.org",
      "@type": "Organization",
      name: PUBLISHER.name ?? SITE_NAME,
      url: url ?? undefined,
      logo: url ? `${url}/nexkop-app-icon.png` : undefined,
      contactPoint: contact
    }),
    drop({
      "@context": "https://schema.org",
      "@type": "SoftwareApplication",
      name: SITE_NAME,
      description: PAGE_DESCRIPTION,
      applicationCategory: "BusinessApplication",
      operatingSystem: "Web",
      inLanguage: "id",
      url: url ?? undefined,
      offers: offers && offers.length > 0 ? offers : undefined
    }),
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: FAQS.map((f) => ({ "@type": "Question", name: f.question, acceptedAnswer: { "@type": "Answer", text: f.answer } }))
    }
  ];
}

/** Safe inside <script>: a literal "</script>" or "<!--" in a string cannot end the block. */
export const jsonLdScripts = (items: Json[]) =>
  items.map((item) => `<script type="application/ld+json">${JSON.stringify(item).replace(/</g, "\u003c")}</script>`).join("\n    ");
