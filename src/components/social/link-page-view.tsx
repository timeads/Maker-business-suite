import type { LinkDesign } from "@/lib/social/plan";

export type LinkViewItem = {
  id: string;
  kind: "link" | "card";
  label: string;
  description: string;
  /** A card's picture, from our own storage. */
  imageUrl: string | null;
};

const RADIUS: Record<LinkDesign["shape"], string> = {
  pill: "9999px",
  rounded: "14px",
  square: "4px",
};

/**
 * A link page as a visitor sees it: drawn the same on the public page and in
 * the editor's phone preview. Colors come only from the saved design (checked
 * hex values); words are React text; every link goes through `hrefFor`, so
 * the public page can count a tap before going on.
 */
export function LinkPageView({
  name,
  intro,
  logoUrl,
  items,
  photos,
  design,
  hrefFor,
  compact = false,
}: {
  name: string;
  intro: string;
  logoUrl: string | null;
  items: LinkViewItem[];
  photos: string[];
  design: LinkDesign;
  hrefFor: (id: string) => string;
  /** The phone preview: smaller type and spacing. */
  compact?: boolean;
}) {
  const radius = RADIUS[design.shape];
  const cardRadius = design.shape === "pill" ? "22px" : radius;
  return (
    <div
      className={compact ? "min-h-full px-4 py-8" : "min-h-dvh px-4 py-12"}
      style={{ background: design.background, color: design.text }}
    >
      <div className={`mx-auto flex w-full max-w-md flex-col ${compact ? "gap-5" : "gap-8"}`}>
        <header className="flex flex-col items-center gap-2 text-center">
          {logoUrl && (
            // eslint-disable-next-line @next/next/no-img-element -- a picture from our own storage
            <img
              src={logoUrl}
              alt=""
              className={
                design.logo_shape === "whole"
                  ? `${compact ? "h-14 max-w-40" : "h-24 max-w-64"} w-auto object-contain`
                  : `${compact ? "size-14" : "size-24"} object-cover ${
                      design.logo_shape === "circle" ? "rounded-full" : "rounded-2xl"
                    }`
              }
            />
          )}
          <h1
            className={`${compact ? "text-base" : "text-2xl"} leading-tight font-bold tracking-[-0.015em] text-balance`}
          >
            {name}
          </h1>
          {intro && (
            <p className={`font-read ${compact ? "text-xs" : "text-sm"} opacity-80`}>{intro}</p>
          )}
        </header>
        <ul className={`flex flex-col ${compact ? "gap-2" : "gap-3"}`}>
          {items.map((item) => (
            <li key={item.id}>
              <a
                href={hrefFor(item.id)}
                rel="noopener"
                className="block overflow-hidden text-center font-semibold shadow-sm transition-transform duration-150 outline-none hover:-translate-y-px focus-visible:ring-2 focus-visible:ring-current"
                style={{
                  background: design.button,
                  color: design.button_text,
                  borderRadius: item.kind === "card" ? cardRadius : radius,
                }}
              >
                {item.kind === "card" && item.imageUrl && (
                  // eslint-disable-next-line @next/next/no-img-element -- a picture from our own storage
                  <img
                    src={item.imageUrl}
                    alt=""
                    loading="lazy"
                    className="aspect-[16/9] w-full object-cover"
                  />
                )}
                <span
                  className={`block ${compact ? "px-4 py-2.5 text-xs" : "px-5 py-4"} ${
                    item.kind === "card" ? "text-left" : ""
                  }`}
                >
                  {item.label}
                  {item.kind === "card" && item.description && (
                    <span
                      className={`font-read mt-0.5 block font-normal opacity-75 ${compact ? "text-tiny" : "text-sm"}`}
                    >
                      {item.description}
                    </span>
                  )}
                </span>
              </a>
            </li>
          ))}
        </ul>
        {photos.length > 0 && (
          <ul className="grid grid-cols-3 gap-1.5">
            {photos.map((url) => (
              <li key={url}>
                {/* eslint-disable-next-line @next/next/no-img-element -- a picture from our own storage */}
                <img
                  src={url}
                  alt={`A recent photo from ${name}`}
                  loading="lazy"
                  className="aspect-square w-full rounded-md object-cover"
                />
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
