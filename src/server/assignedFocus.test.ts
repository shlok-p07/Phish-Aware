import { beforeEach, describe, expect, it } from "bun:test";
import { ObjectId } from "mongodb";
import { fakeDbState, installMongoMock, resetFakeDbState } from "@/test/mock-mongo";

await installMongoMock();

const { activeFocusFor } = await import("./assignedFocus");

const ORG = new ObjectId();
const OTHER_ORG = new ObjectId();
const ME = new ObjectId();

const DAY = 24 * 60 * 60 * 1000;
const ASSIGNED_AT = new Date(Date.now() - 10 * DAY);

function campaign(
  focus: unknown,
  orgId = ORG,
  extra: Record<string, unknown> = { requiredScenarios: 2 },
) {
  const id = new ObjectId();
  fakeDbState.campaigns.push({ _id: id, campaignId: id, orgId, name: "C", focus, ...extra });
  return id;
}

function assign(campaignId: ObjectId, orgId = ORG, userId = ME) {
  const id = new ObjectId();
  fakeDbState.assignments.push({
    _id: id,
    assignmentId: id,
    campaignId,
    userId,
    orgId,
    createdAt: ASSIGNED_AT,
  });
}

/** One attempt by ME, after the assignment, on a scenario with these properties. */
function practised(vector: string, difficulty: number) {
  const scenarioId = new ObjectId();
  fakeDbState.scenarios.push({ _id: scenarioId, vector, difficulty, cues: [] });
  fakeDbState.attempts.push({
    _id: new ObjectId(),
    userId: ME,
    orgId: ORG,
    scenarioId,
    createdAt: new Date(Date.now() - DAY),
  });
}

const focus = (minDifficulty: number, vectors: string[] = []) => ({
  vectors,
  minDifficulty,
  cues: [],
});

describe("activeFocusFor", () => {
  beforeEach(() => {
    resetFakeDbState();
  });

  it("returns nothing for somebody with no organisation", async () => {
    expect(await activeFocusFor(ME, null)).toBeNull();
  });

  it("returns nothing when nothing is assigned", async () => {
    expect(await activeFocusFor(ME, ORG)).toBeNull();
  });

  it("returns nothing when the assigned campaign asks for nothing specific", async () => {
    assign(campaign(null));

    expect(await activeFocusFor(ME, ORG)).toBeNull();
  });

  it("returns the focus of an assigned campaign", async () => {
    assign(campaign(focus(4, ["email"])));

    expect(await activeFocusFor(ME, ORG)).toEqual(focus(4, ["email"]));
  });

  it("picks the most demanding of several, so the harder floor satisfies both", async () => {
    assign(campaign(focus(2)));
    assign(campaign(focus(5)));
    assign(campaign(focus(3)));

    // Serving the easier one would leave the harder campaign stuck.
    expect((await activeFocusFor(ME, ORG))?.minDifficulty).toBe(5);
  });

  it("ignores another organisation's campaign", async () => {
    assign(campaign(focus(5, ["web"]), OTHER_ORG), OTHER_ORG);

    expect(await activeFocusFor(ME, ORG)).toBeNull();
  });

  it("ignores somebody else's assignment", async () => {
    assign(campaign(focus(5)), ORG, new ObjectId());

    expect(await activeFocusFor(ME, ORG)).toBeNull();
  });

  // A finished campaign used to steer practice for good: one completed level-4
  // campaign held a learner at level 4 and overrode the adaptive level forever.
  it("stops steering once the assignment is completed", async () => {
    assign(campaign(focus(4, ["email"])));
    practised("email", 4);
    practised("email", 5);

    expect(await activeFocusFor(ME, ORG)).toBeNull();
  });

  it("keeps steering while the assignment is only partly done", async () => {
    assign(campaign(focus(4, ["email"])));
    practised("email", 4);
    // Wrong channel: does not count toward an email campaign.
    practised("sms", 5);

    expect(await activeFocusFor(ME, ORG)).toEqual(focus(4, ["email"]));
  });

  it("keeps steering an overdue assignment, which is still owed", async () => {
    assign(campaign(focus(3), ORG, { requiredScenarios: 2, dueDate: new Date(Date.now() - DAY) }));

    expect(await activeFocusFor(ME, ORG)).toEqual(focus(3));
  });

  it("falls back to the next open campaign when the hardest is done", async () => {
    assign(campaign(focus(5), ORG, { requiredScenarios: 1 }));
    assign(campaign(focus(2), ORG, { requiredScenarios: 3 }));
    practised("email", 5);

    expect((await activeFocusFor(ME, ORG))?.minDifficulty).toBe(2);
  });
});
