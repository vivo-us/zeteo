import { describe, expect, it } from "vitest";
import {
  changeOf,
  columnProblems,
  fromColumn,
  allowedValues,
  newDraft,
  retyped,
  tableProblems,
  toDefinition,
  type ColumnDraft,
} from "./managedDesign";

const draft = (over: Partial<ColumnDraft> = {}): ColumnDraft => ({
  ...newDraft("k"),
  name: "status",
  ...over,
});

describe("columnProblems", () => {
  it.each(["id", "version", "created_at", "updated_at"])(
    "refuses the system column name %s",
    (name) => {
      expect(columnProblems(draft({ name })).name).toMatch(/system column/);
    }
  );

  it("refuses a name with __load_ or the wrong shape", () => {
    expect(columnProblems(draft({ name: "a__load_b" })).name).toBeDefined();
    expect(columnProblems(draft({ name: "Status" })).name).toBeDefined();
    expect(columnProblems(draft({ name: "status" })).name).toBeUndefined();
  });

  it("refuses allowed values on anything but a text column", () => {
    const number = draft({ type: "number", enumText: "a\nb" });
    expect(columnProblems(number).enum).toMatch(/text column/);
    expect(columnProblems({ ...number, type: "text" }).enum).toBeUndefined();
  });

  it("drops allowed values when a column is retyped", () => {
    const text = draft({ enumText: "open\nwon" });
    expect(retyped(text, "number").enumText).toBe("");
    expect(retyped(text, "text").enumText).toBe("open\nwon");
  });

  it("checks allowed values for repeats and length", () => {
    expect(columnProblems(draft({ enumText: "a\na" })).enum).toMatch(/twice/);
    expect(columnProblems(draft({ enumText: "x".repeat(201) })).enum).toMatch(
      /200/
    );
  });

  it("checks a default against the type and the allowed values", () => {
    const number = draft({
      type: "number",
      defaultKind: "value",
      defaultValue: "abc",
    });
    expect(columnProblems(number).default).toBeDefined();
    expect(
      columnProblems({ ...number, defaultValue: "12.5" }).default
    ).toBeUndefined();
    const text = draft({
      enumText: "open\nwon",
      defaultKind: "value",
      defaultValue: "lost",
    });
    expect(columnProblems(text).default).toMatch(/allowed values/);
    expect(
      columnProblems({ ...text, defaultValue: "won" }).default
    ).toBeUndefined();
  });

  it("offers a now default only to dates and a uuid default only to a uuid", () => {
    expect(retyped(draft({ defaultKind: "now" }), "text").defaultKind).toBe(
      "none"
    );
    expect(retyped(draft({ defaultKind: "uuid" }), "date").defaultKind).toBe(
      "none"
    );
    expect(
      retyped(draft({ defaultKind: "now" }), "timestamp").defaultKind
    ).toBe("now");
  });
});

describe("tableProblems", () => {
  it("refuses an identity key that is not a number and a uuid key that is not a uuid", () => {
    const text = draft({ key: "a", name: "ref" });
    expect(tableProblems("deals", [text], "a", "identity").keyStrategy).toMatch(
      /number key/
    );
    expect(tableProblems("deals", [text], "a", "uuid").keyStrategy).toMatch(
      /uuid key/
    );
    expect(
      tableProblems("deals", [text], "a", "supplied").keyStrategy
    ).toBeUndefined();
    const number = draft({ key: "a", name: "n", type: "number" });
    expect(
      tableProblems("deals", [number], "a", "identity").keyStrategy
    ).toBeUndefined();
  });

  it("refuses a key that is a boolean or date column", () => {
    const flag = draft({ key: "a", name: "flag", type: "boolean" });
    expect(tableProblems("deals", [flag], "a", "supplied").primaryKey).toMatch(
      /text, number or uuid/
    );
  });

  it("finds repeated column names and a bad table name", () => {
    const a = draft({ key: "a", name: "x" });
    const b = draft({ key: "b", name: "x" });
    const found = tableProblems("Deals", [a, b], null, "identity");
    expect(found.name).toBeDefined();
    expect(found.columns.b?.name).toMatch(/Another column/);
  });
});

describe("what is sent", () => {
  it("builds a column's definition with its default and allowed values", () => {
    expect(
      toDefinition(
        draft({
          nullable: false,
          defaultKind: "value",
          defaultValue: "open",
          enumText: "open\n won \n",
          description: " State ",
        })
      )
    ).toEqual({
      name: "status",
      type: "text",
      nullable: false,
      unique: false,
      default: { value: "open" },
      enum: ["open", "won"],
      description: "State",
    });
  });

  // A column that already has three values, as its dialog opens.
  const existing = () =>
    fromColumn({
      id: "c",
      name: "status",
      type: "text",
      nativeType: "text",
      nullable: true,
      position: 1,
      isPrimaryKey: false,
      description: null,
      missingSince: null,
      originalName: null,
      managed: {
        type: "text",
        unique: false,
        default: null,
        enumValues: ["open", "won", "lost"],
      },
    });
  const entries = (d: ColumnDraft, over: Record<string, object>) => ({
    ...d,
    enumKept: d.enumKept.map((e) => ({ ...e, ...over[e.value] })),
  });

  it("sends only what a change touched", () => {
    const was = existing();
    expect(changeOf(was, was)).toEqual({});
    expect(changeOf(was, { ...was, name: "state" })).toEqual({ name: "state" });
  });

  it("sends enumRenames only for an explicit rename", () => {
    const was = existing();
    expect(changeOf(was, entries(was, { lost: { rename: "closed" } }))).toEqual(
      {
        enum: ["open", "won", "closed"],
        enumRenames: { lost: "closed" },
      }
    );
  });

  it("never infers a rename: a shift, or a removal plus an addition, sends none", () => {
    const was = existing();
    // [open, won, lost] to [won, lost, new]: open removed, new added.
    const shifted = {
      ...entries(was, { open: { removed: true } }),
      enumText: "new",
    };
    expect(allowedValues(shifted)).toEqual(["won", "lost", "new"]);
    expect(changeOf(was, shifted)).toEqual({ enum: ["won", "lost", "new"] });
    // lost removed and closed added.
    const swapped = {
      ...entries(was, { lost: { removed: true } }),
      enumText: "closed",
    };
    expect(changeOf(was, swapped)).toEqual({ enum: ["open", "won", "closed"] });
  });

  it("removes the limit when every value is removed", () => {
    const was = existing();
    expect(
      changeOf(
        was,
        entries(was, {
          open: { removed: true },
          won: { removed: true },
          lost: { removed: true },
        })
      )
    ).toEqual({ enum: null });
  });

  it("removes a default with null", () => {
    const was = draft({ defaultKind: "value", defaultValue: "x" });
    expect(changeOf(was, { ...was, defaultKind: "none" })).toEqual({
      default: null,
    });
  });
});
