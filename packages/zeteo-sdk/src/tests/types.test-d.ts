import { createZeteoClient, paginate } from "../index.js";
import { describe, expectTypeOf, it } from "vitest";
import type {
  ColumnType,
  ListOptions,
  MetricQuery,
  Page,
  Query,
  QueryResult,
  TableQuery,
  ZeteoCalls,
  ZeteoClient,
  ZeteoClientOptions,
  ExportInterruptedError,
  QueryRefusedError,
  ZeteoError,
} from "../index.js";

describe("public types", () => {
  it("createZeteoClient takes options and returns a ZeteoClient", () => {
    expectTypeOf(createZeteoClient)
      .parameter(0)
      .toEqualTypeOf<ZeteoClientOptions>();
    expectTypeOf(createZeteoClient).returns.toEqualTypeOf<ZeteoClient>();
  });

  it("a client is its calls plus withToken, start and stop", () => {
    expectTypeOf<ZeteoClient>().toExtend<ZeteoCalls>();
    expectTypeOf<ZeteoClient["withToken"]>().toEqualTypeOf<
      (token: string) => ZeteoCalls
    >();
    expectTypeOf<ZeteoClient["start"]>().toEqualTypeOf<() => Promise<void>>();
    expectTypeOf<ZeteoClient["stop"]>().toEqualTypeOf<() => Promise<void>>();
  });

  it("the options need either a handler or a Redis connection and key", () => {
    expectTypeOf<ZeteoClientOptions>().toHaveProperty("url");
    expectTypeOf<ZeteoClientOptions>().toHaveProperty("tereoUrl");
    expectTypeOf<ZeteoClientOptions>().toHaveProperty("clientId");
    expectTypeOf<ZeteoClientOptions>().toHaveProperty("clientSecret");
    expectTypeOf<
      Extract<ZeteoClientOptions, { handler: unknown }>
    >().not.toBeAny();
    expectTypeOf<
      Extract<ZeteoClientOptions, { requestHandlerKey: string }>
    >().not.toBeNever();
  });

  it("query.run takes a Query and resolves to a QueryResult", () => {
    expectTypeOf<ZeteoClient["query"]["run"]>()
      .parameter(0)
      .toEqualTypeOf<Query>();
    expectTypeOf<
      ZeteoClient["query"]["run"]
    >().returns.resolves.toEqualTypeOf<QueryResult>();
  });

  it("a query is a table query or a metric query", () => {
    expectTypeOf<Query>().toEqualTypeOf<TableQuery | MetricQuery>();
    expectTypeOf<MetricQuery["metrics"]>().toEqualTypeOf<string[]>();
    expectTypeOf<QueryResult["rows"]>().toEqualTypeOf<unknown[][]>();
    expectTypeOf<
      QueryResult["columns"][number]["type"]
    >().toEqualTypeOf<ColumnType>();
  });

  it("a query without a source is refused", () => {
    // @ts-expect-error `source` is required
    const query: MetricQuery = { metrics: ["revenue"] };
    expectTypeOf(query).not.toBeAny();
  });

  it("paginate yields the items of a list call's pages", () => {
    type Item = { id: string };
    expectTypeOf(paginate<Item, ListOptions>).returns.toEqualTypeOf<
      AsyncGenerator<Item>
    >();
    expectTypeOf<Page<Item>["next_cursor"]>().toEqualTypeOf<string | null>();
  });

  it("the errors keep their fields", () => {
    expectTypeOf<ZeteoError["status"]>().toEqualTypeOf<number | null>();
    expectTypeOf<ZeteoError["code"]>().toEqualTypeOf<string>();
    expectTypeOf<QueryRefusedError>().toExtend<ZeteoError>();
    expectTypeOf<QueryRefusedError["suggestions"]>().toEqualTypeOf<string[]>();
    expectTypeOf<ExportInterruptedError["rowsRead"]>().toEqualTypeOf<number>();
  });
});
