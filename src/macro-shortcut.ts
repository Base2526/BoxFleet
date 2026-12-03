type KeyLike = Pick<KeyboardEvent, "key" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey" | "repeat" | "defaultPrevented" | "target">;

export function shouldStopMacroRecording(event: KeyLike, recording: boolean, modalOpen: boolean): boolean {
  if (!recording || modalOpen || event.defaultPrevented || event.repeat || event.key !== "F2" ||
      event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false;
  const target = event.target as HTMLElement | null;
  const textInput = target?.tagName === "INPUT" &&
    !["checkbox", "radio", "button", "submit", "reset"].includes((target as HTMLInputElement).type);
  return !target || !(target.isContentEditable || textInput || ["TEXTAREA", "SELECT"].includes(target.tagName) ||
    target.closest?.('[contenteditable="true"], [role="textbox"]'));
}
