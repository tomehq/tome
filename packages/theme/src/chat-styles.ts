import { MOBILE_MEDIA } from "./breakpoints.js";

export const chatStyles = `
.tome-chat {
  position: fixed; inset: auto; inset-inline-end: calc(20px + var(--tome-safe-edge, 0px)); bottom: calc(20px + env(safe-area-inset-bottom)); z-index: 220;
  width: min(410px, 100vw - 40px); height: min(620px, 100dvh - 40px);
  max-height: none; max-width: none; padding: 0; margin: 0; box-sizing: border-box;
  background: var(--bg); color: var(--tx); font: 15px/1.55 var(--font-body);
  border: 1px solid var(--bd); border-radius: var(--radius, 16px); box-shadow: 0 12px 56px #0002, 0 2px 8px #0001;
  overflow: hidden; overflow-wrap: anywhere;
}
.tome-chat[open] { display: flex; flex-direction: column; }
.tome-chat header { display: flex; align-items: center; padding: 6px 8px; border-bottom: 1px solid var(--bd); }
.tome-chat header strong { margin-inline: 12px auto; font-size: 16px; }
.tome-chat button, .tome-chat a { touch-action: manipulation; color: var(--tx); }
.tome-chat button {
  border: none; border-radius: var(--radius, 8px); padding: 0 10px; min-width: 44px; min-height: 44px;
  background: transparent; font: 500 14px var(--font-body); cursor: pointer;
}
.tome-chat .chat-close { font-size: 24px; }
.tome-chat :focus-visible { outline: 2px solid var(--tx); outline-offset: -2px; }
.tome-chat .chat-log { flex: 1; overflow: auto; overscroll-behavior: contain; padding: 20px; }
.tome-chat .chat-status { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
.tome-chat p, .tome-chat pre, .tome-chat ol, .tome-chat ul { margin: 0 0 12px; }
.tome-chat ol, .tome-chat ul { padding-inline-start: 22px; }
.tome-chat ul { list-style: disc; }
.tome-chat ol { list-style: decimal; }
.tome-chat article + article { margin-top: 24px; }
.tome-chat article button { background: var(--sf); box-shadow: inset 0 0 0 1px var(--bd); margin-inline-end: 6px; }
.tome-chat .chat-question {
  width: fit-content; max-width: 90%; box-sizing: border-box; margin-inline-start: auto;
  padding: 10px 14px; border-radius: 14px; background: var(--acD); white-space: pre-wrap;
}
.tome-chat code { font: 0.88em/1.6 var(--font-code); padding: 2px 4px; border-radius: 4px; color: var(--cdTx); background: var(--cdBg); }
.tome-chat pre { overflow: auto; padding: 12px; background: var(--cdBg); border-radius: var(--radius, 8px); }
.tome-chat pre code { padding: 0; }
.tome-chat a { text-decoration: underline; text-underline-offset: 3px; }
.tome-chat .chat-sources { display: grid; margin: 16px 0; border-top: 1px solid var(--bd); padding-top: 12px; font-size: 14px; }
.tome-chat .chat-sources a { display: flex; align-items: center; min-height: 44px; }
.tome-chat .chat-welcome { margin-top: 12%; }
.tome-chat .chat-welcome strong { font: 600 22px/1.3 var(--font-heading); text-wrap: balance; }
.tome-chat .chat-welcome p { margin-top: 8px; }
.tome-chat footer { padding: 8px 16px 14px; }
.tome-chat form { display: flex; align-items: end; padding: 6px; border: 1px solid var(--bd); border-radius: var(--radius, 14px); }
.tome-chat form:focus-within { border-color: var(--tx); }
.tome-chat textarea {
  flex: 1; min-width: 0; background: transparent; color: inherit; border: 0; padding: 8px;
  font: 16px/1.4 var(--font-body); resize: none; touch-action: manipulation;
}
.tome-chat textarea::placeholder { color: var(--tx2); opacity: 1; }
.tome-chat textarea:focus-visible { outline: none; }
.tome-chat form button { background: var(--tx); color: var(--bg); padding: 0 14px; }
.tome-chat button:disabled { background: var(--sfH); color: var(--tx2); cursor: default; }
.tome-chat small, .tome-chat #chat-limit { display: block; margin-top: 8px; text-align: center; font-size: 13px; color: var(--tx2); }
.tome-chat #chat-limit { font-variant-numeric: tabular-nums; color: var(--tx); }
@media (hover:hover) and (pointer:fine) {
  .tome-chat button:enabled:hover { box-shadow: inset 0 0 0 1px currentColor; }
  .tome-chat a:hover { text-decoration-thickness: 2px; }
}
@media (any-pointer:coarse) {
  .tome-chat .chat-answer :is(p, li) a { position: relative; white-space: nowrap; }
  .tome-chat .chat-answer :is(p, li) a::after {
    content: ""; position: absolute; inset-inline: 0; inset-block: min(0px, 50% - 22px);
  }
}
@media ${MOBILE_MEDIA} {
  .tome-chat { inset: 0; width: 100%; height: 100dvh; border: 0; border-radius: 0;
    padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left); }
}
`;
