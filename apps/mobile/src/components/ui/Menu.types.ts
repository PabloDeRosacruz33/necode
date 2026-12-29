import type { MenuView } from "@react-native-menu/menu";
import type { ComponentProps, ReactNode, Ref } from "react";
import type { AccessibilityProps } from "react-native";

export interface MenuHandle {
  /** Opens a long-press menu by hand. On iOS this needs 17.4. */
  readonly open: () => void;
}

export type MenuProps = Omit<ComponentProps<typeof MenuView>, "children" | "themeVariant"> &
  Pick<AccessibilityProps, "accessible" | "accessibilityLabel" | "accessibilityRole"> & {
    readonly children: ReactNode;
    readonly className?: string;
    readonly menuRef?: Ref<MenuHandle>;
  };
