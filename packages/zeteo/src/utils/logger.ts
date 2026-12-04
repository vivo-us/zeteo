import { isSpanContextValid, trace } from "@opentelemetry/api";
import { getRequestId } from "./requestId.js";
import type { LoggerOptions } from "pino";
import pino from "pino";

// Read from process.env, not env.ts: env.ts imports modules that log
// (sources/network.ts), so the logger loads first; preload.ts sets both.
if (!process.env.LOG_LEVEL) {
  throw new Error("LOG_LEVEL is not defined in environment variables");
}

if (!process.env.SERVICE_NAME) {
  throw new Error("SERVICE_NAME is not defined in environment variables");
}

/**
 * Tags every line logged during a request with its id, and during a traced
 * one with the trace and span ids. Without telemetry (no OTLP endpoint) there
 * is no active span, so the ids are left out.
 */
export const requestIdMixin = (): {
  request_id?: string;
  trace_id?: string;
  span_id?: string;
} => {
  const requestId = getRequestId();
  const span = trace.getActiveSpan()?.spanContext();
  return {
    ...(requestId ? { request_id: requestId } : {}),
    ...(span && isSpanContextValid(span)
      ? { trace_id: span.traceId, span_id: span.spanId }
      : {}),
  };
};

const isSilent = process.env.LOG_LEVEL === "silent";

const baseOptions: LoggerOptions = {
  level: isSilent ? "silent" : process.env.LOG_LEVEL,
  base: { service: process.env.SERVICE_NAME },
  timestamp: pino.stdTimeFunctions.isoTime,
  formatters: {
    level: (label) => ({ level: label }),
  },
  messageKey: "message",
  mixin: () => requestIdMixin(),
};

const pinoOptions: LoggerOptions =
  process.env.NODE_ENV === "production"
    ? baseOptions
    : {
        ...baseOptions,
        transport: {
          target: "pino-pretty",
          options: {
            colorize: true,
            translateTime: "yyyy-mm-dd HH:MM:ss",
            ignore: "pid,hostname",
            messageKey: "message",
          },
        },
      };

export const logger = pino(pinoOptions);
export type Logger = typeof logger;
