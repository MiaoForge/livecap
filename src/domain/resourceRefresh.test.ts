import { expect, it, vi } from "vitest";
import { resourceRefresh } from "./resourceRefresh";

it("defers hidden reads and reuses clean data between visits", async () => {
  const load = vi.fn(async () => 42);
  const publish = vi.fn();
  const resource = resourceRefresh(load, publish);
  resource.invalidate();
  resource.invalidate();
  expect(load).not.toHaveBeenCalled();
  resource.setActive(true);
  await Promise.resolve();
  expect(publish).toHaveBeenCalledWith({ status: "fulfilled", value: 42 });
  resource.setActive(false);
  resource.setActive(true);
  expect(load).toHaveBeenCalledTimes(1);
  resource.setActive(false);
  resource.invalidate();
  expect(load).toHaveBeenCalledTimes(1);
  resource.setActive(true);
  expect(load).toHaveBeenCalledTimes(2);
});

it("coalesces updates and discards stale reads", async () => {
  let finish!: (value: string) => void;
  const first = new Promise<string>((resolve) => {
    finish = resolve;
  });
  const load = vi.fn(async () => "new").mockReturnValueOnce(first);
  const publish = vi.fn();
  const resource = resourceRefresh(load, publish);
  resource.setActive(true);
  resource.invalidate();
  resource.invalidate();
  expect(load).toHaveBeenCalledTimes(1);
  finish("stale");
  await first;
  await Promise.resolve();
  expect(load).toHaveBeenCalledTimes(2);
  expect(publish.mock.calls).toEqual([[{ status: "fulfilled", value: "new" }]]);
});

it("ignores late errors after leaving and retries", async () => {
  const load = vi
    .fn(async () => 7)
    .mockRejectedValueOnce("obsolete")
    .mockRejectedValueOnce("offline");
  const publish = vi.fn();
  const resource = resourceRefresh(load, publish);
  resource.setActive(true);
  resource.setActive(false);
  await Promise.resolve();
  expect(publish).not.toHaveBeenCalled();
  resource.setActive(true);
  await Promise.resolve();
  expect(publish).toHaveBeenCalledWith({
    status: "rejected",
    reason: "offline",
  });
  resource.invalidate();
  await Promise.resolve();
  expect(publish).toHaveBeenLastCalledWith({ status: "fulfilled", value: 7 });
});
