import { useState, type ReactNode } from "react";
import { View } from "react-native";

const GAP = 16;
// Fits an unfolded Duo beside the sidebar, where two cards still read well.
const MIN_COLUMN_WIDTH = 256;

/**
 * Two stacks of cards, side by side where the pane has room and one under the other where it does
 * not. The tree is the same either way, so folding or rotating keeps each card's state.
 */
export function TwoColumns(props: { readonly first: ReactNode; readonly second: ReactNode }) {
  const [paneWidth, setPaneWidth] = useState(0);
  const half = Math.floor((paneWidth - GAP) / 2);
  const sideBySide = half >= MIN_COLUMN_WIDTH;
  // A measured width, because cards as flex items would size the columns by their content.
  const columnStyle = { gap: GAP, width: sideBySide ? half : ("100%" as const) };
  return (
    <View
      onLayout={(event) => setPaneWidth(event.nativeEvent.layout.width)}
      style={{ flexDirection: sideBySide ? "row" : "column", gap: GAP }}
    >
      <View style={columnStyle}>{props.first}</View>
      <View style={columnStyle}>{props.second}</View>
    </View>
  );
}
