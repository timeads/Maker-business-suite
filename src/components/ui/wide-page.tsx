/**
 * Put on a page built around a wide table (the reorder list, the shipping
 * queue): the workspace column then uses the window's whole width instead of
 * stopping at 1200px. Renders nothing visible.
 */
export function WidePage() {
  return <span data-wide-page hidden />;
}
