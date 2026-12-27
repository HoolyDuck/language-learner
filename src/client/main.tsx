import "@fontsource-variable/literata";
import "@fontsource-variable/literata/wght-italic.css";
import "@fontsource-variable/onest";
import "./styles.css";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { LessonPage } from "./LessonPage";
import { CardsPage, HomePage, ProgressPage } from "./pages";
import { Link } from "./ui";

const TABS = [
  { path: "/", name: "Lessons", Page: HomePage },
  { path: "/words", name: "Words", Page: CardsPage },
  { path: "/progress", name: "Progress", Page: ProgressPage },
];

function App() {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const update = () => setPath(location.pathname);
    addEventListener("popstate", update);
    return () => removeEventListener("popstate", update);
  }, []);
  const slug = path.match(/^\/l\/([^/]+)\/?$/)?.[1];
  const tab = TABS.find((t) => t.path === path);
  useEffect(() => {
    if (!slug) document.title = tab ? `${tab.name} · Language practice` : "Language practice";
  }, [slug, tab]);

  if (slug) return <main><LessonPage key={slug} slug={slug} /></main>;
  return (
    <>
      <main className="with-tabs">
        {tab ? <tab.Page /> : <><h1>Page not found</h1><Link to="/">Go to lessons</Link></>}
      </main>
      <nav className="tabs">
        {TABS.map((t) => <Link key={t.path} to={t.path} aria-current={t === tab ? "page" : undefined}>{t.name}</Link>)}
      </nav>
    </>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
