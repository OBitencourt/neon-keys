export function safeRedirect(target: string | null) {
  if (!target || !target.startsWith("/") || target.startsWith("//") ||
      target.includes("\\") || target.trim() !== target || /[\r\n\t]/.test(target)) return "/shop";
  return target;
}

export function getRedirectTarget() {
  return safeRedirect(new URLSearchParams(window.location.search).get("redirect"));
}
