/** Every popup cleans up after itself on Escape, so dismiss them all that way. */
export function dismissPopups() {
  for (const popup of document.querySelectorAll<HTMLElement>(
    ":is(#home-panel, .popup-overlay):not(.hidden, [inert])",
  ))
    if (popup.checkVisibility())
      popup.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
}
