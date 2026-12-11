"use client";

import {
  BarChart3,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Copy,
  ExternalLink,
  LayoutGrid,
  Link2,
  Trash2,
} from "lucide-react";
import { useEffect, useRef, useState, useTransition } from "react";
import { LinkPageView } from "@/components/social/link-page-view";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input, Label, Select, Textarea } from "@/components/ui/input";
import type { LinkDesign, LinkPage } from "@/lib/social/plan";
import { saveLinkPageWhole } from "./month-actions";

type Block = LinkPage["links"][number];
type BrandInfo = {
  id: string;
  name: string;
  main: boolean;
  logoUrl: string | null;
  colors: string[];
};
type Photo = { id: string; url: string };

const TABS = ["Profile", "Blocks", "Design"] as const;
type Tab = (typeof TABS)[number];

const COLOR_FIELDS: { key: keyof Omit<LinkDesign, "shape" | "logo_shape">; label: string }[] = [
  { key: "background", label: "Background" },
  { key: "text", label: "Words" },
  { key: "button", label: "Buttons" },
  { key: "button_text", label: "Words on buttons" },
];

const newId = (taken: Set<string>) => {
  let id = `b-${Date.now().toString(36)}`;
  for (let n = 2; taken.has(id); n++) id = `b-${Date.now().toString(36)}-${n}`;
  return id;
};

/**
 * The link page editor, laid out like the business's earlier link-in-bio
 * tool: Profile, Blocks and Design, with the page drawn live in a phone
 * beside it. Every change saves by itself (the whole page through
 * `saveLinkPageWhole`, checked on the server); the preview draws the same
 * component the public page does.
 */
