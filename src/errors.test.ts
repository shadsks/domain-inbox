import { describe, expect, test } from "vitest";
import { withTimeout } from "./errors";

describe("withTimeout", () => {
  test("returns the value when the promise finishes", async () => {
    await expect(withTimeout(Promise.resolve("ok"), 50, "late")).resolves.toBe("ok");
  });

  test("rejects when the promise does not finish", async () => {
    await expect(withTimeout(new Promise(() => {}), 20, "late")).rejects.toThrow("late");
  });
});
