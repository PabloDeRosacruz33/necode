import { describe, expect, it } from "vite-plus/test";

import {
  type ThreadListDragRow,
  type ThreadListDragSection,
  threadListDragDrop,
  threadListDragIndex,
  threadListDragLandingTop,
  threadListDragShifts,
} from "./threadListDrag";

function rows(
  ...specs: ReadonlyArray<[string, ThreadListDragSection | "pending", string?]>
): ThreadListDragRow[] {
  return specs.map(([key, section, groupId], index) => ({
    key,
    thread: section === "pending" ? null : { id: key, section, groupId: groupId ?? null },
    top: index * 50,
    height: 50,
  }));
}

describe("threadListDragIndex", () => {
  const list = rows(["a", "active"], ["b", "active"], ["c", "active"], ["d", "active"]);

  it("swaps with a neighbour once the lifted edge passes its middle", () => {
    expect(threadListDragIndex(list, 1, 70)).toBe(1);
    expect(threadListDragIndex(list, 1, 76)).toBe(2);
    expect(threadListDragIndex(list, 1, 24)).toBe(0);
  });

  it("stops at both ends", () => {
    expect(threadListDragIndex(list, 1, -500)).toBe(0);
    expect(threadListDragIndex(list, 1, 900)).toBe(3);
  });
});

describe("threadListDragDrop", () => {
  it("lands before the row below, and after the last one", () => {
    const list = rows(["a", "active"], ["b", "active"], ["c", "active"]);
    expect(threadListDragDrop(list, 2, 0)).toEqual({
      index: 0,
      destination: { section: "active", targetId: "a", placement: "before" },
    });
    expect(threadListDragDrop(list, 0, 2)).toEqual({
      index: 2,
      destination: { section: "active", targetId: "c", placement: "after" },
    });
    expect(threadListDragDrop(list, 1, 1)).toBeNull();
  });

  it("changes section only between two rows of the other one", () => {
    const list = rows(["p1", "pinned"], ["p2", "pinned"], ["a", "active"], ["b", "active"]);
    expect(threadListDragDrop(list, 3, 2)?.destination.section).toBe("active");
    expect(threadListDragDrop(list, 3, 1)?.destination).toEqual({
      section: "pinned",
      targetId: "p2",
      placement: "before",
    });
    expect(threadListDragDrop(list, 0, 1)?.destination).toEqual({
      section: "pinned",
      targetId: "p2",
      placement: "after",
    });
    expect(threadListDragDrop(list, 0, 2)?.destination).toEqual({
      section: "active",
      targetId: "b",
      placement: "before",
    });
  });

  it("moves past a whole group instead of into it", () => {
    const list = rows(
      ["a", "active"],
      ["g1", "active", "g"],
      ["g2", "active", "g"],
      ["b", "active"],
    );
    expect(threadListDragDrop(list, 0, 1)).toEqual({
      index: 2,
      destination: { section: "active", targetId: "b", placement: "before" },
    });
    expect(threadListDragDrop(list, 3, 2)).toEqual({
      index: 1,
      destination: { section: "active", targetId: "g1", placement: "before" },
    });
  });

  it("does nothing when only tasks that have not started were passed", () => {
    const list = rows(["new", "pending"], ["a", "active"], ["b", "active"]);
    expect(threadListDragDrop(list, 1, 0)).toBeNull();
    expect(threadListDragDrop(list, 2, 0)?.destination.targetId).toBe("a");
  });
});

it("opens a gap the size of the lifted row where it will land", () => {
  const list = rows(["a", "active"], ["b", "active"], ["c", "active"]).map((row, index) =>
    index === 0 ? { ...row, top: -30, height: 80 } : row,
  );
  expect(threadListDragShifts(list, 0, 2)).toEqual({ b: -80, c: -80 });
  expect(threadListDragLandingTop(list, 0, 2)).toBe(70);
  expect(threadListDragShifts(list, 2, 1)).toEqual({ b: 50 });
  expect(threadListDragLandingTop(list, 2, 1)).toBe(50);
});
