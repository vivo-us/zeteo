// @module-tag unit
// @module-tag platform
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BoundedCache } from "../../utils/boundedCache.js";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("BoundedCache", () => {
  it("returns a value until its time to live runs out", () => {
    const cache = new BoundedCache<number>(10, 1000);
    cache.set("a", 1);
    expect(cache.get("a")).toBe(1);
    vi.advanceTimersByTime(1001);
    expect(cache.get("a")).toBeUndefined();
    expect(cache.size).toBe(0);
  });

  it("evicts the least recently used entry past the cap", () => {
    const cache = new BoundedCache<number>(2, 1000);
    cache.set("a", 1);
    cache.set("b", 2);
    cache.get("a");
    cache.set("c", 3);
    expect(cache.get("b")).toBeUndefined();
    expect(cache.get("a")).toBe(1);
    expect(cache.get("c")).toBe(3);
    expect(cache.size).toBe(2);
  });

  it("drops expired entries before evicting live ones", () => {
    const cache = new BoundedCache<number>(2, 1000);
    cache.set("a", 1);
    vi.advanceTimersByTime(600);
    cache.set("b", 2);
    vi.advanceTimersByTime(600);
    cache.set("c", 3);
    expect(cache.get("b")).toBe(2);
    expect(cache.get("c")).toBe(3);
  });

  it("deletes and clears", () => {
    const cache = new BoundedCache<number>(5, 1000);
    cache.set("a", 1);
    cache.set("b", 2);
    cache.delete("a");
    expect(cache.size).toBe(1);
    cache.clear();
    expect(cache.size).toBe(0);
  });
});
