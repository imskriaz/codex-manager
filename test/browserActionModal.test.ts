import { readFileSync } from "fs";
import { describe, expect, it } from "vitest";

describe("port dashboard action modals", () => {
  it("uses centered modal placement for confirmations in both dashboard hosts", () => {
    const source = readFileSync("webview-src/dashboard/main.tsx", "utf8");
    expect(source).toContain('action === "remove" && accountId');
    expect(source).toContain('action === "consumeResetCredit" && accountId');
    expect(source).not.toContain('action === "reloadPrompt" && accountId');
    expect(source).toContain('sendAction("reloadPrompt", message.payload.reloadAccountId, { forceReload: true, automatic: true })');
    expect(source).toContain("openBrowserSwitchPicker();");
    expect(source).toContain('kind: "notification"');
    expect(source).toContain('kind: "disabledActiveAccount"');
    expect(source).toContain('sendAction("unloadAuth")');
    expect(source).toContain('type: "dashboard:notification-response"');
    expect(source).toContain("handleConfigureEncryptedSync");
    expect(source).toContain('kind: "password"');
    expect(source).toContain("No other saved account is available. Add an account in Dashboard or wait for the current switch to finish.");
    expect(source).toContain("uiPreferences.filter === option.value ? 'is-selected'");
    expect(source).toContain('aria-pressed={uiPreferences.filter === option.value}');
    expect(source).toContain("<BrowserActionModal");
    expect(source).toContain('presentation={isBrowserDashboard ? "modal" : "popover"}');
    const modal = readFileSync("webview-src/dashboard/browserActionModal.tsx", "utf8");
    expect(modal).toContain('request.kind === "password"');
    expect(modal).toContain('request.kind === "disabledActiveAccount"');
    expect(modal).toContain('props.onConfirm(request, ["unload"])');
    expect(modal).toContain('class="reset-credit-list"');
    expect(modal).toContain('<li key={credit.id ?? index}>');
    expect(modal).toContain(
      'const Shell = useModalShell || props.presentation !== "popover" ? ModalShell : ActionPopoverShell;'
    );
  });
});
