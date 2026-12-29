import type { LegendListRef } from "@legendapp/list/react-native";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useMessages } from "gt-react-native";
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Platform, View } from "react-native";
import { GestureStateManager, usePanGesture } from "react-native-gesture-handler";
import Animated, {
  ReduceMotion,
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { AppText } from "../../components/ui/AppText";
import { hapticLift, hapticSelection } from "../../lib/haptics";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { useStableCallback } from "../../lib/useStableCallback";
import {
  type ThreadListDragRow,
  type ThreadListDragSection,
  threadListDragDrop,
  threadListDragIndex,
  threadListDragLandingTop,
  threadListDragShifts,
} from "../threads/threadListDrag";
import type { ThreadListV2ListItem, ThreadListV2ThreadListItem } from "../threads/threadListV2";
import type { ThreadListV2ShelfSpacerItem } from "../threads/thread-list-shelf-anchor";
import { type ThreadMoveDestination, threadDragAction } from "../threads/threadOrder";
import { createThreadRowMenus, ThreadRowMenusContext } from "../threads/threadRowMenus";

type ListItem = ThreadListV2ListItem | ThreadListV2ShelfSpacerItem;
type Destination = Exclude<ThreadMoveDestination, string>;

const LIFT_DELAY_MS = 320;
/** Finger travel that turns a held row from "open its menu" into a drag. */
const DRAG_SLOP = 8;
const EDGE = 56;
/** Matches THREAD_LIST_ROW_LAYOUT, so a row's slide and its new place cancel out on drop. */
const MOVE = { duration: 180, reduceMotion: ReduceMotion.System } as const;
/** A pin waits for the server before the list changes. */
const DROP_TIMEOUT_MS = 4_000;

interface DragState {
  /** The lifted row's key; its own place in the list stays empty. */
  readonly key: string | null;
  readonly shifts: Readonly<Record<string, number>>;
}
const REST: DragState = { key: null, shifts: {} };

interface ActiveDrag {
  readonly item: ThreadListV2ThreadListItem;
  /** Finger position inside the lifted row. */
  readonly grab: number;
  readonly orderKey: string;
  y: number;
  travelled: boolean;
  index: number;
  destination: Destination | null;
  dropping: boolean;
}

// The rows above the first shelf or folder header: pinned, then Active.
function listedItems(items: ReadonlyArray<ListItem>) {
  const end = items.findIndex((item) => item.type !== "v2-thread" && item.type !== "v2-pending");
  return end < 0 ? items : items.slice(0, end);
}

const sectionOf = (item: ThreadListV2ThreadListItem): ThreadListDragSection =>
  item.item.pinned ? "pinned" : "active";

/** Leaves the lifted row's place empty and slides the rows it passes. */
export function ThreadListDragRowSlot(props: {
  readonly rowKey: string;
  readonly drag: SharedValue<DragState>;
  readonly children: ReactNode;
}) {
  const { rowKey, drag } = props;
  const style = useAnimatedStyle(() => {
    const { key, shifts } = drag.get();
    return {
      opacity: key === rowKey ? 0 : 1,
      transform: [{ translateY: withTiming(shifts[rowKey] ?? 0, MOVE) }],
    };
  });
  return <Animated.View style={style}>{props.children}</Animated.View>;
}

/**
 * Lifts a thread row on a long press, moves it with the finger, and saves its new place on drop.
 * A row held and let go without moving opens its menu instead, which the lift would otherwise
 * swallow. Rows that cannot be dragged keep their own long-press menu.
 */
export function useThreadListDrag(input: {
  readonly enabled: boolean;
  readonly items: ReadonlyArray<ListItem>;
  readonly listRef: RefObject<LegendListRef | null>;
  readonly headerSize: RefObject<number>;
  readonly insets: { readonly top: number; readonly bottom: number };
  readonly sidePadding: { readonly left: number; readonly right: number };
  readonly onLift: () => void;
  readonly onMove: (thread: EnvironmentThreadShell, destination: Destination) => Promise<boolean>;
  readonly renderRow: (item: ThreadListV2ThreadListItem) => ReactNode;
}) {
  const m = useMessages();
  const [menus] = useState(createThreadRowMenus);
  const drag = useSharedValue<DragState>(REST);
  const top = useSharedValue(0);
  const lift = useSharedValue(0);
  const active = useRef<ActiveDrag | null>(null);
  const frame = useRef<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [lifted, setLifted] = useState<{
    readonly item: ThreadListV2ThreadListItem;
    readonly section: ThreadListDragSection;
  } | null>(null);

  const listed = listedItems(input.items);
  const orderKey = listed.map((item) => item.key).join("|");

  const readRows = useStableCallback((): ThreadListDragRow[] => {
    const state = input.listRef.current?.getState();
    if (!state) return [];
    return listed.map((item) => {
      const index = state.indexByKey(item.key) ?? -1;
      return {
        key: item.key,
        top: index < 0 ? 0 : state.positionAtIndex(index),
        height: index < 0 ? 0 : (state.sizeAtIndex(index) ?? 0),
        thread:
          item.type === "v2-thread"
            ? {
                id: scopedThreadKey(item.item.thread.environmentId, item.item.thread.id),
                section: sectionOf(item),
                groupId: item.item.thread.group?.id ?? null,
              }
            : null,
      };
    });
  });

  // A row's position in the list plus this is its position in the list's view.
  const viewOffset = () =>
    input.headerSize.current - (input.listRef.current?.getState().scroll ?? 0);

  const stopScrolling = () => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
  };

  const finish = useStableCallback(() => {
    clearTimeout(timer.current);
    stopScrolling();
    active.current = null;
    drag.set({ key: null, shifts: {} });
    setLifted(null);
  });

  const track = useStableCallback((y: number) => {
    const current = active.current;
    if (!current || current.dropping) return;
    current.y = y;
    const rows = readRows();
    const source = rows.findIndex((row) => row.key === current.item.key);
    if (source < 0) return finish();
    const index = threadListDragIndex(rows, source, y - current.grab - viewOffset());
    const drop = threadListDragDrop(rows, source, index);
    const landing = drop?.index ?? source;
    if (landing === current.index) return;
    current.index = landing;
    current.destination = drop?.destination ?? null;
    hapticSelection();
    drag.set({
      key: current.item.key,
      shifts: threadListDragShifts(rows, source, landing),
    });
    setLifted({
      item: current.item,
      section:
        drop?.destination.section === "pinned" || drop?.destination.section === "active"
          ? drop.destination.section
          : sectionOf(current.item),
    });
  });

  const scrollAtEdges = () => {
    let last = performance.now();
    const tick = () => {
      const current = active.current;
      const list = input.listRef.current;
      const state = list?.getState();
      if (!current || current.dropping || !list || !state) return;
      const now = performance.now();
      const dt = Math.min(now - last, 32);
      last = now;
      const start = input.insets.top + EDGE;
      const end = state.scrollLength - input.insets.bottom - EDGE;
      const speed =
        current.y < start
          ? -Math.min(1, (start - current.y) / EDGE)
          : current.y > end
            ? Math.min(1, (current.y - end) / EDGE)
            : 0;
      if (speed !== 0 && current.travelled) {
        const rows = readRows();
        const tail = rows.at(-1);
        const least = Platform.OS === "ios" ? -input.insets.top : 0;
        // Room past the last row, so it can be passed.
        const most = Math.max(
          state.scroll,
          least,
          input.headerSize.current +
            (tail ? tail.top + tail.height : 0) +
            input.insets.bottom +
            EDGE -
            state.scrollLength,
        );
        const offset = Math.max(least, Math.min(most, state.scroll + speed * dt * 0.6));
        if (Math.abs(offset - state.scroll) > 0.5) {
          void list.scrollToOffset({ offset, animated: false });
          track(current.y);
        }
      }
      frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
  };

  const pressed = useRef<{ item: ThreadListV2ThreadListItem; grab: number; top: number } | null>(
    null,
  );
  const press = useStableCallback((y: number, handlerTag: number, touches: number) => {
    pressed.current = null;
    const offset = viewOffset();
    const row =
      touches === 1 && active.current === null
        ? readRows().find((candidate) => {
            const rowTop = candidate.top + offset;
            return y >= rowTop && y < rowTop + candidate.height;
          })
        : undefined;
    const item = row && listed.find((candidate) => candidate.key === row.key);
    if (!row || item?.type !== "v2-thread" || !item.dragSupported) {
      if (active.current === null) GestureStateManager.fail(handlerTag);
      return;
    }
    pressed.current = { item, grab: y - row.top - offset, top: row.top + offset };
  });

  const begin = useStableCallback((y: number) => {
    const from = pressed.current;
    if (!from || active.current !== null) return;
    input.onLift();
    hapticLift();
    const source = readRows().findIndex((row) => row.key === from.item.key);
    active.current = {
      item: from.item,
      grab: from.grab,
      orderKey,
      y,
      travelled: false,
      index: source,
      destination: null,
      dropping: false,
    };
    top.set(y - from.grab);
    lift.set(0);
    lift.set(withTiming(1, { duration: 140, reduceMotion: ReduceMotion.System }));
    drag.set({ key: from.item.key, shifts: {} });
    setLifted({ item: from.item, section: sectionOf(from.item) });
    scrollAtEdges();
  });

  const move = useStableCallback((y: number, translation: number) => {
    const current = active.current;
    if (!current || current.dropping) return;
    if (Math.abs(translation) > DRAG_SLOP) current.travelled = true;
    if (current.travelled) track(y);
  });

  // Slides the lifted row to a place in the list, then lets the row there show again.
  const settleAt = (index: number, after?: () => void) => {
    const current = active.current;
    if (!current) return;
    const rows = readRows();
    const source = rows.findIndex((row) => row.key === current.item.key);
    if (source < 0) return finish();
    top.set(
      withTiming(
        threadListDragLandingTop(rows, source, index < 0 ? source : index) + viewOffset(),
        MOVE,
      ),
    );
    lift.set(withTiming(0, MOVE));
    clearTimeout(timer.current);
    timer.current = setTimeout(after ?? finish, MOVE.duration + 20);
  };

  const release = useStableCallback((canceled: boolean) => {
    const current = active.current;
    if (!current || current.dropping) return;
    stopScrolling();
    current.dropping = true;
    const goBack = () => {
      if (active.current !== current) return;
      drag.set({ key: current.item.key, shifts: {} });
      settleAt(-1);
    };
    if (!canceled && !current.travelled) {
      const { key } = current.item;
      finish();
      menus.open(key);
      return;
    }
    if (canceled || current.destination === null) return goBack();
    settleAt(current.index, () => {
      timer.current = setTimeout(goBack, DROP_TIMEOUT_MS);
    });
    void input.onMove(current.item.item.thread, current.destination).then((moved) => {
      if (!moved) goBack();
    }, goBack);
  });

  // The list shows the new order: rows are in place, so their slide and the lift end together.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ends or cancels the drag in the commit that changes the order under it
  useLayoutEffect(() => {
    const current = active.current;
    if (!current || current.orderKey === orderKey) return;
    if (!current.dropping) return finish();
    drag.set({ key: current.item.key, shifts: {} });
    clearTimeout(timer.current);
    timer.current = setTimeout(finish, MOVE.duration + 20);
  }, [orderKey, drag, finish]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stops the drag's timer and scroll loop on unmount
  useEffect(
    () => () => {
      clearTimeout(timer.current);
      if (frame.current !== null) cancelAnimationFrame(frame.current);
    },
    [],
  );

  const grab = useSharedValue(0);
  const gesture = usePanGesture({
    enabled: input.enabled,
    maxPointers: 1,
    activateAfterLongPress: LIFT_DELAY_MS,
    onTouchesDown: (event) => {
      "worklet";
      const touch = event.allTouches[0];
      if (touch) scheduleOnRN(press, touch.y, event.handlerTag, event.numberOfTouches);
    },
    onActivate: (event) => {
      "worklet";
      grab.set(event.y);
      scheduleOnRN(begin, event.y);
    },
    onUpdate: (event) => {
      "worklet";
      // The row follows on the UI thread; only its place among the others needs JS.
      top.set(top.get() + event.y - grab.get());
      grab.set(event.y);
      scheduleOnRN(move, event.y, event.translationY);
    },
    onDeactivate: (event) => {
      "worklet";
      scheduleOnRN(release, event.canceled);
    },
  });

  const overlayStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: top.get() }, { scale: 1 + lift.get() * 0.025 }],
    shadowOpacity: lift.get() * 0.22,
  }));
  const tintStyle = useAnimatedStyle(() => ({ opacity: lift.get() }));
  const action =
    lifted && lifted.section !== sectionOf(lifted.item)
      ? threadDragAction(sectionOf(lifted.item), lifted.section, m)
      : null;
  const overlay = lifted ? (
    <View pointerEvents="none" className="absolute inset-0 overflow-hidden">
      <Animated.View
        className="absolute rounded-2xl bg-card"
        style={[
          {
            top: 0,
            left: input.sidePadding.left,
            right: input.sidePadding.right,
            shadowColor: "#000",
            shadowRadius: 14,
            shadowOffset: { width: 0, height: 6 },
          },
          overlayStyle,
        ]}
      >
        <View className="overflow-hidden rounded-2xl">
          <ThreadRowMenusContext value={null}>{input.renderRow(lifted.item)}</ThreadRowMenusContext>
          {/* A shadow does not show on a dark list, so the lifted row is also lighter. */}
          <Animated.View
            className="absolute inset-0 rounded-2xl border border-foreground/15 bg-foreground/10"
            style={tintStyle}
          />
        </View>
        {action ? (
          <View className="absolute -top-3 right-4 rounded-full bg-primary px-2.5 py-1">
            <AppText className="text-xs font-t3-medium text-primary-foreground">{action}</AppText>
          </View>
        ) : null}
      </Animated.View>
    </View>
  ) : null;

  return { gesture, drag, overlay, menus };
}
