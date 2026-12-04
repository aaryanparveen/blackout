/*
 * O4, the first-visit sound prompt: a small painted slip beside the speaker toggle, one tap to turn
 * the night sounds on. It shows only to a visitor who has never chosen (no "blackout:sound" in
 * localStorage) and never dismissed it ("blackout:sound-prompt"), and goes for good once either happens.
 */
import "./sound-prompt.css";

const KEY = "blackout:sound-prompt";
const BELL = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.6c.5 0 .9.4.9.9v.6a4.2 4.2 0 0 1 3.3 4.1v2.7l1.3 1.6v.9H2.5v-.9l1.3-1.6V7.2a4.2 4.2 0 0 1 3.3-4.1v-.6c0-.5.4-.9.9-.9zM6.4 13.4h3.2a1.6 1.6 0 0 1-3.2 0z" fill="currentColor"/></svg>';

const remembered = () => {
  try {
    return localStorage.getItem(KEY) != null;
  } catch {
    return true; // no storage: never nag
  }
};

export function create(ctx) {
  const sound = ctx.sound;
  const slot = document.getElementById("sound-slot");
  if (!sound || !slot || sound.chosen || remembered() || new URLSearchParams(location.search).has("record")) return null;

  const slip = document.createElement("div");
  slip.className = "sp";
  slip.setAttribute("role", "group");
  slip.setAttribute("aria-label", "Night sounds");
  const on = document.createElement("button");
  on.type = "button";
  on.className = "sp__on";
  on.innerHTML = `${BELL}<span>Turn the night sounds on</span>`;
  const no = document.createElement("button");
  no.type = "button";
  no.className = "sp__no";
  no.setAttribute("aria-label", "No sound, and don't ask again");
  no.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
  slip.append(on, no);
  slot.prepend(slip);

  let gone = false;
  const dismiss = (how) => {
    if (gone) return;
    gone = true;
    try {
      localStorage.setItem(KEY, how);
    } catch {}
    slip.classList.add("is-gone");
    setTimeout(() => slip.remove(), ctx.reduced ? 0 : 260);
  };
  on.addEventListener("click", () => {
    sound.setEnabled(true); // a tap is the gesture the browser wants before any audio
    dismiss("on");
  });
  no.addEventListener("click", () => {
    sound.setEnabled(false); // remembered as a choice, so the prompt stays away
    dismiss("dismissed");
  });

  return {
    // the speaker button or the M key decided first: the slip has nothing left to ask
    update() {
      if (!gone && sound.chosen) dismiss("toggle");
    },
  };
}
