/**
 * The reader's manual open/closed choice for a tool-activity card, kept per message. The value is
 * held in component state; this store only carries it across a remount of the same row (scrolling
 * away and back, or a reconnect re-render), because the row is memoized but not kept mounted.
 * A missing entry means "no choice": the card follows the focus latch. Session-only — a reload
 * starts every card collapsed.
 */
export type ToolCardOverride = boolean | null;

const overrides = new Map<string, boolean>();

export function readToolCardOverride(messageId: string | undefined): ToolCardOverride {
  if (messageId === undefined) return null;
  return overrides.get(messageId) ?? null;
}

export function writeToolCardOverride(messageId: string | undefined, open: boolean | null): void {
  if (messageId === undefined) return;
  if (open === null) overrides.delete(messageId);
  else overrides.set(messageId, open);
}
