/**
 * Team roles: Finance, Holiday homes (properties / maintenance) and Prospecting are sections a role must be given.
 * Before, those modules had no section and every team member could read them whatever their role.
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_ROLES, USER_SECTIONS, decideAccess, emptyPermissions, sanitizePermissions, type PermissionMap } from "../../plugins/team-management/services/permissions";

const role = (name: string) => DEFAULT_ROLES.find((r) => r.name === name)!.permissions;
const grant = (section: string, subsection: string, flags: Partial<Record<"canCreate" | "canRead" | "canUpdate" | "canDelete", boolean>>): PermissionMap =>
  sanitizePermissions({ [section]: { [subsection]: flags } });

describe("team sections: finance, holiday homes, prospecting", () => {
  it("are in the catalog the role editor shows", () => {
    const ids = USER_SECTIONS.map((s) => `${s.id}:${s.subsections.map((x) => x.id).join("+")}`);
    expect(ids).toEqual(expect.arrayContaining(["finance:finance", "holiday_homes:properties+maintenance", "prospecting:prospecting"]));
  });

  it("a role without them sees none of that data", () => {
    const none = emptyPermissions();
    for (const path of ["/api/finance/records", "/api/finance/documents", "/api/finance-sync/x", "/api/holiday-homes/properties",
      "/api/holiday-homes/reservations", "/api/holiday-homes/tickets", "/api/holiday-homes/suppliers", "/api/prospecting/searches"]) {
      expect(decideAccess("GET", path, none).allowed, path).toBe(false);
    }
  });

  it("Finance covers the ledger, invoices, reports, checks and accounting sync — not approving expenses", () => {
    const p = grant("finance", "finance", { canRead: true });
    expect(decideAccess("GET", "/api/finance/records", p).allowed).toBe(true);
    expect(decideAccess("GET", "/api/finance-sync/abc", p).allowed).toBe(true);
    expect(decideAccess("POST", "/api/finance/records", p).allowed).toBe(false); // read only
    expect(decideAccess("GET", "/api/finance/approvals", p)).toMatchObject({ allowed: false, section: "approvals" });
    expect(decideAccess("PUT", "/api/finance/approvals/settings", p)).toMatchObject({ allowed: false, section: "settings" });
  });

  it("Holiday homes: properties and maintenance are separate", () => {
    const props = grant("holiday_homes", "properties", { canRead: true, canUpdate: true });
    expect(decideAccess("GET", "/api/holiday-homes/reservations", props).allowed).toBe(true);
    expect(decideAccess("PATCH", "/api/holiday-homes/properties/1", props).allowed).toBe(true);
    expect(decideAccess("GET", "/api/holiday-homes/tickets", props)).toMatchObject({ allowed: false, subsection: "maintenance" });
    expect(decideAccess("GET", "/api/holiday-homes/suppliers/1", props).allowed).toBe(false);
    const maint = grant("holiday_homes", "maintenance", { canRead: true });
    expect(decideAccess("GET", "/api/holiday-homes/tickets/1", maint).allowed).toBe(true);
    expect(decideAccess("GET", "/api/holiday-homes/spend-rules", maint).allowed).toBe(true);
    expect(decideAccess("GET", "/api/holiday-homes/properties", maint).allowed).toBe(false);
  });

  it("Prospecting needs its own section", () => {
    expect(decideAccess("GET", "/api/prospecting/prospects", grant("prospecting", "prospecting", { canRead: true })).allowed).toBe(true);
    expect(decideAccess("GET", "/api/prospecting/prospects", grant("crm", "crm", { canRead: true, canCreate: true })).allowed).toBe(false);
  });

  it("built-in roles: Team Admin everything, Manager see / create / edit, Viewer see, Agent nothing", () => {
    for (const [section, sub] of [["finance", "finance"], ["holiday_homes", "properties"], ["holiday_homes", "maintenance"], ["prospecting", "prospecting"]]) {
      expect(role("team_admin")[section][sub]).toEqual({ canCreate: true, canRead: true, canUpdate: true, canDelete: true });
      expect(role("manager")[section][sub]).toEqual({ canCreate: true, canRead: true, canUpdate: true, canDelete: false });
      expect(role("viewer")[section][sub]).toEqual({ canCreate: false, canRead: true, canUpdate: false, canDelete: false });
      expect(role("agent")[section][sub]).toEqual({ canCreate: false, canRead: false, canUpdate: false, canDelete: false });
    }
  });
});
