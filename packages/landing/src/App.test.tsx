import { afterEach, describe, it, expect, vi } from "vitest";
import { act, createEvent, fireEvent, render, screen } from "@testing-library/react";
import { App } from "./App.js";

// ── Hero Section ─────────────────────────────────────────

describe("Hero", () => {
  it("renders the site name", () => {
    render(<App />);
    // Logo renders "Tome." as a single text node
    expect(screen.getAllByText("Tome.").length).toBeGreaterThanOrEqual(1);
  });

  it("renders the tagline", () => {
    render(<App />);
    expect(screen.getByText("zero friction.")).toBeInTheDocument();
  });

  it("renders Get Started CTA links", () => {
    render(<App />);
    const links = screen.getAllByText("Get Started");
    expect(links.length).toBeGreaterThanOrEqual(1);
  });
});

// ── Features Section ─────────────────────────────────────

describe("Features", () => {
  const featureTitles = [
    "CI/CD Integration",
    "Custom Domains",
    "AI Chat",
    "Full-Text Search",
  ];

  it("renders all 4 feature titles", () => {
    render(<App />);
    for (const title of featureTitles) {
      expect(screen.getByText(title)).toBeInTheDocument();
    }
  });

  it("links each AI Chat source to the cited section", () => {
    render(<App />);
    expect(screen.getByRole("link", { name: "[1] How to Add a New Messaging Channel" }))
      .toHaveAttribute("href", "https://ch4p.tome.center/add-channel#how-to-add-a-new-messaging-channel");
    expect(screen.getByRole("link", { name: "[5] Step 8: Test the Channel" }))
      .toHaveAttribute("href", "https://ch4p.tome.center/add-channel#step-8-test-the-channel");
  });

  it("renders the section heading", () => {
    render(<App />);
    expect(screen.getByText("What’s inside")).toBeInTheDocument();
  });
});

// ── CTA Section ─────────────────────────────────────────

describe("CTA", () => {
  it("renders the CTA heading", () => {
    render(<App />);
    expect(screen.getByText("Write page one.")).toBeInTheDocument();
  });

  it("renders Get Started for Free button", () => {
    render(<App />);
    expect(screen.getByText("Get Started for Free")).toBeInTheDocument();
  });
});

// ── Navigation ──────────────────────────────────────────

describe("Navigation", () => {
  it("renders nav links", () => {
    render(<App />);
    expect(screen.getByText("Guide")).toBeInTheDocument();
    expect(screen.getAllByText("GitHub").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("Sign In")).toBeInTheDocument();
  });
});

function mockDisplay({ desktop = false, reducedMotion = false } = {}) {
  const pointer = Object.assign(new EventTarget(), { matches: desktop });
  const motion = Object.assign(new EventTarget(), { matches: reducedMotion });
  vi.stubGlobal("matchMedia", (query: string) => query.includes("reduced-motion") ? motion : pointer);
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    disconnect() {}
  });
  return (matches: boolean) => {
    pointer.matches = matches;
    act(() => { pointer.dispatchEvent(new Event("change")); });
  };
}

function swipeUp() {
  fireEvent.touchStart(window, { touches: [{ clientY: 250 }] });
  fireEvent.touchEnd(window, { changedTouches: [{ clientY: 50 }] });
}

function wheelAfter(ms: number, deltaY = 120, deliveryLag = 0) {
  act(() => vi.advanceTimersByTime(ms));
  const event = createEvent.wheel(window, { deltaY });
  // jsdom's native event timestamps don't follow the fake clock.
  Object.defineProperty(event, "timeStamp", { value: performance.now() - deliveryLag });
  expect(fireEvent(window, event)).toBe(false);
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete document.documentElement.dataset.theme;
  localStorage.clear();
});

