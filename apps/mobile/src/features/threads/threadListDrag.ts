import type { ThreadMoveDestination } from "./threadOrder";

export type ThreadListDragSection = "pinned" | "active";

/** A row the dragged thread can move past, in list order. */
export interface ThreadListDragRow {
  readonly key: string;
  /** Null for a task that has not started: it takes space but holds no saved order. */
  readonly thread: {
    readonly id: string;
    readonly section: ThreadListDragSection;
    readonly groupId: string | null;
  } | null;
  readonly top: number;
  readonly height: number;
}

type Destination = Exclude<ThreadMoveDestination, string>;

/** The index the row would take, from the edges of the lifted row: an edge past a row's middle swaps them. */
export function threadListDragIndex(
  rows: ReadonlyArray<ThreadListDragRow>,
  source: number,
  liftedTop: number,
): number {
  const liftedBottom = liftedTop + rows[source]!.height;
  let to = source;
  while (to > 0 && liftedTop < rows[to - 1]!.top + rows[to - 1]!.height / 2) to -= 1;
  if (to !== source) return to;
  while (to < rows.length - 1 && liftedBottom > rows[to + 1]!.top + rows[to + 1]!.height / 2)
    to += 1;
  return to;
}

/**
 * Where the row lands when dropped at `index`, or null when it would stay put. A group keeps its
 * members together, so a drop inside one moves on to the group's far edge.
 */
export function threadListDragDrop(
  rows: ReadonlyArray<ThreadListDragRow>,
  source: number,
  index: number,
): { readonly index: number; readonly destination: Destination } | null {
  const moved = rows[source]?.thread;
  if (!moved || index === source) return null;
  const rest = rows.filter((_, at) => at !== source);
  const step = index < source ? -1 : 1;
  let to = index;
  const groupAt = (at: number) => rest[at]?.thread?.groupId ?? null;
  while (to > 0 && to < rest.length && groupAt(to) !== null && groupAt(to) === groupAt(to - 1))
    to += step;
  let above = to - 1;
  while (above >= 0 && rest[above]!.thread === null) above -= 1;
  let below = to;
  while (below < rest.length && rest[below]!.thread === null) below += 1;
  const previous = rest[above]?.thread ?? null;
  const next = rest[below]?.thread ?? null;
  // Between the two sections, or past the last row, the thread keeps its own section.
  const section =
    previous !== null && next !== null && previous.section === next.section
      ? previous.section
      : moved.section;
  const destination: Destination | null =
    next?.section === section
      ? { section, targetId: next.id, placement: "before" }
      : previous?.section === section
        ? { section, targetId: previous.id, placement: "after" }
        : null;
  if (destination === null) return null;
  // Only tasks that have not started were passed, so the saved order is unchanged.
  if (section === moved.section) {
    const threadsBetween = rows
      .slice(Math.min(source, to), Math.max(source, to) + 1)
      .filter((row) => row.thread !== null);
    if (threadsBetween.length < 2) return null;
  }
  return { index: to, destination };
}

/** How far each row slides so the gap opens at `index`. */
export function threadListDragShifts(
  rows: ReadonlyArray<ThreadListDragRow>,
  source: number,
  index: number,
): Record<string, number> {
  const shifts: Record<string, number> = {};
  const height = rows[source]!.height;
  for (let at = Math.min(source, index); at <= Math.max(source, index); at += 1) {
    if (at !== source) shifts[rows[at]!.key] = index < source ? height : -height;
  }
  return shifts;
}

/** The top edge the dragged row settles on when dropped at `index`. */
export function threadListDragLandingTop(
  rows: ReadonlyArray<ThreadListDragRow>,
  source: number,
  index: number,
): number {
  const target = rows[index]!;
  return index <= source ? target.top : target.top + target.height - rows[source]!.height;
}
