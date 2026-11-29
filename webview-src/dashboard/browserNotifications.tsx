import { useEffect, useRef, useState } from "preact/hooks";

import { useBrowserAppInstall } from './browserAppInstall';
import { dismissBrowserOffer, isBrowserOfferDismissed, loadBrowserOfferDismissalDays, saveBrowserOfferDismissalDays } from './browserOfferDismissal';
import { SettingsDiscreteSlider } from './settingsControls';
import { ModalShell } from './primitives';

const reminderDayValues = Array.from({ length: 30 }, (_, index) => index + 1);

export async function browserPushRequest(path: string, body?: unknown): Promise<{ publicKey?: string; subscribed?: boolean; subscriptions?: number; accepted?: number; failed?: number }> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(`/api/push/${path}`, {
      method: body ? "POST" : "GET",
      cache: "no-store",
      credentials: "same-origin",
      signal: controller.signal,
      ...(body
        ? { headers: { "Content-Type": "application/json", "X-Codex-Dashboard": "1" }, body: JSON.stringify(body) }
        : {})
    });
    if (response.status === 401) { await response.body?.cancel(); throw new Error("Your session expired. Sign in again."); }
    const result = (await response.json().catch(() => { throw new Error("Notification setup did not respond correctly. Try again."); })) as { error?: string; code?: string; publicKey?: string; subscribed?: boolean; subscriptions?: number; accepted?: number; failed?: number };
    if (!response.ok)
      throw Object.assign(new Error(
        response.status === 401
          ? "Your session expired. Sign in again."
          : (result.error ?? "Could not update notifications. Try again.")
      ), { code: result.code });
    return result;
  } finally {
    window.clearTimeout(timer);
  }
}

let registration: Promise<PushSubscription> | undefined;

/** Renew this browser only; a conflicting server registration is never taken over. */
export function registerBrowserPush(worker: ServiceWorkerRegistration): Promise<PushSubscription> {
  if (registration) return registration;
  const work = (async () => {
    const { publicKey } = await browserPushRequest("key");
    if (!publicKey) throw new Error("Notification setup is unavailable. Try again.");
    const applicationServerKey = Uint8Array.from(atob(publicKey.replace(/-/g, "+").replace(/_/g, "/")), character => character.charCodeAt(0));
    let subscription = await notificationDeadline(worker.pushManager.getSubscription());
    const rotate = async () => {
      if (subscription && !(await notificationDeadline(subscription.unsubscribe())))
        throw new Error("This browser could not refresh notifications. Try again.");
      subscription = await notificationDeadline(worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey }));
    };
    const previousKey = subscription?.options?.applicationServerKey;
    if (previousKey && (previousKey.byteLength !== applicationServerKey.length || new Uint8Array(previousKey).some((byte, index) => byte !== applicationServerKey[index]))) await rotate();
    if (!subscription) await rotate();
    try {
      await browserPushRequest("subscribe", { subscription: subscription!.toJSON() });
    } catch (error) {
      if ((error as { code?: string }).code !== "push-registration-conflict") throw error;
      await rotate();
      await browserPushRequest("subscribe", { subscription: subscription!.toJSON() });
    }
    return subscription!;
  })().finally(() => { if (registration === work) registration = undefined; });
  registration = work;
  return work;
}

async function notificationDeadline<T>(work: Promise<T>): Promise<T> {
  let timer: number | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = window.setTimeout(
          () =>
            reject(
              new Error(
                "Notifications took too long. Check your connection and try again."
              )
            ),
          15_000
        );
      })
    ]);
  } finally {
    if (timer !== undefined) window.clearTimeout(timer);
  }
}

async function workerReady(): Promise<ServiceWorkerRegistration> {
  let timer: number | undefined;
  try {
    return await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<never>((_, reject) => {
        timer = window.setTimeout(
          () => reject(new Error("The app is not ready. Reload and try again.")),
          15_000
        );
      })
    ]);
  } finally {
    if (timer !== undefined) window.clearTimeout(timer);
  }
}

