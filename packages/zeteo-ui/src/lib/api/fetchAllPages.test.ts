import { describe, expect, it, vi } from "vitest";
import { fetchAllPages } from "./fetchAllPages";
import type { AxiosInstance } from "axios";

describe("fetchAllPages", () => {
  it("follows nextCursor at the largest page size until the last page", async () => {
    const get = vi
      .fn()
      .mockResolvedValueOnce({ data: { data: [1, 2], nextCursor: "c2" } })
      .mockResolvedValueOnce({ data: { data: [3], nextCursor: null } });
    const rows = await fetchAllPages<number>(
      { get } as unknown as AxiosInstance,
      "/v1/things"
    );
    expect(rows).toEqual([1, 2, 3]);
    expect(get).toHaveBeenNthCalledWith(1, "/v1/things", {
      params: { limit: 200 },
      signal: undefined,
    });
    expect(get).toHaveBeenNthCalledWith(2, "/v1/things", {
      params: { limit: 200, cursor: "c2" },
      signal: undefined,
    });
  });

  it("throws the API's error", async () => {
    const get = vi.fn().mockRejectedValue(new Error("down"));
    await expect(
      fetchAllPages({ get } as unknown as AxiosInstance, "/v1/things")
    ).rejects.toMatchObject({ message: expect.any(String) });
  });
});
