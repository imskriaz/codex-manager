import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import {
  resolveCardHealthReason,
  resolveCardPlanBadge,
  resolveProviderPlanBadge,
  firstSignInAccount,
  isFirstSignInCard,
  resolveAccountDateDetail,
  resolveClaimPopoverText,
  resolveCompactIdentityBadge,
  resolvePrimaryAccountControl,
  shouldOpenClaimPopover
} from "../webview-src/dashboard/savedAccountCard";
import { isDashboardMainQuotaExhausted } from "../webview-src/dashboard/accountSorting";

describe("saved account card presentation", () => {
  it('shows only the selected date detail in both card layouts', () => {
    const source = readFileSync('webview-src/dashboard/savedAccountCard.tsx', 'utf8');
    expect(source.match(/\{dateDetail \? <span[^\n]+ : <>/g)).toHaveLength(2);
    expect(readFileSync('webview-src/dashboard/main.tsx', 'utf8')).toContain('accountSort={accountSort}');
    const account = { addedAtLabel: '2026/11/24', loginAt: 1795485600000, lastQuotaAt: 1795492800000, lastSelectedAt: 1795496400000 };
    expect(resolveAccountDateDetail(account, 'date-added', 'en')).toBe('Added: 2026/11/24');
    expect(resolveAccountDateDetail(account, 'login-date', 'en')).toBe(`Login: ${new Date(account.loginAt).toLocaleString()}`);
    expect(resolveAccountDateDetail(account, 'last-refresh', 'en')).toBe(`Refreshed: ${new Date(account.lastQuotaAt).toLocaleString()}`);
    expect(resolveAccountDateDetail(account, 'last-used', 'en')).toBe(`Last used: ${new Date(account.lastSelectedAt).toLocaleString()}`);
    expect(resolveAccountDateDetail({ addedAtLabel: '', sessionStartedAt: account.lastSelectedAt }, 'last-used', 'en')).toBe(`Last used: ${new Date(account.lastSelectedAt).toLocaleString()}`);
    for (const lastSelectedAt of [NaN, Infinity, -1, 0, 9e15]) {
      expect(resolveAccountDateDetail({ addedAtLabel: '', lastSelectedAt }, 'last-used', 'en')).toBe('Last used: —');
    }
    for (const sort of ['date-added', 'login-date', 'last-refresh', 'last-used']) {
      expect(resolveAccountDateDetail({ addedAtLabel: '' }, sort, 'en')).toMatch(/: —$/);
    }
    for (const sort of ['time-left', 'quota', 'auto-queue', 'email', undefined]) {
      expect(resolveAccountDateDetail(account, sort, 'en')).toBeUndefined();
    }
    expect(resolveAccountDateDetail(account, 'date-added', 'zh')).toBe('添加日期: 2026/11/24');
    expect(resolveAccountDateDetail(account, 'login-date', 'zh-hant')).toMatch(/^登入日期: /);
    expect(resolveAccountDateDetail(account, 'last-used', 'zh')).toMatch(/^最近使用: /);
    expect(resolveAccountDateDetail(account, 'last-used', 'zh-hant')).toMatch(/^最近使用: /);
  });
  it("names the provider on Claude and Antigravity cards and gives a first sign-in the same card", () => {
    expect(resolveProviderPlanBadge("claude", "Max")).toBe("Claude Max");
    expect(resolveProviderPlanBadge("antigravity", "Antigravity")).toBe("Antigravity");
    const card = firstSignInAccount("claude");
    expect(isFirstSignInCard(card)).toBe(true);
    expect(isFirstSignInCard({ id: `claude:${"a".repeat(64)}` })).toBe(false);
    expect(resolvePrimaryAccountControl(card)).toBe("reauthorize");
    expect(card.metrics.map(metric => metric.label)).toEqual(["5h", "Weekly"]);
  });
  it("keeps unrelated card actions enabled while one action is pending", () => {
    const source = readFileSync("webview-src/dashboard/savedAccountCard.tsx", "utf8");
    expect(source).not.toContain("disabled={props.busy");
    expect(source).toContain("disabled={props.enabledPending}");
    expect(source).toContain("disabled={props.consumeResetCreditPending}");
    expect(source).toContain("disabled={props.removePending || firstSignIn}");
    expect(source).toContain("account, accessActionPending, registryOverrideEnabled");
  });

  it("keeps overview percentages in the compact metric row instead of the retired gauge overlay", () => {
    const styles = readFileSync("media/webview/quotaSummary.css", "utf8");
    expect(styles).toMatch(/\.metric-gauge-head \.metric-gauge-value\s*\{[^}]*position:\s*static/s);
    expect(styles).toMatch(/@media \(max-width: 600px\)[\s\S]*\.metric-gauge-head \.metric-gauge-value\s*\{[^}]*font-size:\s*calc\(14px \* var\(--dashboard-text-scale, 1\)\)/s);
  });

  it.each([false, true])(
    "offers reauthorization only for credential failures (dismissed: %s)",
    (dismissedHealth) => {
      for (const healthKind of ["reauthorize"] as const) {
        expect(resolvePrimaryAccountControl({ healthKind, dismissedHealth })).toBe("reauthorize");
      }
      for (const healthKind of ["healthy", "expiring", "refresh_failed", "quota", "disabled"] as const) {
        expect(resolvePrimaryAccountControl({ healthKind, dismissedHealth })).toBe("enablement");
      }
    }
  );

  it("shows only the PC name for a claim and no badge when unclaimed", () => {
    expect(resolveCompactIdentityBadge("Office PC")).toEqual({
      kind: "running-device",
      label: "Office PC"
    });
    expect(resolveCompactIdentityBadge()).toBeUndefined();
  });

  it("shows only supported plan badges", () => {
    expect(resolveCardPlanBadge("Free")).toBe("Free");
    expect(resolveCardPlanBadge("ChatGPT Plus")).toBe("Plus");
    expect(resolveCardPlanBadge("Pro 20x")).toBe("Pro");
    expect(resolveCardPlanBadge("Max")).toBe("Max");
    expect(resolveCardPlanBadge("Team")).toBeUndefined();

    const source = readFileSync("webview-src/dashboard/savedAccountCard.tsx", "utf8");
    expect(source).toContain('class="pill plan saved-plan-badge"');
  });

  it("moves the grid-card plan to the footer and preserves table-view badges", () => {
    const source = readFileSync("webview-src/dashboard/savedAccountCard.tsx", "utf8");
    const styles = readFileSync("media/webview/quotaSummary.css", "utf8");
    const cardStart = source.lastIndexOf("saved-card saved-card-front");
    const cardView = source.slice(cardStart);
    const header = cardView.slice(0, cardView.indexOf('<div class="saved-top-actions"'));

    expect(header).not.toContain('<div class="saved-meta">');
    expect(header).not.toContain('<span class="pill active">{copy.current}</span>');
    expect(header).toContain('aria-label={account.isActive ?');
    expect(header).not.toContain("{cardPlanBadge}");
    const footer = cardView.slice(cardView.indexOf('<div class="saved-card-footer">'));
    expect(footer).toContain("{cardPlanBadge}");
    const table = source.slice(source.indexOf("if (props.compactRow)"), cardStart);
    expect(table).not.toContain('<span class="pill active">{copy.current}</span>');
    expect(table).toContain("{cardPlanBadge}");
    expect(styles).toContain("grid-auto-rows: 1fr;");
    expect(table).toContain("{quotaDetails}");
    expect(header).toContain("{quotaDetails}");
    expect(source).toContain("saved-quota-popover");
    expect(source).not.toContain("saved-quota-more");
    expect(source).toContain("primary.filter(metric => metric.scope === firstScope).slice(0, 2)");
    expect(cardView).toContain("cardMetrics.map");
    expect(source).toContain(`["hourly", "weekly", "five_hour", "seven_day"].includes(metric.key)`);
    expect(styles).toMatch(/\.saved-identity-line h3\s*{[^}]*flex-wrap:\s*nowrap/s);
    expect(styles).toMatch(/\.saved-identity-line h3\s*{[^}]*overflow:\s*hidden/s);
  });

  it("does not render a duplicate standalone health-error line", () => {
    const source = readFileSync("webview-src/dashboard/savedAccountCard.tsx", "utf8");

    expect(source).not.toContain("saved-table-health-reason");
    expect(source).not.toContain("saved-health-reason");
  });

  it("shows the remote-PC label in both card layouts", () => {
    const source = readFileSync("webview-src/dashboard/savedAccountCard.tsx", "utf8");
    const styles = readFileSync("media/webview/quotaSummary.css", "utf8");

    expect(source).toContain('class="saved-credits-line saved-running-device"');
    expect(source).toContain("saved-running-device");
    expect(styles).toMatch(/\.pill\.saved-running-device\s*{[^}]*border: 1px solid var\(--danger\)/s);
    expect(styles).toMatch(
      /\.pill\.saved-running-device\s*{[^}]*background: color-mix\(in srgb, var\(--danger\) 8%, transparent\)/s
    );
    expect(styles).toMatch(/\.pill\.saved-running-device\s*{[^}]*color: var\(--danger\)/s);
    expect(resolveCompactIdentityBadge("DESKTOP-4ISJOQ6")).toEqual({
      kind: "running-device",
      label: "DESKTOP-4ISJOQ6"
    });
  });

  it("keeps the computer label out of the card header", () => {
    const source = readFileSync("webview-src/dashboard/savedAccountCard.tsx", "utf8");
    const cardView = source.slice(source.indexOf("saved-card saved-card-front"));
    const headerEnd = cardView.indexOf('<div class="saved-progress">');

    expect(cardView.slice(0, headerEnd)).not.toContain('class="pill saved-running-device"');
    expect(cardView).toContain('class="saved-credits-line saved-running-device"');
  });

  it("orders reset, computer, and days remaining in the card footer", () => {
    const styles = readFileSync("media/webview/quotaSummary.css", "utf8");
    expect(styles).toMatch(/\.saved-credit-summary \.saved-reset-badge\s*{[^}]*order:\s*0/s);
    expect(styles).toMatch(/\.saved-credit-summary \.saved-running-device\s*{[^}]*order:\s*1/s);
    expect(styles).toMatch(/\.saved-subscription-remaining\s*{[^}]*order:\s*2/s);
    expect(readFileSync("webview-src/dashboard/savedAccountCard.tsx", "utf8")).toContain(
      "saved-reset-credits-line saved-reset-badge"
    );
  });

  it("keeps card footer metadata on one ellipsizing line", () => {
    const styles = readFileSync("media/webview/quotaSummary.css", "utf8");
    expect(styles).toMatch(/\.saved-credit-summary\s*{[^}]*flex-wrap:\s*nowrap/s);
    expect(styles).toMatch(/\.saved-credit-summary\s*{[^}]*overflow:\s*hidden/s);
    expect(styles).toMatch(/\.saved-credit-summary \.saved-running-device\s*{[^}]*flex:\s*1 1 auto/s);
    expect(styles).toMatch(/\.saved-credit-summary \.saved-credits-line\s*{[^}]*text-overflow:\s*ellipsis/s);
    expect(styles).toMatch(/@media \(max-width: 520px\)[\s\S]*\.saved-card-footer\s*{[^}]*flex-wrap:\s*nowrap/s);
    expect(styles).toMatch(/@media \(max-width: 520px\)[\s\S]*\.saved-credit-summary\s*{[^}]*white-space:\s*nowrap/s);
  });

  it("keeps compact card metadata regular-weight with tight padding", () => {
    const styles = readFileSync("media/webview/quotaSummary.css", "utf8");

    expect(styles).toMatch(/\.saved-table-meta \.saved-running-device\s*{[^}]*font-weight:\s*400/s);
    expect(styles).toMatch(/\.saved-table-meta \.saved-subscription-remaining\s*{[^}]*padding:\s*1px 3px/s);
    expect(styles).toMatch(/\.saved-table-meta \.saved-subscription-remaining\s*{[^}]*font-weight:\s*400/s);
    expect(styles).toMatch(/\.saved-reset-badge\s*{[^}]*padding:\s*0 3px !important/s);
    expect(styles).toMatch(/\.saved-reset-badge\s*{[^}]*font-weight:\s*400/s);
  });

  it("gives exhausted accounts a light red background in card and table layouts", () => {
    const source = readFileSync("webview-src/dashboard/savedAccountCard.tsx", "utf8");
    const styles = readFileSync("media/webview/quotaSummary.css", "utf8");

    expect(source).toContain('primaryQuotaExhausted ? "out-of-quota" : ""');
    expect(styles).toMatch(/\.saved-card\.out-of-quota,[\s\S]*\.saved-table-row\.out-of-quota[^{]*{[^}]*background:/);
    expect(styles).toMatch(/background:\s*color-mix\(in srgb, var\(--danger\) 9%, var\(--bg-surface\)\)/);
  });

  it("colors the card only when its primary weekly or monthly quota is exhausted", () => {
    const account = (hourly: number, weekly: number, period = "weekly") => ({
      healthKind: "healthy",
      creditsBalance: 0,
      creditsUnlimited: false,
      metrics: [
        { key: "hourly", period: "hourly", visible: true, percentage: hourly },
        { key: "weekly", period, visible: true, percentage: weekly }
      ]
    }) as never;

    expect(isDashboardMainQuotaExhausted(account(0, 70))).toBe(false);
    expect(isDashboardMainQuotaExhausted(account(70, 1))).toBe(false);
    expect(isDashboardMainQuotaExhausted(account(70, 0))).toBe(true);
    expect(isDashboardMainQuotaExhausted(account(0, 0))).toBe(true);
    expect(isDashboardMainQuotaExhausted(account(70, 0, "monthly"))).toBe(true);
    expect(isDashboardMainQuotaExhausted({ metrics: [{ key: "hourly", visible: true, percentage: 0 }] } as never)).toBe(
      false
    );
    expect(
      isDashboardMainQuotaExhausted({ metrics: [{ key: "weekly", visible: false, percentage: 0 }] } as never)
    ).toBe(false);
  });

  it("keeps raw provider errors out of the card health reason", () => {
    expect(
      resolveCardHealthReason({
        healthKind: "reauthorize",
        healthLabel: "Needs Reauth",
        healthMessage: 'API returned 401 - {"error":"Your authentication token has expired"}'
      })
    ).toBe("Needs Reauth");
  });

  it("only opens the foreign-claim dialog while rescue is locked", () => {
    expect(shouldOpenClaimPopover(true, false)).toBe(true);
    expect(shouldOpenClaimPopover(true, true)).toBe(false);
    expect(shouldOpenClaimPopover(false, false)).toBe(false);

    const source = readFileSync("webview-src/dashboard/savedAccountCard.tsx", "utf8");
    expect(source).not.toContain("Rescue override is active");
    expect(source).toContain('onAction("toggleAccountEnabled", account.id, { enabled: !account.enabled })');
  });

  it("names the claiming PC in the popover instructions", () => {
    expect(resolveClaimPopoverText("body", "DESKTOP-4ISJOQ6", "en")).toBe(
      "Sync after disabling this account on DESKTOP-4ISJOQ6, or use rescue to unlock it only on this device."
    );
  });

  it("opens account details in the details pane instead of flipping the card", () => {
    const source = readFileSync("webview-src/dashboard/savedAccountCard.tsx", "utf8");
    expect(source).toContain('onAction("details", account.id)');
  });
});
