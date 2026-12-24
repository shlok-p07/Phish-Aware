import { ObjectId } from "mongodb";
import {
  assignmentsCollection,
  attemptsCollection,
  campaignsCollection,
  scenariosCollection,
  type CampaignFocus,
} from "@/db";
import { completedLessonIds } from "./lessonCompletion";
import { assignmentProgress } from "./trainingProgress";

/**
 * The focus of this member's most demanding open assignment, if any.
 *
 * Practice used to ignore assignments entirely: an admin could require training
 * on lookalike domains and the engine would keep serving whatever the pool
 * offered, so meeting the requirement was luck. This is what connects the two.
 *
 * "Most demanding" rather than "most recent": when somebody has two open
 * campaigns, serving the harder floor satisfies both, whereas serving the easier
 * one leaves the other stuck.
 *
 * "Open" means not completed, judged by the same assignmentProgress the
 * learner's and the admin's training views use, so all three agree on when an
 * assignment is done. It used to read every assignment ever made, so one
 * finished level-4 campaign held a learner at level 4 and on its red flags for
 * good, overriding the adaptive level. Overdue still steers: a missed deadline
 * is still owed.
 */
export async function activeFocusFor(
  userId: ObjectId,
  orgId: ObjectId | null,
): Promise<CampaignFocus | null> {
  if (!orgId) {
    return null;
  }
  const assignments = await (await assignmentsCollection())
    .find({ userId, orgId }, { projection: { campaignId: 1, createdAt: 1 } })
    .toArray();
  if (assignments.length === 0) {
    return null;
  }
  const campaigns = await (await campaignsCollection())
    .find({ _id: { $in: assignments.map((a) => a.campaignId) }, orgId })
    .toArray();
  const focused = campaigns.filter(
    (c): c is typeof c & { focus: CampaignFocus } => c.focus !== null && c.focus !== undefined,
  );
  if (focused.length === 0) {
    return null;
  }

  // Only now, with a focus that could steer, is it worth reading what was
  // practised: most learners have no focused assignment at all.
  const attemptRows = await (await attemptsCollection())
    .find({ userId }, { projection: { scenarioId: 1, createdAt: 1 } })
    .toArray();
  const scenarioIds = [...new Set(attemptRows.map((a) => a.scenarioId.toString()))].map(
    (id) => new ObjectId(id),
  );
  const scenarioRows = scenarioIds.length
    ? await (await scenariosCollection())
        .find({ _id: { $in: scenarioIds } }, { projection: { vector: 1, difficulty: 1, cues: 1 } })
        .toArray()
    : [];
  const byScenario = new Map(scenarioRows.map((s) => [s._id.toString(), s]));
  const attempts = attemptRows.map((a) => {
    const scenario = byScenario.get(a.scenarioId.toString());
    return {
      createdAt: a.createdAt,
      vector: scenario?.vector,
      difficulty: scenario?.difficulty,
      cues: (scenario?.cues ?? []).map((c) => c.type),
    };
  });
  const readLessons = await completedLessonIds(userId);
  const now = new Date();

  const open = focused.filter((campaign) => {
    const lessonIds = campaign.lessonIds ?? [];
    // A campaign can be assigned to the same person more than once; it stays
    // open while any of those assignments is unfinished.
    return assignments
      .filter((a) => a.campaignId.equals(campaign._id))
      .some(
        (a) =>
          assignmentProgress({
            assignedAt: a.createdAt,
            requiredScenarios: campaign.requiredScenarios ?? 0,
            dueDate: campaign.dueDate ?? null,
            attempts,
            focus: campaign.focus,
            requiredLessons: lessonIds.length,
            completedLessons: lessonIds.filter((id) => readLessons.has(String(id))).length,
            now,
          }).status !== "completed",
      );
  });
  if (open.length === 0) {
    return null;
  }
  return open
    .map((c) => c.focus)
    .reduce((best, f) => (f.minDifficulty > best.minDifficulty ? f : best));
}
