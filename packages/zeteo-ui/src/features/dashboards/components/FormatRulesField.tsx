import { problemText } from "@/features/dashboards/utils/editing";
import { Button, Input, SearchSelect } from "@kosmeo-ui/react";
import { IconAction } from "@/components/IconAction";
import { useState } from "react";
import {
  cellOf,
  conditionFits,
  MAX_FORMAT_RULES,
  operatorOf,
  operatorsFor,
} from "@/features/dashboards/utils/formatRules";
import {
  faArrowDown,
  faArrowUp,
  faTrash,
} from "@fortawesome/free-solid-svg-icons";
import {
  FORMAT_COLORS,
  type FormatColor,
  type FormatCondition,
  type FormatOperator,
  type FormatRule,
  type FormatValue,
  type ResultColumn,
} from "@/features/dashboards/api/types";

// The editor's own names for the operators: `isNull` is two choices, "is
// empty" and "is not empty".
type Choice = Exclude<FormatOperator, "isNull"> | "empty" | "not_empty";

const CHOICE_LABELS: Record<Choice, string> = {
  eq: "is",
  ne: "is not",
  gt: "is more than",
  gte: "is at least",
  lt: "is less than",
  lte: "is at most",
  between: "is between",
  in: "is one of",
  notIn: "is none of",
  contains: "contains",
  startsWith: "starts with",
  empty: "is empty",
  not_empty: "is not empty",
};

// Dates and timestamps read as moments.
const TIME_LABELS: Partial<Record<Choice, string>> = {
  gt: "is after",
  gte: "is on or after",
  lt: "is before",
  lte: "is on or before",
};

const COLOR_LABELS: Record<FormatColor, string> = {
  red: "Red",
  amber: "Amber",
  green: "Green",
  blue: "Blue",
  grey: "Grey",
};

const choiceLabel = (choice: Choice, type: string) =>
  ((type === "date" || type === "timestamp") && TIME_LABELS[choice]) ||
  CHOICE_LABELS[choice];

const choicesFor = (type: string): Choice[] =>
  operatorsFor(type).flatMap((op): Choice[] =>
    op === "isNull" ? ["empty", "not_empty"] : [op]
  );

const choiceOf = (condition: FormatCondition): Choice => {
  const op = operatorOf(condition);
  if (op !== "isNull") return op;
  return (condition as { isNull: boolean }).isNull ? "empty" : "not_empty";
};

/** The first condition of a new rule on a column of `type`; its value left to fill where there is no sensible one. */
const firstCondition = (type: string): FormatCondition => {
  switch (type) {
    case "number":
      return { lt: 0 };
    case "text":
      return { contains: "" };
    case "date":
    case "timestamp":
      return { lt: "" };
    case "boolean":
      return { eq: true };
    default:
      return { isNull: true };
  }
};

/** `condition` under another operator, keeping its value where it can. */
const withChoice = (
  condition: FormatCondition,
  choice: Choice
): FormatCondition => {
  if (choice === "empty") return { isNull: true };
  if (choice === "not_empty") return { isNull: false };
  const operand = (condition as Record<string, unknown>)[operatorOf(condition)];
  const first: FormatValue = Array.isArray(operand)
    ? (operand[0] ?? "")
    : typeof operand === "boolean" && operatorOf(condition) === "isNull"
      ? ""
      : (operand as FormatValue);
  switch (choice) {
    case "between":
      return { between: [first, ""] };
    case "in":
    case "notIn":
      return { [choice]: first === "" ? [] : [first] } as FormatCondition;
    case "contains":
    case "startsWith":
      return { [choice]: String(first) } as FormatCondition;
    default:
      return { [choice]: first } as FormatCondition;
  }
};

const pad = (n: number) => String(n).padStart(2, "0");

/** An ISO timestamp as a `datetime-local` value in the viewer's zone, as the table shows it. */
const toLocalInput = (iso: string): string => {
  const d = new Date(iso);
  if (iso === "" || Number.isNaN(d.getTime())) return "";
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
    `T${pad(d.getHours())}:${pad(d.getMinutes())}`
  );
};

/** One value as typed, in the column's type: a number, an ISO timestamp, else the text. */
const parseValue = (text: string, type: string): FormatValue => {
  if (type === "number") {
    const n = Number(text);
    return text.trim() === "" || Number.isNaN(n) ? text : n;
  }
  if (type === "timestamp") {
    const d = new Date(text);
    return text === "" || Number.isNaN(d.getTime()) ? text : d.toISOString();
  }
  if (type === "boolean") return text === "true";
  return text;
};

/** One value's field, typed by the column: a number, a date, a moment, true or false, or text. */
const ValueInput = ({
  label,
  type,
  value,
  onChange,
}: {
  label: string;
  type: string;
  value: FormatValue;
  onChange: (value: FormatValue) => void;
}) => {
  if (type === "boolean") {
    const options = [true, false];
    return (
      <SearchSelect<boolean>
        label={label}
        value={typeof value === "boolean" ? value : null}
        options={options}
        getOptionLabel={(o) => (o ? "true" : "false")}
        getOptionKey={(o) => String(o)}
        onSelect={onChange}
      />
    );
  }
  const inputType =
    type === "number"
      ? "number"
      : type === "date"
        ? "date"
        : type === "timestamp"
          ? "datetime-local"
          : "text";
  return (
    <Input
      label={label}
      type={inputType}
      value={type === "timestamp" ? toLocalInput(String(value)) : String(value)}
      maxLength={type === "text" ? 200 : undefined}
      onChange={(e) => onChange(parseValue(e.target.value, type))}
    />
  );
};

