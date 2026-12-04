"use client";

import { useActionState, useState } from "react";
import { FormMessage } from "@/components/ui/form-message";
import { Input, Label, Select } from "@/components/ui/input";
import { SaveButton } from "@/components/ui/save-button";
import type { HelpdeskState } from "@/app/w/[slug]/helpdesk/actions";
import { saveChatSettings } from "@/app/w/[slug]/helpdesk/chat-settings-actions";
import { dayRows } from "@/lib/helpdesk/auto-reply/form";
import { CHAT_AI, CHAT_FALLBACK_WORDS, type ChatConfig } from "@/lib/helpdesk/chat/config";
import { CHAT_AI_LABELS } from "@/lib/helpdesk/chat/form";

const AREA =
  "border-input bg-card placeholder:text-muted-foreground focus-visible:border-foreground focus-visible:ring-foreground/15 font-read w-full rounded-sm border px-[11px] py-2 text-sm outline-none focus-visible:ring-2 disabled:opacity-60";
const BOX = "border-border flex flex-col gap-3 rounded-lg border px-4 py-4";

/** Everything about website chat, saved together. */
export function ChatSettingsForm({
  slug,
  settings,
  businessName,
  timeZone,
  canEdit,
}: {
  slug: string;
  settings: ChatConfig;
  businessName: string;
  timeZone: string;
  canEdit: boolean;
}) {
  const [state, action] = useActionState<HelpdeskState, FormData>(
    saveChatSettings.bind(null, slug),
    {},
  );
  const [ai, setAi] = useState(settings.ai);
  return (
    <form action={action} className="flex flex-col gap-5">
      <fieldset disabled={!canEdit} className={BOX}>
        <legend className="px-1 text-sm font-bold">The chat bubble</legend>
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input type="checkbox" name="on" value="1" defaultChecked={settings.on} />
          Show the chat bubble on my site
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="chat-title">Title</Label>
            <Input
              id="chat-title"
              name="title"
              maxLength={60}
              defaultValue={settings.title}
              placeholder={CHAT_FALLBACK_WORDS.title(businessName)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="chat-position">Corner</Label>
            <Select id="chat-position" name="position" defaultValue={settings.position}>
              <option value="right">Bottom right</option>
              <option value="left">Bottom left</option>
            </Select>
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="chat-greeting">Greeting</Label>
          <textarea
            id="chat-greeting"
            name="greeting"
            rows={2}
            maxLength={300}
            defaultValue={settings.greeting}
            placeholder={CHAT_FALLBACK_WORDS.greeting}
            className={AREA}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="chat-assistant">Name over Claude&apos;s answers</Label>
          <input
            id="chat-assistant"
            name="assistant_name"
            maxLength={40}
            defaultValue={settings.assistant_name}
            placeholder={CHAT_FALLBACK_WORDS.assistant_name}
            className={AREA}
          />
          <p className="text-muted-foreground text-meta">
            Shoppers always see &ldquo;automated&rdquo; beside it, so nobody mistakes it for a
            person.
          </p>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="chat-away">When nobody is in</Label>
          <textarea
            id="chat-away"
            name="away_message"
            rows={2}
            maxLength={300}
            defaultValue={settings.away_message}
            placeholder={CHAT_FALLBACK_WORDS.away_message}
            className={AREA}
          />
          <p className="text-muted-foreground text-xs">
            Shown outside your chat hours. Shoppers can still write; you answer by email.
          </p>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="chat-color">Colour</Label>
          <div className="flex items-center gap-2 text-sm">
            <Input
              id="chat-color"
              name="color"
              defaultValue={settings.color}
              placeholder="#1f3b33"
              pattern="^#[0-9a-fA-F]{6}$"
              className="w-32"
            />
            <span className="text-muted-foreground text-xs">
              Leave empty to use your brand kit&apos;s main colour.
            </span>
          </div>
        </div>
      </fieldset>

      <fieldset disabled={!canEdit} className={BOX}>
        <legend className="px-1 text-sm font-bold">Who answers first</legend>
        <div className="flex flex-col gap-2">
          {CHAT_AI.map((choice) => (
            <label
              key={choice}
              className="border-border has-[:checked]:border-ochre flex gap-3 rounded-md border px-3 py-2.5"
            >
              <input
                type="radio"
                name="ai"
                value={choice}
                checked={ai === choice}
                onChange={() => setAi(choice)}
                className="mt-1"
              />
              <span>
                <span className="block text-sm font-semibold">{CHAT_AI_LABELS[choice].title}</span>
                <span className="text-muted-foreground block text-xs">
                  {CHAT_AI_LABELS[choice].detail}
                </span>
              </span>
            </label>
          ))}
        </div>
        {ai === "auto" && (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="chat-max-ai">Claude&apos;s answers in one chat, at most</Label>
            <Input
              id="chat-max-ai"
              type="number"
              name="max_ai_replies"
              min={1}
              max={50}
              defaultValue={settings.max_ai_replies}
              className="w-24"
            />
            <p className="text-muted-foreground text-xs">
              After that, a person takes over. Claude only uses your help articles that are
              published or marked shareable, and every answer counts against your plan&apos;s AI
              allowance. When it runs out, your team answers.
            </p>
          </div>
        )}
        {ai !== "auto" && (
          <input type="hidden" name="max_ai_replies" value={settings.max_ai_replies} />
        )}
        {ai !== "off" ? (
          <div className="flex flex-col gap-2">
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                name="stock_answers"
                value="1"
                defaultChecked={settings.stock_answers}
                className="mt-1"
              />
              <span>
                <span className="block font-semibold">
                  Let Claude answer &ldquo;is this in stock?&rdquo; and &ldquo;when will it be
                  back?&rdquo;
                </span>
                <span className="text-muted-foreground block text-xs">
                  From Stock: whether the item is on the shelf and, if not, roughly when the order
                  on its way should arrive. Claude never says how many you have, who supplies it or
                  a date that has passed; without a date it hands over to your team.
                </span>
              </span>
            </label>
            <div className="flex flex-col gap-1.5 pl-6">
              <Label htmlFor="chat-stock-buffer">Days to add for checking a delivery in</Label>
              <Input
                id="chat-stock-buffer"
                type="number"
                name="stock_buffer_days"
                min={0}
                max={30}
                defaultValue={settings.stock_buffer_days}
                className="w-24"
              />
            </div>
          </div>
        ) : (
          <>
            {settings.stock_answers && <input type="hidden" name="stock_answers" value="1" />}
            <input type="hidden" name="stock_buffer_days" value={settings.stock_buffer_days} />
          </>
        )}
      </fieldset>

      <fieldset disabled={!canEdit} className={BOX}>
        <legend className="px-1 text-sm font-bold">Chat hours</legend>
        <p className="text-muted-foreground text-xs">
          When someone is around to answer, on your workspace&apos;s clocks (
          {timeZone.replace(/_/g, " ")}).
        </p>
        <ul className="flex flex-col gap-2">
          {dayRows(settings.hours).map((day) => (
            <li key={day.weekday} className="flex flex-wrap items-center gap-2 text-sm">
              <label className="flex w-32 items-center gap-2">
                <input
                  type="checkbox"
                  name={`day_${day.weekday}_open`}
                  value="1"
                  defaultChecked={day.open}
                />
                {day.name}
              </label>
              <Label htmlFor={`chat-day-${day.weekday}-start`} className="sr-only">
                {day.name} starts
              </Label>
              <Input
                id={`chat-day-${day.weekday}-start`}
                type="time"
                name={`day_${day.weekday}_start`}
                defaultValue={day.start}
                className="w-32"
              />
              <span className="text-muted-foreground">to</span>
              <Label htmlFor={`chat-day-${day.weekday}-end`} className="sr-only">
                {day.name} ends
              </Label>
              <Input
                id={`chat-day-${day.weekday}-end`}
                type="time"
                name={`day_${day.weekday}_end`}
                defaultValue={day.end}
                className="w-32"
              />
            </li>
          ))}
        </ul>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="chat-handoff">
            If nobody has replied in the chat after this many minutes, carry on by email
          </Label>
          <Input
            id="chat-handoff"
            type="number"
            name="handoff_minutes"
            min={1}
            max={60}
            defaultValue={settings.handoff_minutes}
            className="w-24"
          />
          <p className="text-muted-foreground text-xs">
            The shopper gets the chat so far by email, and their reply comes back to the same
            conversation. The same happens if they leave the page before anyone answers.
          </p>
        </div>
      </fieldset>

      <fieldset disabled={!canEdit} className={BOX}>
        <legend className="px-1 text-sm font-bold">Your sites</legend>
        <Label htmlFor="chat-origins">Other sites the bubble may run on</Label>
        <textarea
          id="chat-origins"
          name="origins"
          rows={2}
          defaultValue={settings.origins.join("\n")}
          placeholder="https://www.example.com"
          className={AREA}
        />
        <p className="text-muted-foreground text-xs">
          Your shop&apos;s own address and the website in your brand kit work already. Add any other
          site, one per line, starting with https://.
        </p>
      </fieldset>

      {canEdit ? (
        <div className="flex flex-col gap-2">
          <FormMessage>{state.error}</FormMessage>
          <FormMessage kind="success">{state.message}</FormMessage>
          <SaveButton pendingText="Saving…" className="w-fit">
            Save website chat
          </SaveButton>
        </div>
      ) : (
        <p className="text-muted-foreground text-sm">Owners and admins change website chat.</p>
      )}
    </form>
  );
}
