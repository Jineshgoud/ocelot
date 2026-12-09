import { useLingui } from "@lingui/react/macro";
import { Button } from "@rakazo/ui-web";
import { Minimize2 } from "lucide-react";

// The floating Minimize shown ONLY in full view. Shell mounts it as a sibling of the overlay so it
// stays reachable even if a live DOM element covers the full view's own header (layer B of item
// 12). Fixed + z-50 and it takes only the safe area insets (not the visualViewport geometry), so it
// is immune to that sync. Lifted to bottom-24 so it clears the composer band (Send/Stop) at the
// bottom of the screen — B1: at bottom-3 it sat on top of the composer's Send and Stop buttons.
export function ComputerFullMinimizeFallback({ onMinimize }: { onMinimize: () => void }) {
  const { t } = useLingui();
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-label={t`Minimize`}
      data-testid="computer-full-minimize-fallback"
      className="fixed right-3 bottom-24 z-50 min-h-11 min-w-11 bg-background/80 text-muted-foreground shadow-sm backdrop-blur-sm"
      style={{ bottom: "max(env(safe-area-inset-bottom), 96px)" }}
      onClick={onMinimize}
    >
      <Minimize2 size={16} strokeWidth={1.8} />
    </Button>
  );
}