/** A list of values, typed separated by commas; kept as typed while it is edited. */
const ListInput = ({
  type,
  values,
  onChange,
}: {
  type: string;
  values: FormatValue[];
  onChange: (values: FormatValue[]) => void;
}) => {
  const [text, setText] = useState(values.join(", "));
  return (
    <Input
      label="Values, separated by commas"
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        onChange(
          e.target.value
            .split(",")
            .map((v) => v.trim())
            .filter((v) => v !== "")
            .slice(0, 50)
            .map((v) => parseValue(v, type))
        );
      }}
    />
  );
};

interface Option<T> {
  value: T;
  label: string;
}

const ROW = "__row__";

interface RuleProps {
  rule: FormatRule;
  index: number;
  count: number;
  columns: ResultColumn[];
  /** The columns the table shows, which a cell rule may paint. */
  shown: string[];
  problems: string[];
  onChange: (rule: FormatRule) => void;
  onMove: (to: number) => void;
  onRemove: () => void;
}

const RuleFields = ({
  rule,
  index,
  count,
  columns,
  shown,
  problems,
  onChange,
  onMove,
  onRemove,
}: RuleProps) => {
  const type = columns.find((c) => c.name === rule.column)?.type;
  const choice = choiceOf(rule.condition);
  const operand = (rule.condition as Record<string, unknown>)[
    operatorOf(rule.condition)
  ];
  const label = `Rule ${index + 1}`;

  const columnOptions: Option<string>[] = columns.map((c) => ({
    value: c.name,
    label: c.name,
  }));
  const choiceOptions: Option<Choice>[] = choicesFor(type ?? "").map((c) => ({
    value: c,
    label: choiceLabel(c, type ?? ""),
  }));
  const targetOptions: Option<string>[] = [
    { value: ROW, label: "The whole row" },
    ...shown.map((name) => ({ value: name, label: `The ${name} cell` })),
  ];
  const colorOptions: Option<FormatColor>[] = FORMAT_COLORS.map((c) => ({
    value: c,
    label: COLOR_LABELS[c],
  }));
  const target = rule.target === "row" ? ROW : cellOf(rule);

  // A rule whose column left the result: say so, and keep what it names.
  const notInResult =
    type === undefined ||
    (rule.target === "cell" && !columns.some((c) => c.name === target));
  const incomplete =
    !notInResult && type !== undefined && !conditionFits(rule.condition, type);

  const setCondition = (condition: FormatCondition) =>
    onChange({ ...rule, condition });

  return (
    <fieldset className="z-fr-rule" aria-label={label}>
      <div className="z-fr-head">
        <span className="z-fr-title">{label}</span>
        <div className="z-fr-actions">
          {index > 0 && (
            <IconAction
              icon={faArrowUp}
              label={`Move rule ${index + 1} up`}
              onClick={() => onMove(index - 1)}
            />
          )}
          {index < count - 1 && (
            <IconAction
              icon={faArrowDown}
              label={`Move rule ${index + 1} down`}
              onClick={() => onMove(index + 1)}
            />
          )}
          <IconAction
            icon={faTrash}
            label={`Remove rule ${index + 1}`}
            onClick={onRemove}
          />
        </div>
      </div>
      <SearchSelect<Option<string>>
        label="When column"
        longDropDown
        value={
          columnOptions.find((o) => o.value === rule.column) ?? {
            value: rule.column,
            label: rule.column,
          }
        }
        options={columnOptions}
        getOptionLabel={(o) => o.label}
        getOptionKey={(o) => o.value}
        onSelect={(o) => {
          if (o.value === rule.column) return;
          const newType = columns.find((c) => c.name === o.value)?.type ?? "";
          onChange({
            ...rule,
            column: o.value,
            condition: firstCondition(newType),
          });
        }}
      />
      {type !== undefined && (
        <SearchSelect<Option<Choice>>
          label="Condition"
          longDropDown
          value={choiceOptions.find((o) => o.value === choice) ?? null}
          options={choiceOptions}
          getOptionLabel={(o) => o.label}
          getOptionKey={(o) => o.value}
          onSelect={(o) => setCondition(withChoice(rule.condition, o.value))}
        />
      )}
      {type !== undefined &&
        (choice === "between" ? (
          <div className="z-fr-pair">
            {[0, 1].map((i) => (
              <ValueInput
                key={i}
                label={i === 0 ? "From" : "To"}
                type={type}
                value={(operand as FormatValue[])[i] ?? ""}
                onChange={(v) => {
                  const pair = [...(operand as FormatValue[])] as [
                    FormatValue,
                    FormatValue,
                  ];
                  pair[i] = v;
                  setCondition({ between: pair });
                }}
              />
            ))}
          </div>
        ) : choice === "in" || choice === "notIn" ? (
          <ListInput
            key={`${rule.column}:${choice}`}
            type={type}
            values={operand as FormatValue[]}
            onChange={(values) =>
              setCondition({ [choice]: values } as FormatCondition)
            }
          />
        ) : choice === "empty" || choice === "not_empty" ? null : (
          <ValueInput
            label="Value"
            type={type}
            value={operand as FormatValue}
            onChange={(v) => setCondition({ [choice]: v } as FormatCondition)}
          />
        ))}
      <SearchSelect<Option<string>>
        label="Colour"
        longDropDown
        value={
          targetOptions.find((o) => o.value === target) ?? {
            value: target,
            label: `The ${target} cell`,
          }
        }
        options={targetOptions}
        getOptionLabel={(o) => o.label}
        getOptionKey={(o) => o.value}
        onSelect={(o) =>
          onChange(
            o.value === ROW
              ? {
                  column: rule.column,
                  condition: rule.condition,
                  target: "row",
                  color: rule.color,
                }
              : {
                  ...rule,
                  target: "cell",
                  targetColumn: o.value === rule.column ? undefined : o.value,
                }
          )
        }
      />
      <SearchSelect<Option<FormatColor>>
        label="In"
        value={colorOptions.find((o) => o.value === rule.color) ?? null}
        options={colorOptions}
        getOptionLabel={(o) => o.label}
        getOptionKey={(o) => o.value}
        renderOption={(o) => (
          <span className="z-fr-color">
            <span className="z-fr-swatch" data-format-color={o.value} />
            {o.label}
          </span>
        )}
        onSelect={(o) => onChange({ ...rule, color: o.value })}
      />
      {notInResult && (
        <p className="z-pe-problem" role="alert">
          {problemText("missing_column")}
        </p>
      )}
      {incomplete && (
        <p className="z-pe-problem" role="alert">
          Give this condition a value of the column&apos;s type.
        </p>
      )}
      {problems.map((p, i) => (
        <p key={i} className="z-pe-problem" role="alert">
          {problemText(p)}
        </p>
      ))}
    </fieldset>
  );
};

