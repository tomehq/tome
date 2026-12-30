// Keep the panel inside the visible area when the software keyboard opens.
export function fitMobileDialog(panel: HTMLDialogElement) {
  const viewport = window.visualViewport;
  if (!viewport) return;
  const fit = () => {
    panel.style.height = viewport.height + "px";
    panel.style.top = viewport.offsetTop + "px";
  };
  fit();
  viewport.addEventListener("resize", fit);
  viewport.addEventListener("scroll", fit);
  return () => {
    viewport.removeEventListener("resize", fit);
    viewport.removeEventListener("scroll", fit);
    panel.style.height = panel.style.top = "";
  };
}
