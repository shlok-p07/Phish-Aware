import { NextRequest } from "next/server";
import { ObjectId } from "mongodb";
import { scenariosCollection, attemptsCollection, usersCollection, toObjectId, specDefaults } from "@/db";
import { SubmitAttemptBody, SubmitAttemptResponse } from "@/api-zod";
import { type CueId } from "@/server/cues";
import { gradeAttempt } from "@/server/grading";
import { levelForXp } from "@/server/leveling";
import { computeStreak } from "@/server/streak";
import { applyReviewOutcomes, outcomesForAttempt } from "@/server/reviewSchedule";
import { json, parseResponse, error, requireUserId, withErrorHandling, readJsonBody } from "@/server/http";

export const dynamic = "force-dynamic";

export const POST = withErrorHandling(async (req: NextRequest) => {
  const userId = await requireUserId();
  const body = SubmitAttemptBody.parse(await readJsonBody(req));

  const scenarioId = toObjectId(body.scenarioId);
  if (!scenarioId) {
    return error(400, "Invalid scenario id");
  }

  const scenarios = await scenariosCollection();
  const scenario = await scenarios.findOne({ _id: scenarioId });
  if (!scenario) {
    return error(404, "Scenario not found");
  }
  const users = await usersCollection();
  const user = await users.findOne({ _id: userId });
  if (!user) {
    return error(401, "Not authenticated");
  }
  // The same ownership rule practice/next serves by: the shared library, or
  // content generated for the caller's own organisation. Anything else is
  // reported as not found rather than graded -- grading returns the answer and
  // its explanation, and it is not this caller's material to be scored on.
  const inScope = scenario.orgId == null || (user.orgId != null && scenario.orgId.equals(user.orgId));
  if (!inScope) {
    return error(404, "Scenario not found");
  }

  const graded = gradeAttempt(scenario, body.verdict, body.selectedCues as CueId[], body.confidence);

  const attempts = await attemptsCollection();
  // Read before inserting: once this attempt is stored it would count as its
  // own "earlier" correct answer, and first_catch could never be earned.
  const hadCorrectAttempt =
    (await attempts.findOne({ userId: user._id, correct: true })) !== null;
  // Points are for a scenario's first attempt only. They are what the
  // leaderboard ranks colleagues by, and a scenario could be posted again and
  // again for +15 each time, so the ranking measured persistence at replaying,
  // not judgement. A repeat is still graded, recorded and fed into review --
  // practice resurfaces seen scenarios once someone has worked through the
  // pool, and that practice still counts -- it just earns nothing.
  const repeat =
    (await attempts.findOne({ userId: user._id, scenarioId: scenario._id })) !== null;
  const xpAwarded = repeat ? 0 : graded.xpAwarded;
  const id = new ObjectId();
  await attempts.insertOne({
    _id: id,
    attemptId: id,
    userId: user._id,
    orgId: user.orgId ?? null,
    scenarioId: scenario._id,
    campaignId: null,
    // Persisted as the shared spec's "phish"/"legit" string enum; the wire-level
    // SubmitAttemptInput.verdict stays boolean -- simplest for a 2-choice UI.
    verdict: body.verdict ? "phish" : "legit",
    // What was graded, not the raw request array (see GradedAttempt.selectedCues).
    selectedCues: graded.selectedCues,
    confidence: body.confidence,
    correct: graded.correct,
    missedCues: graded.missedCues,
    falseCues: graded.falseCues,
    caughtCues: graded.caughtCues,
    explanation: graded.explanation,
    calibrationNote: graded.calibrationNote,
    // What was actually credited, so the history adds up to the total.
    xpAwarded,
    // Snapshot server-owned taxonomy from the scenario so adaptive history
    // remains usable even if scenario metadata changes later.
    leversPresent: scenario.emotionalLevers ?? [],
    // Omit rather than write undefined/null for legacy static scenarios; the
    // Mongo enum accepts only real taxonomy values when the field is present.
    ...(scenario.attackType ? { attackType: scenario.attackType } : {}),
    ...specDefaults(),
  });

  // Advance the spaced-review schedule for every red flag, lever and channel
  // this attempt exercised, so the ones they keep missing keep coming back.
  // Never throws -- a schedule write must not cost them the attempt.
  await applyReviewOutcomes(
    user._id,
    user.orgId ?? null,
    outcomesForAttempt({
      correct: graded.correct,
      caughtCues: graded.caughtCues,
      missedCues: graded.missedCues,
      leversPresent: scenario.emotionalLevers ?? [],
      vector: scenario.vector ?? null,
    }),
  );

  const todayIso = new Date().toISOString().slice(0, 10);
  const newStreak = computeStreak(user.lastActiveDate, todayIso, user.streak);

  const badgesEarned: string[] = [];
  const existingBadges = new Set(user.badges);
  if (graded.correct && !hadCorrectAttempt && !existingBadges.has("first_catch")) {
    badgesEarned.push("first_catch");
  }
  if (newStreak >= 7 && !existingBadges.has("week_streak")) {
    badgesEarned.push("week_streak");
  }
  if (graded.caughtCues.includes("sender_domain") && !existingBadges.has("domain_detective")) {
    badgesEarned.push("domain_detective");
  }
  const updatedBadges = [...user.badges, ...badgesEarned.filter((b) => !existingBadges.has(b))];

  // $inc, not a read-modify-write: two submissions in flight together (a double
  // click, two tabs) each read the same starting xp and the second write
  // discarded the first's points.
  const updated = await users.findOneAndUpdate(
    { _id: user._id },
    {
      $inc: { xp: xpAwarded },
      $set: {
        streak: newStreak,
        lastActiveDate: todayIso,
        badges: updatedBadges,
        updatedAt: new Date(),
      },
    },
    { returnDocument: "after" },
  );
  const newXp = updated?.xp ?? user.xp + xpAwarded;
  const oldLevel = levelForXp(newXp - xpAwarded);
  const newLevel = levelForXp(newXp);
  const leveledUp = newLevel !== oldLevel;
  if (updated?.level !== newLevel) {
    await users.updateOne({ _id: user._id }, { $set: { level: newLevel } });
  }

  return json(
    parseResponse(SubmitAttemptResponse, {
      correct: graded.correct,
      correctVerdict: graded.correctVerdict,
      caughtCues: graded.caughtCues,
      missedCues: graded.missedCues,
      falseCues: graded.falseCues,
      explanation: graded.explanation,
      calibrationNote: graded.calibrationNote,
      xpAwarded,
      repeat,
      totalXp: newXp,
      level: newLevel,
      leveledUp,
      streak: newStreak,
      badgesEarned,
    }),
  );
});
