import * as Haptics from "expo-haptics";

// Best effort: devices without a haptics engine reject.
const ignore = () => undefined;

/** A choice changed: a tab, a sort order, a toggle, a row passed while dragging. */
export function hapticSelection(): void {
  void Haptics.selectionAsync().catch(ignore);
}

/** Something light landed: a button that does something, a row dropped. */
export function hapticTap(): void {
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(ignore);
}

/** Something came up under the finger: a lifted row, a held menu, a sent message. */
export function hapticLift(): void {
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(ignore);
}
