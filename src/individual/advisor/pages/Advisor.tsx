/**
 * @page Advisor
 * @description
 *   Fixie, the AI adviser. /advisor is a new chat, /advisor/:chatId a saved one, /advisor?questions the common questions. The history is at the side, on a
 *   phone in a panel. Puts components together: what is said is in ../hooks, the wording in ../config.
 * @owner Ficium Engineering
 */

import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { History, SquarePen } from "lucide-react";
import { AssistantMark, LoadError, PageShell } from "@/shared/ui";
import { ASSISTANT_NAME } from "@/shared/lib/assistantName";
import { useAppSettings } from "@/shared/settings/appSettings";
import { useProfile } from "../../dashboard/hooks/useDashboard";
import { useAdvisorChat } from "../hooks/useAdvisorChat";
import { useFaqs } from "../hooks/useFaqs";
import { ChatHistory, CommonQuestions, Composer, Conversation, HistoryPanel, Welcome } from "../components";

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

const ICON_BUTTON = "flex h-11 min-w-11 items-center justify-center gap-1.5 rounded-xl px-2.5 text-[13.5px] font-semibold text-fg-2 no-underline hover:bg-ink/4 transition-colors";

function AdvisorOn() {
  const { chatId } = useParams();
  const { data: profile } = useProfile();
  const { chat, saved, ready, remaining, send, retry } = useAdvisorChat(chatId);

  const faqs = useFaqs();
  const [params] = useSearchParams();
  const questions = !chatId && params.has("questions");

  // The panel is a step in the browser's history, so the phone's back button closes it instead of leaving.
  const { state, pathname, search } = useLocation();
  const navigate = useNavigate();
  const panelOpen = (state as { history?: boolean } | null)?.history === true;

  const gone = (saved.error as { code?: string } | null)?.code === "NOT_FOUND";

  return (
    <>
      <div inert={panelOpen}>
        <PageShell fill>
          <div className="flex h-full">
            <aside className="hidden w-[280px] shrink-0 border-r border-line lg:block"><ChatHistory openId={chatId} /></aside>

            <main className="flex min-w-0 flex-1 flex-col">
              <header className="grid h-14 shrink-0 grid-cols-[1fr_auto_1fr] items-center border-b border-line px-1.5 lg:hidden">
                <button type="button" onClick={() => void navigate(pathname + search, { state: { history: true } })} className={`${ICON_BUTTON} justify-self-start`}>
                  <History size={19} aria-hidden /> History
                </button>
                <span className="flex items-center gap-2 font-display text-[17px] font-bold text-ink">
                  <AssistantMark size={24} /> {ASSISTANT_NAME}
                </span>
                {chatId && <Link to="/advisor" className={`${ICON_BUTTON} justify-self-end`}><SquarePen size={18} aria-hidden /> New</Link>}
              </header>

              {questions && faqs.data?.length ? (
                <CommonQuestions faqs={faqs.data} onAsk={remaining > 0 ? send : undefined} />
              ) : questions && !faqs.data ? (
                <div className="mx-auto w-full max-w-[720px] flex-1 px-5 pt-6"><LoadError what="The common questions" of={[faqs]} /></div>
              ) : !chatId ? (
                <Welcome commonQuestions={!!faqs.data?.length} firstName={profile?.firstName ?? profile?.fullName?.split(" ")[0]} onAsk={remaining > 0 ? send : undefined} />
              ) : chat ? (
                <Conversation key={chatId} chat={chat} onRetry={retry} />
              ) : (
                <div className="mx-auto w-full max-w-[720px] flex-1 px-5 pt-6 text-center text-[14px] text-muted">
                  {gone ? (
                    <p>This chat isn&apos;t here any more. <Link to="/advisor" className="font-semibold text-ficium no-underline">Start a new one</Link></p>
                  ) : <LoadError what="This chat" of={[saved]} />}
                  {saved.isPending && !saved.isPaused && <p role="status">Opening your chat…</p>}
                </div>
              )}

              <Composer onSend={send} ready={ready} remaining={remaining} faqs={faqs.data} />
            </main>
          </div>
        </PageShell>
      </div>
      {panelOpen && <HistoryPanel openId={chatId} onClose={() => void navigate(-1)} />}
    </>
  );
}
