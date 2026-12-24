/**
 * Who a practice scenario is written for.
 *
 * A scenario's `targetRoles` names the departments it is meant for. Without
 * this check the practice pool was one shared shelf per vector, so a scenario
 * generated for an engineer (repository access, staging credentials) was served
 * to someone in HR or Sales, and the static library's help-desk and developer
 * scenarios reached every department. Picking a department in onboarding
 * appeared to change nothing.
 *
 * The rules:
 *   - targetRoles lists departments: serve only to those, compared the way
 *     department names are compared everywhere else (trimmed, case-insensitive;
 *     see src/server/departments.ts).
 *   - targetRoles is empty: written for anyone.
 *   - targetRoles is absent: a library scenario is universal, but an
 *     AI-generated one predates audience tagging. It was written for *some*
 *     department and nothing records which, so it is not served. It stays in the
 *     collection because attempts still reference it, and the background
 *     top-up replaces it with material generated for the learner's own
 *     department.
 */

export interface AudienceFields {
  targetRoles?: readonly string[] | null;
  source?: string;
}

function departmentKey(department: string | null | undefined): string | null {
  const key = department?.trim().toLowerCase();
  return key ? key : null;
}

/** The targetRoles to stamp on a scenario generated for this department. */
export function targetRolesFor(department: string | null | undefined): string[] {
  const trimmed = department?.trim();
  return trimmed ? [trimmed] : [];
}

/** Whether this scenario may be served to a learner in this department. */
export function servesDepartment(
  scenario: AudienceFields,
  department: string | null | undefined,
): boolean {
  const roles = scenario.targetRoles;
  if (roles == null) return scenario.source !== "ai_generated";
  if (roles.length === 0) return true;
  const key = departmentKey(department);
  if (key === null) return false;
  return roles.some((role) => departmentKey(role) === key);
}
