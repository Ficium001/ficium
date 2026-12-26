/**
 * @page Advisor
 * @description
 *   Fixie — the AI relationship manager. Thin orchestrator: wires the chat
 *   hook to the hero, the ask-rail, the chat stream and the
 *   composer. All content lives in ../config; all logic in ../hooks.
 * @owner Ficium Engineering
 */

import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { FiciumLogo, AssistantMark, PageShell } from "@/shared/ui";
import { ASSISTANT_NAME } from "@/shared/lib/assistantName";
import { useAppSettings } from "@/shared/settings/appSettings";
import { useProfile } from "../../dashboard/hooks/useDashboard";
import { useAdvisorChat } from "../hooks/useAdvisorChat";
import { AdvisorHero, AskRail, ChatBubble, ThinkingBubble, Composer } from "../components";

export default function Advisor() {
  const assistantOn = useAppSettings()["app.fia_enabled"];
  if (!assistantOn) return <AssistantOff />;
  return <AdvisorOn />;
}

/** Fixie switched off in the admin site: say so plainly instead of a broken chat. */
function AssistantOff() {
  return (
    <PageShell>
      <div className="max-w-[480px] mx-auto px-6 py-16 text-center">
        <AssistantMark size={48} className="mx-auto mb-4" />
        <h1 className="font-display text-[22px] font-bold text-ink mb-2">{ASSISTANT_NAME} is resting</h1>
        <p className="text-[14px] text-muted leading-relaxed">
          {ASSISTANT_NAME}, your AI adviser, isn&apos;t available right now. Everything else in Ficium works as usual.
        </p>
        <Link to="/dashboard" className="inline-block mt-6 text-ficium font-semibold no-underline">Back to home</Link>
      </div>
    </PageShell>
  );
}

function AdvisorOn() {
  const { data: profile } = useProfile();
  const firstName = profile?.firstName ?? profile?.fullName?.split(" ")[0] ?? "there";

  const { messages, thinking, remaining, exhausted, send, historyFailed, reloadHistory } = useAdvisorChat(
    firstName,
    profile?.userId,
  );

  const [input, setInput] = useState("");
  const bottomRef = useRef<HTMLDivElement>(null);

  // Auto-scroll the stream as it grows.
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, thinking]);

  const ask = (q: string) => send(q);
  const submit = () => { send(input); setInput(""); };

  return (
    <PageShell>

      <div className="mb-[18px]">
        <FiciumLogo heightPx={24} withWordmark />
      </div>

      {/* Hero */}
      <AdvisorHero firstName={firstName} />

      {/* Body grid: ask rail + chat stream */}
      <div className="grid grid-cols-1 lg:grid-cols-[300px_1fr] gap-5 mt-5 items-start">
        <div className="order-2 lg:order-1">
          <AskRail onAsk={ask} />
        </div>

        <main className="order-1 lg:order-2 flex flex-col gap-[18px]">
          {historyFailed && (
            <p role="alert" className="text-[13px] text-muted">
              Your earlier messages couldn’t load.{" "}
              <button type="button" onClick={reloadHistory} className="min-h-11 px-1 font-semibold text-ficium">Try again</button>
            </p>
          )}
          {messages.map((m) => (
            <ChatBubble key={m.id} message={m} onChip={ask} />
          ))}
          {thinking && <ThinkingBubble />}
          <div ref={bottomRef} />

          {/* The strip below fills the gap down to the menu, so replies do not show through it. */}
          <div className="sticky z-10 bottom-[80px] pt-2 pb-1 bg-paper after:content-[''] after:absolute after:inset-x-0 after:top-full after:h-5 after:bg-paper">
            <Composer
              value={input}
              onChange={setInput}
              onSubmit={submit}
              onChip={ask}
              thinking={thinking}
              exhausted={exhausted}
              remaining={remaining}
            />
          </div>
        </main>
      </div>
    </PageShell>
  );
}
