import {
  cloneElement,
  isValidElement,
  type ReactElement,
  type ReactNode,
  type Ref,
  useImperativeHandle,
} from "react";
import { hapticLift } from "../../lib/haptics";
import { AndroidAnchoredMenu } from "./AndroidAnchoredMenu.android";
import type { MenuHandle, MenuProps } from "./Menu.types";

function MenuTrigger(props: {
  readonly menuRef: Ref<MenuHandle> | undefined;
  readonly open: () => void;
  readonly children: ReactNode;
}) {
  const { menuRef, open } = props;
  useImperativeHandle(menuRef, () => ({ open }), [open]);
  return props.children;
}

export function Menu(props: MenuProps) {
  if (props.shouldOpenOnLongPress && isValidElement(props.children)) {
    const child = props.children as ReactElement<{ onLongPress?: () => void }>;
    return (
      <AndroidAnchoredMenu
        actions={props.actions}
        className={props.className}
        title={props.title}
        style={props.style}
        onPressAction={props.onPressAction}
      >
        {(open) => (
          <MenuTrigger menuRef={props.menuRef} open={open}>
            {cloneElement(child, {
              onLongPress: () => {
                hapticLift();
                open();
              },
            })}
          </MenuTrigger>
        )}
      </AndroidAnchoredMenu>
    );
  }
  return (
    <AndroidAnchoredMenu
      actions={props.actions}
      accessibilityLabel={props.accessibilityLabel}
      className={props.className}
      title={props.title}
      style={props.style}
      onPressAction={props.onPressAction}
    >
      {props.children}
    </AndroidAnchoredMenu>
  );
}
