import { describe, it, expect, vi, beforeEach, beforeAll, onTestFinished } from "vitest";
import React from "react";
import { renderToString } from "react-dom/server";
import { render, screen, fireEvent } from "@testing-library/react";
import Shell from "../Shell.js";

// jsdom doesn't provide matchMedia
beforeAll(() => {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: query.includes("dark"),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
});

// ── Minimal Shell props for feedback widget testing ──────

const baseConfig = {
  name: "Test Docs",
  theme: { preset: "amber", mode: "auto" },
  toc: { enabled: false },
};

const navigation = [{
  section: "Docs",
  pages: [{ id: "test", title: "Test Page", urlPath: "/test" }],
}];

const allPages = [{ id: "test", title: "Test Page", description: "A test page" }];

function shell(configOverrides = {}, pageId = "test") {
  return (
    <Shell
      config={{ ...baseConfig, ...configOverrides }}
      navigation={navigation}
      currentPageId={pageId}
      pageHtml="<h1>Test Page</h1><p>Content here.</p>"
      pageTitle="Test Page"
      headings={[]}
      allPages={allPages}
      onNavigate={() => {}}
    />
  );
}

function renderShell(configOverrides = {}) {
  return render(shell(configOverrides));
}

const withComments = { feedback: { textInput: true } };

// ── Setup ────────────────────────────────────────────────

beforeEach(() => {
  localStorage.clear();
  (window as any).__tome = {
    trackFeedback: vi.fn(),
    trackSearch: vi.fn(),
  };
});

// ── Tests ────────────────────────────────────────────────

