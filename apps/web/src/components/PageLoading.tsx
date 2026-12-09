import { useLingui } from "@lingui/react/macro";

/** A whole-page wait. The Ocelot cat spins while the page loads and fades in
 * late, so a quick load paints nothing in between. Reduced-motion users get
 * a static cat. */
export function PageLoading(props: React.ComponentPropsWithoutRef<"div">) {
  const { t } = useLingui();
  return (
    <div className="grid h-full place-items-center bg-background" {...props}>
      <span className="animate-in fade-in-0 fill-mode-both delay-500 duration-300 motion-reduce:animate-none">
        <img
          src="/ocelot.svg"
          alt={t`Loading…`}
          className="size-12 animate-spin motion-reduce:animate-none"
        />
      </span>
    </div>
  );
}
