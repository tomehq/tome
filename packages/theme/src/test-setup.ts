import "@testing-library/jest-dom";

// jsdom stubs
if (typeof window !== "undefined") {
  Element.prototype.scrollTo = () => {};
  Element.prototype.scrollIntoView = () => {};

  // jsdom exposes the dialog element but does not implement its methods.
  HTMLDialogElement.prototype.show ??= function () { this.open = true; };
  HTMLDialogElement.prototype.showModal ??= function () { this.open = true; };
  HTMLDialogElement.prototype.close ??= function () { this.open = false; };
}
