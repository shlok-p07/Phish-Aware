import { ObjectId } from "mongodb";
import { toObjectId } from "@/db/objectId";
import { NextRequest } from "next/server";
import { scenariosCollection, usersCollection, surveyResponsesCollection, specDefaults } from "@/db";
import {
  SubmitOnboardingQuizBody,
  SubmitOnboardingQuizResponse,
} from "@/api-zod";
import { levelForAwarenessScore, minimumXpForLevel } from "@/server/leveling";
import { predictAwareness } from "@/server/mlClient";
import {
  ONBOARDING_SURVEY_KEY,
  ONBOARDING_SURVEY_VERSION,
} from "@/lib/onboarding-survey";
import { json, parseResponse, requireUserId, withErrorHandling, readJsonBody } from "@/server/http";

export const dynamic = "force-dynamic";

export const POST = withErrorHandling(async (req: NextRequest) => {
  const userId = await requireUserId();
  const body = SubmitOnboardingQuizBody.parse(await readJsonBody(req));
  // Only the scenarios this submission actually answers. Reading the whole
  // collection to resolve a dozen ids grew with the generated pool on every
  // onboarding submit.
  //
  // Each question counts once, and only diagnostic questions count. The score
  // sets a starting level, and it used to accept anything: five copies of one
  // known practice phish scored 5 of 5 and placed the caller as advanced.
  const firstAnswers = new Map<string, boolean>();
  for (const a of body.answers) {
    if (!firstAnswers.has(a.scenarioId)) firstAnswers.set(a.scenarioId, a.verdict);
  }
  const answered = [...firstAnswers.keys()]
    .map(toObjectId)
    .filter((id): id is ObjectId => id !== null);
  const scenarios = answered.length
    ? await (await scenariosCollection())
        .find({ _id: { $in: answered }, isOnboarding: true })
        .toArray()
    : [];
  const scenarioMap = new Map(scenarios.map((s) => [s._id.toString(), s]));

  let correctCount = 0;
  for (const [scenarioId, verdict] of firstAnswers) {
    const scenario = scenarioMap.get(scenarioId);
    if (scenario && scenario.isPhish === verdict) {
      correctCount++;
    }
  }
  const totalCount = firstAnswers.size;
  const accuracy = totalCount > 0 ? correctCount / totalCount : 0;

  // The ML score selects both the initial level and generated-scenario
  // difficulty. Diagnostic accuracy remains the resilient fallback.
  let phishingAwarenessScore = accuracy;
  let phishingAwarenessModelVersion = "diagnostic-accuracy-v0";
  let phishingAwarenessComputedAt = new Date();

  // The intro survey arrives as a feature vector (see src/lib/onboarding-survey.ts).
  // department/workType are denormalized out of it because the scenario
  // generator reads them on every practice request.
  const features = body.features ?? null;

  // Model inference is an enhancement, never a gate on onboarding. A missing
  // artifact, deployment outage, timeout, or invalid response falls back to
  // the deterministic diagnostic accuracy users received before ML existed.
  if (features) {
    try {
      const prediction = await predictAwareness(features, accuracy);
      phishingAwarenessScore = prediction.awareness_score;
      phishingAwarenessModelVersion = prediction.model_version;
      phishingAwarenessComputedAt = new Date();
    } catch (cause) {
      console.warn(
        "Awareness prediction unavailable; using diagnostic accuracy",
        cause,
      );
    }
  }

  const placedLevel = levelForAwarenessScore(phishingAwarenessScore);
  // Existing gameplay promotes users from XP thresholds. Initializing XP at
  // the assigned level's floor prevents the first attempt from demoting them.
  const startingXp = minimumXpForLevel(placedLevel);

  const users = await usersCollection();

  // An org that invites someone into a department has made an administrative
  // assignment, and the employee is not the one who gets to revise it. The
  // survey hides the department question when the org pinned one, but that is a
  // client-side courtesy: the request body still carries whatever the caller put
  // there. Department decides which attack types a trainee is drilled on and
  // which colleagues they are ranked against, so honouring a self-reported
  // override would let an employee opt out of their own department's reporting
  // and read another department's leaderboard. Self-signup users, who have no
  // org to assign them, keep answering for themselves.
  const assigned = await users.findOne(
    { _id: userId },
    { projection: { orgId: 1, department: 1, onboardingCompleted: 1, level: 1 } },
  );
  // Placement happens once. A retake still records its answers and refreshes
  // the awareness score, but it used to overwrite xp with the new level's
  // floor, so somebody at 2000 XP who retook the diagnostic dropped to 400 --
  // or anyone could jump to an advanced floor by resubmitting.
  const firstCompletion = assigned?.onboardingCompleted !== true;
  const level = firstCompletion
    ? placedLevel
    : ((assigned?.level ?? placedLevel) as typeof placedLevel);
  const orgAssignedDepartment =
    assigned?.orgId != null && assigned.department != null
      ? assigned.department
      : null;

  await users.updateOne(
    { _id: userId },
    {
      $set: {
        ...(firstCompletion ? { xp: startingXp, level } : {}),
        onboardingCompleted: true,
        phishingAwarenessScore,
        phishingAwarenessModelVersion,
        phishingAwarenessComputedAt,
        // Absent only if a client submits the diagnostic without the survey.
        // Leave the stored values alone rather than clearing a department the
        // org pinned to the invitation.
        ...(features
          ? {
              surveyFeatures: features,
              department: orgAssignedDepartment ?? features.department,
              workType: features.work_mode,
            }
          : {}),
      },
    },
  );

  // Keep the submission itself, not just the vector it reduced to. Without this
  // the answers behind somebody's starting level were gone the moment the user
  // document was next written, so a score could never be explained or audited.
  // Append-only and best-effort: onboarding must not fail over a history write.
  if (features) {
    try {
      const responses = await surveyResponsesCollection();
      const id = new ObjectId();
      await responses.insertOne({
        _id: id,
        surveyResponseId: id,
        surveyKey: ONBOARDING_SURVEY_KEY,
        surveyVersion: ONBOARDING_SURVEY_VERSION,
        purpose: "onboarding_baseline",
        userId,
        orgId: assigned?.orgId ?? null,
        answers: Object.entries(features).map(([questionKey, value]) => ({ questionKey, value })),
        derivedSignals: { ...features },
        // Stored 0-100 to match the validator's range; the score is a fraction.
        baselineRiskContribution: Math.round(phishingAwarenessScore * 100),
        completedAt: phishingAwarenessComputedAt,
        ...specDefaults(),
      });
    } catch (cause) {
      console.error("[onboarding] failed to record survey response", cause);
    }
  }

  return json(
    parseResponse(SubmitOnboardingQuizResponse, {
      level,
      correctCount,
      totalCount,
    }),
  );
});
