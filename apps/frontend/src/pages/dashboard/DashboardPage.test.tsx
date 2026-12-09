import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { KOL_ORDER } from "@/components/shared/KOLBadge";
import { TenantDashboardView } from "./TenantDashboardView";

const render = (canSeeLoans = true, unitId?: string) => renderToString(
  <MemoryRouter><TenantDashboardView header={null} attention={[]} growth={[]} suggestions={[]}
    canSeeLoans={canSeeLoans} unitId={unitId} /></MemoryRouter>
);

describe("KOL dashboard drill-down", () => {
  it("links all five categories to active member loans, including empty categories", () => {
    const html = render();
    for (const category of KOL_ORDER)
      expect(html).toContain(`href="/loans?kolCategory=${category}&amp;status=ACTIVE"`);
  });
  it("keeps the selected unit in each category link", () => {
    const html = render(true, "selected-unit");
    for (const category of KOL_ORDER)
      expect(html).toContain(`href="/loans?kolCategory=${category}&amp;status=ACTIVE&amp;unitId=selected-unit"`);
  });
  it("does not offer loan drill-down without permission to read loans", () => {
    expect(render(false)).not.toContain('href="/loans?kolCategory=');
  });
});