describe("Section navigation", () => {
  it("leaves scrolling and keyboard navigation to the browser in document mode", () => {
    mockDisplay();
    const listeners = vi.spyOn(window, "addEventListener");
    render(<App />);
    expect(screen.getAllByRole("region")).toHaveLength(4);
    expect(document.querySelector("[inert]")).toBeNull();
    expect(fireEvent.wheel(window, { deltaY: 100 })).toBe(true);
    expect(fireEvent.keyDown(window, { key: "PageDown" })).toBe(true);
    swipeUp();
    for (const event of ["wheel", "touchstart", "touchend", "keydown"]) {
      expect(listeners.mock.calls.map(([type]) => type)).not.toContain(event);
    }
    expect(screen.queryByRole("navigation", { name: "Sections" })).toBeNull();
  });

  it("handles wheel, keys, swipes and named dots, making only the current slide interactive", () => {
    mockDisplay({ desktop: true });
    render(<App />);
    const slides = document.querySelectorAll("section");
    expect(slides[0]).not.toHaveAttribute("inert");
    expect(document.querySelectorAll("section[inert]")).toHaveLength(3);
    expect(fireEvent.wheel(window, { deltaY: 100 })).toBe(false);
    expect(slides[0]).toHaveAttribute("inert");
    expect(slides[1]).not.toHaveAttribute("inert");
    expect(screen.getByRole("button", { name: "Features" })).toHaveAttribute("aria-current", "step");
    expect(fireEvent.keyDown(window, { key: "PageDown" })).toBe(false);
    expect(slides[2]).not.toHaveAttribute("inert");
    swipeUp();
    expect(slides[3]).not.toHaveAttribute("inert");
    fireEvent.click(screen.getByRole("button", { name: "Overview" }));
    expect(slides[0]).not.toHaveAttribute("inert");
  });

  it.each([false, true])("groups slow wheel notches with reduced motion %s", reducedMotion => {
    vi.useFakeTimers();
    mockDisplay({ desktop: true, reducedMotion });
    render(<App />);
    wheelAfter(0);
    for (let i = 1; i < 6; i++) wheelAfter(200);
    expect(screen.getByRole("button", { name: "Features" })).toHaveAttribute("aria-current");
  });

  it("ignores a wheel during the transition and accepts a new gesture after it", () => {
    vi.useFakeTimers();
    mockDisplay({ desktop: true });
    render(<App />);
    wheelAfter(0);
    wheelAfter(400);
    expect(screen.getByRole("button", { name: "Features" })).toHaveAttribute("aria-current");
    wheelAfter(400);
    expect(screen.getByRole("button", { name: "Configuration" })).toHaveAttribute("aria-current");
  });

  it("groups notches by input time even when the browser delivers one late", () => {
    vi.useFakeTimers();
    mockDisplay({ desktop: true });
    render(<App />);
    wheelAfter(0);
    wheelAfter(200);
    wheelAfter(200);
    wheelAfter(200);
    wheelAfter(420, 120, 220);
    expect(screen.getByRole("button", { name: "Features" })).toHaveAttribute("aria-current");
  });

  it("keeps the decaying tail of a long fling in the same gesture", () => {
    vi.useFakeTimers();
    mockDisplay({ desktop: true });
    render(<App />);
    wheelAfter(0);
    for (let i = 1; i <= 66; i++) wheelAfter(i === 34 ? 200 : 20, 100 * 0.94 ** i);
    expect(screen.getByRole("button", { name: "Features" })).toHaveAttribute("aria-current");
    wheelAfter(400);
    expect(screen.getByRole("button", { name: "Configuration" })).toHaveAttribute("aria-current");
  });

  it("preserves Space on controls, modifiers and zoom gestures", () => {
    mockDisplay({ desktop: true });
    render(<App />);
    const toggle = screen.getByRole("button", { name: "Dark mode" });
    toggle.focus();
    expect(fireEvent.keyDown(toggle, { key: " " })).toBe(true);
    const guide = screen.getByText("Guide");
    guide.focus();
    expect(fireEvent.keyDown(guide, { key: " " })).toBe(true);
    expect(fireEvent.keyDown(window, { key: " ", shiftKey: true })).toBe(true);
    expect(fireEvent.wheel(window, { ctrlKey: true, deltaY: 120 })).toBe(true);
    expect(fireEvent.wheel(window, { metaKey: true, deltaY: 120 })).toBe(true);
    fireEvent.touchStart(window, { touches: [{ clientY: 200 }, { clientY: 100 }] });
    fireEvent.touchEnd(window, { changedTouches: [{ clientY: 0 }] });
    expect(screen.getByRole("button", { name: "Overview" })).toHaveAttribute("aria-current");
    expect(fireEvent.keyDown(guide, { key: "ArrowDown" })).toBe(false);
    expect(screen.getByRole("button", { name: "Features" })).toHaveAttribute("aria-current");
  });

  it("keeps arrow and page keys working after clicking a dot", () => {
    mockDisplay({ desktop: true });
    render(<App />);
    const dot = screen.getByRole("button", { name: "Features" });
    dot.focus();
    fireEvent.click(dot);
    for (const key of ["ArrowDown", "PageUp", "PageDown", "ArrowUp"]) {
      expect(fireEvent.keyDown(dot, { key })).toBe(false);
      const name = key.endsWith("Down") ? "Configuration" : "Features";
      expect(screen.getByRole("button", { name })).toHaveAttribute("aria-current");
    }
  });

  it("returns to the section being read when a resize reflows the document", () => {
    const setDesktop = mockDisplay();
    render(<App />);
    const sections = document.querySelectorAll("section");
    // Configuration is at the viewport midpoint before the desktop layout reflows.
    const bounds = [100, 300, 860, 1400];
    sections.forEach((section, i) => {
      vi.spyOn(section, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, 0, 390, bounds[i]));
    });
    fireEvent.scroll(window);
    bounds[2] = 350;
    setDesktop(true);
    expect(screen.getByRole("button", { name: "Configuration" })).toHaveAttribute("aria-current");
    expect(sections[2]).not.toHaveAttribute("inert");
  });

  it("switches live when either the tallest section no longer fits or the pointer changes", () => {
    const setDesktop = mockDisplay({ desktop: true });
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
      return this.parentElement?.getAttribute("aria-label") === "Features" ? 600 : 200;
    });
    render(<App />);
    expect(document.querySelectorAll("[inert]")).toHaveLength(3);
    vi.stubGlobal("innerHeight", 580);
    fireEvent.resize(window);
    expect(document.querySelector("[inert]")).toBeNull();
    expect(fireEvent.wheel(window, { deltaY: 100 })).toBe(true);
    vi.stubGlobal("innerHeight", 800);
    fireEvent.resize(window);
    expect(document.querySelectorAll("[inert]")).toHaveLength(3);
    setDesktop(false);
    expect(document.querySelector("[inert]")).toBeNull();
    expect(fireEvent.keyDown(window, { key: " " })).toBe(true);
    setDesktop(true);
    expect(document.querySelectorAll("[inert]")).toHaveLength(3);
  });
});

