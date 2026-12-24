import { describe, expect, it } from "bun:test";
import { servesDepartment, targetRolesFor } from "./scenarioAudience";

describe("servesDepartment", () => {
  it("serves a tagged scenario only to the departments it names", () => {
    const s = { targetRoles: ["Engineering", "IT"], source: "library" };
    expect(servesDepartment(s, "Engineering")).toBe(true);
    expect(servesDepartment(s, "IT")).toBe(true);
    expect(servesDepartment(s, "HR")).toBe(false);
    expect(servesDepartment(s, "Finance")).toBe(false);
  });

  it("compares department names the way the rest of the app does", () => {
    const s = { targetRoles: ["Customer Support"], source: "ai_generated" };
    expect(servesDepartment(s, "  customer support ")).toBe(true);
  });

  it("keeps a tagged scenario from a learner with no department", () => {
    expect(servesDepartment({ targetRoles: ["IT"] }, null)).toBe(false);
    expect(servesDepartment({ targetRoles: ["IT"] }, "  ")).toBe(false);
  });

  it("serves an empty audience to everyone", () => {
    expect(servesDepartment({ targetRoles: [], source: "ai_generated" }, "HR")).toBe(true);
    expect(servesDepartment({ targetRoles: [], source: "ai_generated" }, null)).toBe(true);
  });

  it("treats an untagged library scenario as universal", () => {
    expect(servesDepartment({ source: "library" }, "Sales")).toBe(true);
  });

  it("withholds an untagged generated scenario, whose audience is unknown", () => {
    expect(servesDepartment({ source: "ai_generated" }, "Sales")).toBe(false);
    expect(servesDepartment({ source: "ai_generated", targetRoles: null }, null)).toBe(false);
  });
});

describe("targetRolesFor", () => {
  it("records the department a scenario was generated for", () => {
    expect(targetRolesFor("Finance")).toEqual(["Finance"]);
    expect(targetRolesFor("  Legal ")).toEqual(["Legal"]);
  });

  it("records no audience when the learner gave no department", () => {
    expect(targetRolesFor(null)).toEqual([]);
    expect(targetRolesFor("")).toEqual([]);
  });
});
