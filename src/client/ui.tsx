import { useCallback, useEffect, useState, type MouseEvent, type ReactNode } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { Language, Status } from "../shared/lesson";

export function navigate(path: string) {
  history.pushState(null, "", path);
  dispatchEvent(new PopStateEvent("popstate"));
  scrollTo(0, 0);
}

export function Link({ to, children, ...rest }: { to: string; children: ReactNode; className?: string; "aria-current"?: "page" }) {
  const follow = (event: MouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    navigate(to);
  };
  return (
    <a href={to} onClick={follow} {...rest}>
      {children}
    </a>
  );
}

export function useLoad<T>(load: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string>();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const reload = useCallback(async () => {
    try {
      setData(await load());
      setError(undefined);
    } catch (e) {
      setError((e as Error).message);
    }
  }, deps);
  useEffect(() => void reload(), [reload]);
  return { data, error, reload };
}

export function Pending({ error, retry }: { error?: string; retry: () => void }) {
  if (!error) return <p className="quiet pad" role="status">Loading…</p>;
  return (
    <div className="pad" role="alert">
      <p>{error}</p>
      <button className="button" onClick={retry}>Try again</button>
    </div>
  );
}

/** Gaps (___) are Markdown emphasis markers, so they are escaped and always show as a gap. */
const keepGaps = (text: string) => text.replace(/_{2,}/g, (gap) => "\\_".repeat(gap.length));

const blockComponents = {
  table: (props: any) => <div className="table-scroll"><table>{props.children}</table></div>,
  a: (props: any) => <a href={props.href} target="_blank" rel="noreferrer">{props.children}</a>,
};
const inlineComponents = { ...blockComponents, p: (props: any) => <>{props.children}</> };

export const Md = ({ text }: { text: string }) => (
  <div className="md">
    <Markdown remarkPlugins={[remarkGfm]} components={blockComponents}>{keepGaps(text)}</Markdown>
  </div>
);
export const InlineMd = ({ text }: { text: string }) => (
  <Markdown remarkPlugins={[remarkGfm]} components={inlineComponents} allowedElements={["p", "strong", "em", "code", "del", "a", "br"]} unwrapDisallowed>
    {keepGaps(text)}
  </Markdown>
);

export const LANGUAGE: Record<Language, string> = { en: "English", pl: "Polish" };
export const STATUS: Record<Status, string> = { new: "New", in_progress: "In progress", submitted: "Waiting for grading", graded: "Graded" };
export const LangTag = ({ language }: { language: Language }) => <span className={`tag ${language}`} title={LANGUAGE[language]}>{language.toUpperCase()}</span>;
export const Sound = ({ text }: { text?: string }) => (text ? <small lang="uk">[{text}]</small> : null);
export const percent = (score: number) => `${Math.round(score * 100)}%`;
export const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
export const niceDate = (date: string) =>
  new Date(date.length === 10 ? `${date}T12:00:00` : date).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