describe("Landing page preferences and feedback", () => {
  it("uses the theme set before first paint and saves the toggle on html and in storage", () => {
    document.documentElement.dataset.theme = "dark";
    render(<App />);
    expect(document.documentElement).toHaveAttribute("data-theme", "dark");
    fireEvent.click(screen.getByRole("button", { name: "Light mode" }));
    expect(document.documentElement).toHaveAttribute("data-theme", "light");
    expect(localStorage.getItem("tome-theme")).toBe("light");
  });

  it("keeps a complete domain still for reduced motion", () => {
    vi.useFakeTimers();
    mockDisplay({ reducedMotion: true });
    render(<App />);
    const domain = screen.getByRole("img", { name: /docs\.yourcompany\.com/ });
    expect(domain).toHaveTextContent("https://ch4p.tome.center");
    act(() => vi.advanceTimersByTime(2300));
    expect(domain).toHaveTextContent("https://ch4p.tome.center");
    expect(document.querySelector(".domain-cursor")).toBeNull();
  });

  it("only types while the features slide is active", () => {
    vi.useFakeTimers();
    mockDisplay({ desktop: true });
    render(<App />);
    expect(document.querySelector(".domain-cursor")).toBeNull();
    fireEvent.keyDown(window, { key: "ArrowDown" });
    act(() => vi.advanceTimersByTime(2300));
    expect(screen.getByRole("img", { name: /docs\.yourcompany\.com/ })).not.toHaveTextContent("ch4p.tome.center");
    fireEvent.keyDown(window, { key: "ArrowDown" });
    expect(document.querySelector(".domain-cursor")).toBeNull();
  });

  it("shows and announces a failed copy, then a successful retry", async () => {
    const writeText = vi.fn().mockRejectedValueOnce(new Error("Denied")).mockResolvedValueOnce(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    render(<App />);
    const copy = screen.getByRole("button", { name: "Copy configuration" });
    fireEvent.click(copy);
    expect(await screen.findByText("Copy failed", { selector: "button" })).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("Copy failed");
    fireEvent.click(copy);
    expect(await screen.findByText("COPIED", { selector: "button" })).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("COPIED");
    expect(writeText).toHaveBeenCalledWith(document.querySelector("pre code")!.textContent);
  });
});
