/**
 * Every workspace page now uses the full width beside the menu, from the
 * left, so this no longer changes anything. Kept so older pages that carry it
 * still build; new pages needn't add it. Renders nothing visible.
 */
export function WidePage() {
  return <span data-wide-page hidden />;
}