export function LinkEditor({
  slug,
  initial,
  address,
  brands,
  photos,
  clicks,
  canEdit,
}: {
  slug: string;
  initial: LinkPage;
  /** The page's public address. */
  address: string;
  brands: BrandInfo[];
  /** The workspace's recent photos, for cards' pictures. */
  photos: Photo[];
  /** Taps per link id, all time. */
  clicks: Record<string, number>;
  canEdit: boolean;
}) {
  const [page, setPage] = useState(initial);
  const [tab, setTab] = useState<Tab>("Blocks");
  const [open, setOpen] = useState<string | null>(null);
  const [status, setStatus] = useState<"saved" | "saving" | { error: string }>("saved");
  const [copied, setCopied] = useState(false);
  const [, startTransition] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(page);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const save = () => {
    const body = latest.current;
    startTransition(async () => {
      const result = await saveLinkPageWhole(slug, body);
      if (latest.current !== body) return;
      setStatus(result.error ? { error: result.error } : "saved");
    });
  };
  const change = (next: LinkPage, quick = false) => {
    latest.current = next;
    setPage(next);
    setStatus("saving");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(save, quick ? 50 : 700);
  };

  const setBlock = (id: string, patch: Partial<Block>, quick = false) =>
    change(
      { ...page, links: page.links.map((link) => (link.id === id ? { ...link, ...patch } : link)) },
      quick,
    );
  const move = (index: number, by: -1 | 1) => {
    const links = [...page.links];
    const [block] = links.splice(index, 1);
    links.splice(index + by, 0, block);
    change({ ...page, links }, true);
  };
  const add = (kind: Block["kind"]) => {
    if (page.links.length >= 30) return;
    const id = newId(new Set(page.links.map((link) => link.id)));
    // A new block starts switched off, so a half-typed one never shows on the live page.
    const block: Block = {
      id,
      kind,
      label: kind === "card" ? "Featured" : "New link",
      url: "https://",
      on: false,
      description: "",
      image_asset_id: null,
    };
    latest.current = { ...page, links: [block, ...page.links] };
    setPage(latest.current);
    setOpen(id);
  };

  const brand =
    brands.find((b) => b.id === page.brand_id) ?? brands.find((b) => b.main) ?? brands[0];
  const photoUrl = (id: string | null) => photos.find((photo) => photo.id === id)?.url ?? null;
  const total = Object.values(clicks).reduce((sum, n) => sum + n, 0);
  const disabled = !canEdit;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <span className="text-meta mr-auto" aria-live="polite">
          {!canEdit ? (
            <span className="text-muted-foreground">
              Only an owner or admin can change the link page.
            </span>
          ) : typeof status === "object" ? (
            <span className="text-brick">{status.error}</span>
          ) : (
            <span className="text-muted-foreground">
              {status === "saved" ? "Saved" : "Saving…"}
            </span>
          )}
        </span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            void navigator.clipboard?.writeText(address).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            });
          }}
        >
          <Copy className="size-4" aria-hidden /> {copied ? "Copied" : "Copy"}
        </Button>
        <Button asChild variant="outline" size="sm">
          <a href={address} target="_blank" rel="noopener">
            <ExternalLink className="size-4" aria-hidden /> Open
          </a>
        </Button>
      </div>

      <div className="bg-sunken flex flex-wrap items-center gap-3 rounded-lg px-4 py-2.5 text-sm">
        <code className="min-w-0 flex-1 truncate">{address}</code>
        <span className="text-muted-foreground flex items-center gap-1.5">
          <BarChart3 className="size-4" aria-hidden />
          {total.toLocaleString("en-US")} total {total === 1 ? "click" : "clicks"}
        </span>
        {!page.published && (
          <span className="text-ochre-text font-semibold">Not published yet</span>
        )}
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-[1fr_20rem]">
        <div className="flex min-w-0 flex-col gap-4">
          <div className="bg-sunken grid grid-cols-3 gap-1 rounded-full p-1" role="tablist">
            {TABS.map((name) => (
              <button
                key={name}
                type="button"
                role="tab"
                aria-selected={tab === name}
                onClick={() => setTab(name)}
                className={`rounded-full py-1.5 text-sm ${
                  tab === name ? "bg-card font-semibold shadow-sm" : "text-text-2 hover:bg-hover"
                }`}
              >
                {name}
              </button>
            ))}
          </div>

          {tab === "Profile" && (
            <Card>
              <CardContent className="flex flex-col gap-4 pt-4 sm:pt-5">
                <label className="flex items-center gap-2 text-sm font-semibold">
                  <input
                    type="checkbox"
                    checked={page.published}
                    disabled={disabled}
                    onChange={(event) => change({ ...page, published: event.target.checked }, true)}
                  />
                  Published: the page is live at its address
                </label>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="link-name">Name</Label>
                  <Input
                    id="link-name"
                    maxLength={80}
                    placeholder={brand?.name ?? ""}
                    value={page.heading}
                    disabled={disabled}
                    onChange={(event) => change({ ...page, heading: event.target.value })}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="link-bio">Bio</Label>
                  <Textarea
                    id="link-bio"
                    rows={3}
                    maxLength={300}
                    value={page.intro}
                    disabled={disabled}
                    onChange={(event) => change({ ...page, intro: event.target.value })}
                  />
                </div>
                {brands.length > 1 && (
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="link-brand">Brand</Label>
                    <Select
                      id="link-brand"
                      value={page.brand_id ?? ""}
                      disabled={disabled}
                      onChange={(event) =>
                        change({ ...page, brand_id: event.target.value || null }, true)
                      }
                    >
                      <option value="">The main brand</option>
                      {brands.map((choice) => (
                        <option key={choice.id} value={choice.id}>
                          {choice.name}
                        </option>
                      ))}
                    </Select>
                  </div>
                )}
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={page.show_logo}
                    disabled={disabled}
                    onChange={(event) => change({ ...page, show_logo: event.target.checked }, true)}
                  />
                  Show the logo above the name
                  {!brand?.logoUrl && (
                    <span className="text-muted-foreground text-meta">
                      (add a picture tagged “logo” in Assets, or pick one in the brand kit)
                    </span>
                  )}
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={page.show_posts}
                    disabled={disabled}
                    onChange={(event) =>
                      change({ ...page, show_posts: event.target.checked }, true)
                    }
                  />
                  Show recent posts under the links
                </label>
              </CardContent>
            </Card>
          )}

          {tab === "Blocks" && (
            <>
              <Card>
                <CardContent className="flex flex-wrap items-center gap-2 pt-4 sm:pt-5">
                  <span className="mr-auto text-sm font-semibold">Add a block</span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={disabled || page.links.length >= 30}
                    onClick={() => add("link")}
                  >
                    <Link2 className="size-4" aria-hidden /> Link
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={disabled || page.links.length >= 30}
                    onClick={() => add("card")}
                  >
                    <LayoutGrid className="size-4" aria-hidden /> Featured card
                  </Button>
                </CardContent>
              </Card>
              {page.links.length === 0 && (
                <p className="text-muted-foreground text-sm">
                  No blocks yet. Add a link to your shop, a class, or anything you&apos;d point
                  people to.
                </p>
              )}
              <ul className="flex flex-col gap-2">
                {page.links.map((block, index) => {
                  const expanded = open === block.id;
                  return (
                    <li key={block.id}>
                      <Card>
                        <div className="flex items-center gap-2 px-3 py-2.5">
                          <span className="flex flex-col">
                            <button
                              type="button"
                              aria-label={`Move ${block.label} up`}
                              disabled={disabled || index === 0}
                              onClick={() => move(index, -1)}
                              className="text-text-2 hover:text-foreground disabled:opacity-30"
                            >
                              <ChevronUp className="size-4" aria-hidden />
                            </button>
                            <button
                              type="button"
                              aria-label={`Move ${block.label} down`}
                              disabled={disabled || index === page.links.length - 1}
                              onClick={() => move(index, 1)}
                              className="text-text-2 hover:text-foreground disabled:opacity-30"
                            >
                              <ChevronDown className="size-4" aria-hidden />
                            </button>
                          </span>
                          {block.kind === "card" ? (
                            <LayoutGrid className="text-text-2 size-4 shrink-0" aria-hidden />
                          ) : (
                            <Link2 className="text-text-2 size-4 shrink-0" aria-hidden />
                          )}
                          <button
                            type="button"
                            onClick={() => setOpen(expanded ? null : block.id)}
                            className="min-w-0 flex-1 text-left"
                            aria-expanded={expanded}
                          >
                            <span className="block truncate text-sm font-semibold">
                              {block.label}
                            </span>
                            <span className="text-muted-foreground text-meta block truncate">
                              {block.url}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setOpen(expanded ? null : block.id)}
                            className="text-muted-foreground text-meta flex items-center gap-1 whitespace-nowrap"
                            aria-label={`${expanded ? "Close" : "Edit"} ${block.label}`}
                          >
                            <ChevronRight
                              className={`size-4 transition-transform ${expanded ? "rotate-90" : ""}`}
                              aria-hidden
                            />
                            {(clicks[block.id] ?? 0).toLocaleString("en-US")}{" "}
                            {clicks[block.id] === 1 ? "click" : "clicks"}
                          </button>
                          <label className="flex items-center" title="Show on the page">
                            <span className="sr-only">Show {block.label} on the page</span>
                            <input
                              type="checkbox"
                              role="switch"
                              className="accent-teal size-4"
                              checked={block.on}
                              disabled={disabled}
                              onChange={(event) =>
                                setBlock(block.id, { on: event.target.checked }, true)
                              }
                            />
                          </label>
                          {canEdit && (
                            <button
                              type="button"
                              aria-label={`Remove ${block.label}`}
                              onClick={() =>
                                change(
                                  {
                                    ...page,
                                    links: page.links.filter((link) => link.id !== block.id),
                                  },
                                  true,
                                )
                              }
                              className="text-text-2 hover:text-brick p-1"
                            >
                              <Trash2 className="size-4" aria-hidden />
                            </button>
                          )}
                        </div>
                        {expanded && (
                          <div className="border-border flex flex-col gap-3 border-t px-3 py-3">
                            <div className="grid gap-3 sm:grid-cols-2">
                              <div className="flex flex-col gap-1.5">
                                <Label htmlFor={`label-${block.id}`}>Title</Label>
                                <Input
                                  id={`label-${block.id}`}
                                  maxLength={60}
                                  value={block.label}
                                  disabled={disabled}
                                  onChange={(event) =>
                                    setBlock(block.id, { label: event.target.value })
                                  }
                                />
                              </div>
                              <div className="flex flex-col gap-1.5">
                                <Label htmlFor={`url-${block.id}`}>Web address</Label>
                                <Input
                                  id={`url-${block.id}`}
                                  type="url"
                                  maxLength={500}
                                  value={block.url}
                                  disabled={disabled}
                                  onChange={(event) =>
                                    setBlock(block.id, { url: event.target.value.trim() })
                                  }
                                />
                              </div>
                            </div>
                            {block.kind === "card" && (
                              <>
                                <div className="flex flex-col gap-1.5">
                                  <Label htmlFor={`about-${block.id}`}>A line about it</Label>
                                  <Input
                                    id={`about-${block.id}`}
                                    maxLength={200}
                                    value={block.description}
                                    disabled={disabled}
                                    onChange={(event) =>
                                      setBlock(block.id, { description: event.target.value })
                                    }
                                  />
                                </div>
                                <div className="flex flex-col gap-1.5">
                                  <span className="text-text-2 text-xs leading-tight font-semibold">
                                    Picture
                                  </span>
                                  {photos.length === 0 ? (
                                    <p className="text-muted-foreground text-sm">
                                      Add photos in Assets to put one on a card.
                                    </p>
                                  ) : (
                                    <div className="grid grid-cols-6 gap-1.5 sm:grid-cols-8">
                                      <button
                                        type="button"
                                        disabled={disabled}
                                        onClick={() =>
                                          setBlock(block.id, { image_asset_id: null }, true)
                                        }
                                        className={`text-meta border-border aspect-square rounded-md border ${
                                          block.image_asset_id === null ? "ring-teal ring-2" : ""
                                        }`}
                                      >
                                        None
                                      </button>
                                      {photos.map((photo) => (
                                        <button
                                          key={photo.id}
                                          type="button"
                                          disabled={disabled}
                                          aria-label="Use this picture"
                                          aria-pressed={block.image_asset_id === photo.id}
                                          onClick={() =>
                                            setBlock(block.id, { image_asset_id: photo.id }, true)
                                          }
                                          className={`overflow-hidden rounded-md ${
                                            block.image_asset_id === photo.id
                                              ? "ring-teal ring-2"
                                              : ""
                                          }`}
                                        >
                                          {/* eslint-disable-next-line @next/next/no-img-element -- our own storage */}
                                          <img
                                            src={photo.url}
                                            alt=""
                                            loading="lazy"
                                            className="aspect-square w-full object-cover"
                                          />
                                        </button>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              </>
                            )}
                            {!block.on && (
                              <p className="text-muted-foreground text-meta">
                                Switched off: it stays here but isn&apos;t on the page. Switch it on
                                when it&apos;s ready.
                              </p>
                            )}
                          </div>
                        )}
                      </Card>
                    </li>
                  );
                })}
              </ul>
            </>
          )}

          {tab === "Design" && (
            <Card>
              <CardContent className="flex flex-col gap-5 pt-4 sm:pt-5">
                {COLOR_FIELDS.map((field) => (
                  <div key={field.key} className="flex flex-wrap items-center gap-3">
                    <Label htmlFor={`color-${field.key}`} className="w-36">
                      {field.label}
                    </Label>
                    <input
                      id={`color-${field.key}`}
                      type="color"
                      value={page.design[field.key]}
                      disabled={disabled}
                      onChange={(event) =>
                        change({
                          ...page,
                          design: { ...page.design, [field.key]: event.target.value },
                        })
                      }
                      className="border-border h-9 w-12 cursor-pointer rounded-md border"
                    />
                    <code className="text-meta">{page.design[field.key]}</code>
                    {brand && brand.colors.length > 0 && (
                      <span className="flex gap-1" aria-label="Your brand's colors">
                        {brand.colors.map((color) => (
                          <button
                            key={color}
                            type="button"
                            disabled={disabled}
                            title={color}
                            aria-label={`Use ${color}`}
                            onClick={() =>
                              change(
                                { ...page, design: { ...page.design, [field.key]: color } },
                                true,
                              )
                            }
                            className="border-border size-6 rounded-full border"
                            style={{ background: color }}
                          />
                        ))}
                      </span>
                    )}
                  </div>
                ))}
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-text-2 w-36 text-xs leading-tight font-semibold">
                    Button shape
                  </span>
                  {(["pill", "rounded", "square"] as const).map((shape) => (
                    <Button
                      key={shape}
                      type="button"
                      size="sm"
                      variant={page.design.shape === shape ? "dark" : "outline"}
                      aria-pressed={page.design.shape === shape}
                      disabled={disabled}
                      onClick={() => change({ ...page, design: { ...page.design, shape } }, true)}
                    >
                      {shape === "pill" ? "Round" : shape === "rounded" ? "Soft corners" : "Square"}
                    </Button>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-text-2 w-36 text-xs leading-tight font-semibold">Logo</span>
                  {(["whole", "circle", "rounded"] as const).map((logoShape) => (
                    <Button
                      key={logoShape}
                      type="button"
                      size="sm"
                      variant={page.design.logo_shape === logoShape ? "dark" : "outline"}
                      aria-pressed={page.design.logo_shape === logoShape}
                      disabled={disabled}
                      onClick={() =>
                        change({ ...page, design: { ...page.design, logo_shape: logoShape } }, true)
                      }
                    >
                      {logoShape === "whole"
                        ? "Whole, not cropped"
                        : logoShape === "circle"
                          ? "Circle"
                          : "Rounded square"}
                    </Button>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}
        </div>

        <div className="flex flex-col items-center gap-2 lg:sticky lg:top-4">
          <span className="text-muted-foreground text-meta font-semibold">Live preview</span>
          <div className="border-foreground h-[36rem] w-full max-w-[18rem] overflow-y-auto rounded-[2.5rem] border-[6px] shadow-lg">
            <LinkPageView
              compact
              name={page.heading || brand?.name || ""}
              intro={page.intro}
              logoUrl={page.show_logo ? (brand?.logoUrl ?? null) : null}
              items={page.links
                .filter((link) => link.on)
                .map((link) => ({
                  id: link.id,
                  kind: link.kind,
                  label: link.label,
                  description: link.kind === "card" ? link.description : "",
                  imageUrl: link.kind === "card" ? photoUrl(link.image_asset_id) : null,
                }))}
              photos={[]}
              design={page.design}
              hrefFor={() => "#"}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
