import { readFileSync } from "fs";
import { describe, expect, it } from "vitest";
import { resolveAccountAccessAction } from "../webview-src/dashboard/savedAccountCard";

describe("add account OAuth actions", () => {
  it("uses one context-specific access action per account", () => {
    expect(resolveAccountAccessAction({ isActive: false, isCurrentWindowAccount: false })).toBe("switch");
    expect(resolveAccountAccessAction({ isActive: true, isCurrentWindowAccount: true })).toBe("unloadAuth");
    expect(resolveAccountAccessAction({ isActive: true, isCurrentWindowAccount: false })).toBe("reloadPrompt");

    const card = readFileSync("webview-src/dashboard/savedAccountCard.tsx", "utf8");
    expect(card).not.toContain("account.isActive && !account.isCurrentWindowAccount ?");
  });

  it("passes the selected account independently of the reconnect title and masks its identity", () => {
    const source = readFileSync("webview-src/dashboard/main.tsx", "utf8");
    expect(source).toContain('modals.openReauthorizeModal(accountId, account?.email ?? "")');
    expect(source).toContain(
      "getSensitiveDisplayValue(modals.reauthorizeEmail, state.privacyMode, 'email', '')"
    );
  });

  it("uses an in-dashboard account info modal for the browser host", () => {
    const source = readFileSync("webview-src/dashboard/main.tsx", "utf8");
    const modal = readFileSync("webview-src/dashboard/accountModals.tsx", "utf8");
    expect(source).toContain('action === "details" && isBrowserDashboard && accountId');
    expect(source).toContain("<AccountInfoModal");
    expect(source).toContain("privacyMode={state.privacyMode}");
    expect(modal).toContain('getSensitiveDisplayValue(account.email, props.privacyMode, "email")');
    expect(modal).toContain('className="dashboard-modal-compact account-info-modal"');
  });

  it("removes empty overview identity placeholders and preserves equal-height columns", () => {
    const overview = readFileSync("webview-src/dashboard/overviewSection.tsx", "utf8");
    const styles = readFileSync("media/webview/quotaSummary.css", "utf8");
    expect(overview).not.toContain('<div class="overview-account-workspace">{blankValue}</div>');
    expect(overview).not.toContain('<div class="account-tag-row">{blankValue}</div>');
    expect(styles).toMatch(/\.overview-shell\s*\{[\s\S]*?align-items:\s*stretch;/);
    expect(styles).toMatch(/\.overview-account,\s*\n\.overview-main\s*\{[\s\S]*?align-self:\s*stretch;/);
    expect(styles).not.toContain('.overview-shell > .overview-account:not(.overview-inline-add-panel) { display: none; }');
    expect(styles).toContain('.overview-account, .overview-main, .overview-account-main { height: auto; min-width: 0; grid-column: auto; }');
  });
});