/** A new rule over the first column: the whole row, in red. */
const newRule = (columns: ResultColumn[]): FormatRule => {
  const first = columns.find((c) => c.type === "number") ?? columns[0];
  return {
    column: first?.name ?? "",
    condition: firstCondition(first?.type ?? ""),
    target: "row",
    color: "red",
  };
};

/**
 * A table's formatting rules: add, change, reorder and remove them. The
 * first rule that matches colours a row or a cell, a cell's own over its
 * row's, so their order is shown and can be changed.
 */
export const FormatRulesField = ({
  rules,
  columns,
  shown,
  problems,
  onChange,
}: {
  rules: FormatRule[] | undefined;
  columns: ResultColumn[];
  shown: string[];
  /** The server's problems by field; a rule's under `formatRules.<index>`. */
  problems: Record<string, string[]>;
  onChange: (rules: FormatRule[] | undefined) => void;
}) => {
  const list = rules ?? [];
  // Keys follow a rule as it moves, so a list field keeps what was typed.
  const [keys, setKeys] = useState<number[]>(() => list.map((_, i) => i));
  const [nextKey, setNextKey] = useState(list.length);
  const keyOf = (i: number) => keys[i] ?? -1 - i;
  const set = (next: FormatRule[], nextKeys: number[]) => {
    setKeys(nextKeys);
    onChange(next.length > 0 ? next : undefined);
  };

  return (
    <fieldset className="z-pe-checks z-fr">
      <legend>Conditional formatting</legend>
      <p className="z-note z-fr-note">
        The first rule that matches colours a row or a cell; a cell&apos;s own
        rule wins over its row&apos;s.
      </p>
      {list.map((rule, i) => (
        <RuleFields
          key={keyOf(i)}
          rule={rule}
          index={i}
          count={list.length}
          columns={columns}
          shown={shown}
          problems={problems[`formatRules.${i}`] ?? []}
          onChange={(changed) =>
            set(
              list.map((r, j) => (j === i ? changed : r)),
              keys
            )
          }
          onMove={(to) => {
            const next = [...list];
            const nextKeys = list.map((_, j) => keyOf(j));
            [next[i], next[to]] = [next[to]!, next[i]!];
            [nextKeys[i], nextKeys[to]] = [nextKeys[to]!, nextKeys[i]!];
            set(next, nextKeys);
          }}
          onRemove={() =>
            set(
              list.filter((_, j) => j !== i),
              list.map((_, j) => keyOf(j)).filter((_, j) => j !== i)
            )
          }
        />
      ))}
      {list.length < MAX_FORMAT_RULES && columns.length > 0 && (
        <Button
          size="sm"
          variant="secondary"
          fullWidth={false}
          onClick={() => {
            set(
              [...list, newRule(columns)],
              [...list.map((_, j) => keyOf(j)), nextKey]
            );
            setNextKey(nextKey + 1);
          }}
        >
          Add rule
        </Button>
      )}
    </fieldset>
  );
};
