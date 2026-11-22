/**
 * Header menus (settings, chat history, saved routes, run history) open below their button on
 * desktop. On a phone the header sits in the bottom sheet, often halfway down the screen, so
 * there a menu is a panel along the bottom edge that scrolls instead of running off the screen.
 * (The sheet's backdrop blur makes it the containing block, and the sheet spans the bottom of
 * the screen, so `fixed` here lines up with the screen's edges.)
 */
export const PHONE_MENU =
  'max-lg:fixed max-lg:inset-x-3 max-lg:top-auto max-lg:bottom-3 max-lg:w-auto max-lg:max-h-[75dvh] max-lg:overflow-y-auto max-lg:shadow-2xl'
