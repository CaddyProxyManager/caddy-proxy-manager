import { createContext } from "react";

/**
 * Where the rail takes the revision and the staged controls, filled by SettingsFrame. A context, not
 * an id: the element is a new one each time the rail swaps between its two menus.
 */
export const StagedSlot = createContext<HTMLElement | null>(null);
