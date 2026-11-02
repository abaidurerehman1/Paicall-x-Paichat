import { describe, it, expect } from "vitest";
import {
  hashIdentifier, hostMatches, hostOf, identifiersOfField, maskIdentifier, matchHashesOf, matchingDomain, normalizeDomain,
  normalizeEmail, normalizeLinkedin, normalizePhone, parseRobots, retentionDays, robotsAllows,
} from "../prospecting/identity";

describe("identifiers (PRO-01 opt-outs)", () => {
  it("normalises each kind so formatting doesn't matter", () => {
    expect(normalizeEmail("  Jane.Doe@ACME.com ")).toBe("jane.doe@acme.com");
    expect(normalizeEmail("not-an-email")).toBeNull();
    expect(normalizePhone("+1 (212) 555-0101")).toBe("2125550101");
    expect(normalizePhone("12345")).toBeNull();
    expect(normalizeDomain("https://www.Acme.com/about?x=1")).toBe("acme.com");
    expect(normalizeDomain("jane@sub.acme.co.uk")).toBe("sub.acme.co.uk");
    expect(normalizeDomain("localhost")).toBeNull();
    expect(normalizeLinkedin("https://www.linkedin.com/in/Jane-Doe-123/?trk=x")).toBe("linkedin.com/in/jane-doe-123");
    expect(normalizeLinkedin("https://example.com/in/jane")).toBeNull();
  });

  it("hashes per kind and never stores the value in the hint for emails / phones", () => {
    expect(hashIdentifier("email", "a@b.co")).toMatch(/^[0-9a-f]{64}$/);
    expect(hashIdentifier("email", "a@b.co")).not.toBe(hashIdentifier("domain", "a@b.co"));
    expect(maskIdentifier("email", "jane.doe@acme.com")).toBe("j***@acme.com");
    expect(maskIdentifier("phone", "2125550101")).toBe("******0101");
    expect(maskIdentifier("linkedin", "linkedin.com/in/jane-doe")).toBe("linkedin.com/in/ja***");
  });

  it("an email also identifies its company domain; formats match the same opt-out", () => {
    expect(identifiersOfField("email", "jane@acme.com").map((i) => i.kind)).toEqual(["email", "domain"]);
    expect(identifiersOfField("notes", "x")).toEqual([]);
    const a = matchHashesOf([{ kind: "phone", value: "+1 212-555-0101" }]);
    const b = matchHashesOf([{ kind: "phone", value: "(212) 5550101" }]);
    expect(a).toEqual(b);
    expect(matchHashesOf([{ kind: "email", value: "bad" }])).toEqual([]);
  });
});

describe("domains (blocked list)", () => {
  it("matches the domain and its subdomains only", () => {
    expect(hostOf("https://WWW.LinkedIn.com/in/x")).toBe("www.linkedin.com");
    expect(hostOf("acme.com/path")).toBe("acme.com");
    expect(hostMatches("www.linkedin.com", "linkedin.com")).toBe(true);
    expect(hostMatches("notlinkedin.com", "linkedin.com")).toBe(false);
    expect(matchingDomain("maps.googleapis.com", ["google.com", "googleapis.com"])).toBe("googleapis.com");
    expect(matchingDomain("example.org", ["google.com"])).toBeNull();
  });
});

describe("field retention", () => {
  const google = { "*": 0, place_id: null, lat: 30, lng: 30 };
  it("reads per-field days with a default", () => {
    expect(retentionDays(google, "place_id")).toBeNull();
    expect(retentionDays(google, "lat")).toBe(30);
    expect(retentionDays(google, "phone")).toBe(0);
    expect(retentionDays({ "*": null }, "email")).toBeNull();
    expect(retentionDays({}, "email")).toBeNull();
  });
});

describe("robots.txt", () => {
  const txt = [
    "User-agent: *",
    "Disallow: /private/",
    "Allow: /private/press/",
    "Disallow: /*.pdf$",
    "",
    "User-agent: PaiCallProspectingBot",
    "User-agent: OtherBot",
    "Disallow: /team",
    "# comment",
  ].join("\n");
  const groups = parseRobots(txt);

  it("uses the group for our agent when there is one", () => {
    expect(robotsAllows(groups, "PaiCallProspectingBot", "/team/jane")).toBe(false);
    expect(robotsAllows(groups, "PaiCallProspectingBot", "/private/x")).toBe(true); // only the named group applies
  });

  it("falls back to *, longest rule wins, Allow wins ties, wildcards and $", () => {
    expect(robotsAllows(groups, "SomeBot", "/private/x")).toBe(false);
    expect(robotsAllows(groups, "SomeBot", "/private/press/2026")).toBe(true);
    expect(robotsAllows(groups, "SomeBot", "/docs/report.pdf")).toBe(false);
    expect(robotsAllows(groups, "SomeBot", "/docs/report.pdf?x=1")).toBe(true);
    expect(robotsAllows(groups, "SomeBot", "/about")).toBe(true);
  });

  it("an empty Disallow or no file allows everything", () => {
    expect(robotsAllows(parseRobots("User-agent: *\nDisallow:"), "X", "/a")).toBe(true);
    expect(robotsAllows([], "X", "/a")).toBe(true);
    expect(robotsAllows(parseRobots("User-agent: *\nDisallow: /"), "X", "/a")).toBe(false);
  });
});
