import { useGT } from "gt-react-native";

import type { AppBarMenu } from "../../components/ui/AppBar.types";
import { saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { useThreadListV2ShelfPreferences } from "../threads/use-thread-list-v2-shelf-preferences";

/** The menu beside the thread search that orders the list. */
export function useThreadSortMenu(): AppBarMenu {
  const gt = useGT();
  const { sortByLastUsed } = useThreadListV2ShelfPreferences();
  const save = useAtomCommand(saveMobilePreferences);
  return {
    title: gt`Sort threads`,
    icon: sortByLastUsed ? "arrow.up.arrow.down.circle.fill" : "arrow.up.arrow.down",
    items: [
      {
        id: "sort-default",
        title: gt({ context: "thread list order" })`Usual order`,
        selected: !sortByLastUsed,
        onPress: () => void save({ threadListSort: "default" }),
      },
      {
        id: "sort-last-used",
        title: gt({ context: "thread list order" })`Last used`,
        subtitle: gt`Threads you last opened or wrote in`,
        selected: sortByLastUsed,
        onPress: () => void save({ threadListSort: "lastUsed" }),
      },
    ],
  };
}