describe("FeedbackWidget", () => {
  it("renders thumbs up and down buttons by default", () => {
    renderShell();
    expect(screen.getByTestId("feedback-up")).toBeInTheDocument();
    expect(screen.getByTestId("feedback-down")).toBeInTheDocument();
    expect(screen.getByText("Was this helpful?")).toBeInTheDocument();
  });

  it("hides feedback widget when feedback.enabled is false", () => {
    renderShell({ feedback: { enabled: false } });
    expect(screen.queryByTestId("feedback-up")).not.toBeInTheDocument();
    expect(screen.queryByText("Was this helpful?")).not.toBeInTheDocument();
  });

  it("shows thanks message after thumbs up without textInput", () => {
    renderShell();
    fireEvent.click(screen.getByTestId("feedback-up"));
    expect(screen.getByText("Thanks for your feedback!")).toBeInTheDocument();
    expect(screen.queryByTestId("feedback-up")).not.toBeInTheDocument();
  });

  it("fires trackFeedback on thumbs up without textInput", () => {
    renderShell();
    fireEvent.click(screen.getByTestId("feedback-up"));
    expect((window as any).__tome.trackFeedback).toHaveBeenCalledWith("test", "up");
  });

  it("fires trackFeedback on thumbs down without textInput", () => {
    renderShell();
    fireEvent.click(screen.getByTestId("feedback-down"));
    expect((window as any).__tome.trackFeedback).toHaveBeenCalledWith("test", "down");
  });

  it("stores feedback in localStorage", () => {
    renderShell();
    fireEvent.click(screen.getByTestId("feedback-up"));
    expect(localStorage.getItem("tome-feedback-test")).toBe("up");
  });

  it("shows text input after thumbs up when textInput is enabled", () => {
    renderShell({ feedback: { enabled: true, textInput: true } });
    fireEvent.click(screen.getByTestId("feedback-up"));
    expect(screen.getByTestId("feedback-text-input")).toBeInTheDocument();
    expect(screen.getByTestId("feedback-submit")).toBeInTheDocument();
    expect(screen.getByText("Any additional feedback? (optional)")).toBeInTheDocument();
  });

  it("submits text feedback and shows thanks", () => {
    renderShell({ feedback: { enabled: true, textInput: true } });
    fireEvent.click(screen.getByTestId("feedback-up"));

    const input = screen.getByTestId("feedback-text-input");
    expect(screen.getByLabelText("Any additional feedback? (optional)")).toBe(input);
    expect(input).toHaveAttribute("maxlength", "2000");
    expect((window as any).__tome.trackFeedback).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "Great docs!" } });
    fireEvent.click(screen.getByTestId("feedback-submit"));
    fireEvent(window, new Event("pagehide"));

    expect((window as any).__tome.trackFeedback).toHaveBeenCalledTimes(1);
    expect((window as any).__tome.trackFeedback).toHaveBeenCalledWith("test", "up", "Great docs!");
    expect(screen.getByText("Thanks for your feedback!")).toBeInTheDocument();
  });

  it("sends a pending rating for the previous page without submitting draft text", () => {
    const { rerender } = renderShell(withComments);
    fireEvent.click(screen.getByTestId("feedback-down"));
    fireEvent.change(screen.getByTestId("feedback-text-input"), { target: { value: "draft" } });
    rerender(shell(withComments, "guide/start"));
    expect((window as any).__tome.trackFeedback).toHaveBeenCalledWith("test", "down");
    expect(screen.getByTestId("feedback-up")).toBeInTheDocument();
    expect(localStorage.getItem("tome-feedback-guide/start")).toBeNull();
    rerender(shell(withComments));
    expect(screen.getByText("Thanks for your feedback!")).toBeInTheDocument();
    expect((window as any).__tome.trackFeedback).toHaveBeenCalledTimes(1);
  });

  it.each(["pagehide", "visibilitychange"])("sends once on %s even if the tab then closes", event => {
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    onTestFinished(() => visibility.mockRestore());
    const { unmount } = renderShell(withComments);
    fireEvent.click(screen.getByTestId("feedback-up"));
    fireEvent(document, new Event("visibilitychange"));
    expect((window as any).__tome.trackFeedback).not.toHaveBeenCalled();
    visibility.mockReturnValue("hidden");
    fireEvent(event === "pagehide" ? window : document, new Event(event));
    expect((window as any).__tome.trackFeedback).toHaveBeenCalledWith("test", "up");
    expect(localStorage.getItem("tome-feedback-test")).toBe("up");
    expect(screen.getByText("Thanks for your feedback!")).toBeInTheDocument();
    fireEvent(window, new Event("pagehide"));
    unmount();
    expect((window as any).__tome.trackFeedback).toHaveBeenCalledTimes(1);
  });

  it("keeps a comment the reader is writing when they switch tabs", () => {
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    onTestFinished(() => visibility.mockRestore());
    renderShell(withComments);
    fireEvent.click(screen.getByTestId("feedback-down"));
    fireEvent.change(screen.getByTestId("feedback-text-input"), { target: { value: "The command fails" } });
    fireEvent(document, new Event("visibilitychange"));
    expect((window as any).__tome.trackFeedback).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("feedback-submit"));
    expect((window as any).__tome.trackFeedback).toHaveBeenCalledTimes(1);
    expect((window as any).__tome.trackFeedback).toHaveBeenCalledWith("test", "down", "The command fails");
  });

  it("hydrates with no voting buttons for a returning reader", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    container.innerHTML = renderToString(shell(withComments));
    expect(container.querySelector('[data-testid="feedback-up"]')).toBeNull();
    localStorage.setItem("tome-feedback-test", "down");
    const onRecoverableError = vi.fn();
    render(shell(withComments), { container, hydrate: true, onRecoverableError });
    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(screen.queryByTestId("feedback-up")).not.toBeInTheDocument();
    expect(screen.getByText("Thanks for your feedback!")).toBeInTheDocument();
    expect((window as any).__tome.trackFeedback).not.toHaveBeenCalled();
  });

  it("remembers ratings across navigation when browser storage is blocked", () => {
    const storage = vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
      throw new DOMException("Storage blocked", "SecurityError");
    });
    onTestFinished(() => storage.mockRestore());
    const { rerender } = renderShell();
    fireEvent.click(screen.getByTestId("feedback-up"));
    rerender(shell({}, "other"));
    expect(screen.getByTestId("feedback-down")).toBeInTheDocument();
    rerender(shell());
    expect(screen.getByText("Thanks for your feedback!")).toBeInTheDocument();
    expect((window as any).__tome.trackFeedback).toHaveBeenCalledTimes(1);
  });

  it("skip button submits without comment", () => {
    renderShell({ feedback: { enabled: true, textInput: true } });
    fireEvent.click(screen.getByTestId("feedback-down"));
    fireEvent.click(screen.getByText("Skip"));
    fireEvent(window, new Event("pagehide"));
    expect((window as any).__tome.trackFeedback).toHaveBeenCalledTimes(1);

    expect((window as any).__tome.trackFeedback).toHaveBeenCalledWith("test", "down");
    expect(screen.getByText("Thanks for your feedback!")).toBeInTheDocument();
  });
});
