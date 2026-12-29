import type { ReactNode } from "react";
import { ScrollView, type StyleProp, type ViewStyle } from "react-native";

import { useDeviceType } from "../../native/native-layout-metrics";

/**
 * A row of filter pills that scrolls sideways. It draws past its edges so a pill's menu can morph
 * back into it, except on the closed Duo, where the pills would slide under the clock and the
 * buttons in the side rail.
 */
export function FilterStrip(props: {
  readonly children: ReactNode;
  /** List padding the strip bleeds through so its pills start where row content does. */
  readonly gutter?: number;
  readonly contentContainerStyle: StyleProp<ViewStyle>;
}) {
  const overflow = useDeviceType() === "duo-folded" ? "hidden" : "visible";
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ marginHorizontal: -(props.gutter ?? 0), overflow }}
      contentContainerStyle={props.contentContainerStyle}
    >
      {props.children}
    </ScrollView>
  );
}