export function BrowserNotifications(props: { offerOnLoad?: boolean; workspace?:boolean; settingsOpen?: boolean } = {}) {
  const supported =
    window.isSecureContext && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  const [enabled, setEnabled] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  useEffect(() => { if (!props.settingsOpen) setHelpOpen(false); }, [props.settingsOpen]);
  const [busy, setBusy] = useState(false);
  const [testBusy, setTestBusy] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [failed, setFailed] = useState(false);
  const [reminderDays, setReminderDays] = useState(loadBrowserOfferDismissalDays);
  const app = useBrowserAppInstall();
  const [initialized, setInitialized] = useState(!props.offerOnLoad || !supported);
  const [dismissed, setDismissed] = useState(isBrowserOfferDismissed);
  const dismiss = () => { dismissBrowserOffer(); setDismissed(true); };
  const saveReminderDays = (days: number) => {
    try {
      saveBrowserOfferDismissalDays(days);
      setReminderDays(days);
      setFailed(false);
      setFeedback(`Reminder saved: ${days} day${days === 1 ? '' : 's'}. Applies to future dismissals on this browser.`);
    } catch (error) {
      setReminderDays(loadBrowserOfferDismissalDays());
      setFailed(true);
      setFeedback(`Could not save reminder days.${error instanceof Error ? ` ${error.message}` : ''} Allow browser storage and try again.`);
    }
  };
  const revision = useRef(0);
  useEffect(() => {
    let disposed = false;
    let refreshing = false;
    const refresh = async () => {
      if (!supported || refreshing || document.visibilityState === "hidden") return;
      refreshing = true;
      const initialRevision = revision.current;
      try {
        const worker = await workerReady();
        const subscription = await notificationDeadline(worker.pushManager.getSubscription());
        const subscribed = !!subscription && Notification.permission === "granted" && !!(await registerBrowserPush(worker));
        if (!disposed && revision.current === initialRevision) {
          setEnabled(subscribed);
          document.documentElement.dataset["pushSubscribed"] = String(subscribed);
        }
      } catch (error) {
        console.debug("[codex-manager] notification registration will retry when connected", error);
      } finally {
        refreshing = false;
        if (!disposed) setInitialized(true);
      }
    };
    void refresh();
    const reconnect = () => { void refresh(); };
    window.addEventListener("online", reconnect);
    document.addEventListener("visibilitychange", reconnect);
    const prompt = () => setDismissed(isBrowserOfferDismissed());
    const installed = () => setDismissed(isBrowserOfferDismissed());
    const changed = () => {
      revision.current++;
      setEnabled(document.documentElement.dataset["pushSubscribed"] === "true");
      if (props.offerOnLoad && document.documentElement.dataset["pushSubscribed"] !== "true") setDismissed(true);
    };
    window.addEventListener("beforeinstallprompt", prompt);
    window.addEventListener("appinstalled", installed);
    window.addEventListener("codex:push-subscription-changed", changed);
    return () => {
      disposed = true;
      window.removeEventListener("online", reconnect);
      document.removeEventListener("visibilitychange", reconnect);
      window.removeEventListener("beforeinstallprompt", prompt);
      window.removeEventListener("appinstalled", installed);
      window.removeEventListener("codex:push-subscription-changed", changed);
    };
  }, [supported]);

  const toggle = async () => {
    if (busy) return;
    revision.current++;
    setBusy(true);
    setFeedback("");
    setFailed(false);
    try {
      // Permission must be requested directly in the click, before awaiting worker startup.
      const permission = enabled ? "granted" : await notificationDeadline(Notification.requestPermission());
      if (permission !== "granted") {
        dismissBrowserOffer();
        throw new Error(
          permission === "denied"
            ? "Notifications are blocked. Allow them in browser settings."
            : "Notification permission cancelled."
        );
      }
      const worker = await workerReady();
      if (registration) await registration.catch(() => undefined);
      const subscription = await notificationDeadline(worker.pushManager.getSubscription());
      if (enabled && subscription) {
        await browserPushRequest("unsubscribe", { endpoint: subscription.endpoint });
        if (!(await notificationDeadline(subscription.unsubscribe())))
          throw new Error(
            "Notifications stopped, but this device could not be cleared. Try again."
          );
        setEnabled(false);
        document.documentElement.dataset["pushSubscribed"] = "false";
        window.dispatchEvent(new Event("codex:push-subscription-changed"));
        setFeedback("Notifications are off.");
      } else {
        await registerBrowserPush(worker);
        setEnabled(true);
        document.documentElement.dataset["pushSubscribed"] = "true";
        window.dispatchEvent(new Event("codex:push-subscription-changed"));
        setFeedback(
          "Notifications are on for this device."
        );
      }
    } catch (error) {
      setFailed(true);
      setFeedback(error instanceof Error ? error.message : "Could not update notifications. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const sendTest = async () => {
    if (testBusy) return;
    setTestBusy(true); setFailed(false); setFeedback("");
    try {
      const result = await browserPushRequest("test", {});
      if (![result.subscriptions, result.accepted, result.failed].every(value => Number.isSafeInteger(value) && value! >= 0 && value! <= 64) || result.accepted! + result.failed! !== result.subscriptions)
        throw new Error("Delivery was not confirmed. Try again.");
      const accepted = result.accepted!;
      const failures = result.failed!;
      setFailed(!accepted || failures > 0);
      setFeedback(!result.subscriptions ? "No devices are connected." :
        `${accepted} device${accepted === 1 ? " is" : "s are"} connected.${failures ? ` ${failures} failed.` : ""}`);
    } catch (error) {
      setFailed(true);
      setFeedback(error instanceof Error && error.name !== "AbortError" ? error.message : "Test timed out. Check your phone.");
    } finally { setTestBusy(false); }
  };

  const installAvailable = app.available;
  if (props.offerOnLoad && !supported && !installAvailable) return null;
  if (props.offerOnLoad && (!initialized || dismissed || (enabled && !feedback && !app.notice && !installAvailable))) return null;
  const bell = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M10 21h4"/></svg>;
  const installFeedback = app.notice ? <p class={`browser-notification-feedback ${app.notice.level === "warning" ? "is-failed" : ""}`} role={app.notice.level === "warning" ? "alert" : "status"}>{app.notice.message}</p> : null;
  const feedbackView = feedback ? <p class={`browser-notification-feedback ${failed ? "is-failed" : ""}`} role={failed ? "alert" : "status"}>{feedback}</p> : null;
  if(props.workspace)return <div class="settings-block settings-block-wide browser-notification-settings"><div class="browser-notification-heading"><span class="browser-notification-mark">{bell}</span><div><div class="settings-block-title">Notifications</div><p class="settings-block-sub">When work finishes or needs you.</p></div><button type="button" class="browser-notification-button" aria-busy={busy} disabled={busy||!supported} onClick={()=>void toggle()}>{busy?'Please wait...':enabled?'Disable':'Enable'}</button></div>{!supported?<p class="settings-note">Notifications are unavailable in this browser.</p>:null}{feedbackView}</div>;
  if (props.offerOnLoad) return <aside class={`browser-notification-offer ${enabled ? "is-enabled" : ""}`} aria-label="Notification and app install offer" role="region">
    <div class="browser-notification-heading"><span class="browser-notification-mark">{bell}</span><div><strong>{installAvailable && enabled ? "Install Codex Manager" : enabled ? "Notifications enabled" : "Get notifications on this device"}</strong><p>{installAvailable && enabled ? "Keep the dashboard ready while you work." : enabled ? "You're ready for important updates." : "Account switches, important alerts, and actions while this tab is closed."}</p></div><button type="button" class="browser-notification-dismiss" aria-label="Dismiss notification offer" title="Dismiss" disabled={busy} onClick={dismiss}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg></button></div>
    {feedbackView}{installFeedback}
    <div class="browser-notification-actions">{enabled ? <button type="button" class="browser-notification-button is-primary" onClick={dismiss}>Done</button> : <><button type="button" class="browser-notification-button is-primary" aria-label="Subscribe to browser notifications" aria-busy={busy} disabled={busy || !supported} onClick={() => void toggle()}>{busy ? <><span class="browser-notification-spinner" aria-hidden="true"/> Please wait…</> : "Enable notifications"}</button><button type="button" class="browser-notification-button is-quiet" disabled={busy} onClick={dismiss}>Not now</button></>}{installAvailable ? <button type="button" class="browser-notification-button" disabled={app.busy} aria-busy={app.busy} onClick={() => void app.installApp()}>Install app</button> : null}</div>
  </aside>;
  return <div class="settings-block settings-block-wide browser-notification-settings">
    <div class="browser-notification-heading"><span class="browser-notification-mark">{bell}</span><div><div class="settings-block-title">Browser notifications</div><p class="settings-block-sub" title="Get account switches and alerts on this device.">{enabled ? "Notifications are on for this device." : "Get account switches and alerts on this device."}</p></div><span class={`browser-notification-badge ${enabled ? "is-enabled" : ""}`}>{enabled ? "On" : "Off"}</span></div>
    {!supported ? <p class="settings-note">Notifications are unavailable in this browser.</p> : null}
    <div class="browser-notification-actions"><button type="button" class={`browser-notification-button ${enabled ? "" : "is-primary"}`} aria-busy={busy} disabled={busy || !supported} onClick={() => void toggle()}>{busy ? "Please wait…" : enabled ? "Disable notifications" : "Enable notifications"}</button><button type="button" class="browser-notification-button" aria-busy={testBusy} disabled={testBusy || !supported} onClick={() => void sendTest()}>{testBusy ? "Sending…" : "Send test notification"}</button>{app.available ? <button type="button" class="browser-notification-button" disabled={app.busy} aria-busy={app.busy} onClick={() => void app.installApp()}>Install app</button> : null}</div>
    <div class="settings-note">
      <SettingsDiscreteSlider
        value={reminderDays}
        values={reminderDayValues}
        accent="sky"
        valueLabel={days => `${days} day${days === 1 ? '' : 's'}`}
        description={() => 'Notification and install reminder (days)'}
        scaleValues={[1, 7, 14, 30]}
        onPreview={setReminderDays}
        onCommit={saveReminderDays}
      />
    </div>
    {feedbackView}{installFeedback}
    <button class="settings-action-btn browser-notification-help" type="button" aria-haspopup="dialog" onClick={() => setHelpOpen(true)}>Install &amp; offline help</button>
    <ModalShell open={helpOpen && props.settingsOpen === true} title="Install & offline help" closeLabel="Close install help" className="dashboard-modal-compact" onClose={() => setHelpOpen(false)}>
      <p>Install Codex Manager to open the workspace from your apps or taskbar. On iPhone or iPad, use Safari Share → Add to Home Screen.</p>
      <p>Live work needs a running host. Enable Always Active to keep it running after VS Code closes. Drafts stay saved while offline.</p>
      <p>In the installed app, choose Keep on top in the conversation header to keep the workspace above other windows.</p>
    </ModalShell>
  </div>;
}
