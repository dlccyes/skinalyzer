import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

const marker = "[data-jump]";

export function SectionJumper({ container }: { container: RefObject<HTMLDivElement> }) {
  const [sections, setSections] = useState<HTMLElement[]>([]);
  const [active, setActive] = useState("");
  const strip = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const destination = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const body = container.current!;
    let targets: HTMLElement[] = [];
    function update() {
      const top = body.getBoundingClientRect().top;
      let current = targets[0];
      if (body.scrollTop > 1 && body.scrollTop + body.clientHeight >= body.scrollHeight - 1) {
        // Short sections near the end can share the same scroll position.
        current = destination.current ?? targets[targets.length - 1];
      } else {
        destination.current = null;
        for (const target of targets) {
          if (target.getBoundingClientRect().top > top + 16) break;
          current = target;
        }
      }
      setActive(current?.dataset.jump ?? "");
    }

    const resize = new ResizeObserver(update);
    function collect() {
      targets = Array.from(body.querySelectorAll<HTMLElement>(marker));
      if (destination.current && !targets.includes(destination.current)) destination.current = null;
      resize.disconnect();
      resize.observe(body);
      targets.forEach(target => resize.observe(target));
      setSections(targets);
      update();
    }

    // Run and trail panels mount independently. Ignore map tiles and chart updates.
    const changes = new MutationObserver(records => {
      const hasSection = (node: Node) =>
        node instanceof HTMLElement && (node.matches(marker) || node.querySelector(marker));
      if (records.some(r => Array.from(r.addedNodes).some(hasSection) ||
                            Array.from(r.removedNodes).some(hasSection))) collect();
    });
    collect();
    changes.observe(body, { childList: true, subtree: true });
    body.addEventListener("scroll", update, { passive: true });
    return () => {
      body.removeEventListener("scroll", update);
      changes.disconnect();
      resize.disconnect();
    };
  }, [container]);

  useLayoutEffect(() => {
    strip.current?.querySelector('[aria-current]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active, sections]);

  function jump(target: HTMLElement) {
    dialog.current?.close();
    const body = container.current!;
    if (target instanceof HTMLDetailsElement) target.open = true;
    target.tabIndex = -1;
    target.focus({ preventScroll: true });
    const offset = target.getBoundingClientRect().top - body.getBoundingClientRect().top;
    destination.current = target;
    body.scrollTop = target === sections[0] ? 0 : body.scrollTop + offset - 8;
    setActive(target.dataset.jump!);
  }

  if (sections.length < 2) return null;
  function shortcut(target: HTMLElement) {
    const name = target.dataset.jump!;
    return (
      <button type="button" key={name} aria-label={name} onClick={() => jump(target)}
        aria-current={name === active ? "location" : undefined}>
        {name}
      </button>
    );
  }

  return (
    <nav className="section-jumper" aria-label="Jump to section">
      <button type="button" className="section-index" aria-label="All sections"
        aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <path d="M4 6h1m4 0h11M4 12h1m4 0h11M4 18h1m4 0h11" />
        </svg>
      </button>
      <div className="section-strip" ref={strip}>{sections.map(shortcut)}</div>
      <dialog ref={dialog} aria-label="Jump to section"
        onClick={event => { if (event.target === event.currentTarget) dialog.current?.close(); }}>
        <div className="section-list">
          <div>
            <strong>Jump to section</strong>
            <button type="button" onClick={() => dialog.current?.close()}>Close</button>
          </div>
          {sections.map(shortcut)}
        </div>
      </dialog>
    </nav>
  );
}
