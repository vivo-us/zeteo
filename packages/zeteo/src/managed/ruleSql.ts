import { DEFAULT_CALENDAR, type Calendar } from "../calendar/calendar.js";
import { postgresDialect } from "../adapters/sql/dialects/postgres.js";
import { QueryError, rowRuleUnavailable } from "../engine/errors.js";
import { compileRuleCondition } from "../adapters/sql/compile.js";
import { resolveRuleFilter } from "../adapters/sql/plan.js";
import type { RowRule } from "../row-rules/resolve.js";
import { sql, type RawBuilder } from "kysely";

/**
 * A resolved row rule as a SQL condition on a managed table (Postgres only),
 * rendered by the planner's own compiler so a write reaches the rows a read
 * does; every value is a bound parameter. `undefined` (every row) is `true`;
 * a rule that keeps no row is `"never"`; one that cannot be applied is
 * `"unavailable"`, and the caller refuses the write. Relative dates read the
 * calendar and `now` given, else the default calendar and the present.
 */
export const ruleCondition = (
  rule: RowRule | undefined,
  alias?: string,
  context: { now?: Date; calendar?: Calendar } = {}
): RawBuilder<boolean> | "never" | "unavailable" => {
  if (rule === undefined) return sql<boolean>`true`;
  if (rule.kind === "never") return "never";
  if (rule.kind === "unavailable") return "unavailable";
  try {
    const filter = resolveRuleFilter(
      rule,
      context.now ?? new Date(),
      context.calendar ?? DEFAULT_CALENDAR
    );
    return sql<boolean>`${compileRuleCondition(filter, postgresDialect, alias)}`;
  } catch (err) {
    if (err instanceof QueryError) return "unavailable";
    throw err;
  }
};

/**
 * `ruleCondition` for a write or a row read: the condition, or `"never"`; a
 * rule that cannot be applied throws `row_rule_unavailable` (503 when Tereo
 * could not say who is below the caller, else 409), so nothing runs
 * unfiltered.
 */
export const reachCondition = (
  rule: RowRule | undefined,
  table: string,
  alias: string | undefined,
  context: { now: Date; calendar: Calendar }
): RawBuilder<boolean> | "never" => {
  const condition = ruleCondition(rule, alias, context);
  if (condition === "unavailable") {
    throw rowRuleUnavailable(
      table,
      [],
      rule?.kind === "unavailable" ? rule.reason : undefined
    );
  }
  return condition;
};
