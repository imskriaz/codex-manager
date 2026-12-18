import { readFileSync } from "fs";
import { describe, expect, it } from "vitest";
import { buildXoomDonationUrl } from "../webview-src/dashboard/donationDetails";

describe("first-run onboarding", () => {
  it("shows feature guidance followed by username and password setup", () => {
    const modal = readFileSync("webview-src/dashboard/onboardingModal.tsx", "utf8");
    expect(modal).toContain("Manage your Codex accounts");
    expect(modal).toContain("Continue work across sessions");
    expect(modal).toContain("Work from your dashboard");
    expect(modal).toContain("Set up dashboard sign-in");
    expect(modal).toContain("Username");
    expect(modal).toContain("Confirm password");
    expect(modal).not.toContain("Cloudflared hostname");
    expect(modal).toContain('type="password"');
    expect(modal).toContain('password: "Password"');
    expect(modal).not.toContain("Passphrase");
    expect(modal).not.toContain("PayPal or Wise");
    expect(modal).not.toContain("skriaz@live.com");
    const donation = readFileSync("webview-src/dashboard/donationDetails.tsx", "utf8");
    expect(donation).toContain("Donation amount (USD)");
    expect(donation).toContain("countryCode=BD&destinationCurrencyCode=BDT");
    expect(donation).toContain("Use your PayPal account to sign in to Xoom");
    expect(donation).toContain("then enter Codex Manager ·");
    expect(donation).not.toContain("Riaz");
    expect(donation).toContain("01628301525");
    expect(donation).toContain("navigator.clipboard.writeText(BKASH_NUMBER)");
    expect(donation).toContain("Copied ${BKASH_NUMBER}");
    const about = readFileSync("webview-src/dashboard/aboutModal.tsx", "utf8");
    expect(about).not.toContain('title: "Donate"');
    expect(about).not.toContain("DonationDetails");
  });

  it("loads the master username for the setup form", () => {
    const main = readFileSync("webview-src/dashboard/main.tsx", "utf8");
    const actionHandlers = readFileSync("src/presentation/dashboard/actionHandlers.ts", "utf8");
    const repository = readFileSync("src/storage/accounts.ts", "utf8");
    expect(main).toContain('sendAction("getMasterUsername"');
    expect(modalSource()).toContain("managedUsername");
    expect(actionHandlers).toContain('case "getMasterUsername"');
    expect(actionHandlers).toContain("resolveMasterOfficeUsername");
  });

  it("adds a valid USD amount to the Xoom transfer link", () => {
    const url = new URL(buildXoomDonationUrl("12.50"));
    expect(url.searchParams.get("countryCode")).toBe("BD");
    expect(url.searchParams.get("destinationCurrencyCode")).toBe("BDT");
    expect(url.searchParams.get("sendAmount")).toBe("12.50");
    expect(new URL(buildXoomDonationUrl("0")).searchParams.get("sendAmount")).toBeNull();
  });

  it("persists completion in extension state and does not wait for initial sync", () => {
    const main = readFileSync("webview-src/dashboard/main.tsx", "utf8");
    const actions = readFileSync("src/presentation/dashboard/actionHandlers.ts", "utf8");
    const sync = readFileSync("src/services/encryptedSync.ts", "utf8");

    expect(main).toContain('sendAction("completeOnboarding"');
    expect(main).toContain("snapshot.onboardingCompleted");
    expect(main).toContain("passphraseConfirmation");
    expect(main).toContain("newMasterUsername");
    expect(actions).toContain("markOnboardingCompleted(ctx.context)");
    expect(sync).toContain("this.queueBackgroundSync(this.getVaultSyncDebounceDelayMs())");
  });
});

function modalSource(): string {
  return readFileSync("webview-src/dashboard/onboardingModal.tsx", "utf8");
}
