// Events during a read require one more read. Never publish a result that
// was invalidated while it was in flight, even when the read failed.
export function resourceRefresh<T>(
  load: () => Promise<T>,
  publish: (result: PromiseSettledResult<T>) => void,
) {
  let active = false;
  let dirty = true;
  let running = false;

  async function drain() {
    if (running) return;
    running = true;
    try {
      while (active && dirty) {
        dirty = false;
        let result: PromiseSettledResult<T>;
        try {
          result = { status: "fulfilled", value: await load() };
        } catch (reason) {
          result = { status: "rejected", reason };
        }
        if (!active) dirty = true;
        if (!dirty) publish(result);
      }
    } finally {
      running = false;
    }
  }
  return {
    setActive(value: boolean) {
      active = value;
      if (active && dirty) void drain();
    },
    invalidate() {
      dirty = true;
      if (active) void drain();
    },
  };
}
