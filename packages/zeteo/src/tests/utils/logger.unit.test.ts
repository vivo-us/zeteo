// @module-tag unit
// @module-tag platform
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { context, trace, TraceFlags } from "@opentelemetry/api";
import { requestIdMixin } from "../../utils/logger.js";

describe("requestIdMixin", () => {
  // Without an SDK the API's context manager is a no-op, which drops the span.
  const manager = new AsyncLocalStorageContextManager().enable();
  beforeAll(() => {
    context.setGlobalContextManager(manager);
  });
  afterAll(() => {
    context.disable();
    manager.disable();
  });

  it("adds nothing outside a request and a trace", () => {
    expect(requestIdMixin()).toEqual({});
  });

  it("adds the active span's trace_id and span_id", () => {
    const span = trace.wrapSpanContext({
      traceId: "0af7651916cd43dd8448eb211c80319c",
      spanId: "b7ad6b7169203331",
      traceFlags: TraceFlags.SAMPLED,
    });
    const mixed = context.with(trace.setSpan(context.active(), span), () =>
      requestIdMixin()
    );
    expect(mixed).toEqual({
      trace_id: "0af7651916cd43dd8448eb211c80319c",
      span_id: "b7ad6b7169203331",
    });
  });
});
