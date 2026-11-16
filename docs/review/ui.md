# UI findings

See [README.md](README.md) for the legend ([live] / [code] / [check]), priorities, and the items already fixed (U-01 to U-06). Line numbers are as of 2026-11-14, before those fixes; search for the symbol if a line has moved.

## Results and comparison

### U-15 Reply layout: what is left — flaw [code]
The reply now leads with chips of what was understood and describes the route that was built. It is still one paragraph of plain text (start, summary, notes, caveats, option count), and the chips cannot be edited to correct a misreading.

### U-16 Route card details and actions — flaw [code]
- The card is collapsed by default, hiding the highlights (forecast, water positions, stops) and the full list of notes.
- In the mobile sheet the card sits above the chat, and the chat scrolls to its newest message, so after a result the card is scrolled out of view.
- On desktop the card can take 55vh (`AppShell.tsx:165`), squeezing the chat.
- `onRefine` is never passed from `AppShell`. (The button is now labelled "Tidy up" with a tooltip.)
- Thumbs-up means "save", which is not obvious. Thumbs-down only pre-fills "Not this one — ".

## Map

### U-09 Map as input: what is left — gap [code]
A click on the bare map now offers "Start runs here" and keeps a pin. Still open: marking an arbitrary stretch or an area to avoid (only a whole existing segment can be marked), dragging a route, and a "where am I" control.

### U-10 Hover-only details, and the sheet covers the legend — flaw [code]
- Segment names still appear on hover only (POI dots can now be tapped, and have a legend).
- Mile-marker numbers use the font "Noto Sans Bold"; a custom basemap style without it will show the circles with no numbers.
- The surface legend sits at the bottom left (`:497`), under the mobile sheet.
- The delete button on saved routes is invisible until hover (`SavedRoutesButton.tsx:73`).

## Onboarding and settings

### U-20 Settings: what is left — gap [code]
A settings popover holds units, pace and home. Usual distance and a typed-in home address are not there (F-07).

### U-17 Error handling — flaw [live]
- Errors now read plainly and carry a "Try again" button, but retrying adds the prompt to the thread a second time, and reloading mid-request still leaves an error bubble in the saved conversation.
- "New conversation" discards sections marked on the map without asking (`store.ts:447`).
- Clearing run history uses `window.confirm`.

## Accessibility and polish

### U-19 Smaller items — minor [code]
- `defaultTheme="light"` (`layout.tsx:17`) means a dark OS preference is ignored on first visit.
- The textarea is disabled while generating, so the next message cannot be typed ahead.
- The mobile sheet cannot be dragged; tapping the handle cycles collapsed → half → full. It no longer animates when opening from collapsed.
- After a reload on a phone the sheet starts collapsed even when a conversation exists.
- Resizing across the 1024px breakpoint remounts the map and clears a half-typed prompt.
- No recall of earlier prompts with the up arrow.
