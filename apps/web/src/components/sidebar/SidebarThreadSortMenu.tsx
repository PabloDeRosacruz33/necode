import { useGT } from "gt-react";
import { ArrowUpDownIcon } from "lucide-react";
import * as Schema from "effect/Schema";

import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "../ui/menu";
import { SidebarHeaderIconButton } from "./SidebarThreadHeader";

export const SidebarThreadListSort = Schema.Literals(["default", "lastUsed"]);
export type SidebarThreadListSort = typeof SidebarThreadListSort.Type;

/** The button beside the sidebar search that orders the whole thread list. */
export function SidebarThreadSortMenu(props: {
  readonly value: SidebarThreadListSort;
  readonly onChange: (value: SidebarThreadListSort) => void;
}) {
  const gt = useGT();
  const lastUsed = gt({ context: "thread list order" })`Last used`;
  return (
    <Menu>
      <MenuTrigger
        render={
          <SidebarHeaderIconButton
            label={gt`Sort threads`}
            tooltip={props.value === "lastUsed" ? lastUsed : gt`Sort threads`}
          />
        }
      >
        <ArrowUpDownIcon className={props.value === "lastUsed" ? "text-primary!" : undefined} />
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuRadioGroup
          value={props.value}
          onValueChange={(value) => props.onChange(value === "lastUsed" ? "lastUsed" : "default")}
        >
          <MenuRadioItem value="default" closeOnClick>
            {gt({ context: "thread list order" })`Usual order`}
          </MenuRadioItem>
          <MenuRadioItem value="lastUsed" closeOnClick>
            {lastUsed}
          </MenuRadioItem>
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}
