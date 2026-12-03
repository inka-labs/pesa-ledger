import { describe, expect, it } from "vitest";
import { creep } from "./Updates";

describe("the update bar while the installer runs", () => {
  it("starts at the Installing share, only moves forward, and never reaches the end by itself", () => {
    expect(creep(0)).toBe(60);
    const steps = [1, 10, 60, 300, 3600].map(creep);
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
    expect(creep(1e6)).toBeLessThan(95);
  });
});
