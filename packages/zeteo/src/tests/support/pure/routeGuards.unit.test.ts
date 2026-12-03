// @module-tag unit
// @module-tag platform
import { allowOwnerOr } from "../../../middleware/uploadOwner.js";
import { requiredBy } from "./routeGuards.js";
import { describe, expect, it } from "vitest";
import { Router } from "express";
import {
  requireAnyPermission,
  requirePermission,
} from "../../../middleware/auth.js";

const handler = () => undefined;

describe("requiredBy", () => {
  const child = Router({ mergeParams: true });
  child.get("/", requirePermission("a.x.read"), handler);
  child.post("/", allowOwnerOr("a.x.write"), handler);
  child.delete("/", handler);

  const root = Router();
  root.use("/open", Router().get("/", handler));
  root.use(requireAnyPermission(["a.y.read", "a.z.read"]));
  root.use("/:id", child);
  root.get("/", handler);

  it("reads a route's own guard", () => {
    expect(requiredBy(root, "GET", "/abc")).toEqual([
      ["a.x.read", "a.y.read"],
      ["a.x.read", "a.z.read"],
    ]);
  });

  it("joins the guards of the routers on the way", () => {
    expect(requiredBy(root, "get", "/")).toEqual([["a.y.read"], ["a.z.read"]]);
  });

  it("lists an owner's alternative beside the permission", () => {
    const required = requiredBy(root, "POST", "/abc")!;
    expect(required).toContainEqual(["a.x.write", "a.y.read"]);
    expect(required).toContainEqual([
      "a.y.read",
      "zeteo.data.read",
      "zeteo.uploads.write",
    ]);
  });

  it("says no guard with an empty list, and no route with undefined", () => {
    expect(requiredBy(root, "get", "/open")).toEqual([]);
    expect(requiredBy(root, "PUT", "/abc")).toBeUndefined();
    expect(requiredBy(root, "GET", "/a/b/c")).toBeUndefined();
  });
});
