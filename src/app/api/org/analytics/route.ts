import { usersCollection } from "@/db";
import { computeMemberStats, riskLevelForAccuracy } from "@/server/orgAnalytics";
import { json, requireOrgAdmin, withErrorHandling } from "@/server/http";
import { percent } from "@/lib/utils";

export const dynamic = "force-dynamic";

export const GET = withErrorHandling(async () => {
  const admin = await requireOrgAdmin();
  const users = await usersCollection();
  const members = await users.find({ orgId: admin.orgId }).toArray();
  const active = members.filter((m) => m.status === "active");
  const stats = await computeMemberStats(active.map((m) => m._id));

  const perMember = active.map((m) => {
    const s = stats.get(m._id.toString())!;
    return {
      name: m.name,
      // Whole numbers, because that is what the contract declares and what an
      // admin dashboard should show. Banding uses the precise value so a member
      // just under a boundary is not rounded across it.
      accuracy: Math.round(s.accuracy),
      risk: riskLevelForAccuracy(s.accuracy, s.totalAttempts),
    };
  });

  const n = active.length || 1;
  // Accuracy is averaged over people who have practised. Someone with no
  // attempts has no accuracy, not 0% of it: averaging them in showed an org
  // where two people practised at 90% as 18%. Their absence is what
  // participationRate reports, and they still count as at-risk below.
  const practised = active.map((m) => (stats.get(m._id.toString())?.totalAttempts ?? 0) > 0);
  const meanOfPractised = (rows: { accuracy: number }[], flags: boolean[]) => {
    const scored = rows.filter((_, i) => flags[i]);
    return scored.length === 0
      ? 0
      : Math.round(scored.reduce((sum, m) => sum + m.accuracy, 0) / scored.length);
  };
  const avgAccuracy = meanOfPractised(perMember, practised);
  const atRisk = perMember.filter((m) => m.risk === "high").length;
  const riskBands = {
    low: perMember.filter((m) => m.risk === "low").length,
    medium: perMember.filter((m) => m.risk === "medium").length,
    high: perMember.filter((m) => m.risk === "high").length,
  };
  // Lesson-completion isn't tracked anywhere in the app yet (only practice
  // attempts are) -- "participation rate" (has this member logged at least
  // one practice attempt?) is the honest real-data proxy for engagement,
  // rather than fabricating a lesson-completion number with no backing data.
  const participationRate = percent(
    active.filter((m) => (stats.get(m._id.toString())?.totalAttempts ?? 0) > 0).length / n,
  );

  // Grouped by department so an admin can see where the risk actually sits.
  // An org-wide average hides the case this product exists for: one department
  // handling invoices at 40% while the org sits at a comfortable 80%. Members
  // with no department assigned are kept as their own group rather than
  // dropped, so the numbers still reconcile with activeCount.
  const byDepartment = new Map<
    string | null,
    { accuracy: number; risk: string; practised: boolean }[]
  >();
  active.forEach((m, i) => {
    const key = m.department ?? null;
    const group = byDepartment.get(key) ?? [];
    group.push({ ...perMember[i]!, practised: practised[i]! });
    byDepartment.set(key, group);
  });
  const perDepartment = [...byDepartment.entries()]
    .map(([department, group]) => ({
      department,
      memberCount: group.length,
      avgAccuracy: meanOfPractised(group, group.map((m) => m.practised)),
      atRisk: group.filter((m) => m.risk === "high").length,
    }))
    // Worst first: the point of the breakdown is to surface where to intervene.
    .sort((a, b) => a.avgAccuracy - b.avgAccuracy);

  return json({
    avgAccuracy,
    activeCount: active.length,
    atRisk,
    riskBands,
    participationRate,
    perMember,
    perDepartment,
  });
});
