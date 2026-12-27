import { useCallback, useEffect, useRef, useState } from "react";
import type { LessonView } from "../shared/lesson";
import { api, ApiError } from "./api";

type Answers = Record<string, string>;
export type SaveState = "saved" | "saving" | "offline";

const draftKey = (slug: string) => `draft:${slug}`;

function readDraft(slug: string): Answers {
  try {
    return JSON.parse(localStorage.getItem(draftKey(slug)) ?? "{}");
  } catch {
    return {};
  }
}

function writeDraft(slug: string, unsaved: Answers) {
  try {
    if (Object.keys(unsaved).length) localStorage.setItem(draftKey(slug), JSON.stringify(unsaved));
    else localStorage.removeItem(draftKey(slug));
  } catch {
    // Private mode or full storage: the server copy still works.
  }
}

/** Saves each answer shortly after typing stops, and keeps unsaved ones on the device until they get through. */
export function useAnswers(lesson: LessonView, onLocked: () => void) {
  const { slug } = lesson;
  const open = lesson.status === "new" || lesson.status === "in_progress";
  const unsaved = useRef<Answers>(open ? readDraft(slug) : {});
  const [answers, setAnswers] = useState<Answers>(() => ({ ...lesson.answers, ...unsaved.current }));
  const [state, setState] = useState<SaveState>("saved");
  const timer = useRef<number>(undefined);
  const busy = useRef(false);
  const stopped = useRef(!open);
  const locked = useRef(onLocked);
  locked.current = onLocked;

  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    if (busy.current || stopped.current || !Object.keys(unsaved.current).length) return;
    busy.current = true;
    const sent = { ...unsaved.current };
    setState("saving");
    let retryIn = 0;
    try {
      await api.save(slug, sent);
      for (const [id, value] of Object.entries(sent)) if (unsaved.current[id] === value) delete unsaved.current[id];
      writeDraft(slug, unsaved.current);
      setState("saved");
    } catch (error) {
      const status = error instanceof ApiError ? error.status : 0;
      if (status === 409) {
        stopped.current = true;
        writeDraft(slug, {});
        locked.current();
      } else {
        setState("offline");
        retryIn = 5000;
      }
    } finally {
      busy.current = false;
    }
    if (!stopped.current && Object.keys(unsaved.current).length) timer.current = window.setTimeout(flush, retryIn);
  }, [slug]);

  const setAnswer = useCallback(
    (id: string, value: string) => {
      unsaved.current[id] = value;
      writeDraft(slug, unsaved.current);
      setAnswers((all) => ({ ...all, [id]: value }));
      setState("saving");
      clearTimeout(timer.current);
      timer.current = window.setTimeout(flush, 700);
    },
    [slug, flush]
  );

  useEffect(() => {
    void flush();
    const leave = () => {
      if (document.visibilityState === "hidden" && !stopped.current && Object.keys(unsaved.current).length) {
        // Nothing can be shown any more; the draft on the device covers a failure.
        api.save(slug, unsaved.current, true).catch(() => {});
      }
    };
    window.addEventListener("online", flush);
    document.addEventListener("visibilitychange", leave);
    return () => {
      window.removeEventListener("online", flush);
      document.removeEventListener("visibilitychange", leave);
      void flush();
    };
  }, [slug, flush]);

  const submit = useCallback(async () => {
    stopped.current = true;
    clearTimeout(timer.current);
    try {
      await api.submit(slug, { ...lesson.answers, ...answers });
      unsaved.current = {};
      writeDraft(slug, {});
    } catch (error) {
      stopped.current = false;
      throw error;
    }
  }, [slug, answers, lesson.answers]);

  return { answers, setAnswer, flush, submit, state };
}
