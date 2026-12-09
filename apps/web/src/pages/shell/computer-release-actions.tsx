import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import type { ComputerReleaseReason } from "@rakazo/contracts";
import { Button } from "@rakazo/ui-web";
import { Undo2 } from "lucide-react";

export function ComputerReleaseActions({
  takeoverRequested,
  onRelease,
}: {
  takeoverRequested: boolean;
  onRelease: (reason?: ComputerReleaseReason) => Promise<void>;
}) {
  if (!takeoverRequested) {
    return (
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="max-[480px]:size-8 max-[480px]:px-0"
        aria-label={t`Hand back control`}
        title={t`Hand back control`}
        data-testid="computer-release-control"
        onClick={() => void onRelease()}
      >
        <Undo2 size={16} strokeWidth={1.8} className="shrink-0" />
        <Trans>
          <span className="max-[480px]:hidden">Hand back control</span>
        </Trans>
      </Button>
    );
  }
  return (
    <div className="flex items-center gap-2">
      <Button type="button" variant="outline" size="sm" onClick={() => void onRelease("skipped")}>
        <Trans>Skip</Trans>
      </Button>
      <Button type="button" size="sm" onClick={() => void onRelease("done")}>
        <Trans>I’m done</Trans>
      </Button>
    </div>
  );
}
