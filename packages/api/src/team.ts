import { PLAN_LIMITS } from "./plan-limits.js";
import type { User } from "./types.js";

export function teamEmail(user: User) {
  return user.needs_email_check ? null : user.email.trim().toLowerCase();
}

// The project creator always occupies the first seat. Rank before filtering by
// the caller, so downgrades suspend newer assignments without destroying them.
const seats = `CASE u.plan
  WHEN 'team' THEN ${PLAN_LIMITS.team.teamMembers}
  WHEN 'cloud' THEN ${PLAN_LIMITS.cloud.teamMembers}
  ELSE ${PLAN_LIMITS.community.teamMembers} END`;

const members = `
  SELECT lower(trim(r.email)) AS address, r.role, ${seats} AS seats,
         row_number() OVER (ORDER BY r.created_at, r.rowid) AS position
  FROM project_roles r JOIN users u ON u.id = p.user_id
  WHERE r.project_id = p.id AND r.role <> 'viewer'
    AND lower(trim(r.email)) <> lower(trim(u.email))`;

// Use with projects aliased to p. Bind the caller's verified teamEmail.
export const activeRole = `(SELECT role FROM (${members})
  WHERE address = ? AND (seats < 0 OR position < seats))`;

export const roomForMember = `(${seats} < 0 OR
  (SELECT count(*) FROM (${members})) + 1 < ${seats})`;
