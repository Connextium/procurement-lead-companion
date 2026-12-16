# Dock Advisor on the right by default

## Current behavior

Buyer and Supplier use the same Advisor component and viewport rules. A connected workspace opens Advisor in the right grid column at 1,281 CSS pixels and wider. At 1,280 pixels and below, Advisor starts closed and opens as a fixed overlay. Reproduce the reported Buyer and Supplier difference at the same viewport width and browser zoom. [Advisor state](../../src/App.tsx#L270) · [Responsive layout](../../src/styles.css#L1987)

## Required behavior

- Open Advisor docked on the right in connected Buyer and Supplier workspaces when there is room for the workspace and panel side by side. Include 1,280 CSS pixels in the supported desktop layout. The docked panel reserves its own column so the main workspace stays visible beside it.
- Put a layout control in the Advisor header. **Float Advisor** moves the same pane into a right-aligned overlay and gives the main workspace its full width. **Dock Advisor** puts the pane back in its right column. Keep opening and closing the pane available through the existing Advisor controls.
- Start each signed-in session with Docked as the preferred layout. Remember the user's choice while they navigate, close and reopen Advisor, or switch between Buyer and Supplier workspaces in that session.
- On a compact viewport, open Advisor on request as an overlay. Use that layout as a temporary fallback if an open docked pane becomes too narrow. Restore the chosen mode when space returns. Offer **Dock Advisor** when the columns fit.

## Implementation notes

- Keep the layout preference in the signed-in shell so both roles receive it when their workspace view mounts. Track pane visibility separately. Derive the effective mode from the preference and available width. [Workspace entry](../../src/Entry.tsx#L249)
- Reuse one Advisor pane across both modes. Preserve the current thread, unsent message, selected negotiation, and in-flight response when switching layout. Actions such as **Ask Advisor** should open the pane in the effective mode. [Advisor pane](../../src/App.tsx#L1820)
- Apply the additional grid column only when Advisor is visible and docked. Use the overlay styles when it floats. Use labeled, keyboard-accessible controls, retain focus during mode switches, and return focus to the Advisor control when closing the pane.

## Acceptance checks

- [ ] At 1,280 and 1,440 CSS pixels, a fresh Buyer or Supplier session shows Advisor docked on the right. Check that Sourcing and negotiation details fit beside it without horizontal page scrolling.
- [ ] Switch both ways using the keyboard while an Advisor draft or response is in progress. Close and reopen the pane, navigate to a negotiation, and use **Ask Advisor** to verify the chosen mode and correct context.
- [ ] Switch roles after selecting Floating. The layout choice follows the user within the session, and each role shows its own Advisor thread.
- [ ] Resize an open docked pane from desktop to a 390-pixel viewport and back. Verify that the overlay fits the narrow viewport and the docked column returns at desktop width. A fresh narrow viewport opens Advisor on request.
- [ ] Verify that Settings and workspaces awaiting an integration give the main workspace its full width.
