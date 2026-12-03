// @module-tag unit
// @module-tag platform
import { exporterConfigured, isHealthProbe } from "../../telemetry/index.js";
import type { Span } from "@opentelemetry/api";
import { describe, expect, it } from "vitest";
import {
  redactClientSpan,
  redactHttpSpan,
  redactUrl,
  redisStatement,
} from "../../telemetry/redact.js";

/** A span that keeps the attributes set on it, as the SDK's do. */
const spanWith = (attributes: Record<string, string>) => {
  const span = {
    attributes: { ...attributes },
    setAttribute(name: string, value: string) {
      span.attributes[name] = value;
      return span;
    },
  };
  return span;
};

describe("telemetry redaction", () => {
  it("drops the query and fragment from a URL", () => {
    expect(redactUrl("/oauth/callback?code=abc&state=def#x")).toBe(
      "/oauth/callback"
    );
    expect(redactUrl("/v1/sources")).toBe("/v1/sources");
  });

  it("redacts an HTTP span's URL attributes", () => {
    const span = spanWith({
      "http.target": "/cb?code=abc",
      "url.query": "code=abc",
    });
    redactHttpSpan(span as unknown as Span);
    expect(span.attributes["http.target"]).toBe("/cb");
    expect(span.attributes["url.query"]).toBe("[redacted]");
  });

  it("keeps only the origin of an outbound request", () => {
    const span = spanWith({
      "url.full": "https://user:pw@hooks.example.com/services/T0/B0/secret?x=1",
      "url.path": "/services/T0/B0/secret",
    });
    redactClientSpan(span as unknown as Span);
    expect(span.attributes["url.full"]).toBe("https://hooks.example.com");
    expect(span.attributes["url.path"]).toBe("[redacted]");
  });

  it("keeps a Redis command's name only", () => {
    expect(redisStatement("SET")).toBe("SET");
  });
});

describe("telemetry switches", () => {
  it("is configured only by an OTLP endpoint", () => {
    expect(exporterConfigured({})).toBe(false);
    expect(exporterConfigured({ OTEL_EXPORTER_OTLP_ENDPOINT: " " })).toBe(
      false
    );
    expect(
      exporterConfigured({ OTEL_EXPORTER_OTLP_ENDPOINT: "http://c:4318" })
    ).toBe(true);
  });

  it("ignores health probes, in any letter case", () => {
    expect(isHealthProbe("/health")).toBe(true);
    expect(isHealthProbe("/HEALTH/ready?x=1")).toBe(true);
    expect(isHealthProbe("/v1/health")).toBe(false);
    expect(isHealthProbe(undefined)).toBe(false);
  });
});
